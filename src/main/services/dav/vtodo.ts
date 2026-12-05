import ICAL from 'ical.js'
import { randomUUID } from 'node:crypto'
import type { Task, TaskInput, TaskStatus } from '@shared/types'
import { t as tmsg } from './i18n.ts'
import { buildVTimezone, isIanaZone, offsetMinutes, systemTimezone, zoneFor } from './vtimezone.ts'

type Comp = InstanceType<typeof ICAL.Component>
type Time = InstanceType<typeof ICAL.Time>

/**
 * Conversion iCalendar VTODO ⇄ Task.
 * - Lecture : DUE/DTSTART en `YYYY-MM-DD` (jour entier) ou ISO UTC ; DURATION sans DUE n'est pas interprétée (conservée).
 * - Création : échéance horaire écrite dans le fuseau du système (TZID + VTIMEZONE), repli en UTC.
 * - Modification : le fuseau d'origine (TZID ou UTC) est conservé ; les propriétés inconnues sont recopiées telles quelles.
 */

const isDateOnly = (iso: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(iso)

function registerTimezones(root: Comp): void {
  for (const vtz of root.getAllSubcomponents('vtimezone')) {
    try {
      ICAL.TimezoneService.register(vtz)
    } catch {
      /* fuseau invalide : l'heure sera considérée locale */
    }
  }
  for (const comp of root.getAllSubcomponents('vtodo')) {
    for (const prop of comp.getAllProperties()) {
      const tzid = prop.getParameter('tzid')
      if (typeof tzid !== 'string' || ICAL.TimezoneService.has(tzid) || !isIanaZone(tzid)) continue
      const raw = (prop as unknown as { jCal: unknown[] }).jCal[3]
      const y = Number(String(raw ?? '').slice(0, 4)) || new Date().getUTCFullYear()
      try {
        ICAL.TimezoneService.register(buildVTimezone(tzid, y - 1, Math.max(y, new Date().getUTCFullYear()) + 30))
      } catch {
        /* ignoré */
      }
    }
  }
}

function timeToIso(t: Time): string {
  if (t.isDate) return `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`
  return t.toJSDate().toISOString()
}

const iso = (v: unknown): string | undefined => (v && typeof (v as Time).year === 'number' ? timeToIso(v as Time) : undefined)

function textOf(c: Comp, name: string): string {
  return String(c.getFirstPropertyValue(name) ?? '')
}

function categoriesOf(c: Comp): string[] {
  const out: string[] = []
  for (const p of c.getAllProperties('categories')) {
    for (const v of p.getValues()) if (typeof v === 'string' && v.trim()) out.push(v.trim())
  }
  return out
}

function parentOf(c: Comp): string | undefined {
  for (const p of c.getAllProperties('related-to')) {
    const type = String(p.getParameter('reltype') ?? 'PARENT').toUpperCase()
    if (type === 'PARENT') return String(p.getFirstValue() ?? '') || undefined
  }
  return undefined
}

function statusOf(c: Comp): TaskStatus {
  const s = textOf(c, 'status').toUpperCase()
  if (s === 'COMPLETED' || s === 'CANCELLED' || s === 'IN-PROCESS' || s === 'NEEDS-ACTION') return s
  return c.getFirstProperty('completed') ? 'COMPLETED' : 'NEEDS-ACTION'
}

/** Premier VTODO sans RECURRENCE-ID d'un objet (les tâches récurrentes ne sont pas développées) */
function mainTodo(root: Comp): Comp | undefined {
  const all = root.getAllSubcomponents('vtodo')
  return all.find((t) => !t.hasProperty('recurrence-id')) ?? all[0]
}

export interface TodoCtx {
  url: string
  etag?: string
  listId: string
}

/** Lit un objet iCalendar contenant un VTODO ; undefined si aucun */
export function parseTodo(data: string, ctx: TodoCtx): Task | undefined {
  const root = new ICAL.Component(ICAL.parse(data))
  registerTimezones(root)
  const t = mainTodo(root)
  if (!t) return undefined
  const status = statusOf(t)
  const percent = t.getFirstPropertyValue('percent-complete')
  const priority = Number(t.getFirstPropertyValue('priority') ?? 0)
  return {
    id: ctx.url,
    listId: ctx.listId,
    uid: textOf(t, 'uid') || ctx.url,
    etag: ctx.etag,
    summary: textOf(t, 'summary') || tmsg.untitled,
    description: textOf(t, 'description') || undefined,
    due: iso(t.getFirstPropertyValue('due')),
    start: iso(t.getFirstPropertyValue('dtstart')),
    completed: status === 'COMPLETED',
    completedAt: iso(t.getFirstPropertyValue('completed')),
    priority: Number.isFinite(priority) ? Math.min(9, Math.max(0, Math.round(priority))) : 0,
    percent: percent === null || percent === undefined ? undefined : Number(percent),
    status,
    categories: categoriesOf(t),
    parentUid: parentOf(t),
    url: textOf(t, 'url') || undefined,
    created: iso(t.getFirstPropertyValue('created')),
    modified: iso(t.getFirstPropertyValue('last-modified'))
  }
}

// ───────────────────────────── Écriture ─────────────────────────────

/** Heure `ms` exprimée dans le fuseau IANA `tz` (heure murale) ; undefined si la relecture ne redonne pas `ms` */
function inZone(ms: number, tz: string, zone: InstanceType<typeof ICAL.Timezone>): Time | undefined {
  const w = new Date(ms + offsetMinutes(tz, ms) * 60_000)
  const t = ICAL.Time.fromData(
    {
      year: w.getUTCFullYear(),
      month: w.getUTCMonth() + 1,
      day: w.getUTCDate(),
      hour: w.getUTCHours(),
      minute: w.getUTCMinutes(),
      second: w.getUTCSeconds(),
      isDate: false
    },
    zone
  )
  return t.toUnixTime() === Math.floor(ms / 1000) ? t : undefined
}

function writeTime(comp: Comp, name: string, t: Time): void {
  comp.removeAllProperties(name)
  const p = new ICAL.Property(name)
  const z = t.zone
  if (z && z !== ICAL.Timezone.utcTimezone && z !== ICAL.Timezone.localTimezone && z.tzid && z.tzid !== 'UTC') p.setParameter('tzid', z.tzid)
  p.setValue(t)
  comp.addProperty(p)
}

/**
 * Écrit DUE ou DTSTART. `root` reçoit le VTIMEZONE si on en génère un.
 * Fuseau choisi : celui de l'ancienne valeur (TZID ou UTC), sinon celui du système, sinon UTC.
 */
function setWhen(root: Comp, todo: Comp, name: 'due' | 'dtstart', value: string | undefined): void {
  const old = todo.getFirstPropertyValue(name) as Time | null
  if (!value) {
    todo.removeAllProperties(name)
    return
  }
  if (old && iso(old) === value) return // inchangé : propriété intacte
  if (isDateOnly(value)) {
    writeTime(todo, name, ICAL.Time.fromDateString(value))
    return
  }
  const ms = new Date(value).getTime()
  if (Number.isNaN(ms)) throw new Error(tmsg.invalidDate)
  const utc = (): Time => ICAL.Time.fromJSDate(new Date(ms), true)
  const oldTz = old && !old.isDate && old.zone && old.zone.tzid && old.zone !== ICAL.Timezone.localTimezone ? old.zone.tzid : undefined
  if (old && !old.isDate && oldTz === 'UTC') return writeTime(todo, name, utc())
  if (oldTz && oldTz !== 'floating' && ICAL.TimezoneService.has(oldTz) && isIanaZone(oldTz)) {
    const t = inZone(ms, oldTz, ICAL.TimezoneService.get(oldTz))
    if (t) return writeTime(todo, name, t)
  }
  if (old && !old.isDate) return writeTime(todo, name, utc()) // flottante ou inconnue : UTC
  const tz = systemTimezone()
  if (tz) {
    try {
      const { component, zone } = zoneFor(tz, new Date(ms).getUTCFullYear())
      const t = inZone(ms, tz, zone)
      if (t) {
        if (!root.getAllSubcomponents('vtimezone').some((v) => v.getFirstPropertyValue('tzid') === tz)) root.addSubcomponent(component)
        return writeTime(todo, name, t)
      }
    } catch (err) {
      console.warn('[vtodo] fuseau système inutilisable, écriture en UTC :', (err as Error).message)
    }
  }
  writeTime(todo, name, utc())
}

function setText(c: Comp, name: string, value: string | undefined): void {
  const next = value && value.trim() ? value : ''
  if (textOf(c, name) === next && c.getAllProperties(name).length <= 1) return
  c.removeAllProperties(name)
  if (next) c.addPropertyWithValue(name, next)
}

function setCategories(c: Comp, cats: string[]): void {
  const next = cats.map((x) => x.trim()).filter(Boolean)
  const cur = categoriesOf(c)
  if (cur.length === next.length && cur.every((x, i) => x === next[i])) return
  c.removeAllProperties('categories')
  if (next.length) {
    const p = new ICAL.Property('categories')
    p.setValues(next)
    c.addProperty(p)
  }
}

function setParent(c: Comp, uid: string | undefined): void {
  if (parentOf(c) === uid) return
  const keep = c.getAllProperties('related-to').filter((p) => String(p.getParameter('reltype') ?? 'PARENT').toUpperCase() !== 'PARENT')
  c.removeAllProperties('related-to')
  for (const p of keep) c.addProperty(p)
  if (uid) c.addPropertyWithValue('related-to', uid)
}

function applyTodo(root: Comp, todo: Comp, input: TaskInput): void {
  setText(todo, 'summary', input.summary.trim() || tmsg.untitled)
  setText(todo, 'description', input.description)
  setText(todo, 'url', input.url)
  setWhen(root, todo, 'due', input.due)
  setWhen(root, todo, 'dtstart', input.start)
  setCategories(todo, input.categories)
  setParent(todo, input.parentUid)

  const priority = Math.min(9, Math.max(0, Math.round(input.priority || 0)))
  if (Number(todo.getFirstPropertyValue('priority') ?? 0) !== priority) {
    todo.removeAllProperties('priority')
    if (priority) todo.addPropertyWithValue('priority', priority)
  }

  const prevStatus = statusOf(todo)
  const now = ICAL.Time.fromJSDate(new Date(), true)
  let percent = input.percent
  let status: TaskStatus
  if (input.completed) {
    status = 'COMPLETED'
    percent = 100
    if (prevStatus !== 'COMPLETED' || !todo.hasProperty('completed')) todo.updatePropertyWithValue('completed', now)
  } else {
    todo.removeAllProperties('completed')
    if (percent === 100) percent = undefined
    status = input.status && input.status !== 'COMPLETED' ? input.status : percent ? 'IN-PROCESS' : 'NEEDS-ACTION'
  }
  todo.updatePropertyWithValue('status', status)
  if (percent === undefined) todo.removeAllProperties('percent-complete')
  else todo.updatePropertyWithValue('percent-complete', Math.min(100, Math.max(0, Math.round(percent))))

  todo.updatePropertyWithValue('dtstamp', now)
  todo.updatePropertyWithValue('last-modified', now)
}

/** Crée un nouvel objet iCalendar contenant un VTODO */
export function createTodoIcs(input: TaskInput): { uid: string; ics: string } {
  const uid = input.uid ?? randomUUID()
  const cal = new ICAL.Component('vcalendar')
  cal.addPropertyWithValue('prodid', '-//Nexus//Nexus Mail//FR')
  cal.addPropertyWithValue('version', '2.0')
  cal.addPropertyWithValue('calscale', 'GREGORIAN')
  const todo = new ICAL.Component('vtodo')
  todo.addPropertyWithValue('uid', uid)
  todo.addPropertyWithValue('created', ICAL.Time.fromJSDate(new Date(), true))
  cal.addSubcomponent(todo)
  applyTodo(cal, todo, input)
  return { uid, ics: cal.toString() }
}

/** Applique `input` à un objet existant ; ce qui n'est pas géré (X-…, alarmes, RRULE…) est conservé tel quel */
export function updateTodoIcs(data: string, input: TaskInput): string {
  const root = new ICAL.Component(ICAL.parse(data))
  registerTimezones(root)
  const todo = mainTodo(root)
  if (!todo) throw new Error(tmsg.noTodo)
  applyTodo(root, todo, input)
  return root.toString()
}
