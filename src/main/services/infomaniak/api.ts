import type { Handlers } from '@shared/ipc'
import type { IkAutoReply, IkMailbox, IkMailboxInfo, IkSignature, IkSnippet } from '@shared/types'
import { getAccount, getSecrets } from '../../store/accounts'
import { t } from './i18n'

/**
 * Client de l'API publique Infomaniak (https://api.infomaniak.com).
 * Spécification complète : docs/infomaniak_api_1796359869.json
 *
 * Cette API couvre l'administration de la boîte (signatures, répondeur, modèles, listes d'expéditeurs…).
 * `ikRequest` sert aussi aux API à jeton non publiées (mail.infomaniak.com/api : voir docs/infomaniak-pim-api.md
 * et mail/apiMail.ts). Contacts et calendriers passent par CardDAV/CalDAV.
 */
const BASE = 'https://api.infomaniak.com'

interface IkEnvelope<T> {
  result: 'success' | 'error'
  data: T
  error?: { code?: string; description?: string; errors?: { description?: string }[] }
}

export class InfomaniakError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message)
  }
}

/** URL finale, uniquement vers infomaniak.com en https : le jeton ne doit jamais partir ailleurs */
function resolveUrl(path: string): string {
  if (/^https:\/\//i.test(path)) {
    const u = new URL(path)
    if (u.protocol !== 'https:' || u.username || u.password || !(u.hostname === 'infomaniak.com' || u.hostname.endsWith('.infomaniak.com')))
      throw new InfomaniakError(t.hostRefused, 0)
    return u.href
  }
  if (!path.startsWith('/') || path.startsWith('//')) throw new InfomaniakError(t.invalidPath, 0)
  return BASE + path
}

export async function ikRequest<T>(
  token: string,
  method: string,
  path: string,
  body?: unknown,
  opts: { timeoutMs?: number } = {}
): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 20_000
  const res = await fetch(resolveUrl(path), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    // Une redirection rejouerait l'en-tête Authorization ailleurs
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs)
  }).catch((e: Error) => {
    throw new InfomaniakError(e.name === 'TimeoutError' ? t.apiTimeout : t.apiUnreachable(e.message), 0)
  })
  let json: IkEnvelope<T> | undefined
  try {
    json = (await res.json()) as IkEnvelope<T>
  } catch {
    /* réponse vide */
  }
  if (!res.ok || json?.result === 'error') {
    const sub = (json?.error?.errors ?? []).map((e) => e.description).filter(Boolean)
    const detail = [json?.error?.description, ...sub].filter(Boolean).join(' — ') || res.statusText
    const what = `${method} ${path.replace(/^https:\/\/[^/]+/, '').split('?')[0]}`
    const code = json?.error?.code ? ` [${json.error.code}]` : ''
    // Une route inexistante répond aussi 401 « Unauthenticated » (sans code) : ne pas accuser le jeton à tort
    if (res.status === 401)
      throw new InfomaniakError(
        json?.error?.code && json.error.code !== 'not_authorized'
          ? t.api401(what, code, detail)
          : json?.error ? t.tokenInvalid : t.routeUnknown(what),
        401,
        json?.error?.code
      )
    if (res.status === 403) throw new InfomaniakError(t.api403(what, code, detail), 403, json?.error?.code)
    throw new InfomaniakError(t.apiOther(what, res.status, code, detail), res.status, json?.error?.code)
  }
  return json?.data as T
}

/** Contexte d'un compte : jeton + identifiants de la boîte */
function ctx(accountId: string): { token: string; base: string } {
  const account = getAccount(accountId)
  const token = getSecrets(accountId).apiToken
  if (!token) throw new Error(t.noToken)
  const ik = account.infomaniak
  if (!ik?.mailHostingId || !ik.mailboxName)
    throw new Error(t.mailboxNotLinked)
  return { token, base: `/1/mail_hostings/${ik.mailHostingId}/mailboxes/${encodeURIComponent(ik.mailboxName)}` }
}

// ───────────────────────────── Types bruts de l'API ─────────────────────────────

interface RawMailboxRef {
  mailbox_email?: string
  mailbox_name?: string
  mailbox_id?: number
  service_mail_id?: number
}
interface RawAccess {
  is_primary?: boolean
  mailbox?: RawMailboxRef | RawMailboxRef[]
}
interface RawSignature {
  id: number
  name: string
  content?: string
  is_default?: boolean
  sender?: string
  full_name?: string
}
interface RawResponder {
  id: number
  name: string
  message: string
  is_active: boolean
  started_at?: number
  ended_at?: number
  reply_from_id?: number
  dont_reply_to?: string[]
}

function toAutoReply(r: RawResponder): IkAutoReply {
  return {
    id: r.id,
    name: r.name,
    message: r.message,
    isActive: r.is_active,
    startedAt: r.started_at ?? undefined,
    endedAt: r.ended_at ?? undefined,
    replyFromId: r.reply_from_id,
    dontReplyTo: r.dont_reply_to ?? []
  }
}

