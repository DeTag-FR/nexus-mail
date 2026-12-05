import ICAL from 'ical.js'
import { randomUUID } from 'node:crypto'
import type { Attendee, CalendarEvent, EventInput } from '@shared/types'
import { t as tmsg } from './i18n.ts'
import { buildVTimezone, isIanaZone, offsetMinutes, systemTimezone, zoneFor } from './vtimezone.ts'

type Comp = InstanceType<typeof ICAL.Component>
type Time = InstanceType<typeof ICAL.Time>
type Zone = InstanceType<typeof ICAL.Timezone>

/**
 * Conversion iCalendar ⇄ CalendarEvent avec ical.js.
 * - Les séries récurrentes sont développées côté client (indépendant du support serveur de <expand>).
 * - Les créations sont écrites dans le fuseau du système (TZID + VTIMEZONE généré, cf. vtimezone.ts) :
 *   une réunion hebdomadaire à 9 h reste à 9 h après le changement d'heure. Repli en UTC si le fuseau
 *   système est inconnu. Une modification conserve le fuseau déjà présent (RFC 5545 §3.3.10).
 * - Pour un événement « journée entière », `end` est exclusif (convention iCalendar).
 */

/** Occurrences renvoyées au plus par série et par plage */
const MAX_OCCURRENCES = 5000
/** Itérations au plus par série (séries anciennes sans fin : ~7 µs par itération) */
const MAX_ITERATIONS = 50_000
const DAY = 86_400_000

function timeToIso(t: Time): string {
  if (t.isDate) return `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`
  return t.toJSDate().toISOString()
}

function isoToTime(iso: string, allDay: boolean): Time {
  if (allDay) return ICAL.Time.fromDateString(iso.slice(0, 10))
  return ICAL.Time.fromJSDate(new Date(iso), true)
}

const isDateOnly = (iso: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(iso)

/** Instant (ms). Les dates et heures flottantes sont lues en heure locale (RFC 5545 §3.3.4 et §3.3.5). */
function toMs(t: Time): number {
  return t.toJSDate().getTime()
}

const isFloating = (t: Time): boolean => !t.zone || t.zone === ICAL.Timezone.localTimezone || t.zone.tzid === 'floating'
const isUtc = (t: Time): boolean => t.zone === ICAL.Timezone.utcTimezone || t.zone?.tzid === 'UTC'

/** Fuseau défini par un VTIMEZONE (ni UTC, ni flottant), sinon null */
function realZone(t: Time): Zone | null {
  if (t.isDate || isFloating(t) || isUtc(t) || !t.zone.component) return null
  return t.zone
}

/**
 * Heure « murale » : les composantes date/heure exprimées dans un fuseau, codées en ms comme si
 * c'était de l'UTC. Permet de décaler une série en heure locale, sans erreur au changement d'heure.
 * 'floating' = heure flottante (RFC 5545 §3.3.5, lue dans le fuseau du système) : séries flottantes ou en
 * journées entières, réécrites sans fuseau pour ne pas dériver au changement d'heure.
 */
type WallZone = Zone | 'utc' | 'floating'

function wallZoneOf(t: Time): WallZone {
  return realZone(t) ?? (isUtc(t) ? 'utc' : 'floating')
}

function wallOf(t: Time, z: WallZone): number {
  if (t.isDate || isFloating(t)) return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second)
  if (z === 'floating') {
    const d = t.toJSDate()
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds())
  }
  if (z !== 'utc') {
    const w = zoneWall(t.toUnixTime() * 1000, z)
    if (w !== undefined) return w
  }
  const c = t.convertToZone(z === 'utc' ? ICAL.Timezone.utcTimezone : z)
  return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second)
}

function floatingAt(w: number, z?: Zone): Time {
  const d = new Date(w)
  return ICAL.Time.fromData(
    { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(), isDate: false },
    z
  )
}

/**
 * Heure murale de l'instant `ms` dans `z`. convertToZone d'ical.js se trompe dans les heures qui
 * précèdent un changement d'heure : on essaie les décalages du fuseau autour de l'instant et on ne
 * garde que les heures murales qui, relues par ical.js (sens utilisé à la lecture), redonnent exactement
 * l'instant. Au passage à l'heure d'été, l'heure inexistante (02:30 à New York) est aussi relue comme
 * l'instant voulu : pour un TZID IANA, Intl départage ; sinon la plus petite heure murale (celle d'avant
 * le changement) l'emporte.
 */
