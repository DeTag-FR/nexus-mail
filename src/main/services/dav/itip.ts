import ICAL from 'ical.js'
import type { Attendee, MailAddress } from '@shared/types'
import { excludeOccurrence, registerTimezones } from './ical.ts'
import { t } from './i18n.ts'

/**
 * iTIP (RFC 5546) pour les invitations reçues par mail (iMIP, RFC 6047). Module pur (ical.js seulement) :
 * - lecture d'une invitation (METHOD, UID, SEQUENCE, RECURRENCE-ID, participants…) ;
 * - transformation d'un REQUEST en objet de calendrier (sans METHOD, RFC 4791 §4.1), fusionné avec la version
 *   déjà enregistrée (alarmes de l'utilisateur et propriétés X- conservées) ;
 * - réponse METHOD:REPLY (RFC 5546 §3.2.3) ; application d'un CANCEL (§3.2.5) et d'un REPLY reçu par l'organisateur.
 * Tout ce qui n'est pas explicitement modifié (VTIMEZONE, X-…, paramètres des participants) est recopié tel quel.
 */

type Comp = InstanceType<typeof ICAL.Component>
type Prop = InstanceType<typeof ICAL.Property>
type Time = InstanceType<typeof ICAL.Time>

export type PartStat = 'ACCEPTED' | 'TENTATIVE' | 'DECLINED'

const PRODID = '-//Nexus//Nexus Mail//FR'
/** Composants « planifiables » : un objet de calendrier n'en contient qu'un type, d'un seul UID (RFC 4791 §4.1) */
const SCHEDULING = new Set(['vevent', 'vtodo', 'vjournal', 'vfreebusy'])

/** Adresse d'un cal-address (`mailto:` retiré), en minuscules pour comparer */
export const addressOf = (v: unknown): string =>
  String(v ?? '')
    .trim()
    .replace(/^mailto:/i, '')
    .trim()
    .toLowerCase()

/** Lit un VCALENDAR (le premier s'il y en a plusieurs) et enregistre ses fuseaux */
export function parseCalendar(ics: string): Comp {
  let jcal: unknown
  try {
    jcal = ICAL.parse(ics)
  } catch {
    throw new Error(t.inviteUnreadable)
  }
  const first = Array.isArray(jcal) && Array.isArray(jcal[0]) ? jcal[0] : jcal
  const root = new ICAL.Component(first as unknown[])
  if (root.name !== 'vcalendar') throw new Error(t.inviteNoVcalendar)
  registerTimezones(root)
  return root
}

const clone = (c: Comp): Comp => new ICAL.Component(structuredClone(c.toJSON()))
const cloneProp = (p: Prop): Prop => new ICAL.Property(structuredClone(p.toJSON()))

function uidOf(root: Comp): string {
  const v = root.getFirstSubcomponent('vevent')
  const uid = v ? String(v.getFirstPropertyValue('uid') ?? '') : ''
  if (!uid) throw new Error(t.noEventUid)
  return uid
}

/** UID de l'événement d'un texte iCalendar */
export function inviteUid(ics: string): string {
  return uidOf(parseCalendar(ics))
}

const eventsOf = (root: Comp, uid: string): Comp[] =>
  root.getAllSubcomponents('vevent').filter((v) => String(v.getFirstPropertyValue('uid') ?? '') === uid)
const ridOf = (v: Comp): Time | null => (v.getFirstPropertyValue('recurrence-id') as Time | null) ?? null
const masterOf = (events: Comp[]): Comp | undefined => events.find((v) => !v.hasProperty('recurrence-id'))
const seqOf = (v: Comp): number => Number(v.getFirstPropertyValue('sequence') ?? 0) || 0

const ymd = (t: Time): string => `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`
const timeToIso = (t: Time): string => (t.isDate ? ymd(t) : t.toJSDate().toISOString())

/** Clé de comparaison d'une RECURRENCE-ID (instant, ou jour pour une date) ; '' pour le composant maître */
function timeKey(t: Time | null): string {
  if (!t) return ''
  return t.isDate ? `d:${ymd(t)}` : `t:${t.toJSDate().getTime()}`
}
const ridKey = (v: Comp): string => timeKey(ridOf(v))

/** Composant de même RECURRENCE-ID (maître pour maître) */
const counterpart = (events: Comp[], v: Comp): Comp | undefined => events.find((e) => ridKey(e) === ridKey(v))

