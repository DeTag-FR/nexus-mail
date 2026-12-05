
import type { Handlers } from '@shared/ipc'
import type { Account, IkAccessCheck, IkAccessFeature, IkConnectResult, IkMailbox } from '@shared/types'
import { INFOMANIAK } from '@shared/providers'
import { listAccounts, saveAccount } from '../../store/accounts'
import { emit } from '../../ipc'
import { connectDav } from '../dav/client'
import { ikRequest } from './api'
import { IK_MAIL_API } from './endpoints'
import { t } from './i18n'

/**
 * Configuration automatique de comptes Infomaniak à partir du seul jeton API (aucun mot de passe) :
 *   1. GET /2/profile                       → nom affiché
 *   2. GET mail.infomaniak.com/api/mailbox  → toutes les boîtes liées à l'utilisateur (uuid, adresse, principale)
 *   3. Vérifie l'accès à chaque boîte (dossiers) via l'API Mail.
 *   4. Calendriers et contacts en CalDAV/CardDAV (récurrences, fuseaux, édition complète), comme l'app
 *      Calendrier officielle : mot de passe d'application créé avec le jeton
 *      (POST /2/profile/applications/passwords) + identifiant `login` du profil, sur sync.infomaniak.com.
 * Calendriers et contacts dépendent de l'utilisateur, pas de la boîte : ils sont rattachés à un seul compte
 * (la boîte principale), sinon ils apparaîtraient en double.
 *
 * L'API Mail n'est pas dans la spec OpenAPI : voir docs/infomaniak-pim-api.md.
 */

interface RawProfile {
  display_name?: string
  first_name?: string
  last_name?: string
  email?: string
  login?: string
}

interface RawApiMailbox {
  uuid: string
  email: string
  mailbox?: string
  hosting_id?: number
  is_primary?: boolean
}

const COLORS = ['#3b6cf6', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#d6409f', '#64748b']

/** Boîtes accessibles avec ce jeton, principale en premier */
export async function listApiMailboxes(token: string): Promise<IkMailbox[]> {
  const raw = await ikRequest<RawApiMailbox[]>(token, 'GET', `${IK_MAIL_API}/mailbox`)
  return (raw ?? [])
    .map((m) => ({
      uuid: m.uuid,
      email: m.email,
      mailboxName: m.mailbox ?? m.email.split('@')[0],
      mailHostingId: m.hosting_id ?? 0,
      isPrimary: !!m.is_primary
    }))
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.email.localeCompare(b.email))
}

const reason = (e: unknown): string => (e as Error).message

/** Calendriers/contacts déjà présents pour cet utilisateur : étape sautée sans erreur */
class SkipDav extends Error {}

/** Mot de passe d'application (CalDAV/CardDAV) créé pendant la configuration, réutilisé en cas de nouvel essai */
interface AppPassword {
  id: number
  name: string
  password: string
}
const appPasswords = new Map<string, AppPassword>()

async function getAppPassword(token: string): Promise<AppPassword> {
  const cached = appPasswords.get(token)
  if (cached) return cached
  // Nom simple en ASCII, comme l'app Calendrier officielle (« calendar - <date RFC 1123> »)
  const name = `Nexus - ${new Date().toUTCString()}`
  type Created = { id: number; name: string; password?: string }
  let created: Created
  try {
    created = await ikRequest<Created>(token, 'POST', '/2/profile/applications/passwords', { name })
  } catch (e) {
    // La spec ne décrit aucun corps : en cas de refus de validation, nouvel essai sans corps
    if ((e as { status?: number }).status !== 422 && (e as { status?: number }).status !== 400) throw e
    created = await ikRequest<Created>(token, 'POST', '/2/profile/applications/passwords')
  }
  if (!created?.password) throw new Error(t.noAppPassword)
  const ap = { id: created.id, name: created.name ?? name, password: created.password }
  appPasswords.set(token, ap)
  return ap
}

async function tryDav(username: string, password: string): Promise<void> {
  const probe = { id: 'probe', name: '', color: '', provider: 'infomaniak', createdAt: 0, dav: { username, caldavUrl: INFOMANIAK.davUrl } } as Account
  const client = await connectDav(probe, password, 'caldav')
  await client.fetchCalendars()
}

/**
 * Accès vérifiés avant la configuration : une requête GET (lecture seule) par fonction de Nexus.
 * `scope` = accès attendu si l'API ne le nomme pas ; sinon on reprend le nom renvoyé par Infomaniak
 * (403 « This method require this specific scope: "kchat" »).
 */
const ACCESS_CHECKS: { feature: IkAccessFeature; required: boolean; url: string; scope: string }[] = [
  { feature: 'profile', required: true, url: 'https://api.infomaniak.com/2/profile', scope: 'user_info' },
  { feature: 'mail', required: true, url: `${IK_MAIL_API}/mailbox`, scope: 'workspace:mail' },
  { feature: 'calendars', required: false, url: 'https://api.infomaniak.com/2/profile/applications/passwords', scope: 'user_password' },
  { feature: 'mailSettings', required: false, url: 'https://api.infomaniak.com/1/mail_hostings?per_page=1', scope: 'mail' },
  { feature: 'kdrive', required: false, url: 'https://api.kdrive.infomaniak.com/2/drive/users/current/drives?per_page=1', scope: 'drive' },
  { feature: 'kchat', required: false, url: 'https://kchat.infomaniak.com/api/v4/users/me/servers', scope: 'kchat' },
  { feature: 'ai', required: false, url: 'https://api.infomaniak.com/1/ai', scope: 'ai-tools' },
  { feature: 'shortLinks', required: false, url: 'https://api.infomaniak.com/2/url-shortener/quota', scope: 'url_shortener' }
]

