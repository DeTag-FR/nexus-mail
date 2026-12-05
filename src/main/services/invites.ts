import { randomUUID } from 'node:crypto'
import nodemailer from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import type { DAVCalendar } from 'tsdav'
import type { Handlers } from '@shared/ipc'
import type { Account, CalendarInfo, InviteInfo, InviteResponse, MailAddress } from '@shared/types'
import { getAccount, getSecrets, listAccounts } from '../store/accounts'
import { getSettings } from '../store/settings'
import { emit } from '../ipc'
import { getDav } from './dav/client'
import { applyCancel, applyReply, buildReply, findSelf, inspectStored, inviteUid, prepareStore, readInvite, type PartStat } from './dav/itip'
import { forgetCalendarObject, writableCalendars } from './calendar'
import { findSpecialFolder, parsedFor } from './mail/mail'
import * as api from './mail/apiMail'
import { getImap } from './mail/imapPool'
import { collectAddresses } from './contacts'
import { t } from './i18n-invites'
import { t as dm } from './dav/i18n'

/**
 * Invitations iCalendar reçues par mail (iMIP, RFC 6047) : lecture, réponse (iTIP REPLY, RFC 5546 §3.2.3),
 * annulation (CANCEL) et réponses reçues par l'organisateur (REPLY).
 *
 * Choix :
 * - Refus d'un événement entier : l'événement est retiré du calendrier s'il y était (comme Outlook) ; refus d'une
 *   seule occurrence : l'exception est conservée avec PARTSTAT=DECLINED (une EXDATE posée par un participant
 *   modifierait la série de l'organisateur).
 * - Planification côté serveur (CalDAV Scheduling, RFC 6638) : un serveur comme SabreDAV enverrait lui-même un REPLY
 *   quand un participant modifie son PARTSTAT ou supprime sa copie. Toutes les écritures faites ici portent donc
 *   `Schedule-Reply: F` (RFC 6638 §8.1 ; SabreDAV l'honore aussi sur PUT) et la réponse part par mail, une seule fois,
 *   seulement si l'utilisateur l'a demandé.
 * - Transport de la réponse : SMTP (comptes IMAP) = partie text/calendar; method=REPLY dans un multipart/alternative
 *   + pièce invite.ics (nodemailer `icalEvent`) ; API Mail = pièce jointe invite.ics en text/calendar (l'API des
 *   brouillons ne permet pas de partie alternative ni de paramètre `method`).
 */

interface Source {
  ics: string
  from: MailAddress[]
  recipients: string[]
  subject: string
  messageId?: string
  references: string[]
}

type CalEntry = { info: CalendarInfo; raw: DAVCalendar }

interface Found {
  cal: CalEntry
  url: string
  etag?: string
  data: string
}

// ───────────────────────────── Lecture du message ─────────────────────────────

function decode(buf: Buffer, charset = 'utf-8'): string {
  try {
    return new TextDecoder(charset).decode(buf)
  } catch {
    return buf.toString('utf8')
  }
}

const charsetOf = (contentType: string): string | undefined => /charset="?([\w.:-]+)"?/i.exec(contentType)?.[1]

function addresses(a?: AddressObject | AddressObject[]): MailAddress[] {
  const list = Array.isArray(a) ? a : a ? [a] : []
  return list.flatMap((o) =>
    o.value.flatMap((v) => (v.group ? v.group : [v])).filter((v) => v.address).map((v) => ({ name: v.name || undefined, address: v.address! }))
  )
}

/** Partie iCalendar d'un message analysé : text/calendar (alternative iMIP) d'abord, sinon pièce application/ics ou .ics */
function calendarPart(parsed: ParsedMail): string | undefined {
  const atts = parsed.attachments
  const cal =
    atts.find((a) => /^text\/calendar$/i.test(a.contentType)) ??
    atts.find((a) => /^application\/ics$/i.test(a.contentType) || /\.ics$/i.test(a.filename ?? ''))
  if (!cal) return undefined
  const header = cal.headers.get('content-type') as { params?: Record<string, string> } | string | undefined
  const charset = typeof header === 'object' ? header.params?.charset : typeof header === 'string' ? charsetOf(header) : undefined
  return decode(cal.content, charset)
}

