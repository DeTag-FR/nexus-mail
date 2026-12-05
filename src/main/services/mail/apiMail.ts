import { app, dialog, shell } from 'electron'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  MailAddress,
  MailFolder,
  MailQuery,
  MailSearchQuery,
  MessageDetail,
  MessagePage,
  MessageSummary,
  OutgoingAttachment,
  OutgoingMessage,
  SpecialUse
} from '@shared/types'
import { getAccount, getSecrets } from '../../store/accounts'
import { emit } from '../../ipc'
import { InfomaniakError, ikRequest } from '../infomaniak/api'
import { Deadline, readBodyIdle } from '../http'
import { IK_MAIL_API } from '../infomaniak/endpoints'
import { DANGEROUS_EXT, buildAttachments, markAsDownloaded, safeFilename } from './mail'
import { intlLocale } from '@shared/i18n'
import { t, apiErrorText } from './i18n'

/**
 * Mail par l'API Mail d'Infomaniak (https://mail.infomaniak.com/api), authentifiée par le jeton du compte.
 * Référence des routes et statut de vérification : docs/infomaniak-pim-api.md (§1).
 *
 * Correspondance des identifiants (le contrat IPC `mail:*` ne change pas) :
 *  - `folder` (string) = identifiant de dossier de l'API (opaque, lu dans l'arbre des dossiers). Seule exception :
 *    la boîte de réception est exposée sous l'alias « INBOX » (valeur par défaut de l'interface), résolu ici par son rôle.
 *  - `uid` (number) = partie numérique de l'uid de l'API (`"<n>@<id dossier>"`). L'uid long se reconstruit
 *    avec le dossier : `${uid}@${folderId}`.
 *  - Pagination : `offset` (en messages, `thread=off`) ; `beforeUid` est ignoré car l'API trie par date, pas par uid.
 *
 * Écritures (seen/star/move/delete, brouillons, envoi, dossiers) : implémentées d'après le code des clients officiels,
 * JAMAIS exécutées contre un vrai compte à ce jour.
 */

// ───────────────────────────── Contexte et appels ─────────────────────────────

interface Ctx {
  accountId: string
  token: string
  uuid: string
  /** `https://mail.infomaniak.com/api/mail/{uuid}` */
  base: string
}

/** Vrai si le compte passe par l'API Mail (uuid de boîte + jeton) ; sinon repli IMAP/SMTP */
export function usesMailApi(accountId: string): boolean {
  try {
    return !!getAccount(accountId).infomaniak?.mailboxUuid && !!getSecrets(accountId).apiToken
  } catch {
    return false
  }
}

function ctx(accountId: string): Ctx {
  const uuid = getAccount(accountId).infomaniak?.mailboxUuid
  const token = getSecrets(accountId).apiToken
  if (!uuid || !token) throw new Error(t.notLinked)
  return { accountId, token, uuid, base: `${IK_MAIL_API}/mail/${encodeURIComponent(uuid)}` }
}

function translate(err: unknown): never {
  const text = err instanceof InfomaniakError ? apiErrorText(err.code) : undefined
  if (err instanceof InfomaniakError && text) throw new InfomaniakError(text, err.status, err.code)
  throw err
}

/** Appel JSON (enveloppe `{result,data}`) avec erreurs en français */
async function call<T>(c: Ctx, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, opts?: { timeoutMs?: number }): Promise<T> {
  try {
    return await ikRequest<T>(c.token, method, url, body, opts)
  } catch (e) {
    return translate(e)
  }
}

/** Appel à corps ou réponse binaire (pièces jointes) */
async function rawCall(
  c: Ctx,
  method: 'GET' | 'POST',
  url: string,
  opts: { headers?: Record<string, string>; body?: Buffer; timeoutMs?: number; deadline?: Deadline } = {}
): Promise<Response> {
  // Le jeton ne part que vers *.infomaniak.com en https, et jamais derrière une redirection
  const u = new URL(url)
  if (u.protocol !== 'https:' || u.username || u.password || !(u.hostname === 'infomaniak.com' || u.hostname.endsWith('.infomaniak.com')))
    throw new InfomaniakError(t.hostRefused, 0)
  // Avec `deadline` (téléchargements) : délai jusqu'aux en-têtes seulement, la lecture du corps a son propre délai d'inactivité
  const dl = opts.deadline
  dl?.arm(opts.timeoutMs ?? 120_000)
  const res = await fetch(u.href, {
    method,
    headers: { Authorization: `Bearer ${c.token}`, ...opts.headers },
    body: opts.body ? new Uint8Array(opts.body) : undefined,
    redirect: 'error',
    signal: dl ? dl.signal : AbortSignal.timeout(opts.timeoutMs ?? 120_000)
  }).catch((e: Error) => {
    throw new InfomaniakError(e.name === 'TimeoutError' || dl?.timedOut ? t.apiTimeout : t.apiUnreachable(e.message), 0)
  })
  // Le délai reste armé pendant la lecture d'un corps d'erreur (le finally de l'appelant le libère)
  if (res.ok) {
    dl?.clear()
    return res
  }
  let code: string | undefined
  let detail = res.statusText
  try {
    const j = (await res.json()) as { error?: { code?: string; description?: string } }
    code = j.error?.code
    detail = j.error?.description || detail
  } catch {
    /* corps non JSON */
  }
  if (res.status === 401) throw new InfomaniakError(code ? t.tokenInvalid : t.routeUnknown, 401, code)
  const known = apiErrorText(code)
  if (known) throw new InfomaniakError(known, res.status, code)
  throw new InfomaniakError(t.apiError(detail, res.status), res.status, code)
}

const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024

async function download(c: Ctx, url: string): Promise<Buffer> {
  const dl = new Deadline()
  try {
    const res = await rawCall(c, 'GET', url, { deadline: dl, timeoutMs: 60_000 })
    const tooBig = t.attachmentTooBig
    if (Number(res.headers.get('content-length') ?? 0) > MAX_ATTACHMENT_BYTES) throw new Error(tooBig)
    return await readBodyIdle(res, dl, 60_000, MAX_ATTACHMENT_BYTES, tooBig)
  } finally {
    dl.clear()
  }
}

// ───────────────────────────── Types bruts ─────────────────────────────

interface RawFolder {
  id: string
  name: string
  path: string
  role: string | null
  separator?: string
  is_fake?: boolean
  unread_count?: number
  total_count?: number
  children?: RawFolder[]
}

interface RawRecipient {
  email: string
  name?: string | null
}

