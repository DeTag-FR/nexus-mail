import { addDays, differenceInCalendarDays, format, parseISO, startOfDay } from 'date-fns'
import { de, enGB, fr, it } from 'date-fns/locale'
import type { Locale } from 'date-fns'
import type { CalendarEvent } from '@shared/types'
import { defineMessages, getLang, intlLocale, type Lang } from '@shared/i18n'

// Textes de layout.ts : dictionnaire local (module pur chargé par Node sans import relatif)
const lt = defineMessages({
  fr: {
    fullDay: 'EEEE d MMMM yyyy',
    shortDay: 'EEE d MMM',
    shortDayYear: 'EEE d MMM yyyy',
    shortDayTime: 'EEE d MMM HH:mm',
    shortDayYearTime: 'EEE d MMM yyyy HH:mm',
    untilDate: 'd MMMM yyyy',
    allDayLabel: 'Journée entière',
    recNone: 'Aucune',
    recDaily: 'Tous les jours',
    recWeekdays: 'Jours ouvrés',
    recWeekly: 'Toutes les semaines',
    recMonthly: 'Tous les mois',
    recYearly: 'Tous les ans',
    alarmAtTime: 'À l’heure de l’événement',
    alarmDays: (n: number) => `${n} jour${n > 1 ? 's' : ''} avant`,
    alarmHours: (n: number) => `${n} h avant`,
    alarmMinutes: (n: number) => `${n} min avant`,
    weekdayNames: ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'],
    weekdayShorts: ['L', 'M', 'M', 'J', 'V', 'S', 'D']
  },
  de: {
    fullDay: 'EEEE, d. MMMM yyyy',
    shortDay: 'EEE, d. MMM',
    shortDayYear: 'EEE, d. MMM yyyy',
    shortDayTime: 'EEE, d. MMM HH:mm',
    shortDayYearTime: 'EEE, d. MMM yyyy HH:mm',
    untilDate: 'd. MMMM yyyy',
    allDayLabel: 'Ganztägig',
    recNone: 'Keine',
    recDaily: 'Jeden Tag',
    recWeekdays: 'Werktage',
    recWeekly: 'Jede Woche',
    recMonthly: 'Jeden Monat',
    recYearly: 'Jedes Jahr',
    alarmAtTime: 'Zum Zeitpunkt des Termins',
    alarmDays: (n: number) => `${n} ${n === 1 ? 'Tag' : 'Tage'} vorher`,
    alarmHours: (n: number) => `${n} Std. vorher`,
    alarmMinutes: (n: number) => `${n} Min. vorher`,
    weekdayNames: ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'],
    weekdayShorts: ['M', 'D', 'M', 'D', 'F', 'S', 'S']
  },
  it: {
    fullDay: 'EEEE d MMMM yyyy',
    shortDay: 'EEE d MMM',
    shortDayYear: 'EEE d MMM yyyy',
    shortDayTime: 'EEE d MMM HH:mm',
    shortDayYearTime: 'EEE d MMM yyyy HH:mm',
    untilDate: 'd MMMM yyyy',
    allDayLabel: 'Tutto il giorno',
    recNone: 'Nessuna',
    recDaily: 'Ogni giorno',
    recWeekdays: 'Giorni feriali',
    recWeekly: 'Ogni settimana',
    recMonthly: 'Ogni mese',
    recYearly: 'Ogni anno',
    alarmAtTime: 'All’ora dell’evento',
    alarmDays: (n: number) => `${n} ${n === 1 ? 'giorno' : 'giorni'} prima`,
    alarmHours: (n: number) => `${n} h prima`,
    alarmMinutes: (n: number) => `${n} min prima`,
    weekdayNames: ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'],
    weekdayShorts: ['L', 'M', 'M', 'G', 'V', 'S', 'D']
  },
  en: {
    fullDay: 'EEEE d MMMM yyyy',
    shortDay: 'EEE d MMM',
    shortDayYear: 'EEE d MMM yyyy',
    shortDayTime: 'EEE d MMM HH:mm',
    shortDayYearTime: 'EEE d MMM yyyy HH:mm',
    untilDate: 'd MMMM yyyy',
    allDayLabel: 'All day',
    recNone: 'None',
    recDaily: 'Every day',
    recWeekdays: 'Weekdays',
    recWeekly: 'Every week',
    recMonthly: 'Every month',
    recYearly: 'Every year',
    alarmAtTime: 'At the time of the event',
    alarmDays: (n: number) => `${n} ${n === 1 ? 'day' : 'days'} before`,
    alarmHours: (n: number) => `${n} h before`,
    alarmMinutes: (n: number) => `${n} min before`,
    weekdayNames: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    weekdayShorts: ['M', 'T', 'W', 'T', 'F', 'S', 'S']
  }
})