function fromParsed(parsed: ParsedMail): Source | null {
  const ics = calendarPart(parsed)
  if (!ics) return null
  const refs = parsed.references
  return {
    ics,
    from: addresses(parsed.from),
    recipients: [...addresses(parsed.to), ...addresses(parsed.cc)].map((a) => a.address),
    subject: parsed.subject ?? '',
    messageId: parsed.messageId,
    references: Array.isArray(refs) ? refs : refs ? [refs] : []
  }
}

/** Invitations déjà extraites (la carte, puis la réponse, relisent le même message) */
const sources = new Map<string, Source | null>()

async function loadSource(accountId: string, folder: string, uid: number): Promise<Source | null> {
  const key = `${accountId}|${folder}|${uid}`
  if (sources.has(key)) return sources.get(key)!
  let src: Source | null = null
  if (api.usesMailApi(accountId)) {
    const s = await api.calendarSource(accountId, folder, uid)
    if (s.part) {
      src = { ics: decode(s.part.content, charsetOf(s.part.contentType)), from: s.from, recipients: s.recipients, subject: s.subject, messageId: s.messageId, references: s.references }
    } else if (s.eml) {
      const found = fromParsed(await simpleParser(s.eml))
      if (found) src = { ...found, from: s.from, recipients: s.recipients, messageId: s.messageId ?? found.messageId }
    }
  } else src = fromParsed(await parsedFor(accountId, folder, uid))
  sources.set(key, src)
  while (sources.size > 30) sources.delete(sources.keys().next().value!)
  return src
}

async function requireSource(accountId: string, folder: string, uid: number): Promise<Source> {
  const src = await loadSource(accountId, folder, uid)
  if (!src) throw new Error(t.noInvite)
  return src
}

/** Vos adresses : celle du compte d'abord, puis celles des autres comptes (et identifiants DAV en forme d'adresse) */
function ownAddresses(accountId: string): string[] {
  const out: string[] = []
  const push = (a?: string): void => {
    const v = a?.trim().toLowerCase()
    if (v && v.includes('@') && !out.includes(v)) out.push(v)
  }
  try {
    push(getAccount(accountId).mail?.email)
  } catch {
    /* compte supprimé entre-temps */
  }
  for (const a of listAccounts()) {
    push(a.mail?.email)
    push(a.dav?.username)
  }
  return out
}

// ───────────────────────────── Calendriers ─────────────────────────────

/** Filtre calendar-query sur l'UID (RFC 4791 §9.7.5, comparaison i;octet) */
const uidFilter = (uid: string): Record<string, unknown> => ({
  'comp-filter': {
    _attributes: { name: 'VCALENDAR' },
    'comp-filter': {
      _attributes: { name: 'VEVENT' },
      'prop-filter': { _attributes: { name: 'UID' }, 'text-match': { _attributes: { collation: 'i;octet' }, _text: uid } }
    }
  }
})

const davText = (v: unknown): string | undefined => {
  if (typeof v === 'string') return v
  if (v && typeof v === 'object') {
    const o = v as { _cdata?: unknown; _text?: unknown }
    if (typeof o._cdata === 'string') return o._cdata
    if (typeof o._text === 'string') return o._text
  }
  return undefined
}

const collectionBase = (url: string): string => (url.endsWith('/') ? url : url + '/')

/** Objet de même UID dans les calendriers modifiables (un REPORT calendar-query par calendrier, en parallèle) */
async function findByUid(uid: string, preferAccount?: string): Promise<Found | null> {
  const cals = await writableCalendars()
  const results = await Promise.all(
    cals.map(async (cal): Promise<Found | null> => {
      try {
        const dav = await getDav(cal.info.accountId, 'caldav')
        const res = await dav.calendarQuery({
          url: cal.raw.url,
          props: { 'd:getetag': {}, 'c:calendar-data': {} },
          filters: uidFilter(uid),
          depth: '1'
        })
        for (const r of res) {
          const props = (r.props ?? {}) as Record<string, unknown>
          const data = davText(props.calendarData)
          if (!r.href || !data) continue
          // Un serveur qui ignorerait le filtre renverrait tout : l'UID est vérifié
          try {
            if (inviteUid(data) !== uid) continue
          } catch {
            continue
          }
          return { cal, url: new URL(r.href, collectionBase(cal.raw.url)).href, etag: davText(props.getetag), data }
        }
      } catch (err) {
        console.warn(`[invitations] recherche dans ${cal.info.name} :`, (err as Error).message)
      }
      return null
    })
  )
  const found = results.filter((r): r is Found => !!r)
  return found.find((f) => f.cal.info.accountId === preferAccount) ?? found[0] ?? null
}