function attendeeProp(v: Comp, email: string): Prop | undefined {
  const target = email.toLowerCase()
  return v.getAllProperties('attendee').find((p) => addressOf(p.getFirstValue()) === target)
}

function readAttendee(p: Prop): Attendee {
  const cn = p.getParameter('cn')
  const partstat = p.getParameter('partstat')
  const role = p.getParameter('role')
  return {
    email: String(p.getFirstValue() ?? '').replace(/^mailto:/i, '').trim(),
    name: typeof cn === 'string' && cn.trim() ? cn : undefined,
    status: typeof partstat === 'string' ? (partstat.toUpperCase() as Attendee['status']) : undefined,
    role: typeof role === 'string' ? role : undefined
  }
}

function organizerOf(events: Comp[]): MailAddress | undefined {
  for (const v of events) {
    const p = v.getFirstProperty('organizer')
    if (!p) continue
    const address = String(p.getFirstValue() ?? '').replace(/^mailto:/i, '').trim()
    const cn = p.getParameter('cn')
    if (address) return { address, name: typeof cn === 'string' && cn.trim() ? cn : undefined }
  }
  return undefined
}

/** Un CANCEL ou une mise à jour ne peut venir que de l'organisateur de l'événement enregistré */
function assertSameOrganizer(stored: Comp[], incoming: Comp[]): void {
  const a = organizerOf(stored)?.address.toLowerCase()
  const b = organizerOf(incoming)?.address.toLowerCase()
  if (a && b && a !== b)
    throw new Error(t.organizerMismatch)
}

// ───────────────────────────── Lecture ─────────────────────────────

const DAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

/** Récurrence en clair, dans la langue de l'interface (« Toutes les 2 semaines le lundi et le jeudi, 10 fois ») ; règle illisible : texte brut */
export function describeRrule(rrule: string): string {
  let r: InstanceType<typeof ICAL.Recur>
  try {
    r = ICAL.Recur.fromString(rrule.replace(/^RRULE:/i, ''))
  } catch {
    return rrule
  }
  const n = r.interval && r.interval > 1 ? r.interval : 1
  let text = t.every(String(r.freq ?? ''), n)
  const byday = (r.parts.BYDAY as string[] | undefined) ?? []
  const days = byday
    .map((d) => {
      const m = /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/i.exec(String(d))
      if (!m) return undefined
      const day = DAY_CODES.indexOf(m[2].toUpperCase())
      const rank = m[1] ? Number(m[1]) : undefined
      return t.dayRef(t.dayNames[day], day, rank !== undefined ? t.ordinal(rank) : '', rank)
    })
    .filter((x): x is string => !!x)
  const weekdays = byday.map((d) => String(d).toUpperCase()).sort().join(',') === 'FR,MO,TH,TU,WE'
  if (weekdays && r.freq === 'WEEKLY' && n === 1) text = t.weekdaysOnly
  else if (days.length) text = t.withDays(text, days)
  const monthdays = (r.parts.BYMONTHDAY as number[] | undefined) ?? []
  if (monthdays.length) text = t.withMonthDays(text, monthdays.map((d) => t.monthDay(Number(d))))
  const months = (r.parts.BYMONTH as number[] | undefined) ?? []
  if (months.length && r.freq === 'YEARLY') text = t.withMonths(text, months.map((m) => t.monthNames[Number(m) - 1] ?? String(m)))
  if (r.count) text = t.withCount(text, r.count)
  else if (r.until) {
    const d = r.until.isDate ? new Date(r.until.year, r.until.month - 1, r.until.day) : r.until.toJSDate()
    text = t.withUntil(text, d.getDate(), t.monthNames[d.getMonth()], d.getFullYear())
  }
  return text
}

/** Contenu d'une invitation, tel qu'affiché (sans ce qui dépend du compte ou des calendriers) */
export interface ParsedInvite {
  method: string
  uid: string
  sequence: number
  recurrenceId?: string
  summary: string
  description?: string
  location?: string
  /** '' si l'événement n'a pas de DTSTART (REPLY minimal) */
  start: string
  end: string
  allDay: boolean
  timezone?: string
  rrule?: string
  recurrenceText?: string
  status?: string
  organizer?: MailAddress
  attendees: Attendee[]
  /** REPLY : premier participant du message (celui qui répond) */
  replier?: Attendee
  comment?: string
}