interface RawAttachment {
  part_id: number
  mime_type?: string
  size?: number
  name?: string
  disposition?: string
  content_id?: string | null
}

interface RawMessage {
  uid: string
  msg_id?: string | null
  subject?: string | null
  from?: RawRecipient[]
  to?: RawRecipient[]
  cc?: RawRecipient[]
  bcc?: RawRecipient[]
  reply_to?: RawRecipient[]
  date?: string
  internal_date?: string
  seen?: boolean
  flagged?: boolean
  answered?: boolean
  has_attachments?: boolean
  size?: number
  references?: string | null
  in_reply_to?: string | null
  folder_id?: string
  is_duplicate?: boolean
  preview?: string | null
  is_draft?: boolean
  draft_resource?: string | null
}

interface RawDetail extends RawMessage {
  body?: { value?: string; type?: string }
  headers?: Record<string, string | string[]>
  attachments?: RawAttachment[]
}

interface RawThread extends RawMessage {
  messages?: RawMessage[]
}

interface RawPage {
  threads?: RawThread[]
  total_messages_count?: number
  resource_next?: string | null
}

// ───────────────────────────── Dossiers ─────────────────────────────

const ROLE_USE: Record<string, SpecialUse> = {
  INBOX: 'inbox',
  SENT: 'sent',
  DRAFT: 'drafts',
  TRASH: 'trash',
  SPAM: 'junk',
  ARCHIVE: 'archive'
}
/** Libellé d'un dossier spécial (calculé à l'appel : la langue est fixée après le chargement des modules) */
function roleLabel(role: string): string | undefined {
  const labels: Record<string, string> = {
    INBOX: t.folderInbox,
    SENT: t.folderSent,
    DRAFT: t.folderDrafts,
    TRASH: t.folderTrash,
    SPAM: t.folderSpam,
    ARCHIVE: t.folderArchive,
    SOCIALNETWORKS: t.folderSocial
  }
  return labels[role]
}
const SPECIAL_ORDER: SpecialUse[] = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash']

interface FolderCache {
  at: number
  tree: RawFolder[]
  flat: RawFolder[]
}
/** URL d'un dossier (identifiant opaque : toujours encodé) */
const folderUrl = (c: Ctx, fid: string): string => `${c.base}/folder/${encodeURIComponent(fid)}`
const folderCache = new Map<string, FolderCache>()

async function loadFolders(c: Ctx, force = false): Promise<FolderCache> {
  const hit = folderCache.get(c.uuid)
  if (hit && !force && Date.now() - hit.at < 5 * 60_000) return hit
  const tree = await call<RawFolder[]>(c, 'GET', `${c.base}/folder?with=ik-static`)
  const flat: RawFolder[] = []
  const walk = (list: RawFolder[]): void => {
    for (const f of list) {
      flat.push(f)
      walk(f.children ?? [])
    }
  }
  walk(tree)
  const entry = { at: Date.now(), tree, flat }
  folderCache.set(c.uuid, entry)
  return entry
}

async function folderByRole(c: Ctx, role: string): Promise<RawFolder | undefined> {
  const find = (e: FolderCache): RawFolder | undefined => e.flat.find((f) => f.role?.toUpperCase() === role && !f.is_fake)
  return find(await loadFolders(c)) ?? find(await loadFolders(c, true))
}

/** Identifiant de dossier de l'API à partir de la valeur de l'interface (alias « INBOX » inclus) */
async function folderId(c: Ctx, folder: string): Promise<string> {
  if (folder !== 'INBOX') return folder
  const inbox = await folderByRole(c, 'INBOX')
  if (!inbox) throw new Error(t.inboxNotFound)
  return inbox.id
}

function toFolder(f: RawFolder): MailFolder {
  const role = f.role?.toUpperCase() ?? undefined
  return {
    // La boîte de réception garde l'alias « INBOX » : c'est le dossier initial de l'interface
    path: role === 'INBOX' ? 'INBOX' : f.id,
    name: (role && roleLabel(role)) || f.name,
    delimiter: f.separator || '/',
    specialUse: role ? ROLE_USE[role] : undefined,
    unread: f.unread_count ?? 0,
    total: f.total_count ?? 0,
    children: sortFolders((f.children ?? []).filter((x) => !x.is_fake).map(toFolder))
  }
}

function sortFolders(list: MailFolder[]): MailFolder[] {
  const rank = (f: MailFolder): number => {
    const i = f.specialUse ? SPECIAL_ORDER.indexOf(f.specialUse) : -1
    return i === -1 ? 100 : i
  }
  return list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, intlLocale()))
}

export async function listFolders(accountId: string): Promise<MailFolder[]> {
  const c = ctx(accountId)
  const { tree } = await loadFolders(c, true)
  // Les dossiers « fictifs » (conteneur technique des messages reportés / programmés) ne sont pas affichés
  return sortFolders(tree.filter((f) => !f.is_fake).map(toFolder))
}

export async function createFolder(accountId: string, path: string): Promise<void> {
  const c = ctx(accountId)
  // L'interface compose « <chemin du parent><séparateur><nom> » où le chemin du parent est son identifiant (ou « INBOX »).
  // Un nom contenant lui-même le séparateur ne doit pas être découpé : on cherche le parent réel parmi les dossiers connus.
  const { flat } = await loadFolders(c)
  let parent: RawFolder | undefined
  let name = path
  for (const f of flat) {
    const p = f.role?.toUpperCase() === 'INBOX' ? 'INBOX' : f.id
    for (const sep of new Set([f.separator || '/', '/'])) {
      if (path.startsWith(p + sep) && (!parent || p.length > (parent.role?.toUpperCase() === 'INBOX' ? 5 : parent.id.length))) {
        parent = f
        name = path.slice(p.length + sep.length)
      }
    }
  }
  name = name.trim()
  if (!name) throw new Error(t.folderNameEmpty)
  if (/[\x00-\x1f]/.test(name)) throw new Error(t.folderNameInvalid)
  try {
    await call(c, 'POST', `${c.base}/folder`, parent ? { name, parent: parent.id } : { name })
  } catch (e) {
    // Corps du MCP refusé : on retente avec celui du client Android (chemin du parent)
    if (!parent || !(e instanceof InfomaniakError) || e.status !== 422) throw e
    await call(c, 'POST', `${c.base}/folder`, { name, path: parent.path })
  }
  folderCache.delete(c.uuid)
  emit('mail:changed', { accountId })
}

// ───────────────────────────── Conversion ─────────────────────────────