function zoneWall(ms: number, z: Zone): number | undefined {
  const offsets = new Set<number>()
  for (const probe of [ms, ms - DAY, ms + DAY]) offsets.add(z.utcOffset(floatingAt(probe)))
  for (const off of [...offsets]) offsets.add(z.utcOffset(floatingAt(ms + off * 1000)))
  const valid = [...offsets].map((off) => ms + off * 1000).filter((w) => floatingAt(w, z).toUnixTime() * 1000 === ms)
  if (!valid.length) return undefined
  if (isIanaZone(z.tzid)) {
    try {
      const w = ms + offsetMinutes(z.tzid, ms) * 60_000
      if (valid.includes(w)) return w
    } catch {
      /* fuseau inconnu d'Intl : règle générale */
    }
  }
  return Math.min(...valid)
}

/** L'heure écrite est-elle relue au même instant (faux pour une heure répétée au passage à l'heure d'hiver) ? */
const readsBack = (t: Time, iso: string): boolean => t.toUnixTime() === Math.floor(Date.parse(iso) / 1000)

/** Inverse de wallOf : date seule, heure dans le fuseau `z`, en UTC, ou flottante (sans fuseau) */
function fromWall(w: number, z: WallZone, allDay: boolean): Time {
  const d = new Date(w)
  const ymd = { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
  if (allDay) return ICAL.Time.fromData({ ...ymd, isDate: true })
  const hms = { hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds() }
  if (z === 'floating') return ICAL.Time.fromData({ ...ymd, ...hms, isDate: false })
  return ICAL.Time.fromData({ ...ymd, ...hms, isDate: false }, z === 'utc' ? ICAL.Timezone.utcTimezone : z)
}

/** Heure saisie (ISO UTC ou YYYY-MM-DD) exprimée dans le fuseau `z` */
function place(iso: string, allDay: boolean, z: WallZone): Time {
  return fromWall(wallOf(isoToTime(iso, allDay), z), z, allDay)
}

/** Écrit une propriété date/heure avec son paramètre TZID éventuel (VALUE=DATE est ajouté par ical.js) */
function makeTimeProp(name: string, t: Time): InstanceType<typeof ICAL.Property> {
  const p = new ICAL.Property(name)
  const z = realZone(t)
  if (z) p.setParameter('tzid', z.tzid)
  p.setValue(t)
  return p
}

function setTime(comp: Comp, name: string, t: Time): void {
  comp.removeAllProperties(name)
  comp.addProperty(makeTimeProp(name, t))
}

/** Exportée pour dav/itip.ts (invitations iMIP) */
export function registerTimezones(root: Comp): void {
  for (const vtz of root.getAllSubcomponents('vtimezone')) {
    try {
      ICAL.TimezoneService.register(vtz)
    } catch {
      /* fuseau invalide : ignoré, l'heure sera considérée locale */
    }
  }
  // TZID IANA sans VTIMEZONE (certains serveurs l'omettent) : définition générée à partir d'Intl
  const years = new Map<string, number>()
  for (const comp of root.getAllSubcomponents()) {
    for (const prop of comp.getAllProperties()) {
      const tzid = prop.getParameter('tzid')
      if (typeof tzid !== 'string' || ICAL.TimezoneService.has(tzid)) continue
      // Valeur brute (jCal) : getFirstValue décoderait l'heure avant que le fuseau soit enregistré
      const raw = (prop as unknown as { jCal: unknown[] }).jCal[3]
      const y = Number(String(raw ?? '').slice(0, 4)) || new Date().getUTCFullYear()
      years.set(tzid, Math.min(years.get(tzid) ?? y, y))
    }
  }
  for (const [tzid, year] of years) {
    if (!isIanaZone(tzid)) continue
    try {
      ICAL.TimezoneService.register(buildVTimezone(tzid, year - 1, Math.max(year, new Date().getUTCFullYear()) + 30))
    } catch {
      /* fuseau inconnu d'Intl : l'heure sera considérée locale */
    }
  }
}

/**
 * Minutes avant le début d'une alarme relative au début, sinon undefined
 * (déclencheur absolu, RELATED=END, ACTION:NONE d'Apple) : ces alarmes ne sont pas affichées mais conservées.
 */
function alarmMinutes(alarm: Comp): number | undefined {
  if (String(alarm.getFirstPropertyValue('action') ?? '').toUpperCase() === 'NONE') return undefined
  const prop = alarm.getFirstProperty('trigger')
  const trig = prop?.getFirstValue()
  if (!prop || !(trig instanceof ICAL.Duration)) return undefined
  if (String(prop.getParameter('related') ?? '').toUpperCase() === 'END') return undefined
  return Math.round(-trig.toSeconds() / 60) || 0
}

function readAlarms(vevent: Comp): number[] {
  const out: number[] = []
  for (const alarm of vevent.getAllSubcomponents('valarm')) {
    const m = alarmMinutes(alarm)
    if (m !== undefined) out.push(m)
  }
  return out
}

function readAttendees(vevent: Comp): Attendee[] {
  return vevent.getAllProperties('attendee').map((p) => {
    const value = String(p.getFirstValue() ?? '').replace(/^mailto:/i, '')
    const cn = p.getParameter('cn')
    const partstat = p.getParameter('partstat')
    return {
      email: value,
      name: typeof cn === 'string' ? cn : undefined,
      status: typeof partstat === 'string' ? (partstat.toUpperCase() as Attendee['status']) : undefined,
      role: (p.getParameter('role') as string) || undefined
    }
  })
}

interface Ctx {
  url: string
  etag?: string
  calendarId: string
  accountId: string
}

function baseEvent(vevent: Comp, ctx: Ctx, start: Time, end: Time, master: Comp): Omit<CalendarEvent, 'id'> {
  const rrule = master.getFirstPropertyValue('rrule')
  const organizer = vevent.getFirstPropertyValue('organizer')
  return {
    url: ctx.url,
    etag: ctx.etag,
    calendarId: ctx.calendarId,
    accountId: ctx.accountId,
    uid: String(vevent.getFirstPropertyValue('uid') ?? ''),
    summary: String(vevent.getFirstPropertyValue('summary') ?? tmsg.untitled),
    description: (vevent.getFirstPropertyValue('description') as string) || undefined,
    location: (vevent.getFirstPropertyValue('location') as string) || undefined,
    start: timeToIso(start),
    end: timeToIso(end),
    allDay: start.isDate,
    rrule: rrule ? rrule.toString() : undefined,
    isRecurring: !!rrule,
    organizer: organizer ? String(organizer).replace(/^mailto:/i, '') : undefined,
    attendees: readAttendees(vevent),
    alarms: readAlarms(vevent),
    status: ((vevent.getFirstPropertyValue('status') as string) || undefined) as CalendarEvent['status'],
    categories: readCategories(vevent)
  }
}

/** CATEGORIES : une ou plusieurs propriétés, chacune avec une liste de valeurs séparées par des virgules */
function readCategories(vevent: Comp): string[] {
  const out: string[] = []
  for (const p of vevent.getAllProperties('categories')) {
    for (const v of p.getValues()) {
      const name = String(v ?? '').trim()
      if (name && !out.some((x) => x.toLowerCase() === name.toLowerCase())) out.push(name)
    }
  }
  return out
}

/** Remplace les catégories ; inchangées (même liste, même ordre), la propriété d'origine est laissée telle quelle */
function setCategories(vevent: Comp, categories: string[] | undefined): void {
  if (categories === undefined) return
  const next = categories.map((c) => c.trim()).filter(Boolean)
  const cur = readCategories(vevent)
  if (cur.length === next.length && cur.every((c, i) => c === next[i])) return
  vevent.removeAllProperties('categories')
  if (next.length === 0) return
  const prop = new ICAL.Property('categories', vevent)
  prop.setValues(next)
  vevent.addProperty(prop)
}

function endOf(ev: InstanceType<typeof ICAL.Event>): Time {
  if (ev.endDate) return ev.endDate
  const end = ev.startDate.clone()
  if (end.isDate) end.adjust(1, 0, 0, 0)
  return end
}

const ridOf = (v: Comp): Time | null => (v.getFirstPropertyValue('recurrence-id') as Time | null) ?? null

/** La RECURRENCE-ID `t` désigne-t-elle l'occurrence `iso` (format de CalendarEvent.recurrenceId) ? */
function sameOccurrence(t: Time | null, iso: string): boolean {
  if (!t) return false
  if (t.isDate || isDateOnly(iso)) return timeToIso(t) === iso.slice(0, 10)
  return toMs(t) === new Date(iso).getTime()
}

/** Développe un objet iCalendar en occurrences comprises dans [from, to[ */
export function expandEvents(data: string, ctx: Ctx, from: Date, to: Date): CalendarEvent[] {
  const root = new ICAL.Component(ICAL.parse(data))
  registerTimezones(root)
  const vevents = root.getAllSubcomponents('vevent')
  const masters = vevents.filter((v) => !v.hasProperty('recurrence-id'))
  const exceptions = vevents.filter((v) => v.hasProperty('recurrence-id'))
  const out: CalendarEvent[] = []
  const fromMs = from.getTime()
  const toMsExcl = to.getTime()
  // RFC 4791 §9.9 : un événement de durée nulle chevauche la plage si son début y est compris
  const overlaps = (s: Time, e: Time): boolean => {
    const a = toMs(s)
    const b = toMs(e)
    return a < toMsExcl && (b > fromMs || (b <= a && a >= fromMs))
  }

  // Exceptions orphelines (invitation à certaines occurrences seulement) : chacune est une occurrence
  if (!masters.length) {
    for (const exc of exceptions) {
      const ev = new ICAL.Event(exc)
      const end = endOf(ev)
      if (!overlaps(ev.startDate, end)) continue
      const rid = timeToIso(ev.recurrenceId)
      out.push({ ...baseEvent(exc, ctx, ev.startDate, end, exc), id: `${ctx.url}#${rid}`, recurrenceId: rid, isException: true })
    }
    return out
  }

  for (const master of masters) {
    const ev = new ICAL.Event(master)
    for (const ex of exceptions) if (ex.getFirstPropertyValue('uid') === ev.uid) ev.relateException(ex)

    if (!ev.isRecurring()) {
      const end = endOf(ev)
      if (overlaps(ev.startDate, end)) out.push({ ...baseEvent(master, ctx, ev.startDate, end, master), id: ctx.url })
      continue
    }

    // Une exception peut être déplacée dans la plage depuis une date d'origine postérieure
    let lastRid = -Infinity
    for (const exc of Object.values(ev.exceptions)) lastRid = Math.max(lastRid, toMs(exc.recurrenceId))

    const it = ev.iterator()
    let emitted = 0
    for (let i = 0, next = it.next(); next && i < MAX_ITERATIONS && emitted < MAX_OCCURRENCES; i++, next = it.next()) {
      const nextMs = toMs(next)
      if (nextMs >= toMsExcl && nextMs > lastRid) break
      const d = ev.getOccurrenceDetails(next)
      if (!overlaps(d.startDate, d.endDate)) continue
      const item = d.item.component
      const rid = timeToIso(d.recurrenceId)
      const e = baseEvent(item, ctx, d.startDate, d.endDate, master)
      out.push({ ...e, id: `${ctx.url}#${rid}`, recurrenceId: rid, isRecurring: true, ...(item !== master ? { isException: true } : {}) })
      emitted++
    }
  }
  return out
}

/**
 * Remplace les alarmes affichables (relatives au début) en conservant telles quelles celles qui
 * restent demandées (X-WR-ALARMUID, ACTION:AUDIO…) et celles que l'interface ne sait pas représenter.
 */
function setAlarms(vevent: Comp, alarms: number[]): void {
  const wanted = new Map<number, number>()
  for (const m of alarms) wanted.set(m, (wanted.get(m) ?? 0) + 1)
  for (const a of vevent.getAllSubcomponents('valarm')) {
    const m = alarmMinutes(a)
    if (m === undefined) continue
    const left = wanted.get(m) ?? 0
    if (left > 0) wanted.set(m, left - 1)
    else vevent.removeSubcomponent(a)
  }
  for (const [minutes, count] of wanted) {
    for (let i = 0; i < count; i++) {
      const alarm = new ICAL.Component('valarm')
      alarm.addPropertyWithValue('action', 'DISPLAY')
      alarm.addPropertyWithValue('description', 'Rappel')
      alarm.addPropertyWithValue('trigger', ICAL.Duration.fromSeconds(-minutes * 60))
      vevent.addSubcomponent(alarm)
    }
  }
}

/** Met à jour les participants en conservant les paramètres des existants (RSVP, CUTYPE, SCHEDULE-STATUS…) */
function setAttendees(vevent: Comp, attendees: Attendee[]): void {
  const existing = new Map<string, InstanceType<typeof ICAL.Property>>()
  for (const p of vevent.getAllProperties('attendee')) {
    existing.set(String(p.getFirstValue() ?? '').replace(/^mailto:/i, '').toLowerCase(), p)
  }
  vevent.removeAllProperties('attendee')
  for (const a of attendees) {
    const prev = existing.get(a.email.toLowerCase())
    if (prev) {
      existing.delete(a.email.toLowerCase())
      if (a.name) prev.setParameter('cn', a.name)
      if (a.status) prev.setParameter('partstat', a.status)
      if (a.role) prev.setParameter('role', a.role)
      vevent.addProperty(prev)
      continue
    }
    const p = vevent.addPropertyWithValue('attendee', `mailto:${a.email}`)
    if (a.name) p.setParameter('cn', a.name)
    p.setParameter('partstat', a.status ?? 'NEEDS-ACTION')
    p.setParameter('role', a.role ?? 'REQ-PARTICIPANT')
  }
}

function getText(vevent: Comp, name: string): string {
  return String(vevent.getFirstPropertyValue(name) ?? '')
}

/** Remplace un texte ; inchangé, la propriété (et ses paramètres LANGUAGE, ALTREP…) est laissée telle quelle */
function setText(vevent: Comp, name: string, value: string | undefined): boolean {
  const next = value && value.trim() ? value : ''
  if (getText(vevent, name) === next && vevent.getAllProperties(name).length <= 1) return false
  vevent.removeAllProperties(name)
  if (next) vevent.addPropertyWithValue(name, next)
  return true
}

/**
 * DTSTAMP et LAST-MODIFIED mis à jour ; SEQUENCE incrémentée seulement si `bump` (RFC 5545 §3.8.7.4 :
 * changement significatif fait par l'organisateur, cf. `significant` et `updateEventIcs`).
 */
function touch(vevent: Comp, bump: boolean): void {
  const now = ICAL.Time.fromJSDate(new Date(), true)
  vevent.updatePropertyWithValue('dtstamp', now)
  vevent.updatePropertyWithValue('last-modified', now)
  if (!bump) return
  const seq = Number(vevent.getFirstPropertyValue('sequence') ?? 0) || 0
  vevent.updatePropertyWithValue('sequence', seq + 1)
}

/** Propriétés dont la modification est « significative » (RFC 5545 §3.8.7.4, RFC 5546 §2.1.4) */
const SIGNIFICANT = ['dtstart', 'dtend', 'duration', 'rrule', 'rdate', 'exdate', 'status']

/** Empreinte des propriétés significatives (valeurs et TZID, indépendante de l'ordre des lignes) */
function significant(v: Comp): string {
  return SIGNIFICANT.map((name) =>
    v
      .getAllProperties(name)
      .map((p) => `${p.getValues().map(String).join(',')}|${String(p.getParameter('tzid') ?? '')}`)
      .sort()
      .join(';')
  ).join('\n')
}

function applyInput(vevent: Comp, input: EventInput, start: Time, end: Time, withRrule = true): void {
  setText(vevent, 'summary', input.summary || tmsg.untitled)
  setText(vevent, 'description', input.description)
  // Lieu structuré Apple : obsolète dès que le lieu texte change
  if (setText(vevent, 'location', input.location)) vevent.removeAllProperties('x-apple-structured-location')
  setTime(vevent, 'dtstart', start)
  setTime(vevent, 'dtend', end)
  vevent.removeAllProperties('duration')
  if (withRrule) {
    vevent.removeAllProperties('rrule')
    if (input.rrule) vevent.addPropertyWithValue('rrule', ICAL.Recur.fromString(input.rrule.replace(/^RRULE:/i, '')))
  }
  setAlarms(vevent, input.alarms)
  setAttendees(vevent, input.attendees)
  setCategories(vevent, input.categories)
}

/**
 * Fuseau d'écriture d'une heure nouvellement saisie (création, ou série « journée entière » passée en horaire) :
 * fuseau du système, avec son VTIMEZONE ajouté au VCALENDAR (avant les VEVENT) s'il n'y est pas déjà.
 * Repli en UTC si le système est en UTC, si le fuseau est inutilisable, ou si l'heure de début est ambiguë
 * (heure répétée au passage à l'heure d'hiver : relue autrement).
 */
function systemZone(cal: Comp, startIso: string): WallZone {
  const tz = systemTimezone()
  if (!tz) return 'utc'
  try {
    const existing = cal.getAllSubcomponents('vtimezone').find((c) => String(c.getFirstPropertyValue('tzid') ?? '') === tz)
    const built = existing ? undefined : zoneFor(tz, new Date(startIso).getUTCFullYear())
    const zone = existing ? new ICAL.Timezone(existing) : built!.zone
    if (!readsBack(place(startIso, false, zone), startIso)) return 'utc'
    if (built) {
      const events = cal.getAllSubcomponents().filter((c) => c.name !== 'vtimezone')
      for (const c of events) cal.removeSubcomponent(c)
      cal.addSubcomponent(built.component)
      for (const c of events) cal.addSubcomponent(c)
    }
    return zone
  } catch (err) {
    console.warn('[ical] fuseau système inutilisable, écriture en UTC :', (err as Error).message)
    return 'utc'
  }
}

/**
 * Fin saisie, dans le fuseau `z` ; si cette heure murale est ambiguë (relue à un autre instant), elle est
 * écrite en UTC : RFC 5545 §3.8.2.2 permet un DTEND dans un autre fuseau que DTSTART.
 */
function placeEnd(iso: string, allDay: boolean, z: WallZone): Time {
  const t = place(iso, allDay, z)
  return allDay || typeof z === 'string' || readsBack(t, iso) ? t : isoToTime(iso, false)
}

/** Crée un nouvel objet iCalendar */
export function createEventIcs(input: EventInput): { uid: string; ics: string } {
  const uid = input.uid ?? randomUUID()
  const cal = new ICAL.Component('vcalendar')
  cal.addPropertyWithValue('prodid', '-//Nexus//Nexus Mail//FR')
  cal.addPropertyWithValue('version', '2.0')
  cal.addPropertyWithValue('calscale', 'GREGORIAN')
  const vevent = new ICAL.Component('vevent')
  vevent.addPropertyWithValue('uid', uid)
  vevent.addPropertyWithValue('created', ICAL.Time.fromJSDate(new Date(), true))
  // Seule l'heure de début décide du fuseau (une fin ambiguë est écrite en UTC, cf. placeEnd)
  const z = input.allDay ? 'utc' : systemZone(cal, input.start)
  const start = input.allDay ? isoToTime(input.start, true) : place(input.start, false, z)
  const end = input.allDay ? isoToTime(input.end, true) : placeEnd(input.end, false, z)
  applyInput(vevent, input, start, end)
  touch(vevent, false)
  vevent.updatePropertyWithValue('sequence', 0)
  cal.addSubcomponent(vevent)
  return { uid, ics: cal.toString() }
}

/** Forme d'écriture d'une heure : date, UTC, flottante ou TZID */
function formatOf(t: Time): string {
  return t.isDate ? 'date' : isUtc(t) ? 'utc' : (realZone(t)?.tzid ?? 'floating')
}

/** Ce que l'interface montre d'un VEVENT, pour propager une modification de série aux exceptions identiques */
function snapshot(v: Comp): Record<string, string> {
  return {
    summary: getText(v, 'summary'),
    description: getText(v, 'description'),
    location: getText(v, 'location'),
    alarms: JSON.stringify(readAlarms(v).sort((a, b) => a - b)),
    attendees: JSON.stringify(readAttendees(v).map((a) => [a.email.toLowerCase(), a.name, a.status, a.role]).sort())
  }
}

/**
 * RFC 5545 §3.3.10 : UNTIL a le type de DTSTART (DATE pour une journée entière, sinon DATE-TIME UTC).
 * `delta` décale UNTIL avec la série quand la règle n'a pas été modifiée.
 */
function fixUntil(master: Comp, z: WallZone, allDay: boolean, delta: number): void {
  const prop = master.getFirstProperty('rrule')
  const recur = prop?.getFirstValue() as InstanceType<typeof ICAL.Recur> | undefined
  if (!prop || !recur?.until) return
  const until = recur.until
  const typeOk = allDay ? until.isDate : !until.isDate && isUtc(until)
  if (typeOk && !delta) return
  let w = wallOf(until, z) + delta
  if (until.isDate && !allDay) w += 86_399_000 // jusqu'à la fin du jour inclus
  const t = fromWall(w, z, allDay)
  recur.until = allDay ? t : t.convertToZone(ICAL.Timezone.utcTimezone)
  prop.setValue(recur)
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/**
 * Série hebdomadaire sur un seul jour (BYDAY=MO, écrit par Apple et Infomaniak) déplacée d'un ou
 * plusieurs jours : le jour de la règle suit, sinon DTSTART n'est plus synchronisé avec la règle
 * (RFC 5545 §3.8.5.3 : ensemble d'occurrences indéfini) et la série resterait le lundi.
 */
function shiftWeekday(master: Comp, days: number): void {
  const prop = master.getFirstProperty('rrule')
  const recur = prop?.getFirstValue() as InstanceType<typeof ICAL.Recur> | undefined
  const byday = recur?.parts.BYDAY
  if (!prop || !recur || !days || recur.freq !== 'WEEKLY' || !Array.isArray(byday) || byday.length !== 1) return
  const idx = WEEKDAYS.indexOf(String(byday[0]).toUpperCase())
  if (idx < 0) return // jour avec rang (1MO…) : laissé tel quel
  recur.parts.BYDAY = [WEEKDAYS[(((idx + days) % 7) + 7) % 7]]
  prop.setValue(recur)
}

/**
 * Jours (1 à 6) dont il faut avancer un début situé au jour `wall` (heure murale) pour tomber sur un jour
 * d'une règle hebdomadaire « certains jours » (FREQ=WEEKLY;BYDAY=MO,TU… sans rang) ; 0 si inutile ou autre règle.
 * DTSTART compte toujours comme une occurrence (RFC 5545 §3.8.5.3) : sans cela, il en resterait une ce jour-là.
 */
function firstWeekdayShift(rrule: string, wall: number): number {
  let recur: InstanceType<typeof ICAL.Recur>
  try {
    recur = ICAL.Recur.fromString(rrule.replace(/^RRULE:/i, ''))
  } catch {
    return 0
  }
  const byday = (recur.parts.BYDAY as string[] | undefined)?.map((d) => String(d).toUpperCase())
  if (recur.freq !== 'WEEKLY' || !byday?.length || !byday.every((d) => WEEKDAYS.includes(d))) return 0
  const day = new Date(wall).getUTCDay()
  for (let i = 0; i < 7; i++) if (byday.includes(WEEKDAYS[(day + i) % 7])) return i
  return 0
}

/** Règle normalisée par ical.js (pour comparer une règle de l'interface à celle de l'objet) */
function normalizeRule(rrule: string | undefined): string | undefined {
  if (!rrule) return undefined
  try {
    return ICAL.Recur.fromString(rrule.replace(/^RRULE:/i, '')).toString()
  } catch {
    return rrule
  }
}

/**
 * Modifie un objet existant en conservant ses propriétés inconnues, son fuseau et ses exceptions.
 * `own` : adresses de l'utilisateur. SEQUENCE n'est incrémentée que par l'organisateur (ORGANIZER absent ou
 * parmi `own`) et pour un changement significatif (RFC 5545 §3.8.7.4, RFC 5546 §2.1.4) : un participant qui
 * ajoute un rappel ou une catégorie à sa copie ne doit pas faire paraître « périmées » les mises à jour suivantes
 * de l'organisateur. `own` absent : incrémentée seulement si l'événement n'a pas d'organisateur.
 */
export function updateEventIcs(data: string, input: EventInput, own?: string[]): string {
  const root = new ICAL.Component(ICAL.parse(data))
  registerTimezones(root)
  const vevents = root.getAllSubcomponents('vevent')
  const master = vevents.find((v) => !v.hasProperty('recurrence-id'))
  const exceptions = vevents.filter((v) => v.hasProperty('recurrence-id'))
  const edited = input.recurrenceId ? exceptions.find((v) => sameOccurrence(ridOf(v), input.recurrenceId!)) : undefined

  // État d'origine de chaque VEVENT : seuls ceux qui ont changé sont horodatés (et éventuellement versionnés)
  const original = new Map(vevents.map((v) => [v, v.toString()]))
  const sig = new Map(vevents.map((v) => [v, significant(v)]))
  const mine = new Set((own ?? []).map((a) => a.trim().toLowerCase()))
  const byOrganizer = (v: Comp): boolean => {
    const org = v.getFirstPropertyValue('organizer') ?? master?.getFirstPropertyValue('organizer')
    if (!org) return true
    return mine.has(String(org).replace(/^mailto:/i, '').trim().toLowerCase())
  }
  const finish = (): string => {
    const kept = new Set(root.getAllSubcomponents('vevent'))
    for (const v of vevents) {
      if (!kept.has(v) || v.toString() === original.get(v)) continue
      touch(v, byOrganizer(v) && significant(v) !== sig.get(v))
    }
    return root.toString()
  }

  // Exceptions seules (invitation à certaines occurrences) : on modifie celle qui est éditée.
  // Occurrence déjà modifiée (exception RECURRENCE-ID) : seule l'exception change, la série reste
  // intacte (RFC 5545 §3.8.4.4) ; la récurrence saisie est ignorée.
  if (!master || edited) {
    const target = edited ?? exceptions[0]
    if (!target) throw new Error(tmsg.noVevent)
    const ts = target.getFirstPropertyValue('dtstart') as Time
    const ms = master?.getFirstPropertyValue('dtstart') as Time | undefined
    // Journée entière → horaire : forme de la série si elle est horaire, sinon fuseau du système
    const z = ts.isDate && !input.allDay ? (ms && !ms.isDate ? wallZoneOf(ms) : systemZone(root, input.start)) : wallZoneOf(ts)
    applyInput(target, input, place(input.start, input.allDay, z), placeEnd(input.end, input.allDay, z), false)
    return finish()
  }

  const oldStart = master.getFirstPropertyValue('dtstart') as Time
  // Journée entière → horaire : écrit dans le fuseau du système, comme une création (pas en flottant)
  const z = oldStart.isDate && !input.allDay ? systemZone(root, input.start) : wallZoneOf(oldStart)
  const before = snapshot(master)
  const oldRrule = master.getFirstPropertyValue('rrule')?.toString()
  const sameRule = normalizeRule(input.rrule) === oldRrule
  const recurring = master.hasProperty('rrule') || master.hasProperty('rdate')
  let start: Time
  let end: Time
  let delta = 0

  if (input.recurrenceId && recurring) {
    // Édition depuis une occurrence : toute la série est décalée du même écart, en heure locale de la série
    const occStart = isoToTime(input.recurrenceId, isDateOnly(input.recurrenceId))
    const inStart = wallOf(isoToTime(input.start, input.allDay), z)
    const inEnd = wallOf(isoToTime(input.end, input.allDay), z)
    delta = inStart - wallOf(occStart, z)
    const s = wallOf(oldStart, z) + delta
    start = fromWall(s, z, input.allDay)
    end = fromWall(s + (inEnd - inStart), z, input.allDay)
  } else {
    start = place(input.start, input.allDay, z)
    end = placeEnd(input.end, input.allDay, z)
  }
  // Écart appliqué aux EXDATE / RDATE / RECURRENCE-ID ; une date passée en horaire prend l'heure du nouveau début
  const shift = oldStart.isDate && !input.allDay ? wallOf(start, z) - wallOf(oldStart, z) : delta

  // Nouvelle règle « certains jours » sans le jour du début : début avancé au premier jour retenu (comme à la création)
  if (input.rrule && !sameRule) {
    const days = firstWeekdayShift(input.rrule, wallOf(start, z))
    if (days) {
      start = fromWall(wallOf(start, z) + days * DAY, z, input.allDay)
      end = fromWall(wallOf(end, z) + days * DAY, z, input.allDay)
    }
  }

  const reformat = formatOf(oldStart) !== formatOf(start)
  applyInput(master, input, start, end)

  if (!master.hasProperty('rrule') && !master.hasProperty('rdate')) {
    // Plus de récurrence : EXDATE et exceptions n'ont plus d'objet
    master.removeAllProperties('exdate')
    for (const exc of exceptions) root.removeSubcomponent(exc)
    return finish()
  }

  if (sameRule) {
    fixUntil(master, z, input.allDay, delta)
    shiftWeekday(master, Math.floor(wallOf(start, z) / DAY) - Math.floor(wallOf(oldStart, z) / DAY))
  } else fixUntil(master, z, input.allDay, 0)

  // EXDATE, RDATE et RECURRENCE-ID suivent la série, sinon elles ne correspondent plus à aucune occurrence
  if (shift || reformat) {
    const move = (t: Time): Time => fromWall(wallOf(t, z) + shift, z, input.allDay)
    for (const name of ['exdate', 'rdate']) {
      for (const p of master.getAllProperties(name)) {
        const values = p.getValues()
        if (!values.every((v) => v instanceof ICAL.Time)) continue // RDATE de type PERIOD : laissée telle quelle
        master.removeProperty(p)
        for (const v of values as Time[]) master.addProperty(makeTimeProp(name, move(v)))
      }
    }
    for (const exc of exceptions) {
      const ridProp = exc.getFirstProperty('recurrence-id')
      const rid = ridOf(exc)
      if (!ridProp || !rid) continue
      const range = ridProp.getParameter('range')
      const next = makeTimeProp('recurrence-id', move(rid))
      if (range) next.setParameter('range', range)
      exc.removeProperty(ridProp)
      exc.addProperty(next)
    }
  }

  for (const exc of exceptions) {
    // Les champs que l'exception n'avait pas personnalisés suivent la série
    const cur = snapshot(exc)
    if (cur.summary === before.summary) setText(exc, 'summary', input.summary || tmsg.untitled)
    if (cur.description === before.description) setText(exc, 'description', input.description)
    if (cur.location === before.location && setText(exc, 'location', input.location)) exc.removeAllProperties('x-apple-structured-location')
    if (cur.alarms === before.alarms) setAlarms(exc, input.alarms)
    if (cur.attendees === before.attendees) setAttendees(exc, input.attendees)
  }
  return finish()
}

/** Exclut une occurrence d'une série (EXDATE) */
export function excludeOccurrence(data: string, occurrence: string): string {
  const root = new ICAL.Component(ICAL.parse(data))
  registerTimezones(root)
  const vevents = root.getAllSubcomponents('vevent')
  const master = vevents.find((v) => !v.hasProperty('recurrence-id'))
  const exceptions = vevents.filter((v) => v.hasProperty('recurrence-id'))
  // Supprime une éventuelle exception déjà enregistrée pour cette occurrence
  const matching = exceptions.filter((v) => sameOccurrence(ridOf(v), occurrence))

  if (!master) {
    if (!matching.length) throw new Error(tmsg.occurrenceNotFound)
    if (matching.length === exceptions.length) throw new Error(tmsg.onlyOccurrence)
    for (const ex of matching) root.removeSubcomponent(ex)
    return root.toString()
  }

  // EXDATE écrite dans la forme du DTSTART (date, UTC, TZID ou flottante)
  const dtstart = master.getFirstPropertyValue('dtstart') as Time
  const z = wallZoneOf(dtstart)
  const w = wallOf(isoToTime(occurrence, isDateOnly(occurrence)), z)
  master.addProperty(makeTimeProp('exdate', fromWall(w, z, dtstart.isDate)))
  for (const ex of matching) root.removeSubcomponent(ex)
  return root.toString()
}