const DATE_LOCALES: Record<Lang, Locale> = { fr, de, it, en: enGB }
/** Locale date-fns de la langue courante (lue à chaque appel : les tests changent de langue) */
const loc = (): { locale: Locale } => ({ locale: DATE_LOCALES[getLang()] })

export const DAY_FMT = 'yyyy-MM-dd'

/** Début / fin (locales, fin exclusive pour la journée entière) d'un événement */
export function eventBounds(ev: CalendarEvent): { start: Date; end: Date } {
  if (ev.allDay) {
    const start = parseISO(ev.start)
    let end = parseISO(ev.end)
    if (!(end > start)) end = addDays(start, 1)
    return { start, end }
  }
  const start = new Date(ev.start)
  let end = new Date(ev.end)
  if (!(end > start)) end = new Date(start.getTime() + 30 * 60000)
  return { start, end }
}

/** Jours (début de journée) couverts par un événement, limité à `cap` jours */
export function eventDays(ev: CalendarEvent, cap = 62): Date[] {
  const { start, end } = eventBounds(ev)
  const first = startOfDay(start)
  // fin exclusive : un événement horaire finissant à minuit pile ne déborde pas sur le jour suivant
  const endDay = startOfDay(end)
  const lastExclusive = end.getTime() === endDay.getTime() ? endDay : addDays(endDay, 1)
  const n = Math.max(1, Math.min(cap, differenceInCalendarDays(lastExclusive, first)))
  return Array.from({ length: n }, (_, i) => addDays(first, i))
}

export function overlapsDay(ev: CalendarEvent, day: Date): boolean {
  const key = format(day, DAY_FMT)
  return eventDays(ev).some((d) => format(d, DAY_FMT) === key)
}

export function sortEvents(a: CalendarEvent, b: CalendarEvent): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1
  return eventBounds(a).start.getTime() - eventBounds(b).start.getTime() || a.summary.localeCompare(b.summary, intlLocale())
}

// ───────────── Placement en colonnes des événements qui se chevauchent ─────────────

export interface Placed<T> {
  item: T
  start: number
  end: number
  col: number
  cols: number
}

/** `start`/`end` en minutes depuis minuit ; renvoie la colonne et le nombre de colonnes de chaque groupe */
export function layoutColumns<T>(items: { item: T; start: number; end: number }[]): Placed<T>[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end)
  const out: Placed<T>[] = []
  let cluster: Placed<T>[] = []
  let colEnds: number[] = []
  let clusterEnd = -1

  const flush = (): void => {
    for (const p of cluster) p.cols = colEnds.length
    out.push(...cluster)
    cluster = []
    colEnds = []
  }

  for (const it of sorted) {
    if (cluster.length && it.start >= clusterEnd) flush()
    let col = colEnds.findIndex((e) => e <= it.start)
    if (col === -1) {
      col = colEnds.length
      colEnds.push(it.end)
    } else colEnds[col] = it.end
    cluster.push({ ...it, col, cols: 1 })
    clusterEnd = Math.max(clusterEnd, it.end)
  }
  flush()
  return out
}