const addr = (list?: RawRecipient[] | null): MailAddress[] =>
  (list ?? []).filter((a) => a.email).map((a) => ({ name: a.name || undefined, address: a.email }))

/** « 2026-01-02T03:04:05+0100 » (sans deux-points dans le décalage) → timestamp */
function parseDate(s?: string): number {
  if (!s) return 0
  const t = new Date(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).getTime()
  return Number.isNaN(t) ? 0 : t
}

/** Partie numérique de l'uid long `"<n>@<dossier>"` */
function shortUid(uid: string): number {
  return Number.parseInt(uid.split('@')[0], 10)
}

const longUid = (uid: number, fid: string): string => `${uid}@${fid}`

function toSummary(accountId: string, folder: string, m: RawMessage): MessageSummary {
  return {
    accountId,
    folder,
    uid: shortUid(m.uid),
    messageId: m.msg_id || undefined,
    subject: m.subject || t.noSubject,
    from: addr(m.from),
    to: addr(m.to),
    cc: addr(m.cc),
    date: parseDate(m.date) || parseDate(m.internal_date),
    seen: !!m.seen,
    flagged: !!m.flagged,
    answered: !!m.answered,
    hasAttachments: !!m.has_attachments,
    size: m.size ?? 0,
    snippet: m.preview?.replace(/\s+/g, ' ').trim().slice(0, 160) || undefined,
    inReplyTo: m.in_reply_to || undefined,
    references: m.references ? m.references.split(/\s+/).filter(Boolean) : undefined
  }
}

/**
 * Messages d'un dossier (`fid` = identifiant résolu). Seuls comptent ceux dont l'uid est de la forme `<n>@<dossier>` :
 * un uid de conversation (hexadécimal) ne doit jamais devenir un numéro de message, d'où l'absence de repli sur le fil.
 */
function flatten(page: RawPage, fid: string): RawMessage[] {
  const out: RawMessage[] = []
  for (const t of page.threads ?? []) {
    for (const m of t.messages ?? []) {
      const parts = /^(\d+)@(.+)$/.exec(String(m.uid ?? ''))
      if (!parts || Number.isNaN(Number.parseInt(parts[1], 10))) continue
      if (parts[2] !== fid && m.folder_id !== fid) continue
      out.push(m)
    }
  }
  return out
}

// ───────────────────────────── Lecture ─────────────────────────────

/**
 * Mode conversations (`thread=on`) : `offset`/`limit` comptent des fils. Chaque fil est aplati en messages portant
 * `threadId` (uid du fil) et LEUR dossier réel (uid `<n>@<dossier>` : un fil contient aussi des messages d'Envoyés,
 * Corbeille…). Les copies `is_duplicate` sont ignorées. Le regroupement visuel est fait côté interface (modules/mail/threads.ts).
 */
async function listThreads({ accountId, folder, offset, limit }: MailQuery): Promise<MessagePage> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const inbox = await folderByRole(c, 'INBOX')
  const out: MessageSummary[] = []
  const overlap = Math.min(10, offset)
  const wanted = limit + overlap
  let next = offset - overlap
  let fetched = 0
  let more = true
  let total = 0
  while (fetched < wanted && more) {
    const n = Math.min(200, wanted - fetched)
    const page = await call<RawPage>(c, 'GET', `${folderUrl(c, fid)}/message?thread=on&limit=${n}&offset=${next}`)
    const threads = page.threads ?? []
    total = page.total_messages_count ?? total
    for (const t of threads) {
      for (const m of t.messages ?? []) {
        const parts = /^(\d+)@(.+)$/.exec(String(m.uid ?? ''))
        if (!parts || m.is_duplicate) continue
        const realFid = parts[2] || m.folder_id || fid
        const sum = toSummary(accountId, inbox && realFid === inbox.id ? 'INBOX' : realFid, m)
        sum.threadId = t.uid
        out.push(sum)
      }
    }
    next += threads.length
    fetched += threads.length
    more = !!page.resource_next && threads.length > 0
  }
  return { messages: out, total, nextOffset: more ? next : undefined }
}

export async function listMessages(query: MailQuery): Promise<MessagePage> {
  if (query.threading) return listThreads(query)
  const { accountId, folder, offset, limit } = query
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const out: RawMessage[] = []
  // Chevauchement avec la page précédente : si des messages ont disparu entre-temps, aucun n'est sauté
  // (l'interface dédoublonne par uid, cf. modules/mail/store.ts loadMore)
  const overlap = Math.min(20, offset)
  const wanted = limit + overlap
  let next = offset - overlap
  let more = true
  let total = 0
  // L'API plafonne `limit` à 200 : plusieurs appels si l'interface en demande davantage (rafraîchissement)
  while (out.length < wanted && more) {
    const n = Math.min(200, wanted - out.length)
    const page = await call<RawPage>(c, 'GET', `${folderUrl(c, fid)}/message?thread=off&limit=${n}&offset=${next}`)
    const msgs = flatten(page, fid)
    total = page.total_messages_count ?? total
    out.push(...msgs)
    next += (page.threads ?? []).length
    more = !!page.resource_next && msgs.length > 0
  }
  return { messages: out.map((m) => toSummary(accountId, folder, m)), total, nextOffset: more ? next : undefined }
}

export async function search({ accountId, folder, query, scope }: MailSearchQuery): Promise<MessageSummary[]> {
  const q = query.trim()
  if (!q) return []
  const c = ctx(accountId)
  const everywhere = scope !== 'folder'
  // `severywhere=1` cherche dans tous les dossiers ; l'URL doit tout de même nommer un dossier (la boîte de réception)
  const fid = await folderId(c, everywhere ? 'INBOX' : folder)
  const page = await call<RawPage>(c, 'GET', `${folderUrl(c, fid)}/message?thread=off&limit=200&offset=0&severywhere=${everywhere ? 1 : 0}&scontains=${encodeURIComponent(q)}`)
  if (!everywhere) return flatten(page, fid).map((m) => toSummary(accountId, folder, m))
  const inbox = await folderByRole(c, 'INBOX')
  const out: MessageSummary[] = []
  for (const t of page.threads ?? []) {
    for (const m of t.messages ?? []) {
      const parts = /^(\d+)@(.+)$/.exec(String(m.uid ?? ''))
      if (!parts) continue
      // Dossier réel du message ; la boîte de réception garde l'alias « INBOX » (comme `listFolders`)
      const realFid = parts[2] || m.folder_id || fid
      out.push(toSummary(accountId, inbox && realFid === inbox.id ? 'INBOX' : realFid, m))
    }
  }
  return out.sort((x, y) => y.date - x.date).slice(0, 200)
}

