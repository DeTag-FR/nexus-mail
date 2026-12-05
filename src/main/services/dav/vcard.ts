import type { ContactInput, LabeledValue, PostalAddress } from '@shared/types'

/**
 * Parseur / générateur vCard 3.0 & 4.0 minimaliste.
 * À la modification :
 * - la version (3.0 ou 4.0) de la carte est conservée ;
 * - une ligne gérée dont la valeur n'a pas changé est recopiée telle quelle (groupe `item1.`,
 *   paramètres PREF/TYPE multiples, case postale, unités d'ORG, composants de N, UID `urn:uuid:`…) ;
 * - les propriétés non gérées (X-…, IMPP, etc.) sont conservées telles quelles.
 */

interface VProp {
  name: string // en majuscules, sans groupe
  group?: string
  params: Record<string, string[]>
  value: string
  raw: string
}

const MANAGED = new Set([
  'BEGIN', 'END', 'VERSION', 'PRODID', 'REV', 'UID',
  'FN', 'N', 'ORG', 'TITLE', 'EMAIL', 'TEL', 'ADR', 'URL', 'BDAY', 'NOTE', 'PHOTO', 'CATEGORIES'
])

function unfold(text: string): string[] {
  return text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n').filter((l) => l.trim() !== '')
}

function splitUnescaped(value: string, sep: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '\\' && i + 1 < value.length) {
      cur += ch + value[i + 1]
      i++
    } else if (ch === sep) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}

/** Découpe hors guillemets (valeurs de paramètres : `LABEL="a;b"`, `X-ADDRESS="1, rue"`) */
function splitQuoted(value: string, sep: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQuote = false
  for (const ch of value) {
    if (ch === '"') inQuote = !inQuote
    if (ch === sep && !inQuote) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}

/** RFC 6350 §3.4 / RFC 2426 §4 : \n ou \N → saut de ligne, \\ \, \; → caractère (en un seul passage) */
function unescape(v: string): string {
  return v.replace(/\\(.)/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
}

function escape(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([,;])/g, '\\$1')
}

function parseLine(line: string): VProp | null {
  // Trouve le premier ':' hors guillemets
  let inQuote = false
  let idx = -1
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inQuote = !inQuote
    else if (line[i] === ':' && !inQuote) {
      idx = i
      break
    }
  }
  if (idx === -1) return null
  const head = line.slice(0, idx)
  const value = line.slice(idx + 1)
  const [nameWithGroup, ...paramParts] = splitQuoted(head, ';')
  const dot = nameWithGroup.indexOf('.')
  const group = dot > -1 ? nameWithGroup.slice(0, dot) : undefined
  const name = (dot > -1 ? nameWithGroup.slice(dot + 1) : nameWithGroup).toUpperCase()
  const params: Record<string, string[]> = {}
  for (const p of paramParts) {
    const eq = p.indexOf('=')
    const key = (eq > -1 ? p.slice(0, eq) : 'TYPE').toUpperCase()
    let vals = splitQuoted(eq > -1 ? p.slice(eq + 1) : p, ',').map((s) => s.replace(/^"|"$/g, ''))
    // RFC 6350 §5.6 : TYPE="work,voice" = deux types
    if (key === 'TYPE') vals = vals.flatMap((v) => v.split(','))
    params[key] = [...(params[key] ?? []), ...vals]
  }
  return { name, group, params, value, raw: line }
}

function typeOf(p: VProp): string | undefined {
  const types = (p.params.TYPE ?? []).map((t) => t.toLowerCase()).filter((t) => !['internet', 'pref', 'voice', 'x400'].includes(t))
  return types[0]
}

const labeledValue = (p: VProp): string => unescape(p.value).replace(/^(mailto|tel):/i, '')

function orgOf(p: VProp): string | undefined {
  return splitUnescaped(p.value, ';').map(unescape).filter(Boolean).join(' – ') || undefined
}

