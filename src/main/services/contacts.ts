import { randomUUID } from 'node:crypto'
import type { DAVAddressBook, DAVClient } from 'tsdav'
import type { Handlers } from '@shared/ipc'
import type { AddressBook, Contact, MailAddress } from '@shared/types'
import { listAccounts } from '../store/accounts'
import { JsonFile } from '../store/jsonFile'
import { emit } from '../ipc'
import { displayName, fetchCollectionRights, getDav } from './dav/client'
import { t as dm } from './dav/i18n'
import { intlLocale } from '@shared/i18n'
import { buildVCard, parseVCard, withVCardUid } from './dav/vcard'

/**
 * Contacts CardDAV : cache local (fichier JSON) pour un affichage instantané,
 * rafraîchi depuis les serveurs à la demande.
 */
interface CachedContact extends Contact {
  raw: string
}

interface ContactsCache {
  books: (AddressBook & { raw: DAVAddressBook })[]
  contacts: CachedContact[]
  updatedAt: number
}

const cacheFile = new JsonFile<ContactsCache>('cache/contacts.json', () => ({ books: [], contacts: [], updatedAt: 0 }))
/** Adresses collectées automatiquement (destinataires des messages envoyés) */
const collectedFile = new JsonFile<Record<string, { name?: string; count: number; last: number }>>('cache/collected.json', () => ({}))

let refreshing: Promise<ContactsCache> | undefined

async function refreshAll(): Promise<ContactsCache> {
  refreshing ??= (async () => {
    const books: ContactsCache['books'] = []
    const contacts: CachedContact[] = []
    const previous = cacheFile.read()
    for (const account of listAccounts()) {
      if (!account.dav?.carddavUrl) continue
      try {
        const dav = await getDav(account.id, 'carddav')
        const davBooks = await dav.fetchAddressBooks()
        const rights = await fetchCollectionRights(dav, dav.account?.homeUrl)
        for (const b of davBooks) {
          const r = rights.get(b.url)
          const book = {
            id: b.url,
            accountId: account.id,
            name: displayName(b.displayName, b.url),
            readOnly: r?.readOnly ?? false,
            canAdd: r?.canAdd ?? true,
            canRemove: r?.canRemove ?? true,
            raw: { ...b, objects: undefined }
          }
          books.push(book)
          const cards = await dav.fetchVCards({ addressBook: b })
          for (const card of cards) {
            if (typeof card.data !== 'string') continue
            const parsed = parseVCard(card.data)
            contacts.push({ ...parsed, id: card.url, etag: card.etag, accountId: account.id, addressBookId: b.url, uid: parsed.uid || card.url, raw: card.data })
          }
        }
      } catch (err) {
        console.warn(`[contacts] ${account.name}:`, (err as Error).message)
        // En cas d'erreur, on garde les données en cache de ce compte
        books.push(...previous.books.filter((b) => b.accountId === account.id))
        contacts.push(...previous.contacts.filter((c) => c.accountId === account.id))
      }
    }
    contacts.sort((a, b) => a.fullName.localeCompare(b.fullName, intlLocale(), { sensitivity: 'base' }))
    const next = { books, contacts, updatedAt: Date.now() }
    cacheFile.write(next)
    return next
  })().finally(() => (refreshing = undefined))
  return refreshing
}

function strip({ raw: _raw, ...c }: CachedContact): Contact {
  return c
}

const byName = (a: Contact, b: Contact): number => a.fullName.localeCompare(b.fullName, intlLocale(), { sensitivity: 'base' })

/** URL d'une ressource dans une collection ; `filename` est un segment déjà encodé (« ./ » : jamais pris pour un schéma) */
const objectUrl = (collection: string, filename: string): string => new URL(`./${filename}`, collection.endsWith('/') ? collection : collection + '/').href

