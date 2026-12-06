import { app, dialog, shell } from 'electron'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import type { FetchMessageObject, ImapFlow, ListResponse, MessageStructureObject } from 'imapflow'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import nodemailer from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer'
import type { Handlers, IpcEvents } from '@shared/ipc'
import type {
  MailAddress,
  MailFolder,
  MessageDetail,
  MessageSummary,
  OutgoingAttachment,
  OutgoingMessage,
  SpecialUse
} from '@shared/types'
import { getAccount, getSecrets } from '../../store/accounts'
import { emit } from '../../ipc'
import { patchMessageWindows } from '../../windows'
import { getImap, withMailbox } from './imapPool'
import { lookup as mimeLookup } from './mime'
import { collectAddresses } from '../contacts'
import * as api from './apiMail'
import { intlLocale } from '@shared/i18n'
import { t } from './i18n'
import { headerFlags, headerValue, idsIn, type RuleMessage } from './replyRules'

export { usesMailApi } from './apiMail'

// ───────────────────────────── Dossiers ─────────────────────────────

const SPECIAL_USE: Record<string, SpecialUse> = {
  '\\Inbox': 'inbox',
  '\\Sent': 'sent',
  '\\Drafts': 'drafts',
  '\\Trash': 'trash',
  '\\Junk': 'junk',
  '\\Archive': 'archive',
  '\\Flagged': 'flagged',
  '\\All': 'all'
}

const SPECIAL_ORDER: SpecialUse[] = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash']

/** Cache de la liste brute des dossiers, pour retrouver rapidement Envoyés / Corbeille… */
const folderCache = new Map<string, ListResponse[]>()

async function rawFolders(accountId: string, withStatus: boolean): Promise<ListResponse[]> {
  const client = await getImap(accountId)
  const list = await client.list(withStatus ? { statusQuery: { messages: true, unseen: true } } : {})
  folderCache.set(accountId, list)
  return list
}

export async function findSpecialFolder(accountId: string, use: SpecialUse): Promise<string | undefined> {
  const list = folderCache.get(accountId) ?? (await rawFolders(accountId, false))
  if (use === 'inbox') return 'INBOX'
  return list.find((f) => f.specialUse && SPECIAL_USE[f.specialUse] === use)?.path
}

function buildTree(list: ListResponse[]): MailFolder[] {
  const nodes = new Map<string, MailFolder>()
  for (const f of list) {
    nodes.set(f.path, {
      path: f.path,
      name: f.path.toUpperCase() === 'INBOX' ? t.folderInbox : f.name,
      delimiter: f.delimiter,
      specialUse: f.path.toUpperCase() === 'INBOX' ? 'inbox' : f.specialUse ? SPECIAL_USE[f.specialUse] : undefined,
      unread: f.status?.unseen ?? 0,
      total: f.status?.messages ?? 0,
      noselect: f.flags.has('\\Noselect') || f.flags.has('\\NonExistent'),
      children: []
    })
  }
  const roots: MailFolder[] = []
  for (const f of list) {
    const node = nodes.get(f.path)!
    const parent = f.parentPath ? nodes.get(f.parentPath) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  const rank = (f: MailFolder): number => {
    const i = f.specialUse ? SPECIAL_ORDER.indexOf(f.specialUse) : -1
    return i === -1 ? 100 : i
  }
  const sort = (arr: MailFolder[]): MailFolder[] =>
    arr
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, intlLocale()))
      .map((f) => ({ ...f, children: sort(f.children) }))
  return sort(roots)
}

// ───────────────────────────── Conversion ─────────────────────────────

function hasAttachment(node?: MessageStructureObject): boolean {
  if (!node) return false
  if (node.disposition === 'attachment') return true
  if (node.childNodes) return node.childNodes.some(hasAttachment)
  return false
}