function addressOf(p: VProp): PostalAddress {
  const parts = splitUnescaped(p.value, ';').map(unescape)
  return {
    type: typeOf(p),
    // Case postale et complément d'adresse sont affichés avec la rue (sinon ils seraient perdus à la modification)
    street: [parts[0], parts[1], parts[2]].filter(Boolean).join('\n') || undefined,
    city: parts[3] || undefined,
    region: parts[4] || undefined,
    postalCode: parts[5] || undefined,
    country: parts[6] || undefined
  }
}

function photoOf(p: VProp): string | undefined {
  if (/^data:/i.test(p.value)) return p.value
  if ((p.params.ENCODING ?? []).some((e) => /^b(ase64)?$/i.test(e))) {
    const t = (p.params.TYPE?.[0] ?? 'jpeg').toLowerCase()
    const mime = t.includes('/') ? t : `image/${t === 'jpg' ? 'jpeg' : t}`
    return `data:${mime};base64,${p.value.replace(/\s+/g, '')}`
  }
  return undefined // URL distante : non affichée, conservée telle quelle
}

function birthdayOf(value: string | undefined): string | undefined {
  let b = value?.trim()
  if (b && /^\d{8}/.test(b)) b = `${b.slice(0, 4)}-${b.slice(4, 6)}-${b.slice(6, 8)}`
  return b ? b.slice(0, 10) : undefined
}

function nameParts(p: VProp | undefined): string[] {
  return p ? splitUnescaped(p.value, ';').map(unescape) : []
}

export function parseVCard(text: string): Omit<ContactInput, 'id' | 'etag'> & { uid: string } {
  const props = unfold(text).map(parseLine).filter((p): p is VProp => !!p)
  const get = (name: string): VProp | undefined => props.find((p) => p.name === name)
  const all = (name: string): VProp[] => props.filter((p) => p.name === name)

  const n = nameParts(get('N'))
  const lastName = n[0] || undefined
  const firstName = n[1] || undefined
  const fn = get('FN') ? unescape(get('FN')!.value) : ''
  const org = get('ORG') ? orgOf(get('ORG')!) : undefined

  const labeled = (name: string): LabeledValue[] =>
    all(name)
      .map((p) => ({ type: typeOf(p), value: labeledValue(p) }))
      .filter((v) => v.value)

  const ph = all('PHOTO').map(photoOf).find(Boolean)

  return {
    uid: get('UID')?.value.replace(/^urn:uuid:/i, '') ?? '',
    addressBookId: '',
    fullName: fn || [firstName, lastName].filter(Boolean).join(' ') || org || labeled('EMAIL')[0]?.value || 'Sans nom',
    firstName,
    lastName,
    organization: org,
    title: get('TITLE') ? unescape(get('TITLE')!.value) : undefined,
    emails: labeled('EMAIL'),
    phones: labeled('TEL'),
    addresses: all('ADR').map(addressOf),
    urls: all('URL').map((p) => unescape(p.value)),
    birthday: birthdayOf(get('BDAY')?.value),
    note: get('NOTE') ? unescape(get('NOTE')!.value) : undefined,
    photo: ph,
    categories: all('CATEGORIES').flatMap((p) => splitUnescaped(p.value, ',').map(unescape)).filter(Boolean)
  }
}

/** Octets UTF-8 d'un point de code */
const utf8Len = (cp: number): number => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4)

/** RFC 6350 §3.2 : lignes de 75 octets au plus, sans couper un caractère multi-octet */
function fold(line: string): string {
  const out: string[] = []
  let cur = ''
  let bytes = 0
  for (const ch of line) {
    const len = utf8Len(ch.codePointAt(0)!)
    if (bytes + len > 75) {
      out.push(cur)
      cur = ' '
      bytes = 1
    }
    cur += ch
    bytes += len
  }
  out.push(cur)
  return out.join('\r\n')
}