export function readInvite(ics: string): ParsedInvite {
  const root = parseCalendar(ics)
  // Sans METHOD : simple fichier .ics joint, traité comme une publication (RFC 5546 §3.2.1)
  const method = String(root.getFirstPropertyValue('method') ?? '').trim().toUpperCase() || 'PUBLISH'
  const uid = uidOf(root)
  const events = eventsOf(root, uid)
  const main = masterOf(events) ?? events[0]
  let start = ''
  let end = ''
  let allDay = false
  if (main.hasProperty('dtstart')) {
    const ev = new ICAL.Event(main)
    const s = ev.startDate
    let e: Time | null = null
    try {
      e = ev.endDate
    } catch {
      e = null
    }
    if (!e) {
      e = s.clone()
      if (e.isDate) e.adjust(1, 0, 0, 0)
    }
    start = timeToIso(s)
    end = timeToIso(e)
    allDay = s.isDate
  }
  const rrule = main.getFirstPropertyValue('rrule') as InstanceType<typeof ICAL.Recur> | null
  const rid = ridOf(main)
  const tzid = main.getFirstProperty('dtstart')?.getParameter('tzid')
  const text = (name: string): string | undefined => {
    const v = main.getFirstPropertyValue(name)
    return typeof v === 'string' && v.trim() ? v : undefined
  }
  const attendees = main.getAllProperties('attendee').map(readAttendee)
  return {
    method,
    uid,
    sequence: seqOf(main),
    recurrenceId: rid ? timeToIso(rid) : undefined,
    summary: text('summary') ?? t.untitled,
    description: text('description'),
    location: text('location'),
    start,
    end,
    allDay,
    timezone: typeof tzid === 'string' ? tzid : undefined,
    rrule: rrule ? rrule.toString() : undefined,
    recurrenceText: rrule ? describeRrule(rrule.toString()) : undefined,
    status: text('status')?.toUpperCase(),
    organizer: organizerOf([main, ...events]),
    attendees,
    replier: method === 'REPLY' ? attendees[0] : undefined,
    comment: text('comment')
  }
}

/**
 * Votre entrée parmi les participants : une de vos adresses ; à défaut, l'unique participant qui figure parmi les
 * destinataires du message (invitation adressée à un alias).
 */
export function findSelf(attendees: Attendee[], own: string[], recipients: string[]): Attendee | undefined {
  const mine = new Set(own.map((a) => a.toLowerCase()))
  const direct = attendees.find((a) => mine.has(a.email.toLowerCase()))
  if (direct) return direct
  const rcpt = new Set(recipients.map((a) => a.toLowerCase()))
  const viaRecipient = attendees.filter((a) => rcpt.has(a.email.toLowerCase()))
  return viaRecipient.length === 1 ? viaRecipient[0] : undefined
}

/** État de l'événement enregistré par rapport à l'invitation */
export interface StoredState {
  partstat?: Attendee['status']
  replierStatus?: Attendee['status']
  /** Pour une invitation limitée à une occurrence : celle-ci existe encore (pas d'EXDATE, pas annulée) */
  occurrencePresent: boolean
  sequence: number
  /** La version enregistrée est plus récente que l'invitation */
  outdated: boolean
  organizer?: string
}

export function inspectStored(stored: string, inviteIcs: string, self?: string, replier?: string): StoredState {
  const inv = parseCalendar(inviteIcs)
  const uid = uidOf(inv)
  const invEvents = eventsOf(inv, uid)
  const main = masterOf(invEvents) ?? invEvents[0]
  const cur = parseCalendar(stored)
  const curEvents = eventsOf(cur, uid)
  const exact = counterpart(curEvents, main)
  const master = masterOf(curEvents)
  const target = exact ?? master ?? curEvents[0]
  const status = (email?: string): Attendee['status'] | undefined => {
    if (!email || !target) return undefined
    const p = attendeeProp(target, email)
    const s = p?.getParameter('partstat')
    return typeof s === 'string' ? (s.toUpperCase() as Attendee['status']) : p ? 'NEEDS-ACTION' : undefined
  }
  let occurrencePresent = !!exact
  const rid = ridOf(main)
  if (exact) occurrencePresent = String(exact.getFirstPropertyValue('status') ?? '').toUpperCase() !== 'CANCELLED'
  else if (rid && master) {
    const key = timeKey(rid)
    occurrencePresent = !master.getAllProperties('exdate').some((p) => p.getValues().some((v) => v instanceof ICAL.Time && timeKey(v) === key))
  }
  return {
    partstat: status(self),
    replierStatus: status(replier),
    occurrencePresent,
    sequence: target ? seqOf(target) : 0,
    outdated: !!exact && seqOf(exact) > seqOf(main),
    organizer: organizerOf(curEvents)?.address
  }
}