function toSummary(accountId: string, folder: string, m: FetchMessageObject): MessageSummary {
  const env = m.envelope
  const addr = (list?: { name?: string; address?: string }[]): MailAddress[] =>
    (list ?? []).filter((a) => a.address).map((a) => ({ name: a.name || undefined, address: a.address! }))
  const date = env?.date ?? m.internalDate
  return {
    accountId,
    folder,
    uid: m.uid,
    messageId: env?.messageId,
    subject: env?.subject || t.noSubject,
    from: addr(env?.from),
    to: addr(env?.to),
    cc: addr(env?.cc),
    date: date ? new Date(date).getTime() : 0,
    seen: m.flags?.has('\\Seen') ?? false,
    flagged: m.flags?.has('\\Flagged') ?? false,
    answered: m.flags?.has('\\Answered') ?? false,
    hasAttachments: hasAttachment(m.bodyStructure),
    size: m.size ?? 0,
    threadId: m.threadId,
    inReplyTo: env?.inReplyTo,
    references: refsFrom(m.headers)
  }
}

/** Identifiants de l'en-tête References (fetch avec `headers: ['references']`) */
function refsFrom(h?: Buffer): string[] | undefined {
  if (!h) return undefined
  const v = h.toString('utf8').replace(/^references:/i, '').replace(/\r?\n\s+/g, ' ')
  const ids = v.match(/<[^<>\s]+>/g)
  return ids?.length ? ids : undefined
}

const SUMMARY_QUERY = { uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true, size: true, threadId: true, headers: ['references'] }

function parsedAddresses(a?: AddressObject | AddressObject[]): MailAddress[] {
  const list = Array.isArray(a) ? a : a ? [a] : []
  return list.flatMap((o) =>
    o.value.flatMap((v) => (v.group ? v.group : [v])).filter((v) => v.address).map((v) => ({ name: v.name || undefined, address: v.address! }))
  )
}

// Petit cache LRU des messages analysés (pour l'enregistrement des pièces jointes)
const parsedCache = new Map<string, ParsedMail>()
async function getParsed(accountId: string, folder: string, uid: number): Promise<{ parsed: ParsedMail; meta: FetchMessageObject }> {
  const meta = await withMailbox(accountId, folder, async (client) => {
    const msg = await client.fetchOne(String(uid), { ...SUMMARY_QUERY, source: true }, { uid: true })
    if (!msg) throw new Error(t.messageNotFound)
    return msg
  })
  const parsed = await simpleParser(meta.source!)
  const key = `${accountId}|${folder}|${uid}`
  parsedCache.delete(key)
  parsedCache.set(key, parsed)
  while (parsedCache.size > 15) parsedCache.delete(parsedCache.keys().next().value!)
  return { parsed, meta }
}

/** Message analysé (cache) ; exporté pour les invitations (services/invites.ts) */
export async function parsedFor(accountId: string, folder: string, uid: number): Promise<ParsedMail> {
  return parsedCache.get(`${accountId}|${folder}|${uid}`) ?? (await getParsed(accountId, folder, uid)).parsed
}

