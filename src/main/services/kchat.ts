import { app, BrowserWindow, dialog, Notification } from 'electron'
import { isMessageWindow } from '../windows'
import { t as tx } from './i18n-cloud'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Handlers } from '@shared/ipc'
import type { KchatChannel, KchatPost, KchatPostPage, KchatSession, KchatUser, OutgoingAttachment } from '@shared/types'
import { emit } from '../ipc'
import { getSettings, updateSettings } from '../store/settings'
import { ikRequest } from './infomaniak/api'
import { infomaniakToken } from './infomaniak/token'
import { isPickedPath, markAsDownloaded, rememberPickedPaths, safeFilename } from './mail/mail'
import { lookup as mimeLookup } from './mail/mime'

/**
 * kChat = Mattermost (API v4) hébergé par Infomaniak sur https://<espace>.kchat.infomaniak.com/api/v4,
 * jeton API Infomaniak en Bearer (accès « kchat »). Réf. : github.com/Infomaniak/mcp-server-kchat.
 * Découverte de l'espace : GET kchat.infomaniak.com/api/v4/users/me/servers (comme l'app officielle), sinon produits
 * `kchat` du compte (GET /1/accounts/current/products) → candidats de sous-domaine, confirmés par GET /users/me/teams
 * (team.product_id = id du produit). Saisie manuelle en secours.
 * Nouveaux messages : sondage de /users/me/teams/unread (badge du module).
 */

const TEAM_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

interface RawTeam {
  id: string
  name: string
  display_name: string
  product_id?: number
}
interface RawUser {
  id: string
  username: string
  first_name?: string
  last_name?: string
  nickname?: string
  email?: string
  is_bot?: boolean
}
interface RawChannel {
  id: string
  type: 'O' | 'P' | 'D' | 'G'
  name: string
  display_name: string
  purpose?: string
  last_post_at: number
  total_msg_count: number
  delete_at: number
}
interface RawMember {
  channel_id: string
  msg_count: number
  mention_count: number
  notify_props?: { mark_unread?: string }
}
interface RawPost {
  id: string
  channel_id: string
  user_id: string
  root_id?: string
  message: string
  create_at: number
  edit_at?: number
  delete_at?: number
  type?: string
  reply_count?: number
  metadata?: {
    reactions?: { user_id: string; emoji_name: string }[]
    files?: { id: string; name: string; size: number; mime_type?: string }[]
  }
}
interface RawPostList {
  order: string[]
  posts: Record<string, RawPost>
  prev_post_id?: string
}

// ───────────────────────────── Session ─────────────────────────────

let session: (KchatSession & { token: string }) | undefined

function normalizeTeam(input: string): string {
  // Accepte « equipe », « equipe.kchat.infomaniak.com » ou une URL complète
  let t = input.trim().toLowerCase()
  t = t.replace(/^https?:\/\//, '').split('/')[0]
  t = t.replace(/\.kchat\.infomaniak\.com$/, '')
  if (!TEAM_RE.test(t)) throw new Error(tx.kcInvalidTeam)
  return t
}

async function kc<T>(team: string, token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://${team}.kchat.infomaniak.com/api/v4${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(20_000)
  }).catch((e: Error) => {
    throw new Error(e.name === 'TimeoutError' ? tx.kcTimeout : tx.kcUnreachable(e.message))
  })
  const text = await res.text()
  let json: unknown
  try {
    json = text ? JSON.parse(text) : undefined
  } catch {
    json = undefined
  }
  if (!res.ok) {
    const msg = (json as { message?: string; id?: string } | undefined)?.message ?? res.statusText
    const what = `${method} ${path.split('?')[0]}`
    if (res.status === 401) throw new Error(tx.kcToken401)
    if (res.status === 403) throw new Error(tx.kcDenied(what, msg))
    if (res.status === 404 && path === '/users/me') throw new Error(tx.kcTeamNotFound(team))
    throw new Error(tx.kcError(what, res.status, msg))
  }
  return json as T
}