// ───────────────────────────── Écriture ─────────────────────────────

/** Fixe votre PARTSTAT (vous ajoute comme participant si l'invitation vous a atteint par une liste ou un alias) */
function setPartstat(v: Comp, email: string, partstat: string, name?: string): void {
  let p = attendeeProp(v, email)
  if (!p) {
    p = v.addPropertyWithValue('attendee', `mailto:${email}`)
    if (name) p.setParameter('cn', name)
    p.setParameter('role', 'REQ-PARTICIPANT')
  }
  p.setParameter('partstat', partstat)
}

/** Alarmes de l'utilisateur reprises de l'ancienne version si la nouvelle n'en a pas */
function carryAlarms(target: Comp, source: Comp | undefined): void {
  if (!source || target.getAllSubcomponents('valarm').length) return
  for (const a of source.getAllSubcomponents('valarm')) target.addSubcomponent(clone(a))
}

/** Propriétés X- de l'ancienne version absentes de la nouvelle (ajoutées par le serveur ou d'autres clients) */
function carryX(target: Comp, source: Comp | undefined): void {
  if (!source) return
  for (const p of source.getAllProperties()) {
    if (!p.name.startsWith('x-') || target.hasProperty(p.name)) continue
    target.addProperty(cloneProp(p))
  }
}

/** Copie de l'invitation sans METHOD ni composants étrangers à l'événement */
function storableCopy(inv: Comp, uid: string): Comp {
  const root = clone(inv)
  root.removeAllProperties('method')
  for (const c of root.getAllSubcomponents()) {
    if (SCHEDULING.has(c.name) && (c.name !== 'vevent' || String(c.getFirstPropertyValue('uid') ?? '') !== uid)) root.removeSubcomponent(c)
  }
  return root
}

export interface StoreOptions {
  /** Votre adresse de participant */
  self: string
  selfName?: string
  /** Absent : publication (PUBLISH), enregistrée telle quelle */
  partstat?: PartStat
  /** Objet déjà enregistré pour ce UID */
  existing?: string
}

/**
 * Objet de calendrier à enregistrer pour une invitation (REQUEST/PUBLISH) :
 * - nouvel événement : l'invitation sans METHOD, votre PARTSTAT fixé ;
 * - mise à jour d'une série (maître présent, SEQUENCE ≥) : la version de l'organisateur remplace l'ancienne
 *   (RFC 5546 §3.2.2), en gardant vos alarmes et les propriétés X- ;
 * - invitation à une occurrence : l'exception est ajoutée ou remplacée dans l'objet existant (VTIMEZONE complétés) ;
 * - invitation plus ancienne que la version enregistrée : seul votre PARTSTAT change (`outdated`).
 */
export function prepareStore(inviteIcs: string, opts: StoreOptions): { ics: string; outdated: boolean } {
  const inv = parseCalendar(inviteIcs)
  const uid = uidOf(inv)
  const invEvents = eventsOf(inv, uid)
  const mark = (v: Comp): void => {
    if (opts.partstat) setPartstat(v, opts.self, opts.partstat, opts.selfName)
  }

  if (!opts.existing) {
    const root = storableCopy(inv, uid)
    eventsOf(root, uid).forEach(mark)
    return { ics: root.toString(), outdated: false }
  }

  const cur = parseCalendar(opts.existing)
  const curEvents = eventsOf(cur, uid)
  if (!curEvents.length) throw new Error(t.uidMismatchInvite)
  assertSameOrganizer(curEvents, invEvents)
  const invMaster = masterOf(invEvents)
  const curMaster = masterOf(curEvents)

  if (invMaster) {
    if (curMaster && seqOf(curMaster) > seqOf(invMaster)) {
      curEvents.forEach(mark)
      return { ics: cur.toString(), outdated: true }
    }
    const root = storableCopy(inv, uid)
    for (const v of eventsOf(root, uid)) {
      const prev = counterpart(curEvents, v) ?? (ridKey(v) ? curMaster : undefined)
      carryAlarms(v, prev)
      carryX(v, counterpart(curEvents, v))
      mark(v)
    }
    for (const p of cur.getAllProperties()) if (p.name.startsWith('x-') && !root.hasProperty(p.name)) root.addProperty(cloneProp(p))
    return { ics: root.toString(), outdated: false }
  }

  // Invitation limitée à des occurrences : fusion dans l'objet enregistré
  let outdated = false
  for (const v of invEvents) {
    const prev = counterpart(curEvents, v)
    if (prev && seqOf(prev) > seqOf(v)) {
      mark(prev)
      outdated = true
      continue
    }
    const copy = clone(v)
    carryAlarms(copy, prev ?? curMaster)
    carryX(copy, prev)
    if (prev) cur.removeSubcomponent(prev)
    mark(copy)
    cur.addSubcomponent(copy)
  }
  const known = new Set(cur.getAllSubcomponents('vtimezone').map((z) => String(z.getFirstPropertyValue('tzid') ?? '')))
  for (const z of inv.getAllSubcomponents('vtimezone')) {
    const tzid = String(z.getFirstPropertyValue('tzid') ?? '')
    if (tzid && !known.has(tzid)) cur.addSubcomponent(clone(z))
  }
  return { ics: cur.toString(), outdated }
}