function inlineCidImages(html: string, parsed: ParsedMail): string {
  return html.replace(/(["'(])cid:([^"')]+)/gi, (whole, prefix: string, cid: string) => {
    const att = parsed.attachments.find((a) => a.contentId && a.contentId.replace(/[<>]/g, '') === cid.trim())
    return att ? `${prefix}data:${att.contentType};base64,${att.content.toString('base64')}` : whole
  })
}

// ───────────────────────────── Envoi ─────────────────────────────

function toNodemailerAddress(a: MailAddress): { name: string; address: string } {
  return { name: a.name ?? '', address: a.address }
}

/** Chemins locaux choisis par l'utilisateur via `mail:pickAttachments` : les seuls que l'on accepte de joindre */
const pickedPaths = new Set<string>()

/** Pour les autres services (SwissTransfer) : mêmes règles que les pièces jointes */
export function rememberPickedPaths(paths: string[]): void {
  for (const p of paths) pickedPaths.add(p)
}
export function isPickedPath(path: string): boolean {
  return pickedPaths.has(path)
}

export function buildAttachments(list: OutgoingAttachment[]) {
  return list.map((a) => {
    if (a.path) {
      if (!pickedPaths.has(a.path)) throw new Error(t.attachmentNotPicked(a.filename))
      return { filename: a.filename, content: readFileSync(a.path), contentType: a.contentType }
    }
    return { filename: a.filename, content: Buffer.from(a.contentBase64 ?? '', 'base64'), contentType: a.contentType }
  })
}

// ───────────────────────────── Pièces jointes reçues ─────────────────────────────

/** Extensions exécutables : jamais ouvertes directement, seulement enregistrées */
export const DANGEROUS_EXT =
  /\.(exe|com|bat|cmd|scr|pif|msi|msp|msc|cpl|hta|js|jse|vbs|vbe|wsf|wsh|ps1|psm1|lnk|url|reg|jar|app|pkg|command|terminal|tool|fileloc|webloc|inetloc|scpt|workflow|sh|dmg|iso|img|vhd|vhdx|appimage|desktop|appref-ms|application|xll|chm|library-ms|search-ms|settingcontent-ms|scf|msix|msixbundle|appx|appxbundle|appinstaller|wsc|sct|psc1|ps1xml|inf)$/i

export function safeFilename(name: string | undefined, fallback: string): string {
  return basename(name || fallback).replace(/[\x00-\x1f<>:"/\\|?*]/g, '_') || fallback
}

/** Marque le fichier comme venant d'Internet (Gatekeeper / SmartScreen s'appliquent ensuite) */
export async function markAsDownloaded(path: string): Promise<void> {
  try {
    if (process.platform === 'win32') writeFileSync(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n')
    else if (process.platform === 'darwin') {
      const value = `0081;${Math.floor(Date.now() / 1000).toString(16)};Nexus;`
      // On attend la fin : sinon l'ouverture du fichier peut précéder la pose de la quarantaine
      await new Promise<void>((resolve) => execFile('xattr', ['-w', 'com.apple.quarantine', value, path], () => resolve()))
    }
  } catch {
    /* système de fichiers sans flux alternatifs (FAT…) : ignoré */
  }
}

async function compile(msg: OutgoingMessage): Promise<{ raw: Buffer; archive: Buffer; from: MailAddress; recipients: string[] }> {
  const account = getAccount(msg.accountId)
  if (!account.mail) throw new Error(t.noMailConfig)
  const from = msg.from ?? { name: account.mail.displayName, address: account.mail.email }
  const domain = from.address.split('@')[1] ?? 'nexus.local'
  const composer = new MailComposer({
    // Message-ID fixe : identique dans la version envoyée et la copie « Envoyés »
    messageId: `<${randomUUID()}@${domain}>`,
    from: toNodemailerAddress(from),
    to: msg.to.map(toNodemailerAddress),
    cc: msg.cc.map(toNodemailerAddress),
    bcc: msg.bcc.map(toNodemailerAddress),
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    inReplyTo: msg.inReplyTo,
    references: msg.references,
    attachments: buildAttachments(msg.attachments)
  })
  // Version envoyée : sans en-tête Bcc (sinon les destinataires verraient les copies cachées)
  const raw = await composer.compile().build()
  // Version archivée dans « Envoyés » / « Brouillons » : conserve Bcc
  const archiveNode = composer.compile() as ReturnType<MailComposer['compile']> & { keepBcc: boolean }
  archiveNode.keepBcc = true
  const archive = await archiveNode.build()
  const recipients = [...msg.to, ...msg.cc, ...msg.bcc].map((a) => a.address)
  return { raw, archive, from, recipients }
}

async function send(msg: OutgoingMessage): Promise<void> {
  const account = getAccount(msg.accountId)
  const mail = account.mail
  if (!mail) throw new Error(t.noMailConfig)
  if (msg.to.length + msg.cc.length + msg.bcc.length === 0) throw new Error(t.e_draft__need_at_least_one_recipient_to_be_sent)
  const { raw, archive, from, recipients } = await compile(msg)
  const transport = nodemailer.createTransport({
    host: mail.smtp.host,
    port: mail.smtp.port,
    secure: mail.smtp.secure,
    requireTLS: !mail.smtp.secure,
    auth: { user: mail.username, pass: getSecrets(account.id).password ?? '' }
  })
  await transport.sendMail({ envelope: { from: from.address, to: recipients }, raw })
  transport.close()

  // Copie dans « Envoyés », puis mises à jour annexes (non bloquantes pour l'utilisateur)
  const followUps = async (): Promise<void> => {
    const sent = await findSpecialFolder(account.id, 'sent')
    const client = await getImap(account.id)
    if (sent) await client.append(sent, archive, ['\\Seen'])
    if (msg.replyTo)
      await withMailbox(account.id, msg.replyTo.folder, (c) => c.messageFlagsAdd(String(msg.replyTo!.uid), ['\\Answered'], { uid: true }))
    if (msg.draft)
      await withMailbox(account.id, msg.draft.folder, (c) => c.messageDelete(String(msg.draft!.uid), { uid: true }))
    emit('mail:changed', { accountId: account.id })
  }
  followUps().catch((err) => console.warn('[mail] post-envoi', err))
}

async function saveDraft(msg: OutgoingMessage): Promise<{ folder: string; uid: number } | null> {
  const { archive } = await compile(msg)
  const drafts = await findSpecialFolder(msg.accountId, 'drafts')
  if (!drafts) throw new Error(t.noDraftsFolder)
  const client = await getImap(msg.accountId)
  const res = await client.append(drafts, archive, ['\\Draft', '\\Seen'])
  // Remplace la version précédente du brouillon
  if (msg.draft) await withMailbox(msg.accountId, msg.draft.folder, (c) => c.messageDelete(String(msg.draft!.uid), { uid: true }))
  emit('mail:changed', { accountId: msg.accountId, folder: drafts })
  return res && res.uid ? { folder: drafts, uid: res.uid } : null
}

// ───────────────────────────── Handlers ─────────────────────────────

/** Abonnés aux envois réussis (suivi des réponses : nouveau balayage), sans import circulaire */
const sentListeners: ((accountId: string) => void)[] = []
export function onMailSent(fn: (accountId: string) => void): void {
  sentListeners.push(fn)
}

/** Écriture confirmée par le serveur : reportée dans les contextes des fenêtres message, puis diffusée à toutes les fenêtres */
function patched(p: IpcEvents['mail:patched']): void {
  patchMessageWindows(p)
  emit('mail:patched', p)
}

/** Déplacement demandé par le processus principal (repérage des spams) : même chemin que l'appel de l'interface */
export async function moveMessages(accountId: string, folder: string, uids: number[], target: string): Promise<void> {
  await mailHandlers['mail:move']!(accountId, folder, uids, target)
}

/** Dossier « spam » d'un compte, valeur de l'interface (identifiant de l'API ou chemin IMAP) */
export async function junkFolder(accountId: string): Promise<string | undefined> {
  return api.usesMailApi(accountId) ? api.specialFolder(accountId, 'SPAM') : findSpecialFolder(accountId, 'junk')
}

export const mailHandlers: Partial<Handlers> = {
  'mail:listFolders': async (accountId) => (api.usesMailApi(accountId) ? api.listFolders(accountId) : buildTree(await rawFolders(accountId, true))),

  'mail:listMessages': async (query) => {
    if (api.usesMailApi(query.accountId)) return api.listMessages(query)
    const { accountId, folder, offset, limit, beforeUid } = query
    return withMailbox(accountId, folder, async (client: ImapFlow) => {
      const total = client.mailbox ? client.mailbox.exists : 0
      if (beforeUid !== undefined) {
        // Page suivante : messages plus anciens que le plus ancien déjà affiché (stable même après suppressions)
        if (beforeUid <= 1) return { messages: [], total }
        const uids = ((await client.search({ uid: `1:${beforeUid - 1}` }, { uid: true })) || []).sort((a, b) => b - a)
        const page = uids.slice(0, limit)
        const messages: MessageSummary[] = []
        if (page.length) for await (const m of client.fetch(page.join(','), SUMMARY_QUERY, { uid: true })) messages.push(toSummary(accountId, folder, m))
        messages.sort((a, b) => b.date - a.date || b.uid - a.uid)
        return { messages, total, nextOffset: uids.length > limit ? offset + limit : undefined }
      }
      const end = total - offset
      if (end < 1) return { messages: [], total }
      const start = Math.max(1, end - limit + 1)
      const messages: MessageSummary[] = []
      for await (const m of client.fetch(`${start}:${end}`, SUMMARY_QUERY)) messages.push(toSummary(accountId, folder, m))
      messages.sort((a, b) => b.date - a.date || b.uid - a.uid)
      return { messages, total, nextOffset: start > 1 ? offset + limit : undefined }
    })
  },

  'mail:search': async (q) => {
    if (api.usesMailApi(q.accountId)) return api.search(q)
    const { accountId, folder, query } = q
    const text = query.trim()
    if (!text) return []
    const criteria = { or: [{ subject: text }, { from: text }, { to: text }, { body: text }] }
    const searchIn = (path: string): Promise<MessageSummary[]> =>
      withMailbox(accountId, path, async (client) => {
        const uids = (await client.search(criteria, { uid: true })) || []
        const latest = uids.sort((a, b) => b - a).slice(0, 200)
        if (latest.length === 0) return []
        const out: MessageSummary[] = []
        for await (const m of client.fetch(latest.join(','), SUMMARY_QUERY, { uid: true })) out.push(toSummary(accountId, path, m))
        return out
      })
    if (q.scope === 'folder') return (await searchIn(folder)).sort((a, b) => b.date - a.date)
    // Toute la boîte : dossiers sélectionnables, un par un, avec une limite de temps globale
    const paths = (await rawFolders(accountId, false)).filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent')).map((f) => f.path)
    const deadline = Date.now() + 60_000
    const all: MessageSummary[] = []
    let failures = 0
    for (const path of paths) {
      if (Date.now() > deadline) break
      try {
        all.push(...(await searchIn(path)))
      } catch {
        failures++
      }
    }
    if (all.length === 0 && failures > 0 && failures === paths.length) throw new Error(t.searchFailed)
    return all.sort((a, b) => b.date - a.date).slice(0, 200)
  },

  'mail:getMessage': async (accountId, folder, uid) => {
    if (api.usesMailApi(accountId)) return api.getMessage(accountId, folder, uid)
    const { parsed, meta } = await getParsed(accountId, folder, uid)
    const summary = toSummary(accountId, folder, meta)
    let html = typeof parsed.html === 'string' ? parsed.html : undefined
    if (html) html = inlineCidImages(html, parsed)
    const detail: MessageDetail = {
      ...summary,
      subject: parsed.subject || summary.subject,
      from: parsedAddresses(parsed.from).length ? parsedAddresses(parsed.from) : summary.from,
      to: parsedAddresses(parsed.to),
      cc: parsedAddresses(parsed.cc),
      bcc: parsedAddresses(parsed.bcc),
      replyTo: parsedAddresses(parsed.replyTo),
      inReplyTo: parsed.inReplyTo,
      references: Array.isArray(parsed.references) ? parsed.references : parsed.references ? [parsed.references] : [],
      html,
      text: parsed.text,
      attachments: parsed.attachments
        .map((a, index) => ({
          index,
          filename: a.filename || `piece-jointe-${index + 1}`,
          contentType: a.contentType,
          size: a.size,
          inline: a.contentDisposition === 'inline' && !!a.contentId && !!html?.includes('data:' + a.contentType)
        }))
        .filter((a) => !a.inline),
      hasRemoteContent: !!html && /(src|background)\s*=\s*["']?\s*https?:|url\(\s*["']?https?:/i.test(html)
    }
    return detail
  },

  // Après chaque écriture, `mail:patched` décrit le changement exact : les fenêtres message l'appliquent sans recharger
  'mail:setFlags': async (accountId, folder, uids, flags) => {
    if (api.usesMailApi(accountId)) await api.setFlags(accountId, folder, uids, flags)
    else {
      await withMailbox(accountId, folder, async (client) => {
        const range = uids.join(',')
        const apply = async (flag: string, on: boolean | undefined): Promise<void> => {
          if (on === undefined) return
          if (on) await client.messageFlagsAdd(range, [flag], { uid: true })
          else await client.messageFlagsRemove(range, [flag], { uid: true })
        }
        await apply('\\Seen', flags.seen)
        await apply('\\Flagged', flags.flagged)
      })
      emit('mail:changed', { accountId, folder })
    }
    patched({ accountId, folder, uids, flags })
  },

  'mail:move': async (accountId, folder, uids, target) => {
    if (api.usesMailApi(accountId)) await api.move(accountId, folder, uids, target)
    else {
      await withMailbox(accountId, folder, (client) => client.messageMove(uids.join(','), target, { uid: true }))
      emit('mail:changed', { accountId })
    }
    patched({ accountId, folder, uids, gone: true })
  },

  'mail:delete': async (accountId, folder, uids) => {
    if (api.usesMailApi(accountId)) await api.remove(accountId, folder, uids)
    else {
      const trash = await findSpecialFolder(accountId, 'trash')
      await withMailbox(accountId, folder, async (client) => {
        if (trash && trash !== folder) await client.messageMove(uids.join(','), trash, { uid: true })
        else await client.messageDelete(uids.join(','), { uid: true })
      })
      emit('mail:changed', { accountId })
    }
    patched({ accountId, folder, uids, gone: true })
  },

  'mail:createFolder': async (accountId, path) => {
    if (api.usesMailApi(accountId)) return api.createFolder(accountId, path)
    const client = await getImap(accountId)
    await client.mailboxCreate(path)
    folderCache.delete(accountId)
    emit('mail:changed', { accountId })
  },

  'mail:send': async (msg) => {
    if (api.usesMailApi(msg.accountId)) await api.send(msg)
    else await send(msg)
    collectAddresses([...msg.to, ...msg.cc, ...msg.bcc])
    for (const fn of sentListeners) fn(msg.accountId)
  },
  'mail:saveDraft': async (msg) => (api.usesMailApi(msg.accountId) ? api.saveDraft(msg) : saveDraft(msg)),

  'mail:saveAttachment': async (accountId, folder, uid, index) => {
    if (api.usesMailApi(accountId)) return api.saveAttachment(accountId, folder, uid, index)
    const att = (await parsedFor(accountId, folder, uid)).attachments[index]
    if (!att) throw new Error(t.attachmentNotFound)
    const res = await dialog.showSaveDialog({ defaultPath: join(app.getPath('downloads'), safeFilename(att.filename, 'piece-jointe')) })
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, att.content)
    await markAsDownloaded(res.filePath)
    return res.filePath
  },

  'mail:openAttachment': async (accountId, folder, uid, index) => {
    if (api.usesMailApi(accountId)) return api.openAttachment(accountId, folder, uid, index)
    const att = (await parsedFor(accountId, folder, uid)).attachments[index]
    if (!att) throw new Error(t.attachmentNotFound)
    const safeName = safeFilename(att.filename, `piece-jointe-${index}`)
    if (DANGEROUS_EXT.test(safeName))
      throw new Error(t.executable(safeName))
    const path = join(app.getPath('temp'), `nexus-${Date.now()}-${safeName}`)
    writeFileSync(path, att.content)
    await markAsDownloaded(path)
    const err = await shell.openPath(path)
    if (err) throw new Error(err)
  },

  'mail:pickAttachments': async () => {
    const res = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] })
    if (res.canceled) return []
    for (const p of res.filePaths) pickedPaths.add(p)
    return res.filePaths.map((p) => ({
      filename: basename(p),
      path: p,
      size: statSync(p).size,
      contentType: mimeLookup(p)
    }))
  },

  'mail:getAttachmentsForForward': async (accountId, folder, uid) => {
    if (api.usesMailApi(accountId)) return api.getAttachmentsForForward(accountId, folder, uid)
    const parsed = await parsedFor(accountId, folder, uid)
    return parsed.attachments
      .filter((a) => a.contentDisposition !== 'inline')
      .map((a) => ({
        filename: a.filename || 'piece-jointe',
        contentType: a.contentType,
        contentBase64: a.content.toString('base64'),
        size: a.size
      }))
  }
}

// ───────────────────────────── Suivi des réponses (repli IMAP, services/mail/tracking.ts) ─────────────────────────────

/** En-têtes lus avec les résumés : fil de discussion et indicateurs d'envoi automatique (jamais le corps) */
const TRACK_HEADERS = ['references', 'list-unsubscribe', 'list-id', 'auto-submitted', 'precedence', 'x-autoreply', 'x-autorespond']

/** Messages d'un dossier reçus depuis `since` (les `max` plus récents), avec leurs indicateurs d'en-têtes */
export async function recentImapMessages(accountId: string, folder: string, since: number, max: number): Promise<RuleMessage[]> {
  return withMailbox(accountId, folder, async (client) => {
    const uids = ((await client.search({ since: new Date(since) }, { uid: true })) || []).sort((a, b) => b - a).slice(0, max)
    const out: RuleMessage[] = []
    if (!uids.length) return out
    for await (const m of client.fetch(uids.join(','), { ...SUMMARY_QUERY, headers: TRACK_HEADERS }, { uid: true })) {
      const head = m.headers?.toString('utf8') ?? ''
      const refs = idsIn(headerValue(head, 'references'))
      out.push({ ...toSummary(accountId, folder, m), references: refs.length ? refs : undefined, ...headerFlags(head) })
    }
    return out
  })
}

/**
 * Texte d'un message IMAP pour l'avis de l'IA (suivi des réponses) : source lue en BODY.PEEK (aucun drapeau modifié),
 * analysée hors du cache du lecteur ; au-delà de `maxBytes`, rien n'est téléchargé.
 */
export async function imapMessageText(accountId: string, folder: string, uid: number, maxBytes: number): Promise<{ from: MailAddress[]; subject: string; body: string; html: boolean } | null> {
  const msg = await withMailbox(accountId, folder, (client) => client.fetchOne(String(uid), { uid: true, size: true }, { uid: true }))
  if (!msg || (msg.size ?? 0) > maxBytes) return null
  const full = await withMailbox(accountId, folder, (client) => client.fetchOne(String(uid), { uid: true, source: true }, { uid: true }))
  if (!full || !full.source) return null
  const parsed = await simpleParser(full.source)
  const text = parsed.text?.trim() ?? ''
  return { from: parsedAddresses(parsed.from), subject: parsed.subject ?? '', body: text || (typeof parsed.html === 'string' ? parsed.html : ''), html: !text }
}

/** Lecture d'un fichier local en base64 (utilisé par d'autres modules) */
export function fileToBase64(path: string): string {
  return readFileSync(path).toString('base64')
}