/** Détails récents (pour retrouver les pièces jointes par `index` sans tout retélécharger) */
const detailCache = new Map<string, RawDetail>()

async function fetchDetail(c: Ctx, fid: string, uid: number): Promise<RawDetail> {
  const d = await call<RawDetail>(c, 'GET', `${folderUrl(c, fid)}/message/${uid}?prefered_format=html&with=auto_uncrypt,thread_context`)
  const key = `${c.uuid}|${fid}|${uid}`
  detailCache.delete(key)
  detailCache.set(key, d)
  while (detailCache.size > 15) detailCache.delete(detailCache.keys().next().value!)
  return d
}

async function detailOf(c: Ctx, fid: string, uid: number): Promise<RawDetail> {
  return detailCache.get(`${c.uuid}|${fid}|${uid}`) ?? (await fetchDetail(c, fid, uid))
}

async function attachmentsOf(c: Ctx, fid: string, uid: number): Promise<RawAttachment[]> {
  return (await detailOf(c, fid, uid)).attachments ?? []
}

const attachmentUrl = (c: Ctx, fid: string, uid: number, a: RawAttachment): string => `${folderUrl(c, fid)}/message/${uid}/attachment/${Number(a.part_id)}`

const cidOf = (a: RawAttachment): string => (a.content_id ?? '').replace(/[<>]/g, '').trim()

/** Type MIME sûr pour un attribut / en-tête ; sinon type générique */
const safeMime = (m?: string | null): string => (m && /^[\w.+-]+\/[\w.+-]+$/.test(m) ? m : 'application/octet-stream')

const MAX_INLINE_BYTES = 8 * 1024 * 1024

