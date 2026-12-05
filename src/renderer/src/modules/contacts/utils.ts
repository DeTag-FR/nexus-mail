import { format, parseISO, isValid } from 'date-fns'
import { locale } from '@/core/format'
import type { Contact, ContactInput, PostalAddress } from '@shared/types'
import { t as tr } from './i18n'

/** Minuscules sans accents, pour la recherche */
export function norm(s: string | undefined): string {
  return (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export type TypeKey = 'cell' | 'home' | 'work' | 'other'

export function typeKey(type: string | undefined): TypeKey {
  const t = (type ?? '').toLowerCase()
  if (t.includes('cell') || t.includes('mobile')) return 'cell'
  if (t.includes('home') || t.includes('domicile')) return 'home'
  if (t.includes('work') || t.includes('travail')) return 'work'
  return 'other'
}

export const TYPE_LABELS: Record<TypeKey, string> = { cell: tr.typeCell, home: tr.typeHome, work: tr.typeWork, other: tr.typeOther }
export const PHONE_TYPES: TypeKey[] = ['cell', 'home', 'work', 'other']
export const EMAIL_TYPES: TypeKey[] = ['home', 'work', 'other']

export const typeLabel = (type: string | undefined): string => TYPE_LABELS[typeKey(type)]

export function displayName(c: Pick<Contact, 'fullName' | 'firstName' | 'lastName' | 'organization' | 'emails'>): string {
  return (
    c.fullName?.trim() ||
    [c.firstName, c.lastName].filter(Boolean).join(' ').trim() ||
    c.organization?.trim() ||
    c.emails[0]?.value ||
    tr.noName
  )
}

/** Clé de tri : nom de famille puis prénom si disponibles */
export function sortKey(c: Contact): string {
  return norm(c.lastName ? `${c.lastName} ${c.firstName ?? ''}` : displayName(c))
}

export function letterOf(c: Contact): string {
  const ch = sortKey(c).charAt(0).toUpperCase()
  return /[A-Z]/.test(ch) ? ch : '#'
}

export function searchText(c: Contact): string {
  return norm(
    [displayName(c), c.organization, c.title, ...c.emails.map((e) => e.value), ...c.phones.map((p) => p.value)].join(' ')
  )
}

export function matchesQuery(c: Contact, q: string): boolean {
  const n = norm(q).trim()
  if (!n) return true
  const text = searchText(c)
  const digits = n.replace(/[\s.\-()]/g, '')
  const phoneText = c.phones.map((p) => p.value.replace(/[\s.\-()]/g, '')).join(' ')
  return n.split(/\s+/).every((w) => text.includes(w)) || (digits.length >= 3 && phoneText.includes(digits))
}

export function formatBirthday(b: string | undefined): string | undefined {
  if (!b) return undefined
  const d = parseISO(b)
  return isValid(d) ? format(d, tr.birthdayFormat, { locale }) : b
}

/** Adresse sur plusieurs lignes */
export function addressLines(a: PostalAddress): string[] {
  const cityLine = [a.postalCode, a.city].filter(Boolean).join(' ')
  return [a.street, cityLine, a.region, a.country].map((s) => s?.trim()).filter((s): s is string => !!s)
}

export function isEmptyAddress(a: PostalAddress): boolean {
  return addressLines(a).length === 0
}

export function emptyInput(): ContactInput {
  return {
    addressBookId: '',
    fullName: '',
    firstName: '',
    lastName: '',
    organization: '',
    title: '',
    emails: [],
    phones: [],
    addresses: [],
    urls: [],
    birthday: '',
    note: '',
    photo: undefined,
    categories: []
  }
}

export function autoFullName(first: string, last: string): string {
  return [first, last].map((s) => s.trim()).filter(Boolean).join(' ')
}

export function normalizeUrl(u: string): string {
  return /^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`
}