async function pickCalendar(accountId: string, wanted?: string): Promise<CalEntry | undefined> {
  const cals = await writableCalendars()
  if (wanted) {
    const c = cals.find((x) => x.info.id === wanted) ?? (await writableCalendars(true)).find((x) => x.info.id === wanted)
    if (!c) throw new Error(dm.calendarNotFound)
    return c
  }
  const def = getSettings().calendar.defaultCalendarId
  return cals.find((c) => c.info.id === def) ?? cals.find((c) => c.info.accountId === accountId) ?? cals[0]
}

/** Empêche le serveur d'envoyer lui-même une réponse à l'organisateur (RFC 6638 §8.1) */
const NO_SERVER_REPLY = { 'Schedule-Reply': 'F' }

function check(res: Response, action: () => string): void {
  if (res.ok) return
  if (res.status === 412) throw new Error(t.modifiedMeanwhile)
  if (res.status === 403) throw new Error(t.writeRefused)
  throw new Error(t.calendarRefused(action(), res.status))
}

async function writeObject(cal: CalEntry, ics: string, uid: string, existing?: Found, headers: Record<string, string> = NO_SERVER_REPLY): Promise<void> {
  const dav = await getDav(cal.info.accountId, 'caldav')
  if (existing) {
    const res = await dav.updateCalendarObject({ calendarObject: { url: existing.url, data: ics, etag: existing.etag }, headers })
    check(res, () => t.actionUpdate)
    forgetCalendarObject(existing.url)
    return
  }
  let filename = `${/^[\w.-]{1,120}$/.test(uid) ? uid : randomUUID()}.ics`
  let res = await dav.createCalendarObject({ calendar: cal.raw, filename, iCalString: ics, headers })
  if (res.status === 412) {
    // Nom déjà pris par un autre objet : nouveau nom
    filename = `${randomUUID()}.ics`
    res = await dav.createCalendarObject({ calendar: cal.raw, filename, iCalString: ics, headers })
  }
  check(res, () => t.actionAdd)
}

async function removeObject(found: Found): Promise<void> {
  const dav = await getDav(found.cal.info.accountId, 'caldav')
  const res = await dav.deleteCalendarObject({ calendarObject: { url: found.url, etag: found.etag }, headers: NO_SERVER_REPLY })
  if (res.status !== 404) check(res, () => t.actionDelete)
  forgetCalendarObject(found.url)
}

// ───────────────────────────── Réponse à l'organisateur ─────────────────────────────

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

async function sendSmtp(account: Account, to: MailAddress[], subject: string, text: string, html: string, ics: string, src: Source): Promise<void> {
  const mail = account.mail!
  const from = { name: mail.displayName ?? '', address: mail.email }
  const composer = new MailComposer({
    messageId: `<${randomUUID()}@${mail.email.split('@')[1] ?? 'nexus.local'}>`,
    from,
    to: to.map((a) => ({ name: a.name ?? '', address: a.address })),
    subject,
    text,
    html,
    inReplyTo: src.messageId,
    references: [...src.references, ...(src.messageId ? [src.messageId] : [])],
    // Partie text/calendar; method=REPLY (alternative) + pièce invite.ics : forme attendue par Outlook, Google et Apple
    icalEvent: { method: 'REPLY', filename: 'invite.ics', content: ics }
  })
  const raw = await composer.compile().build()
  const transport = nodemailer.createTransport({
    host: mail.smtp.host,
    port: mail.smtp.port,
    secure: mail.smtp.secure,
    requireTLS: !mail.smtp.secure,
    auth: { user: mail.username, pass: getSecrets(account.id).password ?? '' }
  })
  try {
    await transport.sendMail({ envelope: { from: from.address, to: to.map((a) => a.address) }, raw })
  } finally {
    transport.close()
  }
  // Copie dans « Envoyés » (non bloquante)
  void (async () => {
    const sent = await findSpecialFolder(account.id, 'sent')
    if (sent) await (await getImap(account.id)).append(sent, raw, ['\\Seen'])
    emit('mail:changed', { accountId: account.id })
  })().catch((err) => console.warn('[invitations] copie dans Envoyés :', (err as Error).message))
}