async function openSession(team: string, accountId?: string): Promise<KchatSession & { token: string }> {
  const token = infomaniakToken(accountId)
  const me = await kc<RawUser>(team, token, 'GET', '/users/me')
  const teams = await kc<RawTeam[]>(team, token, 'GET', '/users/me/teams')
  const t = teams.find((x) => x.name === team) ?? teams[0]
  if (!t) throw new Error(tx.kcNoMembership(team))
  return { team, teamId: t.id, teamName: t.display_name || t.name, me: toUser(me), token }
}

/**
 * Espaces kChat de l'utilisateur, comme l'app kChat officielle (mobile-kchat, app/client/rest/ikteams.ts) :
 * GET https://kchat.infomaniak.com/api/v4/users/me/servers → [{ id, display_name, name, url: https://<espace>.kchat.infomaniak.com }].
 * Ne dépend pas des droits sur l'organisation (contrairement à /1/accounts/current/products).
 */
async function userServers(token: string): Promise<string[]> {
  try {
    const res = await fetch('https://kchat.infomaniak.com/api/v4/users/me/servers', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000)
    })
    if (!res.ok) return []
    const json = (await res.json().catch(() => null)) as unknown
    const list = (Array.isArray(json) ? json : (json as { data?: unknown } | null)?.data) as { url?: string }[] | undefined
    if (!Array.isArray(list)) return []
    const names = list.map((srv) => {
      try {
        const u = new URL(srv.url ?? '')
        return u.protocol === 'https:' && u.hostname.endsWith('.kchat.infomaniak.com') ? u.hostname.split('.')[0].toLowerCase() : ''
      } catch {
        return ''
      }
    })
    return [...new Set(names)].filter((n) => TEAM_RE.test(n))
  } catch {
    return []
  }
}

/** Sous-domaine de l'espace : espaces de l'utilisateur, sinon produits kChat du compte Infomaniak courant */
async function discoverTeam(accountId?: string): Promise<string | undefined> {
  const token = infomaniakToken(accountId)
  for (const c of await userServers(token)) {
    try {
      if ((await kc<RawTeam[]>(c, token, 'GET', '/users/me/teams')).length) return c
    } catch {
      /* espace suivant */
    }
  }
  const products = await ikRequest<{ id: number; service_name: string; customer_name?: string; internal_name?: string }[]>(
    token,
    'GET',
    '/1/accounts/current/products?per_page=200'
  ).catch(() => [])
  for (const p of (products ?? []).filter((x) => x.service_name === 'kchat')) {
    const name = (p.customer_name ?? '').toLowerCase()
    const candidates = [...new Set([name.split('.')[0], name.replace(/\./g, '-'), name.replace(/[^a-z0-9-]/g, '')])].filter((c) => TEAM_RE.test(c))
    for (const c of candidates) {
      try {
        const teams = await kc<RawTeam[]>(c, token, 'GET', '/users/me/teams')
        if (teams.some((t) => t.product_id === p.id || t.name === c)) return c
      } catch {
        /* candidat suivant */
      }
    }
  }
  return undefined
}

async function current(): Promise<KchatSession & { token: string }> {
  const s = getSettings().kchat
  if (session && session.team === s.team) return session
  let team = s.team
  if (!team) {
    team = (await discoverTeam(s.accountId)) ?? ''
    if (!team) throw new Error(tx.kcTeamUndiscovered)
    updateSettings({ kchat: { team } })
  }
  session = await openSession(team, s.accountId)
  startPolling()
  return session
}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const s = await current()
  return kc<T>(s.team, s.token, method, path, body)
}

// ───────────────────────────── Conversions ─────────────────────────────

const userCache = new Map<string, KchatUser>()

function toUser(u: RawUser): KchatUser {
  const full = [u.first_name, u.last_name].filter(Boolean).join(' ').trim()
  const user: KchatUser = { id: u.id, username: u.username, displayName: full || u.nickname || u.username, email: u.email || undefined }
  userCache.set(u.id, user)
  return user
}