/** En-tête (groupe, nom, paramètres) d'une ligne existante, pour y mettre une nouvelle valeur */
function headOf(p: VProp, omit: string[] = []): string {
  if (!omit.length) return p.raw.slice(0, p.raw.length - p.value.length - 1)
  let head = (p.group ? `${p.group}.` : '') + p.raw.slice(p.group ? p.group.length + 1 : 0).split(/[;:]/)[0]
  for (const [key, vals] of Object.entries(p.params)) {
    if (omit.includes(key)) continue
    head += `;${key}=${vals.map((v) => (/[;:,"]/.test(v) ? `"${v.replace(/"/g, "'")}"` : v)).join(',')}`
  }
  return head
}

/**
 * Associe les nouvelles valeurs aux lignes précédentes : d'abord à l'identique (ligne recopiée),
 * puis à la même position avec le même type (en-tête et groupe repris, valeur remplacée).
 */
/** Ligne existante dont seule la valeur change (garde le groupe pour les libellés Apple) */
function withValue(p: VProp, value: string, omit: string[] = []): VProp {
  return { ...p, value, raw: `${headOf(p, omit)}:${value}` }
}

function matchPrevious<T>(items: T[], olds: VProp[], same: (it: T, p: VProp) => boolean, sameKind: (it: T, p: VProp) => boolean): (VProp | undefined)[] {
  const used = new Set<VProp>()
  const exact = items.map((it) => {
    const p = olds.find((o) => !used.has(o) && same(it, o))
    if (p) used.add(p)
    return p
  })
  return items.map((it, i) => {
    if (exact[i]) return exact[i]
    const p = olds[i] && !used.has(olds[i]) && sameKind(it, olds[i]) ? olds[i] : undefined
    if (p) used.add(p)
    return p
  })
}

const sameType = (type: string | undefined, p: VProp): boolean => (type ?? '').toLowerCase() === (typeOf(p) ?? '')