/** Remplace `cid:…` par les images inline téléchargées (data:) ; renvoie aussi les index des pièces absorbées */
async function inlineCidImages(c: Ctx, fid: string, uid: number, html: string, atts: RawAttachment[]): Promise<{ html: string; embedded: Set<number> }> {
  const embedded = new Set<number>()
  const wanted = new Map<string, number>()
  for (const m of html.matchAll(/(["'(])cid:([^"')]+)/gi)) {
    const cid = m[2].trim()
    const idx = atts.findIndex((a) => a.disposition !== 'attachment' && cidOf(a) === cid)
    if (idx !== -1 && !wanted.has(cid)) wanted.set(cid, idx)
  }
  const data = new Map<string, string>()
  await Promise.all(
    [...wanted].slice(0, 30).map(async ([cid, idx]) => {
      const a = atts[idx]
      if ((a.size ?? 0) > MAX_INLINE_BYTES) return
      try {
        const buf = await download(c, attachmentUrl(c, fid, uid, a))
        data.set(cid, `data:${safeMime(a.mime_type)};base64,${buf.toString('base64')}`)
        embedded.add(idx)
      } catch {
        /* image inline introuvable : on laisse le cid: (l'interface n'affichera rien) */
      }
    })
  )
  const out = html.replace(/(["'(])cid:([^"')]+)/gi, (whole, prefix: string, cid: string) => {
    const url = data.get(cid.trim())
    return url ? `${prefix}${url}` : whole
  })
  return { html: out, embedded }
}

export async function getMessage(accountId: string, folder: string, uid: number): Promise<MessageDetail> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const d = await fetchDetail(c, fid, uid)
  const atts = d.attachments ?? []
  const isHtml = (d.body?.type ?? 'text/html').toLowerCase().includes('html')
  let html: string | undefined
  let text: string | undefined
  let embedded = new Set<number>()
  if (isHtml && d.body?.value) {
    const r = await inlineCidImages(c, fid, uid, d.body.value, atts)
    html = r.html
    embedded = r.embedded
  } else text = d.body?.value ?? ''
  const refs = (d.headers?.references ?? d.references ?? '') as string | string[]
  const refList = (Array.isArray(refs) ? refs.join(' ') : refs).split(/\s+/).filter(Boolean)
  return {
    ...toSummary(accountId, folder, d),
    bcc: addr(d.bcc),
    replyTo: addr(d.reply_to),
    inReplyTo: d.in_reply_to || undefined,
    references: refList,
    html,
    text,
    attachments: atts.map((a, index) => ({
      index,
      filename: a.name || `piece-jointe-${index + 1}`,
      contentType: safeMime(a.mime_type),
      size: a.size ?? 0,
      inline: embedded.has(index)
    })).filter((a) => !a.inline),
    hasRemoteContent: !!html && /(src|background)\s*=\s*["']?\s*https?:|url\(\s*["']?https?:/i.test(html)
  }
}

// ───────────────────────────── Actions ─────────────────────────────

/** L'API accepte au plus 1000 uids par appel */
async function inChunks(uids: string[], fn: (chunk: string[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < uids.length; i += 1000) await fn(uids.slice(i, i + 1000))
}

export async function setFlags(accountId: string, folder: string, uids: number[], flags: { seen?: boolean; flagged?: boolean }): Promise<void> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const longs = uids.map((u) => longUid(u, fid))
  if (flags.seen !== undefined) await inChunks(longs, (uids) => call(c, 'POST', `${c.base}/message/${flags.seen ? 'seen' : 'unseen'}`, { uids }))
  if (flags.flagged !== undefined) await inChunks(longs, (uids) => call(c, 'POST', `${c.base}/message/${flags.flagged ? 'star' : 'unstar'}`, { uids }))
  emit('mail:changed', { accountId, folder })
}

export async function move(accountId: string, folder: string, uids: number[], target: string): Promise<void> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const to = await folderId(c, target)
  await inChunks(
    uids.map((u) => longUid(u, fid)),
    (chunk) => call(c, 'POST', `${c.base}/message/move`, { uids: chunk, to, move_reactions: false })
  )
  emit('mail:changed', { accountId })
}

/** Corbeille, ou suppression définitive si le message y est déjà (même règle que le chemin IMAP) */
export async function remove(accountId: string, folder: string, uids: number[]): Promise<void> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const trash = await folderByRole(c, 'TRASH')
  const longs = uids.map((u) => longUid(u, fid))
  if (trash && trash.id !== fid) await inChunks(longs, (chunk) => call(c, 'POST', `${c.base}/message/move`, { uids: chunk, to: trash.id, move_reactions: false }))
  else await inChunks(longs, (chunk) => call(c, 'POST', `${c.base}/message/delete`, { uids: chunk, move_reactions: false }))
  emit('mail:changed', { accountId })
}

// ───────────────────────────── Envoi et brouillons ─────────────────────────────

interface Signature {
  id: number | string
  full_name?: string
  sender?: string
  is_default?: boolean
}
const signatureCache = new Map<string, Signature[]>()

/**
 * Identité d'envoi (id de signature) correspondant à l'adresse d'expédition.
 * Une adresse (alias) sans identité ne doit pas partir silencieusement de l'adresse par défaut : erreur claire.
 * Seule l'adresse de la boîte elle-même peut utiliser l'identité par défaut (`id: null`).
 */
async function resolveIdentity(c: Ctx, from: string, preferredId?: string): Promise<{ id: string | null; name: string }> {
  const account = getAccount(c.accountId)
  const ik = account.infomaniak
  const own = (account.mail?.email ?? '').toLowerCase() === from.toLowerCase()
  let list = signatureCache.get(c.accountId)
  // Identité choisie dans le compositeur mais absente du cache (signature créée depuis) : relire la liste
  if (list && preferredId && !list.some((s) => String(s.id) === preferredId)) list = undefined
  let known = !!list
  if (!list && ik?.mailHostingId && ik.mailboxName) {
    try {
      const r = await ikRequest<{ signatures?: Signature[] }>(c.token, 'GET', `/1/mail_hostings/${ik.mailHostingId}/mailboxes/${encodeURIComponent(ik.mailboxName)}/signatures`)
      list = r.signatures ?? []
      signatureCache.set(c.accountId, list)
      known = true
    } catch {
      list = []
    }
  }
  const matching = (list ?? []).filter((s) => s.sender?.toLowerCase() === from.toLowerCase())
  // Identité choisie explicitement (nom affiché + signature propres), si elle correspond bien à l'adresse
  const chosen = preferredId ? matching.find((s) => String(s.id) === preferredId) : undefined
  if (chosen) return { id: String(chosen.id), name: chosen.full_name?.trim() || from.split('@')[0] }
  const pick = matching.find((s) => s.is_default && s.full_name?.trim()) ?? matching.find((s) => s.full_name?.trim()) ?? matching[0]
  if (pick) return { id: String(pick.id), name: pick.full_name?.trim() || from.split('@')[0] }
  if (own) return { id: null, name: from.split('@')[0] }
  throw new Error(
    known
      ? t.identityUnknown(from)
      : t.identityUnverifiable(from)
  )
}

/**
 * Nom de fichier pour l'en-tête `x-ws-attachment-filename`. Le client Android envoie le nom NFKC nettoyé en UTF-8 brut
 * (`addUnsafeNonAscii`) : on fait pareil en passant les octets UTF-8 comme « chaîne binaire » (fetch les écrit tels quels).
 */
function headerFilename(name: string): string {
  const clean =
    name
      .normalize('NFKC')
      .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_')
      .trim() || 'piece-jointe'
  return Buffer.from(clean.length > 200 ? clean.slice(-200) : clean, 'utf8').toString('latin1')
}

/** Pièces déjà téléversées (contenu + nom + type → uuid) : une sauvegarde répétée du brouillon ne retéléverse rien */
const uploadedCache = new Map<string, string>()

interface Uploaded {
  uuids: string[]
  keys: string[]
}

async function uploadAttachments(c: Ctx, list: OutgoingAttachment[], fresh = false): Promise<Uploaded> {
  const files = buildAttachments(list)
  const out: Uploaded = { uuids: [], keys: [] }
  for (const f of files) {
    const mime = safeMime(f.contentType)
    const key = createHash('sha256').update(c.uuid).update('\0').update(f.filename).update('\0').update(mime).update('\0').update(f.content).digest('hex')
    out.keys.push(key)
    const cached = fresh ? undefined : uploadedCache.get(key)
    if (cached) {
      out.uuids.push(cached)
      continue
    }
    const res = await rawCall(c, 'POST', `${c.base}/draft/attachment`, {
      body: f.content,
      timeoutMs: 120_000 + Math.ceil(f.content.length / 102_400) * 1000,
      headers: {
        'Content-Type': mime,
        Accept: 'application/json',
        'x-ws-attachment-disposition': 'attachment',
        'x-ws-attachment-filename': headerFilename(f.filename),
        'x-ws-attachment-mime-type': mime
      }
    })
    let json: { result?: string; data?: { uuid?: string } }
    try {
      json = (await res.json()) as typeof json
    } catch {
      throw new Error(t.uploadUnreadable(f.filename))
    }
    if (json.result !== 'success' || !json.data?.uuid) throw new Error(t.uploadRefused(f.filename))
    uploadedCache.set(key, json.data.uuid)
    while (uploadedCache.size > 50) uploadedCache.delete(uploadedCache.keys().next().value!)
    out.uuids.push(json.data.uuid)
  }
  return out
}

const draftUuids = new Map<string, string>()

/**
 * Uuid du brouillon (dossier + uid de l'interface) : mémoire, sinon `draft_resource` du message.
 * Une erreur réseau remonte (ne pas créer un doublon par erreur) ; seul « introuvable » donne `undefined`.
 */
async function draftUuidFor(c: Ctx, draft: { folder: string; uid: number }): Promise<string | undefined> {
  const fid = await folderId(c, draft.folder)
  const key = `${c.uuid}|${fid}|${draft.uid}`
  const known = draftUuids.get(key)
  if (known) return known
  try {
    const d = await call<RawDetail>(c, 'GET', `${folderUrl(c, fid)}/message/${draft.uid}?prefered_format=html`)
    const uuid = d.draft_resource?.split('/').filter(Boolean).pop()
    if (uuid) draftUuids.set(key, uuid)
    return uuid
  } catch (e) {
    if (e instanceof InfomaniakError && (e.status === 404 || (e.code && /not_found|not_exists/.test(e.code)))) return undefined
    throw e
  }
}

/** Supprime un ancien brouillon dont on ne connaît pas l'uuid (évite un doublon ; échec sans conséquence) */
async function deleteOldDraft(c: Ctx, draft: { folder: string; uid: number }): Promise<void> {
  try {
    const fid = await folderId(c, draft.folder)
    await call(c, 'POST', `${c.base}/message/delete`, { uids: [longUid(draft.uid, fid)], move_reactions: false })
  } catch {
    /* le message est déjà parti ou enregistré : un reste de brouillon n'est pas bloquant */
  }
}

const rcpt = (list: MailAddress[]): { name: string; email: string }[] | null => (list.length ? list.map((a) => ({ name: a.name ?? '', email: a.address })) : null)

const bracket = (id: string): string => (id.startsWith('<') ? id : `<${id}>`)

interface DraftResult {
  uuid?: string
  uid?: string
}

/** Enregistrements / envois lents (pièces jointes) : délai large, la requête n'étant pas rejouable à l'aveugle */
const DRAFT_TIMEOUT = { timeoutMs: 120_000 }

/** Envois dont l'uuid de brouillon est connu (clé = contenu) : une nouvelle tentative réutilise le même message */
const pendingSends = new Map<string, string>()

interface Prepared {
  c: Ctx
  email: string
  existing: string | undefined
  uploaded: Uploaded
  build: (uuid: string | undefined, uid: string | null, action: 'save' | 'send') => Record<string, unknown>
  /** Clé de contenu pour la reprise d'envoi */
  contentKey: string
}

async function prepare(msg: OutgoingMessage, action: 'save' | 'send', freshUploads = false): Promise<Prepared> {
  const c = ctx(msg.accountId)
  const account = getAccount(msg.accountId)
  const email = msg.from?.address ?? account.mail?.email
  if (!email) throw new Error(t.noSenderAddress)
  if (action === 'send' && msg.to.length + msg.cc.length + msg.bcc.length === 0) throw new Error(t.e_draft__need_at_least_one_recipient_to_be_sent)
  const identity = await resolveIdentity(c, email, msg.identityId)
  const existing = msg.draft ? await draftUuidFor(c, msg.draft) : undefined
  const uploaded = await uploadAttachments(c, msg.attachments, freshUploads)
  const replyFid = msg.replyTo ? await folderId(c, msg.replyTo.folder) : undefined
  const contentKey = createHash('sha256')
    .update(JSON.stringify([msg.accountId, email, identity.id, msg.subject, msg.to, msg.cc, msg.bcc, msg.html, msg.inReplyTo ?? null, uploaded.keys]))
    .digest('hex')
  const build = (uuid: string | undefined, uid: string | null, act: 'save' | 'send'): Record<string, unknown> => ({
    uuid: uuid ?? null,
    subject: msg.subject,
    body: msg.html,
    quote: null,
    mime_type: 'text/html',
    from: { id: null, name: msg.from?.name || identity.name, email },
    identity_id: identity.id,
    to: rcpt(msg.to),
    cc: rcpt(msg.cc),
    bcc: rcpt(msg.bcc),
    references: (msg.references ?? []).map(bracket).join(' '),
    in_reply_to: msg.inReplyTo ? bracket(msg.inReplyTo) : null,
    in_reply_to_uid: msg.replyTo && replyFid ? longUid(msg.replyTo.uid, replyFid) : null,
    forwarded_uid: null,
    attachments: uploaded.uuids,
    ack_request: false,
    priority: 'normal',
    encrypted: false,
    encryption_password: '',
    st_uuid: null,
    uid,
    resource: uuid ? `/api/mail/${c.uuid}/draft/${encodeURIComponent(uuid)}` : null,
    event_poll_uuid: null,
    action: act,
    delay: 0
  })
  return { c, email, existing, uploaded, build, contentKey }
}

/** POST (création) ou PUT (mise à jour) du brouillon, action « save » */
async function persistDraft(p: Prepared, uuid: string | undefined, uid: string | null): Promise<DraftResult> {
  const body = p.build(uuid, uid, 'save')
  const res = await call<DraftResult>(p.c, uuid ? 'PUT' : 'POST', uuid ? `${p.c.base}/draft/${encodeURIComponent(uuid)}` : `${p.c.base}/draft`, body, DRAFT_TIMEOUT)
  return res ?? {}
}

/** Une pièce téléversée peut avoir expiré côté serveur : on retente une fois en les retéléversant */
async function withFreshUploads<T>(msg: OutgoingMessage, action: 'save' | 'send', run: (p: Prepared) => Promise<T>): Promise<T> {
  const first = await prepare(msg, action)
  try {
    return await run(first)
  } catch (e) {
    if (!(e instanceof InfomaniakError) || e.code !== 'attachment__not_valid' || first.uploaded.keys.length === 0) throw e
    for (const k of first.uploaded.keys) uploadedCache.delete(k)
    return run(await prepare(msg, action, true))
  }
}

function forgetUuid(uuid: string): void {
  for (const [k, v] of draftUuids) if (v === uuid) draftUuids.delete(k)
}

/**
 * Envoi : le serveur range lui-même le message dans « Envoyés » et supprime le brouillon (non vérifié) :
 * aucune copie n'est faite ici, pour ne pas la dupliquer.
 * Comme le MCP Infomaniak : le brouillon est d'abord enregistré (uuid mémorisé), puis envoyé par PUT `action:"send"`
 * sur cet uuid ; une nouvelle tentative réutilise donc le même message au lieu d'en créer un second.
 */
export async function send(msg: OutgoingMessage): Promise<void> {
  await withFreshUploads(msg, 'send', async (p) => {
    const { c } = p
    let uuid = pendingSends.get(p.contentKey)
    const reused = !!uuid
    let uid: string | null = null
    let created = false
    if (!uuid) {
      const saved = await persistDraft(p, p.existing, null)
      uuid = saved.uuid ?? p.existing
      uid = saved.uid ?? null
      if (!uuid) throw new Error(t.draftNotSaved)
      created = !p.existing
      pendingSends.set(p.contentKey, uuid)
      while (pendingSends.size > 20) pendingSends.delete(pendingSends.keys().next().value!)
    }
    try {
      await call(c, 'PUT', `${c.base}/draft/${encodeURIComponent(uuid)}`, p.build(uuid, uid, 'send'), DRAFT_TIMEOUT)
    } catch (e) {
      if (e instanceof InfomaniakError && e.status === 0) {
        // Délai dépassé / coupure : on ignore si le serveur a traité la demande ; l'uuid reste mémorisé pour la reprise
        throw new Error(t.sendMaybeDone)
      }
      pendingSends.delete(p.contentKey)
      if (reused && e instanceof InfomaniakError && (e.code === 'draft__not_found' || e.code === 'object_not_found' || e.code === 'draft__cannot_modify_scheduled_or_already_sent_message'))
        throw new Error(t.alreadySent)
      // Échec définitif : on retire le brouillon créé pour cet essai, sinon chaque nouvelle tentative en ajouterait un
      if (created && uid) await call(c, 'POST', `${c.base}/message/delete`, { uids: [uid], move_reactions: false }).catch(() => undefined)
      throw e
    }
    pendingSends.delete(p.contentKey)
    forgetUuid(uuid)
    for (const k of p.uploaded.keys) uploadedCache.delete(k)
    if (msg.draft && !p.existing) await deleteOldDraft(c, msg.draft)
  })
  emit('mail:changed', { accountId: msg.accountId })
}

export async function saveDraft(msg: OutgoingMessage): Promise<{ folder: string; uid: number } | null> {
  const { c, res, existing } = await withFreshUploads(msg, 'save', async (p) => ({ c: p.c, existing: p.existing, res: await persistDraft(p, p.existing, null) }))
  emit('mail:changed', { accountId: msg.accountId })
  const uuid = res.uuid ?? existing
  const at = res.uid?.indexOf('@') ?? -1
  const uid = res.uid ? shortUid(res.uid) : Number.NaN
  if (res.uid && at > 0 && !Number.isNaN(uid)) {
    const folder = res.uid.slice(at + 1)
    if (uuid) draftUuids.set(`${c.uuid}|${folder}|${uid}`, uuid)
    // Ancien brouillon de l'interface non retrouvé par uuid : il n'a pas été remplacé, on le supprime
    if (msg.draft && !existing && !(msg.draft.uid === uid && msg.draft.folder === folder)) await deleteOldDraft(c, msg.draft)
    return { folder, uid }
  }
  // Pas d'uid dans la réponse : le brouillon existant (mis à jour sur place) reste la référence — comme le MCP (`response.data?.uid || payload.uid`)
  if (msg.draft && existing) return msg.draft
  if (msg.draft) await deleteOldDraft(c, msg.draft)
  return null
}

// ───────────────────────────── Pièces jointes reçues ─────────────────────────────

async function pickAttachment(accountId: string, folder: string, uid: number, index: number): Promise<{ c: Ctx; fid: string; att: RawAttachment }> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const att = (await attachmentsOf(c, fid, uid))[index]
  if (!att) throw new Error(t.attachmentNotFound)
  return { c, fid, att }
}

export async function saveAttachment(accountId: string, folder: string, uid: number, index: number): Promise<string | null> {
  const { c, fid, att } = await pickAttachment(accountId, folder, uid, index)
  const res = await dialog.showSaveDialog({ defaultPath: join(app.getPath('downloads'), safeFilename(att.name, 'piece-jointe')) })
  if (res.canceled || !res.filePath) return null
  writeFileSync(res.filePath, await download(c, attachmentUrl(c, fid, uid, att)))
  await markAsDownloaded(res.filePath)
  return res.filePath
}

export async function openAttachment(accountId: string, folder: string, uid: number, index: number): Promise<void> {
  const { c, fid, att } = await pickAttachment(accountId, folder, uid, index)
  const safeName = safeFilename(att.name, `piece-jointe-${index}`)
  if (DANGEROUS_EXT.test(safeName))
    throw new Error(t.executable(safeName))
  const path = join(app.getPath('temp'), `nexus-${Date.now()}-${safeName}`)
  writeFileSync(path, await download(c, attachmentUrl(c, fid, uid, att)))
  await markAsDownloaded(path)
  const err = await shell.openPath(path)
  if (err) throw new Error(err)
}

export async function getAttachmentsForForward(accountId: string, folder: string, uid: number): Promise<OutgoingAttachment[]> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const out: OutgoingAttachment[] = []
  const d = await detailOf(c, fid, uid)
  const html = d.body?.value ?? ''
  for (const a of d.attachments ?? []) {
    // Seules les images réellement intégrées au corps (référencées par `cid:`) sont déjà dans le HTML ;
    // une pièce « inline » non référencée serait sinon perdue
    const cid = cidOf(a)
    if (a.disposition === 'inline' && cid && new RegExp(`cid:${cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w@.-])`, 'i').test(html)) continue
    const buf = await download(c, attachmentUrl(c, fid, uid, a))
    out.push({ filename: a.name || 'piece-jointe', contentType: safeMime(a.mime_type), contentBase64: buf.toString('base64'), size: buf.length })
  }
  return out
}