async function users(ids: string[]): Promise<KchatUser[]> {
  const missing = [...new Set(ids)].filter((id) => id && !userCache.has(id))
  if (missing.length) {
    for (let i = 0; i < missing.length; i += 100) {
      const list = await api<RawUser[]>('POST', '/users/ids', missing.slice(i, i + 100))
      list.forEach(toUser)
    }
  }
  return [...new Set(ids)].map((id) => userCache.get(id)).filter((u): u is KchatUser => !!u)
}

function toPost(p: RawPost, myId: string): KchatPost {
  const counts = new Map<string, { count: number; mine: boolean }>()
  for (const r of p.metadata?.reactions ?? []) {
    const c = counts.get(r.emoji_name) ?? { count: 0, mine: false }
    c.count++
    if (r.user_id === myId) c.mine = true
    counts.set(r.emoji_name, c)
  }
  return {
    id: p.id,
    channelId: p.channel_id,
    userId: p.user_id,
    rootId: p.root_id || undefined,
    message: p.message,
    createAt: p.create_at,
    editAt: p.edit_at || undefined,
    system: !!p.type && p.type.startsWith('system_'),
    replyCount: p.reply_count ?? 0,
    reactions: [...counts].map(([emoji, c]) => ({ emoji, ...c })),
    files: (p.metadata?.files ?? []).map((f) => ({ id: f.id, name: f.name, size: f.size, mimeType: f.mime_type }))
  }
}

async function toPage(list: RawPostList, hasMoreHint: boolean): Promise<KchatPostPage> {
  const me = (await current()).me.id
  const posts = list.order
    .map((id) => list.posts[id])
    .filter((p) => p && !p.delete_at)
    .map((p) => toPost(p, me))
    .sort((a, b) => a.createAt - b.createAt)
  return { posts, users: await users(posts.map((p) => p.userId)), hasMore: hasMoreHint }
}

// ───────────────────────────── Canaux ─────────────────────────────

async function listChannels(): Promise<KchatChannel[]> {
  const s = await current()
  const [channels, members] = await Promise.all([
    api<RawChannel[]>('GET', `/users/me/teams/${s.teamId}/channels`),
    api<RawMember[]>('GET', `/users/me/teams/${s.teamId}/channels/members`)
  ])
  const byChannel = new Map(members.map((m) => [m.channel_id, m]))
  const others = new Map<string, string>()
  for (const c of channels) {
    if (c.type !== 'D') continue
    const [a, b] = c.name.split('__')
    others.set(c.id, a === s.me.id ? b : a)
  }
  await users([...others.values()])
  return channels
    .filter((c) => !c.delete_at && byChannel.has(c.id))
    .map((c): KchatChannel => {
      const m = byChannel.get(c.id)!
      const other = others.get(c.id)
      return {
        id: c.id,
        type: c.type,
        displayName: other ? (other === s.me.id ? `${s.me.displayName} (${tx.kcYou})` : (userCache.get(other)?.displayName ?? tx.kcDirect)) : c.display_name || c.name,
        otherUserId: other,
        unread: Math.max(0, c.total_msg_count - m.msg_count),
        mentions: m.mention_count,
        lastPostAt: c.last_post_at,
        muted: m.notify_props?.mark_unread === 'mention',
        purpose: c.purpose || undefined
      }
    })
}

// ───────────────────────────── Sondage : badge et notifications ─────────────────────────────

let pollTimer: NodeJS.Timeout | undefined
let lastTotals = ''
/** Messages postérieurs à cet instant (horloge serveur) pas encore notifiés */
let notifiedUntil = 0
let activeChannel: string | null = null
/** Messages déjà notifiés (la fenêtre de recherche chevauche le tour précédent : horloges décalées) */
const notifiedIds = new Set<string>()
let onOpenChannel: ((channelId: string) => void) | undefined

/** Démarrage de l'application : sondage dès qu'un espace est configuré, clic sur une notification → canal */
export function startKchatWatcher(open: (channelId: string) => void): void {
  onOpenChannel = open
  // Au lancement (ouverture de session), le réseau peut ne pas être prêt : on réessaie jusqu'à réussir
  const attempt = (delay: number): void => {
    setTimeout(() => {
      if (!getSettings().kchat.team || pollTimer) return
      current().catch(() => attempt(Math.min(delay * 2, 5 * 60_000)))
    }, delay)
  }
  attempt(6000)
}