async function sendReply(accountId: string, src: Source, organizer: MailAddress, summary: string, ics: string, partstat: PartStat, who: string, comment?: string): Promise<void> {
  const account = getAccount(accountId)
  if (!account.mail) throw new Error(t.noMailConfig)
  const to = [organizer]
  const subject = `${t.subjectPrefix(partstat)} : ${summary}`
  const line = t.replyLine(who, partstat, summary)
  const note = comment?.trim()
  const text = note ? `${line}\n\n${note}` : line
  const html = `<p>${escapeHtml(line)}</p>${note ? `<p>${escapeHtml(note).replace(/\n/g, '<br>')}</p>` : ''}`
  if (api.usesMailApi(accountId)) {
    await api.send({
      accountId,
      to,
      cc: [],
      bcc: [],
      subject,
      html,
      text,
      attachments: [{ filename: 'invite.ics', contentType: 'text/calendar', contentBase64: Buffer.from(ics, 'utf8').toString('base64') }],
      inReplyTo: src.messageId,
      references: [...src.references, ...(src.messageId ? [src.messageId] : [])]
    })
  } else await sendSmtp(account, to, subject, text, html, ics, src)
  collectAddresses(to)
}

// ───────────────────────────── Synthèse pour l'interface ─────────────────────────────

async function buildInfo(accountId: string, src: Source): Promise<InviteInfo | null> {
  let p: ReturnType<typeof readInvite>
  try {
    p = readInvite(src.ics)
  } catch (err) {
    console.warn('[invitations] invitation illisible :', (err as Error).message)
    return null
  }
  const own = ownAddresses(accountId)
  const self = findSelf(p.attendees, own, src.recipients)
  const organizerIsSelf = !!p.organizer && own.includes(p.organizer.address.toLowerCase())
  const sender = src.from[0]?.address.toLowerCase()
  const expected = (p.method === 'REPLY' ? p.replier?.email : p.organizer?.address)?.toLowerCase()
  let existing: InviteInfo['existing']
  let outdated = false
  const found = await findByUid(p.uid, accountId).catch(() => null)
  if (found) {
    try {
      const st = inspectStored(found.data, src.ics, self?.email, p.replier?.email)
      existing = {
        calendarId: found.cal.info.id,
        url: found.url,
        partstat: st.partstat,
        replierStatus: st.replierStatus,
        occurrencePresent: st.occurrencePresent,
        sequence: st.sequence
      }
      outdated = st.outdated
    } catch (err) {
      console.warn('[invitations] événement enregistré illisible :', (err as Error).message)
    }
  }
  const def = await pickCalendar(accountId).catch(() => undefined)
  return {
    ...p,
    self,
    organizerIsSelf,
    senderMismatch: !!sender && !!expected && sender !== expected,
    existing,
    outdated,
    defaultCalendarId: def?.info.id
  }
}

async function infoOrThrow(accountId: string, src: Source): Promise<InviteInfo> {
  const info = await buildInfo(accountId, src)
  if (!info) throw new Error(t.unreadable)
  return info
}

/** Enregistre une invitation (REQUEST avec votre statut, ou PUBLISH telle quelle) */
async function store(accountId: string, src: Source, partstat: PartStat | undefined, calendarId: string | undefined, selfEmail: string, selfName?: string): Promise<{ found: Found | null; outdated: boolean }> {
  const p = readInvite(src.ics)
  const found = await findByUid(p.uid, accountId)
  const { ics, outdated } = prepareStore(src.ics, { self: selfEmail, selfName, partstat, existing: found?.data })
  if (found) await writeObject(found.cal, ics, p.uid, found)
  else {
    const cal = await pickCalendar(accountId, calendarId)
    if (!cal) throw new Error(t.noWritableCalendar)
    await writeObject(cal, ics, p.uid)
  }
  return { found, outdated }
}

// ───────────────────────────── Handlers ─────────────────────────────