export interface AllDaySegment {
  ev: CalendarEvent
  /** index de colonne (0-based) de début et de fin incluse */
  from: number
  to: number
  lane: number
}

/** Étale les événements « journée entière » (ou multi-jours) sur les colonnes `days` en voies */
export function layoutAllDay(events: CalendarEvent[], days: Date[]): { segments: AllDaySegment[]; lanes: number } {
  const keys = days.map((d) => format(d, DAY_FMT))
  const segs: Omit<AllDaySegment, 'lane'>[] = []
  for (const ev of events) {
    const idx = eventDays(ev)
      .map((d) => keys.indexOf(format(d, DAY_FMT)))
      .filter((i) => i >= 0)
    if (idx.length) segs.push({ ev, from: Math.min(...idx), to: Math.max(...idx) })
  }
  segs.sort((a, b) => a.from - b.from || b.to - b.from - (a.to - a.from))
  const laneEnds: number[] = []
  const segments = segs.map((s) => {
    let lane = laneEnds.findIndex((e) => e < s.from)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = s.to
    return { ...s, lane }
  })
  return { segments, lanes: laneEnds.length }
}

// ───────────── Libellés ─────────────

export function formatEventTime(ev: CalendarEvent): string {
  const { start, end } = eventBounds(ev)
  if (ev.allDay) {
    const last = addDays(end, -1)
    if (differenceInCalendarDays(last, start) <= 0) return `${format(start, lt.fullDay, loc())} · ${lt.allDayLabel}`
    return `${format(start, lt.shortDay, loc())} → ${format(last, lt.shortDayYear, loc())} · ${lt.allDayLabel}`
  }
  const sameDay = differenceInCalendarDays(end, start) === 0 || (end.getTime() === startOfDay(end).getTime() && differenceInCalendarDays(end, start) === 1)
  if (sameDay) return `${format(start, lt.fullDay, loc())} · ${format(start, 'HH:mm')} – ${format(end, 'HH:mm')}`
  return `${format(start, lt.shortDayTime, loc())} → ${format(end, lt.shortDayYearTime, loc())}`
}

/** Heure courte pour une pastille (vide pour la journée entière) */
export function shortTime(ev: CalendarEvent): string {
  return ev.allDay ? '' : format(new Date(ev.start), 'HH:mm')
}