function plain(message: string): string {
  return message
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/[*_`~#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

async function notifyNew(s: KchatSession & { token: string }, channels: KchatChannel[]): Promise<void> {
  const mode = getSettings().kchat.notifications
  // Marge de 30 s : horloge locale et horloge du serveur peuvent différer ; doublons écartés par identifiant
  const since = notifiedUntil - 30_000
  if (mode === 'none' || !Notification.isSupported()) return
  // Seule la fenêtre principale affiche kChat : une fenêtre message au premier plan ne masque pas la notification
  const focused = BrowserWindow.getAllWindows().some((w) => w.isFocused() && !isMessageWindow(w))
  for (const c of channels) {
    if (c.lastPostAt <= since || c.unread === 0) continue
    if (c.muted && c.mentions === 0) continue
    const direct = c.type === 'D' || c.type === 'G'
    if (mode === 'mentions' && !direct && c.mentions === 0) continue
    if (focused && c.id === activeChannel) continue
    const list = await kc<RawPostList>(s.team, s.token, 'GET', `/channels/${c.id}/posts?since=${since}`)
    const fresh = Object.values(list.posts)
      .filter((p) => p.create_at > since && !notifiedIds.has(p.id) && p.user_id !== s.me.id && !p.delete_at && !(p.type ?? '').startsWith('system_'))
      .filter((p) => mode === 'all' || direct || p.message.includes(`@${s.me.username}`) || /@(here|channel|all)\b/.test(p.message))
      .sort((a, b) => b.create_at - a.create_at)
    if (!fresh.length) continue
    for (const p of fresh) notifiedIds.add(p.id)
    while (notifiedIds.size > 500) notifiedIds.delete(notifiedIds.values().next().value!)
    const last = fresh[0]
    const author = (await users([last.user_id]))[0]?.displayName ?? tx.kcSomeone
    const body = plain(last.message) || (last.metadata?.files?.length ? `📎 ${last.metadata.files.map((f) => f.name).join(', ')}` : tx.kcNewMessage)
    const n = new Notification({
      title: direct ? author : `${author} · ${c.displayName}`,
      subtitle: fresh.length > 1 ? tx.kcNewMessages(fresh.length) : undefined,
      body: body.length > 180 ? `${body.slice(0, 177)}…` : body,
      silent: false
    })
    n.on('click', () => onOpenChannel?.(c.id))
    n.show()
  }
}

function startPolling(): void {
  if (pollTimer) return
  notifiedUntil = Date.now()
  // Les canaux (messages directs et de groupe compris) sont relus à chaque tour : le compteur de l'espace
  // (/users/me/teams/unread) ne compte PAS les messages directs, qui n'appartiennent à aucun espace.
  let lastPostSeen = 0
  const tick = async (): Promise<void> => {
    try {
      if (!getSettings().kchat.team) return
      const s = await current()
      const startedAt = Date.now()
      const channels = await listChannels()
      const unread = channels.reduce((n, c) => n + (c.muted ? 0 : c.unread), 0)
      const mentions = channels.reduce((n, c) => n + c.mentions, 0)
      const key = `${unread}/${mentions}`
      if (key !== lastTotals) {
        lastTotals = key
        emit('kchat:changed', { unread, mentions })
      }
      const latest = channels.reduce((m, c) => Math.max(m, c.lastPostAt || 0), 0)
      const first = lastPostSeen === 0
      if (latest > lastPostSeen) {
        lastPostSeen = latest
        if (!first) await notifyNew(s, channels).catch((e: Error) => console.warn('[kchat] notifications :', e.message))
        notifiedUntil = startedAt
      }
    } catch {
      /* hors ligne ou jeton refusé : on réessaie au prochain tour */
    }
  }
  void tick()
  pollTimer = setInterval(() => void tick(), 20_000)
}

app.on('before-quit', () => pollTimer && clearInterval(pollTimer))

/**
 * Oublie la session et le jeton en cache (jeton remplacé, compte supprimé). Le sondage n'est pas arrêté :
 * chaque tour repasse par current(), qui rouvre la session avec le jeton courant (ou échoue sans bruit
 * s'il n'y a plus de compte, et réessaie au tour suivant — une coupure réseau ne l'arrête donc pas).
 */
export function resetKchatSession(): void {
  session = undefined
  lastTotals = ''
}

// ───────────────────────────── Fichiers ─────────────────────────────

const MAX_FILES = 10
const MAX_FILE_BYTES = 100 * 1024 * 1024

/** POST /files (multipart) puis renvoie les identifiants à joindre au message */
async function uploadFiles(channelId: string, files: OutgoingAttachment[]): Promise<string[]> {
  if (files.length > MAX_FILES) throw new Error(tx.kcMaxFiles(MAX_FILES))
  const s = await current()
  const form = new FormData()
  form.append('channel_id', channelId)
  for (const f of files) {
    let data: Buffer
    if (f.path) {
      if (!isPickedPath(f.path)) throw new Error(tx.filePicked(f.filename))
      if (statSync(f.path).size > MAX_FILE_BYTES) throw new Error(tx.kcFileTooBig(f.filename))
      data = readFileSync(f.path)
    } else data = Buffer.from(f.contentBase64 ?? '', 'base64')
    if (!data.length) throw new Error(tx.emptyFile(f.filename))
    if (data.length > MAX_FILE_BYTES) throw new Error(tx.kcFileTooBig(f.filename))
    form.append('files', new Blob([new Uint8Array(data)], { type: f.contentType || 'application/octet-stream' }), safeFilename(f.filename, 'fichier'))
  }
  const res = await fetch(`https://${s.team}.kchat.infomaniak.com/api/v4/files`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${s.token}` },
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(600_000)
  }).catch((e: Error) => {
    throw new Error(e.name === 'TimeoutError' ? tx.kcUploadTimeout : tx.kcUnreachable(e.message))
  })
  const json = (await res.json().catch(() => undefined)) as { file_infos?: { id: string }[]; message?: string } | undefined
  if (!res.ok) {
    if (res.status === 413) throw new Error(tx.kcTooLarge)
    throw new Error(tx.kcUploadRefused(res.status, json?.message ?? res.statusText))
  }
  const ids = (json?.file_infos ?? []).map((f) => f.id)
  if (ids.length !== files.length) throw new Error(tx.kcNotAllFiles)
  return ids
}