// ───────────────────────────── Nouveaux messages (sondage) ─────────────────────────────

export interface InboxPoll {
  /** Nouveau curseur à rappeler au prochain sondage */
  signature: string
  /** Quelque chose a changé dans la boîte de réception (arrivée, suppression, drapeaux) */
  changed: boolean
  /** Messages arrivés depuis le sondage précédent et non lus */
  fresh: MessageSummary[]
  /** Uid de tous les messages arrivés (lus compris) */
  added: number[]
}

/**
 * Sondage de la boîte de réception par `mobile/activities` (curseur « uidnext:modseq:uidvalidity »).
 * Sans curseur (premier passage ou UIDVALIDITY changé) : on mémorise seulement l'état courant.
 */
export async function pollInbox(accountId: string, previous?: string): Promise<InboxPoll> {
  const c = ctx(accountId)
  const inbox = await folderByRole(c, 'INBOX')
  if (!inbox) throw new Error(t.inboxNotFound)
  const root = `${folderUrl(c, inbox.id)}/mobile`
  if (!previous) {
    const seed = await call<{ signature: string }>(c, 'GET', `${root}/date-ordered-messages-uids?messages=1&direction=desc`)
    if (!seed?.signature) throw new Error(t.pollUnexpected)
    return { signature: seed.signature, changed: false, fresh: [], added: [] }
  }
  const act = await call<{ signature: string; deleted?: string[]; added?: (number | string)[]; updated?: unknown[] }>(c, 'GET', `${root}/activities?signature=${encodeURIComponent(previous)}`)
  if (!act?.signature) throw new Error(t.pollUnexpected)
  // UIDVALIDITY différent : les uids ne sont plus comparables, on repart de zéro sans notifier
  if (previous.split(':')[2] !== act.signature.split(':')[2]) return { signature: act.signature, changed: true, fresh: [], added: [] }
  const added = (act.added ?? []).map(Number).filter((n) => Number.isFinite(n))
  const fresh: MessageSummary[] = []
  // Plus de 50 arrivées d'un coup : on ne notifie que les plus récentes
  const recent = [...added].sort((a, b) => b - a).slice(0, 50)
  if (recent.length) {
    const r = await call<{ messages?: RawMessage[] }>(c, 'GET', `${root}/messages?uids=${recent.join(',')}`)
    for (const m of r.messages ?? []) if (!m.seen && !m.is_draft) fresh.push(toSummary(accountId, 'INBOX', m))
  }
  const changed = added.length + (act.deleted?.length ?? 0) + (act.updated?.length ?? 0) > 0 || act.signature !== previous
  return { signature: act.signature, changed, fresh, added }
}

