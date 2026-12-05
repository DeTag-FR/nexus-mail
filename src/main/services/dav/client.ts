import { DAVClient } from 'tsdav'
import type { Account } from '@shared/types'
import { getAccount, getDavPassword } from '../../store/accounts'
import { t } from './i18n'
import { collectionRights, type CollectionRights } from './privileges'

export type DavKind = 'caldav' | 'carddav'

/** Clients DAV connectés (découverte du principal faite une seule fois par compte) */
const clients = new Map<string, Promise<DAVClient>>()

export function davUrl(account: Account, kind: DavKind): string | undefined {
  return kind === 'caldav' ? account.dav?.caldavUrl : account.dav?.carddavUrl
}

export async function connectDav(account: Account, password: string | undefined, kind: DavKind): Promise<DAVClient> {
  const serverUrl = davUrl(account, kind)
  if (!serverUrl || !account.dav) throw new Error(t.noDavUrl(kind))
  const client = new DAVClient({
    serverUrl,
    credentials: { username: account.dav.username, password: password ?? '' },
    authMethod: 'Basic',
    defaultAccountType: kind
  })
  await client.login()
  return client
}

export async function getDav(accountId: string, kind: DavKind): Promise<DAVClient> {
  const key = `${accountId}|${kind}`
  let p = clients.get(key)
  if (!p) {
    const account = getAccount(accountId)
    p = connectDav(account, getDavPassword(account), kind)
    clients.set(key, p)
    p.catch(() => clients.delete(key))
  }
  return p
}

export function resetDav(accountId: string): void {
  clients.delete(`${accountId}|caldav`)
  clients.delete(`${accountId}|carddav`)
}

export function displayName(name: unknown, fallbackUrl: string): string {
  if (typeof name === 'string' && name.trim()) return name.trim()
  const parts = fallbackUrl.split('/').filter(Boolean)
  return decodeURIComponent(parts[parts.length - 1] ?? 'Sans nom')
}

/**
 * Droits de l'utilisateur sur chaque collection de `homeUrl` (URL absolue → droits), d'après
 * DAV:current-user-privilege-set (un seul PROPFIND Depth 1). Seules les propstat en 2xx comptent :
 * une collection absente de la table (propriété non renvoyée, ou erreur) est supposée modifiable,
 * le serveur refusant alors l'écriture lui-même.
 */
export async function fetchCollectionRights(dav: DAVClient, homeUrl: string | undefined): Promise<Map<string, CollectionRights>> {
  const out = new Map<string, CollectionRights>()
  if (!homeUrl) return out
  const base = homeUrl.endsWith('/') ? homeUrl : homeUrl + '/'
  try {
    const res = await dav.propfind({ url: homeUrl, props: { 'd:current-user-privilege-set': {} }, depth: '1' })
    for (const r of res) {
      if (r.href === undefined) continue
      const rights = (r.propStats ?? []).filter((s) => s.ok).map((s) => collectionRights(s.props?.currentUserPrivilegeSet)).find(Boolean)
      if (rights) out.set(new URL(r.href, base).href, rights)
    }
  } catch (err) {
    console.warn('[dav] current-user-privilege-set :', (err as Error).message)
  }
  return out
}