/** Options de récurrence : libellés lus à chaque accès (langue courante) */
export const RECURRENCE_OPTIONS: { value: string; readonly label: string }[] = [
  { value: '', get label() { return lt.recNone } },
  { value: 'FREQ=DAILY', get label() { return lt.recDaily } },
  { value: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', get label() { return lt.recWeekdays } },
  { value: 'FREQ=WEEKLY', get label() { return lt.recWeekly } },
  { value: 'FREQ=MONTHLY', get label() { return lt.recMonthly } },
  { value: 'FREQ=YEARLY', get label() { return lt.recYearly } }
]

export function alarmLabel(min: number): string {
  if (min === 0) return lt.alarmAtTime
  if (min % 1440 === 0) return lt.alarmDays(min / 1440)
  if (min % 60 === 0) return lt.alarmHours(min / 60)
  return lt.alarmMinutes(min)
}

// ───────────────────────── Récurrence : jours de la semaine ─────────────────────────

/** Jours iCalendar dans l'ordre lundi → dimanche, avec initiale et nom dans la langue courante */
const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
export const WEEKDAYS: { code: string; readonly short: string; readonly name: string }[] = WEEKDAY_CODES.map((code, i) => ({
  code,
  get short() { return lt.weekdayShorts[i] },
  get name() { return lt.weekdayNames[i] }
}))
const JS_DAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/** Code iCalendar du jour d'une date (MO…SU) */
export function weekdayCode(d: Date): string {
  return JS_DAY[d.getDay()]
}

/** Parties d'une RRULE, dans leur ordre (clés en majuscules) */
export function parseRrule(rrule: string): Map<string, string> {
  const parts = new Map<string, string>()
  for (const seg of rrule.replace(/^RRULE:/i, '').split(';')) {
    const i = seg.indexOf('=')
    if (i > 0) parts.set(seg.slice(0, i).toUpperCase(), seg.slice(i + 1))
  }
  return parts
}

function stringifyRrule(parts: Map<string, string>): string {
  // FREQ d'abord, puis BYDAY : forme identique aux options prédéfinies (« Jours ouvrés »)
  const order = ['FREQ', 'BYDAY']
  const keys = [...order.filter((k) => parts.has(k)), ...[...parts.keys()].filter((k) => !order.includes(k))]
  return keys.map((k) => `${k}=${parts.get(k)}`).join(';')
}

/**
 * Jours d'une récurrence hebdomadaire simple (codes MO…SU), ou null si la règle n'en est pas une
 * (autre fréquence, BYDAY avec rang comme « 2MO », BYMONTH…). Sans BYDAY : le jour du début.
 */
export function weeklyDays(rrule: string, start: Date): string[] | null {
  if (!rrule) return null
  const parts = parseRrule(rrule)
  if (parts.get('FREQ') !== 'WEEKLY') return null
  if ([...parts.keys()].some((k) => !['FREQ', 'BYDAY', 'INTERVAL', 'COUNT', 'UNTIL', 'WKST'].includes(k))) return null
  const byday = parts.get('BYDAY')
  if (!byday) return [weekdayCode(start)]
  const days = byday.split(',').map((d) => d.trim().toUpperCase())
  return days.every((d) => JS_DAY.includes(d)) ? days : null
}

/**
 * Récurrence hebdomadaire sur ces jours ; garde toujours la fin (COUNT / UNTIL) de la règle actuelle, quelle
 * que soit sa fréquence (sinon « tous les jours, 10 fois » deviendrait une série sans fin), et l'intervalle
 * seulement s'il comptait déjà en semaines.
 */
export function withWeeklyDays(rrule: string, days: string[]): string {
  const old = parseRrule(rrule)
  const parts = new Map<string, string>([['FREQ', 'WEEKLY']])
  parts.set('BYDAY', WEEKDAYS.map((w) => w.code).filter((c) => days.includes(c)).join(','))
  const keep = old.get('FREQ') === 'WEEKLY' ? ['INTERVAL', 'COUNT', 'UNTIL', 'WKST'] : ['COUNT', 'UNTIL', 'WKST']
  for (const k of keep) if (old.has(k)) parts.set(k, old.get(k)!)
  return stringifyRrule(parts)
}

/** Description d'une récurrence, déjà décomposée : chaque langue a sa propre grammaire */
interface RruleParts {
  freq: string | undefined
  /** intervalle (≥ 1) */
  n: number
  /** jours choisis (MO…SU) pour une récurrence hebdomadaire avec BYDAY, sinon null */
  days: string[] | null
  count: number
  until: Date | null
}

const joinWith = (list: string[], and: string): string =>
  list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} ${and} ${list[list.length - 1]}`

const describeFr = ({ freq, n, days, count }: RruleParts): string => {
  let text: string
  if (days) {
    const names = WEEKDAYS.filter((w) => days.includes(w.code)).map((w) => w.name)
    const missing = WEEKDAYS.filter((w) => !days.includes(w.code))
    const every = n > 1 ? `Toutes les ${n} semaines, ` : ''
    if (days.length === 7) text = n > 1 ? `Toutes les ${n} semaines, tous les jours` : 'Tous les jours'
    else if (missing.length === 2 && missing.every((m) => m.code === 'SA' || m.code === 'SU')) text = n > 1 ? `Toutes les ${n} semaines, les jours ouvrés` : 'Tous les jours ouvrés'
    else if (missing.length <= 2) text = `${every ? every + 'tous les jours' : 'Tous les jours'} sauf ${joinWith(missing.map((m) => `le ${m.name}`), 'et')}`
    else text = `${every ? every + 'le ' : 'Chaque '}${joinWith(names, 'et')}`
  } else {
    text =
      freq === 'DAILY' ? (n > 1 ? `Tous les ${n} jours` : 'Tous les jours')
      : freq === 'WEEKLY' ? (n > 1 ? `Toutes les ${n} semaines` : 'Toutes les semaines')
      : freq === 'MONTHLY' ? (n > 1 ? `Tous les ${n} mois` : 'Tous les mois')
      : freq === 'YEARLY' ? (n > 1 ? `Tous les ${n} ans` : 'Tous les ans')
      : 'Événement récurrent'
  }
  return count > 0 ? `${text}, ${count} fois` : text
}

const describeDe = ({ freq, n, days, count }: RruleParts): string => {
  let text: string
  if (days) {
    const names = WEEKDAYS.filter((w) => days.includes(w.code)).map((w) => w.name)
    const missing = WEEKDAYS.filter((w) => !days.includes(w.code))
    const every = n > 1 ? `Alle ${n} Wochen, ` : ''
    if (days.length === 7) text = n > 1 ? `Alle ${n} Wochen, jeden Tag` : 'Jeden Tag'
    else if (missing.length === 2 && missing.every((m) => m.code === 'SA' || m.code === 'SU')) text = n > 1 ? `Alle ${n} Wochen, an Werktagen` : 'Jeden Werktag'
    else if (missing.length <= 2) text = `${every}${every ? 'jeden' : 'Jeden'} Tag ausser ${joinWith(missing.map((m) => m.name), 'und')}`
    else text = n > 1 ? `Alle ${n} Wochen am ${joinWith(names, 'und')}` : `Jeden ${joinWith(names, 'und')}`
  } else {
    text =
      freq === 'DAILY' ? (n > 1 ? `Alle ${n} Tage` : 'Jeden Tag')
      : freq === 'WEEKLY' ? (n > 1 ? `Alle ${n} Wochen` : 'Jede Woche')
      : freq === 'MONTHLY' ? (n > 1 ? `Alle ${n} Monate` : 'Jeden Monat')
      : freq === 'YEARLY' ? (n > 1 ? `Alle ${n} Jahre` : 'Jedes Jahr')
      : 'Wiederkehrender Termin'
  }
  return count > 0 ? `${text}, ${count} Mal` : text
}

/** Article italien d'un jour : « il lunedì » mais « la domenica » */
const itThe = (w: { code: string; name: string }): string => `${w.code === 'SU' ? 'la' : 'il'} ${w.name}`

const describeIt = ({ freq, n, days, count }: RruleParts): string => {
  let text: string
  if (days) {
    const sel = WEEKDAYS.filter((w) => days.includes(w.code))
    const missing = WEEKDAYS.filter((w) => !days.includes(w.code))
    if (days.length === 7) text = n > 1 ? `Ogni ${n} settimane, tutti i giorni` : 'Tutti i giorni'
    else if (missing.length === 2 && missing.every((m) => m.code === 'SA' || m.code === 'SU')) text = n > 1 ? `Ogni ${n} settimane, nei giorni feriali` : 'Tutti i giorni feriali'
    else if (missing.length <= 2) text = `${n > 1 ? `Ogni ${n} settimane, tutti i giorni` : 'Tutti i giorni'} tranne ${joinWith(missing.map(itThe), 'e')}`
    else text = n > 1 ? `Ogni ${n} settimane, ${joinWith(sel.map(itThe), 'e')}` : `Ogni ${joinWith(sel.map((w) => w.name), 'e')}`
  } else {
    text =
      freq === 'DAILY' ? (n > 1 ? `Ogni ${n} giorni` : 'Ogni giorno')
      : freq === 'WEEKLY' ? (n > 1 ? `Ogni ${n} settimane` : 'Ogni settimana')
      : freq === 'MONTHLY' ? (n > 1 ? `Ogni ${n} mesi` : 'Ogni mese')
      : freq === 'YEARLY' ? (n > 1 ? `Ogni ${n} anni` : 'Ogni anno')
      : 'Evento ricorrente'
  }
  return count > 0 ? `${text}, ${count} ${count === 1 ? 'volta' : 'volte'}` : text
}

const describeEn = ({ freq, n, days, count }: RruleParts): string => {
  let text: string
  if (days) {
    const names = WEEKDAYS.filter((w) => days.includes(w.code)).map((w) => w.name)
    const missing = WEEKDAYS.filter((w) => !days.includes(w.code))
    const every = n > 1 ? `Every ${n} weeks, ` : ''
    if (days.length === 7) text = n > 1 ? `Every ${n} weeks, every day` : 'Every day'
    else if (missing.length === 2 && missing.every((m) => m.code === 'SA' || m.code === 'SU')) text = n > 1 ? `Every ${n} weeks, on weekdays` : 'Every weekday'
    else if (missing.length <= 2) text = `${every ? every + 'every day' : 'Every day'} except ${joinWith(missing.map((m) => m.name), 'and')}`
    else text = n > 1 ? `Every ${n} weeks on ${joinWith(names, 'and')}` : `Every ${joinWith(names, 'and')}`
  } else {
    text =
      freq === 'DAILY' ? (n > 1 ? `Every ${n} days` : 'Every day')
      : freq === 'WEEKLY' ? (n > 1 ? `Every ${n} weeks` : 'Every week')
      : freq === 'MONTHLY' ? (n > 1 ? `Every ${n} months` : 'Every month')
      : freq === 'YEARLY' ? (n > 1 ? `Every ${n} years` : 'Every year')
      : 'Recurring event'
  }
  return count > 0 ? `${text}, ${count} ${count === 1 ? 'time' : 'times'}` : text
}

const DESCRIBE: Record<Lang, (p: RruleParts) => string> = { fr: describeFr, de: describeDe, it: describeIt, en: describeEn }

/** Fin de récurrence : « , jusqu’au 15 avril 2026 » (grammaire propre à chaque langue) */
function untilText(date: Date): string {
  const d = format(date, lt.untilDate, loc())
  switch (getLang()) {
    case 'de': return `, bis zum ${d}`
    // « fino all’8 aprile », « fino all’11 aprile », « fino al 15 aprile »
    case 'it': return `, fino a${date.getDate() === 8 || date.getDate() === 11 ? 'll’' : 'l '}${d}`
    case 'en': return `, until ${d}`
    default: return `, jusqu’au ${d}`
  }
}

/** Description d'une RRULE dans la langue de l'interface (popover, éditeur) */
export function describeRrule(rrule: string): string {
  const p = parseRrule(rrule)
  const n = Math.max(1, Number(p.get('INTERVAL') ?? 1) || 1)
  const weekly = weeklyDays(rrule, new Date())
  const days = p.get('FREQ') === 'WEEKLY' && weekly && p.has('BYDAY') ? weekly : null
  let until: Date | null = null
  const u = p.get('UNTIL')
  const m = u ? /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/i.exec(u) : null
  if (m) {
    // UNTIL en UTC (…Z) : affiché en date locale (fin du 15 avril à New York = 20260416T035959Z)
    const [, y, mo, d, h, mi, se, z] = m
    until = z
      ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +se))
      : h ? new Date(+y, +mo - 1, +d, +h, +mi, +se) : parseISO(`${y}-${mo}-${d}`)
  }
  const text = DESCRIBE[getLang()]({ freq: p.get('FREQ'), n, days, count: Number(p.get('COUNT')), until })
  return until ? text + untilText(until) : text
}

/** Palette proposée pour les nouvelles catégories (modifiable ensuite dans les réglages) */
export const CATEGORY_PALETTE = [
  '#e5484d', '#f76b15', '#ffc53d', '#ffe629', '#99d52a', '#30a46c', '#12a594', '#00a2c7',
  '#0090ff', '#3e63dd', '#6e56cf', '#8e4ec6', '#ab4aba', '#d6409f', '#ad7f58', '#8d8d8d'
]
