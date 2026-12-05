import ICAL from 'ical.js'

type Comp = InstanceType<typeof ICAL.Component>
type Zone = InstanceType<typeof ICAL.Timezone>

/**
 * Génération d'un VTIMEZONE (RFC 5545 §3.6.5) pour un fuseau IANA, à partir des données de fuseaux
 * d'Intl (aucune base tz embarquée). Les changements d'heure sont recherchés sur une plage d'années
 * et écrits sous forme de règles annuelles (RRULE) ; un fuseau irrégulier donne un composant par
 * changement. Pas de RDATE : ical.js ignore le DTSTART d'un composant qui en contient.
 */

const formatters = new Map<string, Intl.DateTimeFormat>()

/** Décalage UTC (minutes) du fuseau `tz` à l'instant `ms` */
export function offsetMinutes(tz: string, ms: number): number {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    formatters.set(tz, f)
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second))
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000)
}

/** Fuseau IANA du système (Europe/Zurich…) ; undefined si indisponible */
export function systemTimezone(): string | undefined {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  return tz && tz !== 'UTC' && tz !== 'Etc/UTC' && /\//.test(tz) ? tz : undefined
}

/** Nom de fuseau IANA connu d'Intl (Europe/Zurich…) */
export function isIanaZone(tz: string): boolean {
  if (!/^[A-Za-z]+\/[A-Za-z0-9_+\-/]+$/.test(tz)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

interface Transition {
  at: number // instant UTC du changement (ms)
  from: number // décalage avant (min)
  to: number // décalage après (min)
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

function findTransitions(tz: string, fromYear: number, toYear: number): Transition[] {
  const out: Transition[] = []
  let t = Date.UTC(fromYear, 0, 1)
  const end = Date.UTC(toYear + 1, 0, 1)
  let prev = offsetMinutes(tz, t)
  while (t < end) {
    const next = t + DAY
    const off = offsetMinutes(tz, next)
    if (off !== prev) {
      // Dichotomie jusqu'à la minute
      let lo = t
      let hi = next
      while (hi - lo > 60_000) {
        const mid = lo + Math.floor((hi - lo) / 2 / 60_000) * 60_000
        if (offsetMinutes(tz, mid) === prev) lo = mid
        else hi = mid
      }
      out.push({ at: hi, from: prev, to: off })
      prev = off
    }
    t = next
  }
  return out
}

function utcOffset(min: number): InstanceType<typeof ICAL.UtcOffset> {
  const sign = min < 0 ? -1 : 1
  const abs = Math.abs(min)
  return new ICAL.UtcOffset({ hours: Math.floor(abs / 60), minutes: abs % 60, factor: sign })
}

/** Heure locale « murale » (avant le changement) sous forme de Time flottant */
function localWall(ms: number, offsetMin: number): InstanceType<typeof ICAL.Time> {
  const d = new Date(ms + offsetMin * 60_000)
  return ICAL.Time.fromData({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: 0,
    isDate: false
  })
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

interface Run {
  items: Transition[]
  rule?: { month: number; byday: string }
}

/** Règle « n-ième (ou dernier) jour J du mois M » d'un changement, en heure locale d'avant le changement */
function ruleOf(t: Transition): { year: number; month: number; key: string; byday: string[] } {
  const d = new Date(t.at + t.from * 60_000)
  const year = d.getUTCFullYear()
  const month = d.getUTCMonth() + 1
  const day = d.getUTCDate()
  const wd = WEEKDAYS[d.getUTCDay()]
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const byday = [`${Math.ceil(day / 7)}${wd}`]
  if (day + 7 > daysInMonth) byday.push(`-1${wd}`)
  return { year, month, key: `${month}|${d.getUTCHours()}:${d.getUTCMinutes()}`, byday }
}

/**
 * Découpe les changements d'un même couple de décalages en séries d'années consécutives suivant
 * la même règle. Une série sans règle commune (fuseau irrégulier) donne un changement par composant.
 */
function yearlyRuns(list: Transition[]): Run[] {
  const runs: Run[] = []
  let cur: { items: Transition[]; key: string; year: number; candidates: string[] } | undefined
  const flush = () => {
    if (!cur) return
    if (cur.items.length > 1 && cur.candidates.length > 0) {
      runs.push({ items: cur.items, rule: { month: Number(cur.key.split('|')[0]), byday: cur.candidates[0] } })
    } else {
      for (const t of cur.items) runs.push({ items: [t] })
    }
  }
  for (const t of list) {
    const r = ruleOf(t)
    const common = cur ? cur.candidates.filter((c) => r.byday.includes(c)) : []
    if (cur && r.key === cur.key && r.year === cur.year + 1 && common.length > 0) {
      cur.items.push(t)
      cur.candidates = common
      cur.year = r.year
    } else {
      flush()
      cur = { items: [t], key: r.key, year: r.year, candidates: r.byday }
    }
  }
  flush()
  return runs
}

/** Construit le composant VTIMEZONE couvrant [fromYear, toYear] */
export function buildVTimezone(tz: string, fromYear: number, toYear: number): Comp {
  const vtz = new ICAL.Component('vtimezone')
  vtz.addPropertyWithValue('tzid', tz)
  const transitions = findTransitions(tz, fromYear, toYear)

  if (transitions.length === 0) {
    const off = offsetMinutes(tz, Date.UTC(fromYear, 0, 1))
    const std = new ICAL.Component('standard')
    std.addPropertyWithValue('dtstart', ICAL.Time.fromData({ year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, isDate: false }))
    std.addPropertyWithValue('tzoffsetfrom', utcOffset(off))
    std.addPropertyWithValue('tzoffsetto', utcOffset(off))
    vtz.addSubcomponent(std)
    return vtz
  }

  // Le décalage le plus faible de la période = heure d'hiver (STANDARD), les autres = DAYLIGHT
  const minOffset = Math.min(...transitions.flatMap((t) => [t.from, t.to]))
  // Période initiale : couvre tout ce qui précède le premier changement trouvé
  const initial = transitions[0].from
  const first = new ICAL.Component(initial === minOffset ? 'standard' : 'daylight')
  first.addPropertyWithValue('dtstart', ICAL.Time.fromData({ year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, isDate: false }))
  first.addPropertyWithValue('tzoffsetfrom', utcOffset(initial))
  first.addPropertyWithValue('tzoffsetto', utcOffset(initial))
  vtz.addSubcomponent(first)
  const groups = new Map<string, Transition[]>()
  for (const t of transitions) {
    const key = `${t.from}|${t.to}`
    groups.set(key, [...(groups.get(key) ?? []), t])
  }
  const lastYear = new Date(transitions[transitions.length - 1].at).getUTCFullYear()
  for (const list of groups.values()) {
    const { from, to } = list[0]
    const kind = to === minOffset ? 'standard' : 'daylight'
    const runs = yearlyRuns(list)
    for (const run of runs) {
      const sub = new ICAL.Component(kind)
      sub.addPropertyWithValue('dtstart', localWall(run.items[0].at, from))
      sub.addPropertyWithValue('tzoffsetfrom', utcOffset(from))
      sub.addPropertyWithValue('tzoffsetto', utcOffset(to))
      if (run.items.length > 1 && run.rule) {
        // Règle annuelle (forme standard : « dernier dimanche de mars à 02:00 »)
        const lastAt = run.items[run.items.length - 1].at
        // La dernière série, si elle atteint la fin de la plage, reste ouverte (règle en vigueur)
        const open = run === runs[runs.length - 1] && new Date(lastAt).getUTCFullYear() >= lastYear
        const recur: Record<string, unknown> = { freq: 'YEARLY', bymonth: [run.rule.month], byday: [run.rule.byday] }
        if (!open) recur.until = ICAL.Time.fromJSDate(new Date(lastAt), true)
        sub.addPropertyWithValue('rrule', ICAL.Recur.fromData(recur as never))
      }
      vtz.addSubcomponent(sub)
    }
  }
  return vtz
}

/**
 * Fuseau prêt à l'emploi pour écrire un événement : composant VTIMEZONE (à joindre au VCALENDAR)
 * et objet Timezone ical.js. Couvre de 2 ans avant à 30 ans après l'année de l'événement.
 */
export function zoneFor(tz: string, year: number): { component: Comp; zone: Zone } {
  const component = buildVTimezone(tz, year - 2, year + 30)
  const zone = new ICAL.Timezone(component)
  ICAL.TimezoneService.register(component)
  return { component, zone }
}