export interface ReplyOptions {
  self: string
  selfName?: string
  partstat: PartStat
  comment?: string
  now?: Date
  /**
   * Invitation à laquelle on répond, quand la réponse est construite à partir d'une autre version (copie
   * enregistrée plus récente) : si elle ne porte que sur des occurrences (RECURRENCE-ID), la réponse est limitée
   * à ces occurrences (RFC 5546 §3.2.3), et non étendue à toute la série.
   */
  scope?: string
}

/**
 * Message METHOD:REPLY (RFC 5546 §3.2.3) : UID, SEQUENCE, RECURRENCE-ID, DTSTAMP, ORGANIZER et votre seul ATTENDEE,
 * plus SUMMARY / DTSTART / DTEND (facultatifs, attendus par Outlook) et les VTIMEZONE qu'ils utilisent.
 * Réponse à la série entière si l'invitation contient le maître, sinon une réponse par occurrence.
 */
export function buildReply(sourceIcs: string, opts: ReplyOptions): string {
  const src = parseCalendar(sourceIcs)
  const uid = uidOf(src)
  const events = eventsOf(src, uid)
  const master = masterOf(events)
  let targets = master ? [master] : events
  const zones = src.getAllSubcomponents('vtimezone')
  if (opts.scope) {
    const scope = parseCalendar(opts.scope)
    const asked = eventsOf(scope, uid)
    if (asked.length && !masterOf(asked)) {
      // Occurrences de l'invitation : leur version enregistrée si elle existe, sinon celle de l'invitation
      targets = asked.map((c) => counterpart(events, c) ?? c)
      zones.push(...scope.getAllSubcomponents('vtimezone'))
    }
  }
  const out = new ICAL.Component('vcalendar')
  out.addPropertyWithValue('prodid', PRODID)
  out.addPropertyWithValue('version', '2.0')
  out.addPropertyWithValue('calscale', 'GREGORIAN')
  out.addPropertyWithValue('method', 'REPLY')
  const tzids = new Set<string>()
  const now = ICAL.Time.fromJSDate(opts.now ?? new Date(), true)
  const vevents = targets.map((t) => {
    const v = new ICAL.Component('vevent')
    for (const name of ['uid', 'recurrence-id', 'sequence', 'dtstart', 'dtend', 'duration', 'summary', 'organizer']) {
      for (const p of t.getAllProperties(name)) {
        v.addProperty(cloneProp(p))
        const tz = p.getParameter('tzid')
        if (typeof tz === 'string') tzids.add(tz)
      }
    }
    v.addPropertyWithValue('dtstamp', now)
    const own = attendeeProp(t, opts.self)
    let a: Prop
    if (own) {
      a = cloneProp(own)
      // RSVP concerne la demande ; SCHEDULE-STATUS est propre au serveur (RFC 6638 §7.3)
      a.removeParameter('rsvp')
      a.removeParameter('schedule-status')
      v.addProperty(a)
    } else {
      a = v.addPropertyWithValue('attendee', `mailto:${opts.self}`)
      if (opts.selfName) a.setParameter('cn', opts.selfName)
    }
    a.setParameter('partstat', opts.partstat)
    if (opts.comment?.trim()) v.addPropertyWithValue('comment', opts.comment.trim())
    return v
  })
  for (const z of zones) {
    const tzid = String(z.getFirstPropertyValue('tzid') ?? '')
    if (!tzids.delete(tzid)) continue // absent, ou déjà joint
    out.addSubcomponent(clone(z))
  }
  for (const v of vevents) out.addSubcomponent(v)
  return out.toString()
}