async function checkOne(token: string, c: (typeof ACCESS_CHECKS)[number]): Promise<IkAccessCheck> {
  const base = { feature: c.feature, required: c.required }
  try {
    const res = await fetch(c.url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000)
    })
    if (res.ok) return { ...base, status: 'ok' }
    const json = (await res.json().catch(() => null)) as { error?: { code?: string; description?: string } | string; message?: string } | null
    const err = typeof json?.error === 'object' ? json.error : undefined
    const text = err?.description ?? json?.message ?? (typeof json?.error === 'string' ? json.error : '')
    const named = /specific scope:\s*"?([\w:.-]+)"?/i.exec(text ?? '')?.[1]
    if (res.status === 403 && (named || err?.code === 'all_scopes')) return { ...base, status: 'missing', scope: named ?? c.scope }
    return { ...base, status: res.status === 401 || res.status === 403 || res.status === 404 ? 'denied' : 'error', detail: `${res.status}${text ? ` — ${text}` : ''}`.slice(0, 200) }
  } catch (e) {
    return { ...base, status: 'error', detail: (e as Error).message }
  }
}

export const infomaniakSetupHandlers: Partial<Handlers> = {
  'infomaniak:checkAccess': async (token) => {
    const tk = token.trim()
    if (tk.length < 20) throw new Error(t.tokenTooShort)
    return Promise.all(ACCESS_CHECKS.map((c) => checkOne(tk, c)))
  },

  'infomaniak:discover': async (token) => {
    const t = token.trim()
    const [p, mailboxes] = await Promise.all([
      ikRequest<RawProfile>(t, 'GET', '/2/profile').catch(() => ({}) as RawProfile),
      listApiMailboxes(t)
    ])
    return {
      profile: {
        displayName: p.display_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || '',
        email: p.email ?? '',
        login: p.login
      },
      mailboxes
    }
  },

  'infomaniak:connect': async (input) => {
    const token = input.token.trim()
    if (!input.mailboxes.length) throw new Error(t.chooseMailbox)
    const result: IkConnectResult = { accounts: [], errors: { mail: {} } }

    // 1. Accès à chaque boîte via l'API Mail
    await Promise.all(
      input.mailboxes.map(async (m) => {
        if (!m.uuid) {
          result.errors.mail[m.email] = t.mailboxUnknown
          return
        }
        try {
          await ikRequest(token, 'GET', `${IK_MAIL_API}/mail/${encodeURIComponent(m.uuid)}/folder`)
        } catch (e) {
          result.errors.mail[m.email] = reason(e)
        }
      })
    )

    // 2. Calendriers et contacts : une seule fois par utilisateur
    const existing = listAccounts()
    let dav: { username: string; ap: AppPassword } | undefined
    if (!input.skipPim) {
      try {
        const profile = await ikRequest<RawProfile>(token, 'GET', '/2/profile')
        if (!profile.login) throw new Error(t.loginNotFound)
        // Calendriers et contacts déjà configurés pour CET utilisateur : ne pas les dupliquer
        const alreadyDav = existing.some((a) => a.provider === 'infomaniak' && a.dav?.username?.toLowerCase() === profile.login!.toLowerCase())
        if (alreadyDav) throw new SkipDav()
        const ap = await getAppPassword(token)
        await tryDav(profile.login, ap.password)
        dav = { username: profile.login, ap }
      } catch (e) {
        if (!(e instanceof SkipDav)) result.errors.pim = reason(e)
      }
    }

    if (Object.keys(result.errors.mail).length || result.errors.pim) return result

    // 3. Un compte Nexus par boîte ; seul le jeton est enregistré
    const holder = input.mailboxes.find((m) => m.isPrimary) ?? input.mailboxes[0]
    for (const [i, m] of input.mailboxes.entries()) {
      const withDav = !!dav && m === holder
      const account = await saveAccount({
        account: {
          name: m.email,
          color: COLORS[(existing.length + i) % COLORS.length],
          provider: 'infomaniak',
          // Le nom de l'utilisateur ne vaut que pour sa boîte principale : les autres (contact@, info@…) prennent
          // le nom affiché de leurs signatures Infomaniak
          mail: { email: m.email, displayName: m.isPrimary ? input.displayName.trim() : '', username: m.email, imap: INFOMANIAK.imap, smtp: INFOMANIAK.smtp },
          dav: withDav ? { username: dav!.username, caldavUrl: INFOMANIAK.davUrl, carddavUrl: INFOMANIAK.davUrl } : undefined,
          infomaniak: {
            mailHostingId: m.mailHostingId || undefined,
            mailboxName: m.mailboxName || undefined,
            mailboxUuid: m.uuid,
            isPrimary: m.isPrimary || undefined,
            appPasswordId: withDav ? dav!.ap.id : undefined,
            appPasswordName: withDav ? dav!.ap.name : undefined
          }
        },
        secrets: { apiToken: token, davPassword: withDav ? dav!.ap.password : undefined }
      })
      result.accounts.push(account)
    }
    appPasswords.delete(token)
    emit('accounts:changed', {})
    emit('calendar:changed', {})
    emit('contacts:changed', {})
    return result
  }
}