// ───────────────────────────── Handlers ─────────────────────────────

/**
 * Listes d'expéditeurs : l'API les RENVOIE en objets `{ email, locked }` (schéma « Listed senders »)
 * mais les ATTEND en chaînes dans le PATCH. On normalise toujours en adresses ; `null` si illisible.
 */
function senderEmails(list: unknown): string[] | null {
  if (!Array.isArray(list)) return null
  const out: string[] = []
  for (const x of list) {
    const email = typeof x === 'string' ? x : x && typeof x === 'object' && typeof (x as { email?: unknown }).email === 'string' ? (x as { email: string }).email : null
    if (email === null) return null
    out.push(email)
  }
  return out
}

/** Expéditeurs bloqués de la boîte (liste Infomaniak), en minuscules ; lève une erreur pour un compte sans boîte liée */
export async function blockedSendersOf(accountId: string): Promise<string[]> {
  const { token, base } = ctx(accountId)
  const m = await ikRequest<{ blocked_senders?: unknown }>(token, 'GET', `${base}?with=blocked_senders`)
  return (senderEmails(m.blocked_senders ?? []) ?? []).map((e) => e.trim().toLowerCase())
}

export const infomaniakHandlers: Partial<Handlers> = {
  /** Liste des boîtes accessibles avec ce jeton — sert à l'association automatique d'un compte */
  'infomaniak:listMailboxes': async ({ token: given, accountId }) => {
    const token = given?.trim() || (accountId ? getSecrets(accountId).apiToken : undefined)
    if (!token) throw new Error(t.enterToken)
    // Toutes les pages : l'API pagine sans le dire quand `page` est absent
    const data: RawAccess[] = []
    for (let page = 1; page <= 20; page++) {
      const chunk = await ikRequest<RawAccess[]>(token, 'GET', `/1/mail_hostings/accesses/webmail?with=mailbox&page=${page}&per_page=100`)
      data.push(...(chunk ?? []))
      if (!chunk || chunk.length < 100) break
    }
    const out: IkMailbox[] = []
    const seen = new Set<string>()
    for (const access of data) {
      const refs = Array.isArray(access.mailbox) ? access.mailbox : access.mailbox ? [access.mailbox] : []
      for (const m of refs) {
        if (!m.service_mail_id || !m.mailbox_name) continue
        const email = m.mailbox_email ?? m.mailbox_name
        if (seen.has(email.toLowerCase())) continue
        seen.add(email.toLowerCase())
        out.push({ mailHostingId: m.service_mail_id, mailboxName: m.mailbox_name, email, isPrimary: !!access.is_primary })
      }
    }
    // La boîte principale d'abord, puis ordre alphabétique
    out.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.email.localeCompare(b.email))
    return out
  },

  'infomaniak:mailboxInfo': async (accountId) => {
    const { token, base } = ctx(accountId)
    // Sans `with`, les listes d'expéditeurs sont absentes : les enregistrer ensuite les viderait
    const m = await ikRequest<Record<string, unknown>>(token, 'GET', `${base}?with=authorized_senders,blocked_senders`)
    const authorizedSenders = senderEmails(m.authorized_senders ?? [])
    const blockedSenders = senderEmails(m.blocked_senders ?? [])
    // Format inattendu : ne rien afficher plutôt qu'une liste vide qui, enregistrée, effacerait la vraie
    if (!authorizedSenders || !blockedSenders) throw new Error(t.sendersUnreadable)
    const info: IkMailboxInfo = {
      email: String(m.mailbox_idn ?? m.mailbox ?? ''),
      aliases: ((m.full_aliases as string[]) ?? (m.aliases as string[]) ?? []).map(String),
      hasAutoResponder: !!m.has_auto_responder,
      hasMailFiltering: !!m.has_mail_filtering,
      hasMoveSpam: !!m.has_move_spam,
      sizeBytes: typeof m.size === 'number' ? m.size : undefined,
      authorizedSenders,
      blockedSenders
    }
    return info
  },

  'infomaniak:signatures': async (accountId) => {
    const { token, base } = ctx(accountId)
    const data = await ikRequest<{
      signatures: RawSignature[]
      default_signature_id?: number
      default_reply_signature_id?: number
      position?: string
    }>(token, 'GET', `${base}/signatures`)
    return {
      signatures: (data.signatures ?? []).map(
        (s): IkSignature => ({ id: s.id, name: s.name, content: s.content ?? '', isDefault: !!s.is_default, sender: s.sender ?? undefined, fullName: s.full_name?.trim() || undefined })
      ),
      defaultSignatureId: data.default_signature_id ?? undefined,
      defaultReplySignatureId: data.default_reply_signature_id ?? undefined,
      position: data.position
    }
  },

  'infomaniak:snippets': async (accountId) => {
    const { token, base } = ctx(accountId)
    const data = await ikRequest<IkSnippet[]>(token, 'GET', `${base}/email-snippets?per_page=200`)
    return (data ?? []).map((s) => ({ id: String(s.id), title: s.title, preview: s.preview, content: s.content }))
  },

  'infomaniak:saveSnippet': async (accountId, snippet) => {
    const { token, base } = ctx(accountId)
    const body = { title: snippet.title, content: snippet.content, preview: (snippet.preview ?? stripHtml(snippet.content ?? '')).slice(0, 50) }
    const data = snippet.id
      ? await ikRequest<IkSnippet>(token, 'PATCH', `${base}/email-snippets/${snippet.id}`, body)
      : await ikRequest<IkSnippet>(token, 'POST', `${base}/email-snippets`, body)
    return { id: String(data?.id ?? snippet.id), title: data?.title ?? body.title ?? '', preview: data?.preview, content: data?.content ?? body.content }
  },

  'infomaniak:deleteSnippet': async (accountId, id) => {
    const { token, base } = ctx(accountId)
    await ikRequest(token, 'DELETE', `${base}/email-snippets/${id}`)
  },

  'infomaniak:autoReplies': async (accountId) => {
    const { token, base } = ctx(accountId)
    const data = await ikRequest<RawResponder[]>(token, 'GET', `${base}/auto_reply/model`)
    return (data ?? []).map(toAutoReply)
  },

  'infomaniak:saveAutoReply': async (accountId, reply) => {
    const { token, base } = ctx(accountId)
    const common = {
      name: reply.name,
      message: reply.message,
      is_recurrent: false,
      started_at: reply.startedAt ?? null,
      ended_at: reply.endedAt ?? null,
      dont_reply_to: reply.dontReplyTo ?? []
    }
    if (reply.id) {
      const data = await ikRequest<RawResponder>(token, 'PATCH', `${base}/auto_reply/model/${reply.id}`, {
        ...common,
        is_active: reply.isActive ?? false,
        ...(reply.replyFromId ? { reply_from_id: reply.replyFromId } : {})
      })
      return toAutoReply(data ?? ({ ...common, id: reply.id, is_active: !!reply.isActive } as RawResponder))
    }
    // reply_from_id obligatoire à la création : on prend la première adresse validée de la boîte
    let replyFromId = reply.replyFromId
    if (!replyFromId) {
      const sig = await ikRequest<{ valid_emails?: { id: number }[] }>(token, 'GET', `${base}/signatures`)
      replyFromId = sig.valid_emails?.[0]?.id
    }
    if (!replyFromId) throw new Error(t.replyFromUnknown)
    const data = await ikRequest<RawResponder>(token, 'POST', `${base}/auto_reply/model`, { ...common, reply_from_id: replyFromId })
    return toAutoReply(data)
  },

  'infomaniak:setAutoReplyActive': async (accountId, id, active) => {
    const { token, base } = ctx(accountId)
    if (active) await ikRequest(token, 'PATCH', `${base}/auto_reply/model/${id}`, { is_active: true })
    else await ikRequest(token, 'PUT', `${base}/auto_reply/reset`)
  },

  'infomaniak:updateSenders': async (accountId, lists) => {
    const { token, base } = ctx(accountId)
    await ikRequest(token, 'PATCH', base, {
      ...(lists.authorized ? { authorized_senders: lists.authorized } : {}),
      ...(lists.blocked ? { blocked_senders: lists.blocked } : {})
    })
  },

  /** Bloque un expéditeur : ses prochains messages vont en spam (liste « Expéditeurs bloqués » de la boîte) */
  'infomaniak:blockSender': async (accountId, address) => {
    const addr = address.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+$/.test(addr)) throw new Error(t.senderInvalid)
    const { token, base } = ctx(accountId)
    // Relecture juste avant la modification : la liste est remplacée en entier par le PATCH
    const m = await ikRequest<{ authorized_senders?: unknown; blocked_senders?: unknown }>(token, 'GET', `${base}?with=authorized_senders,blocked_senders`)
    const blocked = senderEmails(m.blocked_senders)
    const authorized = senderEmails(m.authorized_senders)
    if (!blocked || !authorized) throw new Error(t.blockCancelled)
    const same = (x: string) => x.trim().toLowerCase() === addr
    const nextBlocked = blocked.some(same) ? blocked : [...blocked, addr]
    const nextAuthorized = authorized.filter((x) => !same(x))
    if (nextBlocked === blocked && nextAuthorized.length === authorized.length) return
    await ikRequest(token, 'PATCH', base, {
      blocked_senders: nextBlocked,
      ...(nextAuthorized.length !== authorized.length ? { authorized_senders: nextAuthorized } : {})
    })
  },

  'infomaniak:emptyFolder': async (accountId, which) => {
    const { token, base } = ctx(accountId)
    await ikRequest(token, 'DELETE', `${base}/auth/folders/${which}`)
  }
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}