// ───────────────────────────── Recherche (assistant à outils) ─────────────────────────────

export interface KchatHit {
  channelName: string
  message: string
  createAt: number
}

/**
 * Recherche de messages (Mattermost : POST /teams/{id}/posts/search, vérifiée sur un vrai espace). Les mots sont cherchés
 * ensemble, sans les caractères que la recherche interprète (« - », guillemets, « * », « @ », « # », « ~ », « : »).
 */
export async function searchKchat(query: string): Promise<KchatHit[]> {
  const terms = query.replace(/["*@#~:\-]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!terms) return []
  const s = await current()
  const list = await api<RawPostList>('POST', `/teams/${s.teamId}/posts/search`, { terms, is_or_search: false, per_page: 10 })
  const names = new Map((await listChannels()).map((c) => [c.id, c.displayName]))
  return list.order
    .map((id) => list.posts[id])
    .filter((p) => p && !p.delete_at && !p.type?.startsWith('system_') && p.message)
    .map((p) => ({ channelName: names.get(p.channel_id) ?? '', message: p.message, createAt: p.create_at }))
}

// ───────────────────────────── Handlers ─────────────────────────────

export const kchatHandlers: Partial<Handlers> = {
  'kchat:connect': async (team, accountId) => {
    const s = getSettings().kchat
    const acc = accountId ?? s.accountId
    let name = team !== undefined ? (team.trim() ? normalizeTeam(team) : '') : s.team
    if (!name) {
      name = (await discoverTeam(acc)) ?? ''
      if (!name) throw new Error(tx.kcTeamUndiscoveredEx)
    }
    const opened = await openSession(name, acc)
    session = opened
    lastTotals = ''
    updateSettings({ kchat: { team: name, ...(accountId ? { accountId } : {}) } })
    startPolling()
    const { token: _t, ...pub } = opened
    return pub
  },

  'kchat:channels': async () => listChannels(),

  'kchat:setActive': async (channelId) => {
    activeChannel = channelId
  },

  'kchat:posts': async (channelId, before) => {
    const q = new URLSearchParams({ per_page: '60', collapsedThreads: 'true', collapsedThreadsExtended: 'false' })
    if (before) q.set('before', before)
    const list = await api<RawPostList>('GET', `/channels/${encodeURIComponent(channelId)}/posts?${q}`)
    return toPage(list, list.order.length >= 60 || !!list.prev_post_id)
  },

  'kchat:thread': async (rootId) => {
    const list = await api<RawPostList>('GET', `/posts/${encodeURIComponent(rootId)}/thread`)
    return toPage(list, false)
  },

  'kchat:send': async (channelId, message, rootId, files) => {
    const text = message.trim()
    if (!text && !files?.length) throw new Error(tx.kcEmptyMessage)
    const fileIds = files?.length ? await uploadFiles(channelId, files) : []
    const p = await api<RawPost>('POST', '/posts', {
      channel_id: channelId,
      message: text,
      ...(rootId ? { root_id: rootId } : {}),
      ...(fileIds.length ? { file_ids: fileIds } : {})
    })
    return toPost(p, (await current()).me.id)
  },

  'kchat:pickFiles': async () => {
    const res = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] })
    if (res.canceled) return []
    rememberPickedPaths(res.filePaths)
    return res.filePaths.map((p) => ({ filename: basename(p), path: p, size: statSync(p).size, contentType: mimeLookup(p) }))
  },

  'kchat:markRead': async (channelId) => {
    await api('POST', '/channels/members/me/view', { channel_id: channelId })
  },

  'kchat:users': async (ids) => users(ids),

  'kchat:react': async (postId, emoji, on) => {
    const me = (await current()).me.id
    if (!/^[a-z0-9_+-]{1,64}$/i.test(emoji)) throw new Error(tx.kcBadReaction)
    if (on) await api('POST', '/reactions', { user_id: me, post_id: postId, emoji_name: emoji })
    else await api('DELETE', `/users/${me}/posts/${encodeURIComponent(postId)}/reactions/${encodeURIComponent(emoji)}`)
  },

  'kchat:direct': async (userId) => {
    const s = await current()
    const c = await api<RawChannel>('POST', '/channels/direct', [s.me.id, userId])
    const other = (await users([userId]))[0]
    return {
      id: c.id,
      type: 'D',
      displayName: other?.displayName ?? 'Message direct',
      otherUserId: userId,
      unread: 0,
      mentions: 0,
      lastPostAt: c.last_post_at,
      muted: false
    }
  },

  'kchat:searchUsers': async (term) => {
    const s = await current()
    if (!term.trim()) return []
    const list = await api<RawUser[]>('POST', '/users/search', { term: term.trim(), team_id: s.teamId, limit: 20 })
    return list.filter((u) => !u.is_bot && u.id !== s.me.id).map(toUser)
  },

  'kchat:downloadFile': async (fileId, name) => {
    const s = await current()
    let res = await fetch(`https://${s.team}.kchat.infomaniak.com/api/v4/files/${encodeURIComponent(fileId)}`, {
      headers: { Authorization: `Bearer ${s.token}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(300_000)
    })
    // Stockage externe : on suit la redirection sans renvoyer le jeton
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (location && /^https:\/\//i.test(location)) res = await fetch(location, { redirect: 'follow', signal: AbortSignal.timeout(300_000) })
    if (!res.ok) throw new Error(tx.kcDownloadFailed(res.status))
    const buf = Buffer.from(await res.arrayBuffer())
    const target = await dialog.showSaveDialog({ defaultPath: join(app.getPath('downloads'), safeFilename(name, 'fichier')) })
    if (target.canceled || !target.filePath) return null
    writeFileSync(target.filePath, buf)
    await markAsDownloaded(target.filePath)
    return target.filePath
  }
}