export function buildVCard(c: ContactInput & { uid: string }, previous?: string): string {
  const prev = previous ? unfold(previous).map(parseLine).filter((p): p is VProp => !!p) : []
  const prevAll = (name: string): VProp[] => prev.filter((p) => p.name === name)
  const prevOne = (name: string): VProp | undefined => prevAll(name)[0]
  const v4 = prevOne('VERSION')?.value.trim() === '4.0'
  const emitted: (string | VProp)[] = []

  const prevUid = prevOne('UID')
  emitted.push(prevUid && prevUid.value.replace(/^urn:uuid:/i, '') === c.uid ? prevUid : `UID:${c.uid}`)

  const fullName = c.fullName || [c.firstName, c.lastName].filter(Boolean).join(' ') || 'Sans nom'
  const prevFn = prevOne('FN')
  emitted.push(prevFn && unescape(prevFn.value) === fullName ? prevFn : `FN:${escape(fullName)}`)

  // N : nom;prénom;autres prénoms;titre;suffixe — les trois derniers ne sont pas éditables, on les garde
  const prevN = prevOne('N')
  const oldN = nameParts(prevN)
  const newN = [c.lastName ?? '', c.firstName ?? '', oldN[2] ?? '', oldN[3] ?? '', oldN[4] ?? '']
  if (prevN && newN.every((v, i) => v === (oldN[i] ?? ''))) emitted.push(prevN)
  else emitted.push(prevN ? withValue(prevN, newN.map(escape).join(';')) : `N:${newN.map(escape).join(';')}`)

  if (c.organization) {
    const prevOrg = prevOne('ORG')
    emitted.push(prevOrg && orgOf(prevOrg) === c.organization ? prevOrg : `ORG:${escape(c.organization)}`)
  }
  if (c.title) {
    const prevTitle = prevOne('TITLE')
    emitted.push(prevTitle && unescape(prevTitle.value) === c.title ? prevTitle : `TITLE:${escape(c.title)}`)
  }

  const emails = c.emails.map((e) => ({ ...e, value: e.value.trim() })).filter((e) => e.value)
  const oldEmails = prevAll('EMAIL').filter((p) => labeledValue(p))
  matchPrevious(emails, oldEmails, (e, p) => labeledValue(p) === e.value && sameType(e.type, p), (e, p) => sameType(e.type, p)).forEach((p, i) => {
    const e = emails[i]
    if (p && labeledValue(p) === e.value) emitted.push(p)
    else if (p) emitted.push(withValue(p, `${/^mailto:/i.test(p.value) ? 'mailto:' : ''}${e.value}`))
    else if (v4) emitted.push(`EMAIL${e.type ? ';TYPE=' + e.type.toLowerCase() : ''}:${e.value}`)
    else emitted.push(`EMAIL;TYPE=INTERNET${e.type ? ',' + e.type.toUpperCase() : ''}:${e.value}`)
  })

  const phones = c.phones.map((t) => ({ ...t, value: t.value.trim() })).filter((t) => t.value)
  const oldPhones = prevAll('TEL').filter((p) => labeledValue(p))
  matchPrevious(phones, oldPhones, (t, p) => labeledValue(p) === t.value && sameType(t.type, p), (t, p) => sameType(t.type, p)).forEach((p, i) => {
    const t = phones[i]
    if (p && labeledValue(p) === t.value) emitted.push(p)
    else if (p) emitted.push(withValue(p, /^tel:/i.test(p.value) ? 'tel:' + t.value.replace(/\s+/g, '-') : escape(t.value)))
    else emitted.push(`TEL${t.type ? ';TYPE=' + (v4 ? t.type.toLowerCase() : t.type.toUpperCase()) : ''}:${escape(t.value)}`)
  })

  const addresses = c.addresses.filter((a) => a.street || a.city || a.postalCode || a.country)
  const sameAddress = (a: PostalAddress, p: VProp): boolean => {
    const o = addressOf(p)
    return (['type', 'street', 'city', 'region', 'postalCode', 'country'] as const).every((k) => (a[k] || undefined) === (k === 'type' ? typeOf(p) : o[k]))
  }
  matchPrevious(addresses, prevAll('ADR'), sameAddress, (a, p) => sameType(a.type, p)).forEach((p, i) => {
    const a = addresses[i]
    if (p && sameAddress(a, p)) return void emitted.push(p)
    const value = ['', '', a.street ?? '', a.city ?? '', a.region ?? '', a.postalCode ?? '', a.country ?? ''].map(escape).join(';')
    // LABEL (adresse mise en forme, vCard 4) devient faux si l'adresse change
    if (p) emitted.push(withValue(p, value, ['LABEL']))
    else emitted.push(`ADR${a.type ? ';TYPE=' + (v4 ? a.type.toLowerCase() : a.type.toUpperCase()) : ''}:${value}`)
  })

  const urls = c.urls.filter(Boolean)
  matchPrevious(urls, prevAll('URL'), (u, p) => unescape(p.value) === u, () => true).forEach((p, i) => {
    if (p && unescape(p.value) === urls[i]) emitted.push(p)
    else emitted.push(p ? withValue(p, urls[i]) : `URL:${urls[i]}`)
  })

  if (c.birthday) {
    const prevB = prevOne('BDAY')
    if (prevB && birthdayOf(prevB.value) === c.birthday) emitted.push(prevB)
    // vCard 4 (RFC 6350 §4.3.1) : format ISO 8601 de base (19850312)
    else emitted.push(`BDAY:${v4 && /^\d{4}-\d{2}-\d{2}$/.test(c.birthday) ? c.birthday.replace(/-/g, '') : c.birthday}`)
  }
  if (c.note) {
    const prevNote = prevOne('NOTE')
    emitted.push(prevNote && unescape(prevNote.value) === c.note ? prevNote : `NOTE:${escape(c.note)}`)
  }
  if (c.categories.length) {
    const old = prevAll('CATEGORIES')
    const oldCats = old.flatMap((p) => splitUnescaped(p.value, ',').map(unescape)).filter(Boolean)
    if (old.length && oldCats.join('\n') === c.categories.join('\n')) emitted.push(...old)
    else emitted.push(`CATEGORIES:${c.categories.map(escape).join(',')}`)
  }

  const oldPhotos = prevAll('PHOTO')
  if (c.photo) {
    const same = oldPhotos.find((p) => photoOf(p) === c.photo)
    const m = /^data:(image\/[\w.+-]+);base64,(.*)$/i.exec(c.photo)
    if (same) emitted.push(same)
    else if (v4) emitted.push(`PHOTO:${c.photo}`)
    else if (m) emitted.push(`PHOTO;ENCODING=b;TYPE=${m[1].slice(6).toUpperCase()}:${m[2]}`)
  } else {
    // Photo par URL : jamais affichée, donc pas supprimée par l'utilisateur
    emitted.push(...oldPhotos.filter((p) => !photoOf(p)))
  }

  // Propriétés non gérées de la version précédente. Un groupe Apple (item1.EMAIL + item1.X-ABLabel)
  // dont la propriété gérée a disparu perd aussi ses lignes annexes (libellé orphelin).
  const keptGroups = new Set(emitted.map((e) => (typeof e === 'string' ? undefined : e.group)).filter(Boolean))
  const managedGroups = new Set(prev.filter((p) => MANAGED.has(p.name) && p.group).map((p) => p.group))
  for (const p of prev) {
    if (MANAGED.has(p.name)) continue
    if (p.group && managedGroups.has(p.group) && !keptGroups.has(p.group)) continue
    emitted.push(p)
  }

  const lines = [
    'BEGIN:VCARD',
    v4 ? 'VERSION:4.0' : 'VERSION:3.0',
    'PRODID:-//Nexus//Nexus Mail//FR',
    ...emitted.map((e) => (typeof e === 'string' ? e : e.raw)),
    `REV:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`,
    'END:VCARD'
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

/**
 * Copie d'une vCard sous un autre UID (« Copier vers… ») : seules les lignes UID de la carte (lignes de
 * continuation comprises) sont remplacées, tout le reste est recopié octet pour octet. Le nom de propriété,
 * le groupe, les paramètres et la forme `urn:uuid:` de l'original sont conservés. Une carte sans UID en
 * reçoit un juste avant son END:VCARD. Les cartes imbriquées (AGENT en vCard 2.1) ne sont pas touchées.
 */
export function withVCardUid(raw: string, uid: string): string {
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const lines = raw.split(/\r\n|\n|\r/)
  const out: string[] = []
  let depth = 0
  let found = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^BEGIN:VCARD\s*$/i.test(line)) depth++
    else if (/^END:VCARD\s*$/i.test(line)) {
      if (depth === 1 && !found) {
        out.push(`UID:${uid}`)
        found = true
      }
      depth--
    } else if (depth === 1 && /^(?:[A-Za-z0-9-]+\.)?UID[;:]/i.test(line)) {
      // Ligne logique : la ligne et ses continuations (repliées par une espace ou une tabulation)
      let logical = line
      while (i + 1 < lines.length && /^[ \t]/.test(lines[i + 1])) logical += lines[++i].slice(1)
      let inQuote = false
      let colon = -1
      for (let k = 0; k < logical.length && colon < 0; k++) {
        if (logical[k] === '"') inQuote = !inQuote
        else if (logical[k] === ':' && !inQuote) colon = k
      }
      if (colon < 0) {
        // Ligne mal formée (pas de valeur) : remplacée entièrement
        out.push(`UID:${uid}`)
        found = true
        continue
      }
      const urn = /^urn:uuid:/i.test(logical.slice(colon + 1)) ? 'urn:uuid:' : ''
      out.push(`${logical.slice(0, colon)}:${urn}${uid}`)
      found = true
      continue
    }
    out.push(line)
  }
  return out.join(eol)
}