export const inviteHandlers: Partial<Handlers> = {
  'mail:getInvite': async (accountId, folder, uid) => {
    const src = await loadSource(accountId, folder, uid)
    return src ? buildInfo(accountId, src) : null
  },

  'mail:respondInvite': async (accountId, folder, uid, response: InviteResponse, opts) => {
    const src = await requireSource(accountId, folder, uid)
    const p = readInvite(src.ics)
    if (p.method !== 'REQUEST') throw new Error(t.notReplyable)
    const account = getAccount(accountId)
    const own = ownAddresses(accountId)
    if (p.organizer && own.includes(p.organizer.address.toLowerCase())) throw new Error(t.youAreOrganizer)
    const self = findSelf(p.attendees, own, src.recipients)
    const selfEmail = self?.email ?? account.mail?.email ?? own[0]
    if (!selfEmail) throw new Error(t.noAttendeeAddress)
    const selfName = self?.name ?? account.mail?.displayName

    // Données sur lesquelles porte la réponse : l'invitation, ou la version enregistrée si elle est plus récente
    let replySource = src.ics
    if (response === 'DECLINED' && !p.recurrenceId) {
      const found = await findByUid(p.uid, accountId)
      if (found) {
        if (inspectStored(found.data, src.ics).outdated) replySource = found.data
        await removeObject(found)
      }
    } else if (response === 'DECLINED') {
      // Occurrence refusée : conservée avec PARTSTAT=DECLINED si l'événement est déjà dans un calendrier, sinon rien
      const found = await findByUid(p.uid, accountId)
      if (found) {
        const { ics, outdated } = prepareStore(src.ics, { self: selfEmail, selfName, partstat: response, existing: found.data })
        await writeObject(found.cal, ics, p.uid, found)
        if (outdated) replySource = found.data
      }
    } else {
      const { found, outdated } = await store(accountId, src, response, opts.calendarId, selfEmail, selfName)
      if (outdated && found) replySource = found.data
    }
    emit('calendar:changed', {})

    if (opts.sendReply && p.organizer) {
      // `scope` : une réponse à une occurrence reste limitée à ses RECURRENCE-ID même si elle part de la copie enregistrée
      const reply = buildReply(replySource, { self: selfEmail, selfName, partstat: response, comment: opts.comment, scope: src.ics })
      try {
        await sendReply(accountId, src, p.organizer, p.summary, reply, response, selfName || selfEmail, opts.comment)
      } catch (err) {
        throw new Error(t.replyNotSent((err as Error).message))
      }
    }
    return infoOrThrow(accountId, src)
  },

  'mail:applyInvite': async (accountId, folder, uid, opts) => {
    const src = await requireSource(accountId, folder, uid)
    const p = readInvite(src.ics)
    if (p.method === 'CANCEL') {
      const found = await findByUid(p.uid, accountId)
      if (found) {
        const next = applyCancel(found.data, src.ics, opts?.force === true)
        if (next === null) await removeObject(found)
        else await writeObject(found.cal, next, p.uid, found)
        emit('calendar:changed', {})
      }
    } else if (p.method === 'REPLY') {
      const found = await findByUid(p.uid, accountId)
      if (!found) throw new Error(t.eventNotInCalendars)
      const st = inspectStored(found.data, src.ics, undefined, p.replier?.email)
      if (!st.organizer || !ownAddresses(accountId).includes(st.organizer.toLowerCase()))
        throw new Error(t.notOrganizer)
      if (!st.replierStatus) throw new Error(t.attendeeNotInEvent)
      const { ics, changed } = applyReply(found.data, src.ics)
      // Copie de l'organisateur : PARTSTAT n'est pas un changement « significatif » (pas de nouvel envoi aux participants)
      if (changed) {
        await writeObject(found.cal, ics, p.uid, found, {})
        emit('calendar:changed', {})
      }
    } else if (p.method === 'PUBLISH') {
      const account = getAccount(accountId)
      await store(accountId, src, undefined, opts?.calendarId, account.mail?.email ?? ownAddresses(accountId)[0] ?? '')
      emit('calendar:changed', {})
    } else throw new Error(t.unsupportedMethod(p.method))
    return infoOrThrow(accountId, src)
  }
}
