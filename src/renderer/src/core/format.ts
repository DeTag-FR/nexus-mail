import { format, isSameYear, isToday, isYesterday, isThisWeek, type Locale } from 'date-fns'
import { de, enGB, fr, it } from 'date-fns/locale'
import type { MailAddress } from '@shared/types'
import { defineMessages, getLang, type Lang } from '@shared/i18n'

const DATE_LOCALES: Record<Lang, Locale> = { fr, de, it, en: enGB }

/** Locale date-fns de la langue de l'interface (fixée au chargement de la fenêtre) */
export const locale: Locale = DATE_LOCALES[getLang()]

const t = defineMessages({
  fr: {
    yesterday: 'Hier',
    /** Motif date-fns : « vendredi 4 décembre 2026 à 14:30 » */
    fullDate: "EEEE d MMMM yyyy 'à' HH:mm",
    shortDate: 'dd/MM/yyyy',
    dayMonth: 'd MMM',
    units: ['o', 'Ko', 'Mo', 'Go']
  },
  de: {
    yesterday: 'Gestern',
    fullDate: "EEEE, d. MMMM yyyy 'um' HH:mm",
    shortDate: 'dd.MM.yyyy',
    dayMonth: 'd. MMM',
    units: ['B', 'KB', 'MB', 'GB']
  },
  it: {
    yesterday: 'Ieri',
    fullDate: "EEEE d MMMM yyyy 'alle' HH:mm",
    shortDate: 'dd/MM/yyyy',
    dayMonth: 'd MMM',
    units: ['B', 'KB', 'MB', 'GB']
  },
  en: {
    yesterday: 'Yesterday',
    fullDate: "EEEE d MMMM yyyy 'at' HH:mm",
    shortDate: 'dd/MM/yyyy',
    dayMonth: 'd MMM',
    units: ['B', 'KB', 'MB', 'GB']
  }
})

export function formatListDate(ts: number): string {
  const d = new Date(ts)
  if (isToday(d)) return format(d, 'HH:mm')
  if (isYesterday(d)) return t.yesterday
  if (isThisWeek(d, { weekStartsOn: 1 })) return format(d, 'EEEE', { locale })
  if (isSameYear(d, new Date())) return format(d, t.dayMonth, { locale })
  return format(d, t.shortDate)
}

export function formatFullDate(ts: number): string {
  return format(new Date(ts), t.fullDate, { locale })
}

export function formatSize(bytes: number): string {
  const [b, k, m, g] = t.units
  if (bytes < 1024) return `${bytes} ${b}`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} ${k}`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} ${m}`
  return `${(bytes / 1024 ** 3).toFixed(1)} ${g}`
}

export function addressLabel(a?: MailAddress): string {
  if (!a) return ''
  return a.name?.trim() || a.address
}

export function addressFull(a: MailAddress): string {
  return a.name ? `${a.name} <${a.address}>` : a.address
}

export function initials(name: string): string {
  const parts = name.replace(/[<>"@].*$/, '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/** Couleur stable dérivée d'une chaîne (avatars) */
export function colorFor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return `hsl(${h % 360} 55% 52%)`
}

/** Analyse « Nom <adresse> », « adresse » ou une liste séparée par virgules/points-virgules */
export function parseAddressList(input: string): MailAddress[] {
  return input
    .split(/[;,](?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = /^"?([^"<]*)"?\s*<([^>]+)>$/.exec(s)
      return m ? { name: m[1].trim() || undefined, address: m[2].trim() } : { address: s }
    })
}

export function isValidEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
}