export function forgetMailApiAccount(accountId: string): void {
  signatureCache.delete(accountId)
}

// ───────────────────────────── Invitations iMIP (services/invites.ts) ─────────────────────────────

/** Au-delà, la source .eml n'est pas téléchargée pour y chercher une invitation */
const MAX_INVITE_EML_BYTES = 5 * 1024 * 1024
const MAX_INVITE_PART_BYTES = 2 * 1024 * 1024

export interface CalendarSource {
  from: MailAddress[]
  /** Destinataires À et Cc (adresses) */
  recipients: string[]
  subject: string
  messageId?: string
  references: string[]
  /** Pièce iCalendar listée par l'API (text/calendar, application/ics ou .ics) */
  part?: { content: Buffer; contentType: string }
  /** Source .eml, si l'invitation n'est pas listée dans les pièces mais que les en-têtes l'annoncent (Exchange) */
  eml?: Buffer
}

/**
 * Invitation éventuelle d'un message de l'API Mail. Le détail est en cache (déjà lu par `getMessage`) : sans pièce
 * iCalendar ni en-tête indicateur, aucun appel réseau supplémentaire.
 */
export async function calendarSource(accountId: string, folder: string, uid: number): Promise<CalendarSource> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const d = await detailOf(c, fid, uid)
  const header = (k: string): string => {
    const v = d.headers?.[k]
    return Array.isArray(v) ? v.join(' ') : (v ?? '')
  }
  const refs = header('references') || d.references || ''
  const base: CalendarSource = {
    from: addr(d.from),
    recipients: [...addr(d.to), ...addr(d.cc)].map((a) => a.address),
    subject: d.subject || '',
    messageId: d.msg_id || undefined,
    references: refs.split(/\s+/).filter(Boolean)
  }
  const atts = d.attachments ?? []
  const isCal = (a: RawAttachment): boolean => /^(text\/calendar|application\/ics)\b/i.test(a.mime_type ?? '') || /\.ics$/i.test(a.name ?? '')
  const a = atts.find((x) => /^text\/calendar\b/i.test(x.mime_type ?? '')) ?? atts.find(isCal)
  if (a) {
    if ((a.size ?? 0) > MAX_INVITE_PART_BYTES) return base
    return { ...base, part: { content: await download(c, attachmentUrl(c, fid, uid, a)), contentType: a.mime_type ?? 'text/calendar' } }
  }
  const hinted = /text\/calendar|application\/ics/i.test(header('content-type')) || /calendarmessage/i.test(header('content-class'))
  if (!hinted || (d.size ?? 0) > MAX_INVITE_EML_BYTES) return base
  return { ...base, eml: await download(c, `${folderUrl(c, fid)}/message/${uid}/download`) }
}