/** Présence d'une ressource sur le serveur (PROPFIND Depth 0) ; 'unknown' si la réponse ne permet pas de conclure */
async function probe(dav: DAVClient, url: string): Promise<'present' | 'absent' | 'unknown'> {
  try {
    const [r] = await dav.propfind({ url, props: { 'd:getetag': {} }, depth: '0' })
    // Vrai 404 HTTP seulement : une réponse 207 dont les propstat échouent (getetag en 404) désigne une ressource existante
    if (r?.status === 404 && !r.propStats?.length) return 'absent'
    return r?.ok || r?.propStats?.length ? 'present' : 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Déplace (`move`) ou copie un contact vers un autre carnet du même compte.
 * La vCard est relue sur le serveur (contenu brut et ETag à jour), puis créée telle quelle dans le carnet cible
 * (déplacement : même UID, même nom de fichier ; copie : nouvel UID, seule la ligne UID change).
 * Déplacement : l'original n'est supprimé (avec son ETag) qu'une fois la création réussie. Si cette suppression
 * échoue alors que l'original est encore là, la copie est retirée ; si l'état réel est inconnu (coupure réseau),
 * rien n'est supprimé, le cache est relu et l'utilisateur prévenu. Pas de MOVE WebDAV : création + suppression.
 */
async function transfer(contactId: string, targetBookId: string, move: boolean): Promise<Contact> {
  const cache = cacheFile.read()
  const source = cache.contacts.find((c) => c.id === contactId)
  if (!source) throw new Error(dm.contactNotFound)
  const from = cache.books.find((b) => b.id === source.addressBookId)
  const to = cache.books.find((b) => b.id === targetBookId)
  if (!from || !to) throw new Error(dm.addressBookNotFound)
  if (to.id === from.id) throw new Error(dm.sameAddressBook)
  if (to.accountId !== from.accountId) throw new Error(dm.otherAccountBook)
  if (to.readOnly || to.canAdd === false) throw new Error(dm.bookReadOnly)
  if (move && (from.readOnly || from.canRemove === false)) throw new Error(dm.cannotRemoveFromBook)
  const dav = await getDav(to.accountId, 'carddav')

  /** État incertain ou partiel : relire les carnets pour que l'interface montre ce qui est réellement sur le serveur */
  const failAfterWrite = async (message: string): Promise<never> => {
    // Un rafraîchissement déjà en cours peut dater d'avant les écritures : on en relance un après lui
    if (refreshing) await refreshing.catch(() => undefined)
    await refreshAll().catch(() => undefined)
    emit('contacts:changed', {})
    throw new Error(message)
  }

  let fresh: { data?: unknown; etag?: string } | undefined
  try {
    fresh = (await dav.fetchVCards({ addressBook: from.raw, objectUrls: [source.id] })).find((v) => typeof v.data === 'string')
  } catch (err) {
    // tsdav lève une erreur (en anglais) quand le multiget renvoie 404
    throw new Error(/\b404\b/.test((err as Error).message) ? dm.contactNotFound : dm.contactReadFailed)
  }
  if (!fresh) throw new Error(dm.contactNotFound)
  const raw = fresh.data as string
  const uid = move ? undefined : randomUUID()
  const data = uid ? withVCardUid(raw, uid) : raw
  const filename = uid ? `${uid}.vcf` : (new URL(source.id).pathname.split('/').filter(Boolean).pop() ?? `${randomUUID()}.vcf`)

  let created: Response
  try {
    created = await dav.createVCard({ addressBook: to.raw, filename, vCardString: data })
  } catch {
    // La création a peut-être abouti côté serveur
    return failAfterWrite(dm.transferUncertain)
  }
  if (!created.ok) {
    // 412 : If-None-Match: * (même nom de fichier) ; no-uid-conflict (RFC 6352) : même UID déjà présent
    const body = await created.text().catch(() => '')
    if (created.status === 412 || /no-uid-conflict/i.test(body)) return failAfterWrite(dm.contactAlreadyInBook)
    throw new Error(created.status === 403 ? dm.bookReadOnly : dm.serverError(created.status))
  }
  // URL réellement écrite (tsdav encode le nom de fichier à sa façon)
  const url = created.url || objectUrl(to.id, filename)
  const [made] = await dav.fetchVCards({ addressBook: to.raw, objectUrls: [url] }).catch(() => [])

  if (move) {
    let removed: Response
    try {
      removed = await dav.deleteVCard({ vCard: { url: source.id, etag: fresh.etag } })
    } catch {
      return failAfterWrite(dm.transferUncertain)
    }
    if (!removed.ok && removed.status !== 404) {
      // 403/409/412/423 : refus certain, l'original est intact ; sinon (5xx, délai dépassé…) on vérifie avant de toucher à la copie
      const original = [403, 409, 412, 423].includes(removed.status) ? 'present' : await probe(dav, source.id)
      if (original === 'unknown') return failAfterWrite(dm.transferUncertain)
      if (original === 'present') {
        const undone = await dav.deleteVCard({ vCard: { url, etag: made?.etag } }).catch(() => undefined)
        if (!undone || (!undone.ok && undone.status !== 404)) return failAfterWrite(dm.moveLeftCopy(removed.status))
        throw new Error(removed.status === 412 ? dm.contactModifiedElsewhere : dm.deleteRefused(removed.status))
      }
      // 'absent' : l'original a bien été supprimé malgré l'erreur, le déplacement est fait
    }
  }

  const stored = typeof made?.data === 'string' ? made.data : data
  const parsed = parseVCard(stored)
  const contact: CachedContact = {
    ...parsed,
    id: url,
    etag: made?.etag,
    uid: parsed.uid || url,
    accountId: to.accountId,
    addressBookId: to.id,
    raw: stored
  }
  // Un rafraîchissement lancé avant le transfert écrirait sinon un état antérieur par-dessus celui-ci
  if (refreshing) await refreshing.catch(() => undefined)
  cacheFile.update((c) => ({
    ...c,
    contacts: [...c.contacts.filter((x) => x.id !== url && !(move && x.id === source.id)), contact].sort(byName)
  }))
  emit('contacts:changed', {})
  return strip(contact)
}

/** Retire du cache les carnets et contacts d'un compte supprimé */
export function forgetContactsOf(accountId: string): void {
  cacheFile.update((c) => ({
    ...c,
    books: c.books.filter((b) => b.accountId !== accountId),
    contacts: c.contacts.filter((x) => x.accountId !== accountId)
  }))
}

export function collectAddresses(list: MailAddress[]): void {
  collectedFile.update((all) => {
    for (const a of list) {
      const key = a.address.toLowerCase()
      const cur = all[key]
      all[key] = { name: a.name || cur?.name, count: (cur?.count ?? 0) + 1, last: Date.now() }
    }
    return all
  })
}

/**
 * Adresses connues, en minuscules (cache disque ; chargé une première fois s'il est vide) : contacts en cache et adresses auxquelles j'ai déjà écrit
 * (repérage des spams : ces expéditeurs ne sont jamais traités comme des spams).
 */
export async function knownAddresses(): Promise<Set<string>> {
  // Cache jamais chargé (démarrage, avant que le module Contacts ne soit ouvert) : on le charge, sinon un contact
  // serait pris pour un inconnu. Échec réseau : on poursuit avec les seules adresses collectées.
  if (!cacheFile.read().updatedAt) await refreshAll().catch(() => undefined)
  const out = new Set<string>()
  for (const c of cacheFile.read().contacts) for (const e of c.emails ?? []) if (e.value) out.add(e.value.trim().toLowerCase())
  for (const addr of Object.keys(collectedFile.read())) out.add(addr.trim().toLowerCase())
  return out
}

export const contactsHandlers: Partial<Handlers> = {
  'contacts:listBooks': async () => {
    const cache = cacheFile.read()
    const books = cache.updatedAt ? cache.books : (await refreshAll()).books
    return books.map(({ raw: _raw, ...b }) => b)
  },

  'contacts:list': async (refresh) => {
    const cache = cacheFile.read()
    if (refresh || !cache.updatedAt) return (await refreshAll()).contacts.map(strip)
    // Rafraîchissement en arrière-plan si le cache date de plus de 5 minutes
    if (Date.now() - cache.updatedAt > 5 * 60_000) refreshAll().then(() => emit('contacts:changed', {})).catch(() => undefined)
    return cache.contacts.map(strip)
  },

  'contacts:save': async (addressBookId, input) => {
    const cache = cacheFile.read()
    const book = cache.books.find((b) => b.id === addressBookId)
    if (!book) throw new Error(dm.addressBookNotFound)
    const dav = await getDav(book.accountId, 'carddav')
    const existing = input.id ? cache.contacts.find((c) => c.id === input.id) : undefined
    const uid = existing?.uid ?? input.uid ?? randomUUID()
    const data = buildVCard({ ...input, uid }, existing?.raw)
    let url: string
    if (existing) {
      const res = await dav.updateVCard({ vCard: { url: existing.id, data, etag: existing.etag } })
      if (!res.ok) throw new Error(res.status === 412 ? dm.contactModifiedElsewhere : dm.serverError(res.status))
      url = existing.id
    } else {
      const filename = `${uid}.vcf`
      const res = await dav.createVCard({ addressBook: book.raw, filename, vCardString: data })
      if (!res.ok) throw new Error(dm.serverError(res.status))
      url = new URL(filename, book.id.endsWith('/') ? book.id : book.id + '/').href
    }
    // Relit l'ETag à jour
    const [fresh] = await dav.fetchVCards({ addressBook: book.raw, objectUrls: [url] }).catch(() => [])
    const parsed = parseVCard(data)
    const contact: CachedContact = {
      ...parsed,
      id: url,
      etag: fresh?.etag,
      uid,
      accountId: book.accountId,
      addressBookId,
      raw: data
    }
    cacheFile.update((c) => ({
      ...c,
      contacts: [...c.contacts.filter((x) => x.id !== url), contact].sort((a, b) =>
        a.fullName.localeCompare(b.fullName, intlLocale(), { sensitivity: 'base' })
      )
    }))
    emit('contacts:changed', {})
    return strip(contact)
  },

  'contacts:remove': async ({ id, etag, addressBookId }) => {
    const book = cacheFile.read().books.find((b) => b.id === addressBookId)
    if (!book) throw new Error(dm.addressBookNotFound)
    const dav = await getDav(book.accountId, 'carddav')
    const res = await dav.deleteVCard({ vCard: { url: id, etag } })
    if (!res.ok && res.status !== 404) throw new Error(dm.deleteRefused(res.status))
    cacheFile.update((c) => ({ ...c, contacts: c.contacts.filter((x) => x.id !== id) }))
    emit('contacts:changed', {})
  },

  'contacts:move': (contactId, addressBookId) => transfer(contactId, addressBookId, true),

  'contacts:copy': (contactId, addressBookId) => transfer(contactId, addressBookId, false),

  'contacts:autocomplete': async (query) => {
    const q = query.trim().toLowerCase()
    if (q.length < 1) return []
    const seen = new Set<string>()
    const out: { name?: string; address: string; score: number }[] = []
    for (const c of cacheFile.read().contacts) {
      for (const e of c.emails) {
        const addr = e.value.toLowerCase()
        if (seen.has(addr)) continue
        if (c.fullName.toLowerCase().includes(q) || addr.includes(q)) {
          seen.add(addr)
          out.push({ name: c.fullName, address: e.value, score: 100 })
        }
      }
    }
    for (const [addr, info] of Object.entries(collectedFile.read())) {
      if (seen.has(addr)) continue
      if (addr.includes(q) || info.name?.toLowerCase().includes(q)) {
        seen.add(addr)
        out.push({ name: info.name, address: addr, score: info.count })
      }
    }
    return out
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map(({ name, address }) => ({ name, address }))
  }
}