/**
 * REPLY reçu par l'organisateur : PARTSTAT (et DELEGATED-TO) du participant mis à jour dans l'objet enregistré.
 * Une réponse à la série s'applique aussi aux exceptions où le participant avait encore l'ancien statut.
 * Une réponse à une occurrence sans exception enregistrée est ignorée.
 */
export function applyReply(stored: string, replyIcs: string): { ics: string; changed: boolean } {
  const rep = parseCalendar(replyIcs)
  const uid = uidOf(rep)
  const cur = parseCalendar(stored)
  const curEvents = eventsOf(cur, uid)
  if (!curEvents.length) throw new Error(t.uidMismatchReply)
  let changed = false
  const update = (target: Comp, email: string, partstat: string, delegatedTo: unknown): string | undefined => {
    const p = attendeeProp(target, email)
    if (!p) return undefined
    const before = String(p.getParameter('partstat') ?? 'NEEDS-ACTION').toUpperCase()
    if (before !== partstat) {
      p.setParameter('partstat', partstat)
      changed = true
    }
    if (typeof delegatedTo === 'string' || Array.isArray(delegatedTo)) {
      p.setParameter('delegated-to', delegatedTo as string)
      changed = true
    }
    return before
  }
  for (const r of eventsOf(rep, uid)) {
    const target = counterpart(curEvents, r)
    if (!target) continue
    for (const a of r.getAllProperties('attendee')) {
      const ps = a.getParameter('partstat')
      if (typeof ps !== 'string') continue
      const email = addressOf(a.getFirstValue())
      const partstat = ps.toUpperCase()
      const before = update(target, email, partstat, a.getParameter('delegated-to'))
      if (before === undefined || ridKey(r)) continue
      for (const exc of curEvents) {
        if (exc === target || !exc.hasProperty('recurrence-id')) continue
        const p = attendeeProp(exc, email)
        if (p && String(p.getParameter('partstat') ?? 'NEEDS-ACTION').toUpperCase() === before) update(exc, email, partstat, undefined)
      }
    }
  }
  return { ics: cur.toString(), changed }
}

/** Message d'erreur d'un CANCEL plus ancien que la version enregistrée */
/** Message d'une annulation antérieure à la version enregistrée (lu à l'appel : la langue peut changer) */
export const staleCancel = (): string => t.staleCancel

/**
 * CANCEL (RFC 5546 §3.2.5) appliqué à l'objet enregistré. `null` = supprimer l'objet entier
 * (annulation de la série, ou de la dernière occurrence d'un objet sans maître).
 * Occurrence d'une série : EXDATE (même forme que DTSTART) et retrait de l'exception éventuelle.
 * Un CANCEL de SEQUENCE inférieure à celle du composant enregistré correspondant est périmé (RFC 5546 §2.1.5) :
 * ignoré ; s'il ne reste rien à appliquer, erreur (STALE_CANCEL). `force` (confirmé par l'utilisateur) passe outre :
 * les copies enregistrées par d'anciennes versions de Nexus ont parfois une SEQUENCE gonflée par des modifications locales.
 */
export function applyCancel(stored: string, cancelIcs: string, force = false): string | null {
  const can = parseCalendar(cancelIcs)
  const uid = uidOf(can)
  const canEvents = eventsOf(can, uid)
  const cur = parseCalendar(stored)
  const curEvents = eventsOf(cur, uid)
  if (!curEvents.length) throw new Error(t.uidMismatchCancel)
  assertSameOrganizer(curEvents, canEvents)
  const stale = (c: Comp): boolean => {
    if (force) return false
    const prev = counterpart(curEvents, c)
    return !!prev && seqOf(prev) > seqOf(c)
  }
  const canMaster = masterOf(canEvents)
  if (canMaster) {
    if (stale(canMaster)) throw new Error(staleCancel())
    return null
  }
  const current = canEvents.filter((c) => !stale(c))
  if (!current.length) throw new Error(staleCancel())
  if (masterOf(curEvents)) {
    let data = stored
    for (const c of current) data = excludeOccurrence(data, timeToIso(ridOf(c)!))
    return data
  }
  for (const c of current) {
    const prev = counterpart(eventsOf(cur, uid), c)
    if (prev) cur.removeSubcomponent(prev)
  }
  return eventsOf(cur, uid).length ? cur.toString() : null
}
