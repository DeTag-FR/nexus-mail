import { addDays, format, isSameDay, startOfDay } from 'date-fns'
import type { Task, TaskInput } from '@shared/types'
import { locale } from '@/core/format'
import { intlLocale } from '@/core/i18n'
import { QUICK_WORDS, t as tr } from './i18n'

const isDateOnly = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s)

/** Échéance en date locale (un jour entier = minuit local) */
export function dueDate(t: Pick<Task, 'due'>): Date | undefined {
  if (!t.due) return undefined
  if (isDateOnly(t.due)) {
    const [y, m, d] = t.due.split('-').map(Number)
    return new Date(y, m - 1, d)
  }
  const d = new Date(t.due)
  return Number.isNaN(d.getTime()) ? undefined : d
}

export const hasTime = (t: Pick<Task, 'due'>): boolean => !!t.due && !isDateOnly(t.due)

/** Tâche ouverte dont l'échéance est en retard (date-heure dépassée, ou jour entier avant aujourd'hui) */
export function isOverdue(t: Task, now = new Date()): boolean {
  const d = dueDate(t)
  if (!d || t.completed) return false
  return hasTime(t) ? d.getTime() < now.getTime() : d < startOfDay(now)
}

/** Échéance aujourd'hui ou avant (retards compris) */
export function isDueByToday(t: Task, now = new Date()): boolean {
  const d = dueDate(t)
  return !!d && d < startOfDay(addDays(now, 1))
}

export function dueLabel(t: Task, now = new Date()): string {
  const d = dueDate(t)
  if (!d) return ''
  let day: string
  if (isSameDay(d, now)) day = tr.today
  else if (isSameDay(d, addDays(now, 1))) day = tr.tomorrow
  else if (isSameDay(d, addDays(now, -1))) day = tr.yesterday
  else day = format(d, d.getFullYear() === now.getFullYear() ? tr.dayShort : tr.dayYear, { locale })
  return hasTime(t) ? `${day} ${format(d, 'HH:mm')}` : day
}

/** Tri : échéance croissante (sans échéance en dernier), puis priorité (1 = haute), puis titre */
export function compareTasks(a: Task, b: Task): number {
  const da = dueDate(a)?.getTime() ?? Infinity
  const db = dueDate(b)?.getTime() ?? Infinity
  if (da !== db) return da < db ? -1 : 1
  const pa = a.priority || 10
  const pb = b.priority || 10
  if (pa !== pb) return pa - pb
  return a.summary.localeCompare(b.summary, intlLocale())
}

export function toInput(t: Task, over: Partial<TaskInput> = {}): TaskInput {
  return {
    listId: t.listId,
    id: t.id,
    etag: t.etag,
    uid: t.uid,
    summary: t.summary,
    description: t.description,
    due: t.due,
    start: t.start,
    completed: t.completed,
    priority: t.priority,
    percent: t.percent,
    status: t.status,
    categories: t.categories,
    parentUid: t.parentUid,
    url: t.url,
    ...over
  }
}

/** Date locale `YYYY-MM-DD` */
export const ymd = (d: Date): string => format(d, 'yyyy-MM-dd')

/** Échéance depuis les champs date + heure du formulaire (heure vide = jour entier) */
export function dueFromFields(date: string, time: string): string | undefined {
  if (!date) return undefined
  if (!time) return date
  const d = new Date(`${date}T${time}`)
  return Number.isNaN(d.getTime()) ? date : d.toISOString()
}

// ───────────────────────────── Saisie rapide ─────────────────────────────

/** Reconnaît les mots des quatre langues (le texte saisi peut n'être pas dans la langue de l'interface) */
const esc = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const alt = (words: string[]): string => [...words].sort((x, y) => y.length - x.length).map(esc).join('|')
const WEEKDAY_WORDS = QUICK_WORDS.weekdays.flat()
const DATE_WORD = new RegExp(
  `(?:^|\\s)(${alt([...QUICK_WORDS.today, ...QUICK_WORDS.tomorrow, ...QUICK_WORDS.afterTomorrow, ...WEEKDAY_WORDS])}|(\\d{1,2})([/.])(\\d{1,2})(?:\\3(\\d{2,4}))?\\.?)$`,
  'i'
)

/**
 * Repère une date en fin de titre (français, allemand, italien, anglais) : « demain » / « morgen » / « domani » / « tomorrow »,
 * « après-demain », « aujourd'hui », un jour de semaine (prochaine occurrence), « 12/03 », « 12.03. » ou « 12/03/2027 »,
 * éventuellement suivi de « 14h » / « 14h30 » / « 14:30 » / « 14 Uhr » (précédé ou non de « à » / « um » / « alle » / « at »).
 * Le fragment reconnu est retiré du titre. Sans reconnaissance : titre inchangé.
 */
export function parseQuickAdd(text: string, now = new Date()): { summary: string; due?: string } {
  let rest = text.trim()
  let time: string | undefined
  const tm = rest.match(/\s+(?:(?:à|um|alle|ore|at)\s+)?(\d{1,2})(?:(?:h|:)(\d{2})?|\s?Uhr)$/i)
  if (tm && Number(tm[1]) < 24 && Number(tm[2] ?? 0) < 60) {
    time = `${tm[1].padStart(2, '0')}:${tm[2] ?? '00'}`
    rest = rest.slice(0, tm.index).trim()
  }
  const today = startOfDay(now)
  let date: Date | undefined
  const m = rest.match(DATE_WORD)
  if (m) {
    const word = m[1].toLowerCase()
    if (QUICK_WORDS.today.includes(word)) date = today
    else if (QUICK_WORDS.tomorrow.includes(word)) date = addDays(today, 1)
    else if (QUICK_WORDS.afterTomorrow.includes(word)) date = addDays(today, 2)
    // Forme avec points (« 12.03. », « 12.03.2027 ») : le point final est exigé pour ne pas prendre « 2.5 » pour une date
    else if (m[2] && (m[3] === '/' || /\.$|\.\d{2,4}$/.test(m[1]))) {
      const day = Number(m[2])
      const month = Number(m[4])
      let year = m[5] ? Number(m[5]) : today.getFullYear()
      if (year < 100) year += 2000
      const d = new Date(year, month - 1, day)
      if (d.getMonth() === month - 1 && d.getDate() === day) {
        // Sans année : le prochain jour correspondant
        date = !m[5] && d < today ? new Date(year + 1, month - 1, day) : d
      }
    } else {
      const wd = QUICK_WORDS.weekdays.findIndex((names) => names.includes(word))
      if (wd >= 0) date = addDays(today, ((wd - today.getDay() + 6) % 7) + 1)
    }
    if (date) rest = rest.slice(0, m.index).trim()
  }
  if (!date) return { summary: text.trim() }
  if (!rest) return { summary: text.trim() }
  return { summary: rest, due: dueFromFields(ymd(date), time ?? '') }
}