// ───────────────────────────── Suivi des réponses (services/mail/tracking.ts) ─────────────────────────────

/** Valeur de dossier de l'interface (alias « INBOX » ou identifiant) d'un dossier spécial, depuis le cache des dossiers */
export async function specialFolder(accountId: string, role: 'INBOX' | 'SENT' | 'DRAFT' | 'SPAM' | 'TRASH'): Promise<string | undefined> {
  const f = await folderByRole(ctx(accountId), role)
  return f ? (role === 'INBOX' ? 'INBOX' : f.id) : undefined
}

/** Au-delà, la lecture des en-têtes s'arrête (bloc d'en-têtes anormalement long) */
const MAX_HEADER_BYTES = 64 * 1024

/**
 * Bloc d'en-têtes d'un message SANS son corps : la liste de l'API ne donne aucun en-tête et le serveur ignore `Range`
 * (vérifié le 2026-12-05). On lit donc le début du `.eml` et on coupe la connexion dès la ligne vide qui clôt les
 * en-têtes (quelques Ko lus, même pour un message de plusieurs Mo).
 */
export async function rawHeaders(accountId: string, folder: string, uid: number): Promise<string> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const dl = new Deadline()
  try {
    const res = await rawCall(c, 'GET', `${folderUrl(c, fid)}/message/${uid}/download`, { timeoutMs: 20_000, deadline: dl })
    if (!res.body) return ''
    const reader = res.body.getReader()
    let text = ''
    try {
      dl.arm(20_000)
      for (;;) {
        const { value, done } = await reader.read()
        if (done || !value) break
        text += Buffer.from(value).toString('latin1')
        const end = text.search(/\r?\n\r?\n/)
        if (end >= 0) return text.slice(0, end)
        if (text.length > MAX_HEADER_BYTES) break
      }
    } finally {
      await reader.cancel().catch(() => undefined)
    }
    return text.slice(0, MAX_HEADER_BYTES)
  } finally {
    dl.clear()
  }
}

/** Adresses d'envoi d'un compte : adresse de la boîte et expéditeurs de ses signatures (= alias), en cache */
export async function senderAddresses(accountId: string): Promise<string[]> {
  const c = ctx(accountId)
  const account = getAccount(accountId)
  const out = new Set<string>()
  if (account.mail?.email) out.add(account.mail.email.toLowerCase())
  let list = signatureCache.get(accountId)
  const ik = account.infomaniak
  if (!list && ik?.mailHostingId && ik.mailboxName) {
    const r = await ikRequest<{ signatures?: Signature[] }>(c.token, 'GET', `/1/mail_hostings/${ik.mailHostingId}/mailboxes/${encodeURIComponent(ik.mailboxName)}/signatures`)
    list = r.signatures ?? []
    signatureCache.set(accountId, list)
  }
  for (const s of list ?? []) if (s.sender) out.add(s.sender.toLowerCase())
  return [...out]
}

/**
 * Corps d'un message pour l'avis de l'IA (suivi des réponses) : le détail seul, sans les images intégrées ni le cache
 * du lecteur (contrairement à `getMessage`). Renvoie le HTML ou le texte tel que fourni par l'API.
 */
export async function messageBody(accountId: string, folder: string, uid: number): Promise<{ from: MailAddress[]; subject: string; body: string; html: boolean }> {
  const c = ctx(accountId)
  const fid = await folderId(c, folder)
  const d = await call<RawDetail>(c, 'GET', `${folderUrl(c, fid)}/message/${uid}?prefered_format=html`)
  return { from: addr(d.from), subject: d.subject || '', body: d.body?.value ?? '', html: !/plain/i.test(d.body?.type ?? '') }
}
