import { app, dialog, shell } from 'electron'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Handlers } from '@shared/ipc'
import type { KdriveDrive, KdriveFile, KdrivePage } from '@shared/types'
import { emit } from '../ipc'
import { Deadline, saveBodyIdle } from './http'
import { InfomaniakError, ikRequest } from './infomaniak/api'
import { t } from './i18n-cloud'
import { infomaniakToken } from './infomaniak/token'
import { DANGEROUS_EXT, isPickedPath, markAsDownloaded, rememberPickedPaths, safeFilename } from './mail/mail'

/**
 * kDrive : API publique Infomaniak (docs/infomaniak_api_1796359869.json), jeton du compte.
 *   GET  api.kdrive…/2/drive/users/current/drives      drives accessibles (repli : /2/drive/init, puis /1/accounts + /2/drive?account_id=…)
 *   GET  /3/drive/{d}/files/{id}/files                contenu d'un dossier (racine : id 1, pagination par curseur)
 *   GET  /3/drive/{d}/files/search                    recherche
 *   GET  /2/drive/{d}/files/{id}/download             téléchargement (redirection possible vers le stockage)
 *   POST /3/drive/{d}/upload                          envoi direct ; POST /3/drive/{d}/upload/session/*  envoi par morceaux
 *   POST /3/drive/{d}/files/{id}/directory            nouveau dossier
 *   POST /2/drive/{d}/files/{id}/rename, POST /3/drive/{d}/files/{id}/move/{dest}, DELETE /2/drive/{d}/files/{id} (corbeille)
 *   GET|POST /2/drive/{d}/files/{id}/link             lien de partage public
 */

const API = 'https://api.infomaniak.com'
const ROOT_ID = 1
const PAGE_SIZE = 200
/** Au-delà : session d'envoi par morceaux (l'API recommande l'envoi direct sous 100 Mo) */
const DIRECT_MAX = 32 * 1024 * 1024
const CHUNK = 16 * 1024 * 1024
/** Fichiers déposés (contenu transmis par l'interface en base64) */
const DROP_MAX = 100 * 1024 * 1024

// ───────────────────────────── Types bruts ─────────────────────────────

interface RawFile {
  id: number
  name: string
  type?: string
  size?: number | null
  mime_type?: string | null
  extension_type?: string | null
  last_modified_at?: number | null
  added_at?: number | null
  parent_id?: number | null
  path?: string | null
  sharelink?: unknown
  visibility?: string | null
}
interface RawDrive {
  id: number
  name: string
  size?: number
  used_size?: number
  in_maintenance?: boolean
  is_locked?: boolean
}
interface Envelope<T> {
  result?: string
  data: T
  cursor?: string | null
  has_more?: boolean
  error?: { code?: string; description?: string; errors?: { description?: string }[] }
}

function toFile(r: RawFile): KdriveFile {
  const isDir = r.type !== undefined && r.type !== 'file'
  return {
    id: r.id,
    name: r.name,
    isDir,
    size: isDir ? undefined : (r.size ?? undefined),
    mimeType: r.mime_type ?? undefined,
    kind: isDir ? 'dir' : (r.extension_type ?? 'unknown'),
    modifiedAt: (r.last_modified_at ?? r.added_at) ? (r.last_modified_at ?? r.added_at)! * 1000 : undefined,
    parentId: r.parent_id ?? undefined,
    path: r.path ?? undefined,
    hasShareLink: !!r.sharelink,
    visibility: r.visibility || undefined
  }
}

// ───────────────────────────── Requêtes ─────────────────────────────

function unreachable(e: Error): InfomaniakError {
  return new InfomaniakError(e.name === 'TimeoutError' ? t.kdTimeout : t.kdUnreachable(e.message), 0)
}

/** Comme ikRequest mais renvoie l'enveloppe entière (curseur et `has_more` sont à côté de `data`) */
async function envelope<T>(token: string, path: string): Promise<Envelope<T>> {
  const res = await fetch(API + path, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000)
  }).catch((e: Error) => {
    throw unreachable(e)
  })
  let json: Envelope<T> | undefined
  try {
    json = (await res.json()) as Envelope<T>
  } catch {
    /* réponse vide */
  }
  if (!res.ok || json?.result === 'error') {
    const detail = [json?.error?.description, ...(json?.error?.errors ?? []).map((e) => e.description)].filter(Boolean).join(' — ') || res.statusText
    const what = `GET ${path.split('?')[0]}`
    if (res.status === 401 || res.status === 403)
      throw new InfomaniakError(t.kdDenied(what, res.status, detail), res.status, json?.error?.code)
    throw new InfomaniakError(t.kdError(what, res.status, detail), res.status, json?.error?.code)
  }
  return json as Envelope<T>
}

async function page(path: string): Promise<KdrivePage> {
  const env = await envelope<RawFile[]>(infomaniakToken(), path)
  return { items: (env.data ?? []).map(toFile), cursor: env.cursor ?? undefined, hasMore: !!env.has_more && !!env.cursor }
}

/** Délai d'attente des en-têtes, puis d'inactivité sur le flux (le téléchargement lui-même n'a pas de durée maximale) */
const HEADERS_TIMEOUT = 60_000
const IDLE_TIMEOUT = 60_000

/** Requête binaire (téléchargement) : jeton uniquement vers l'API, jamais vers l'adresse de redirection */
async function binaryGet(token: string, path: string, dl: Deadline): Promise<Response> {
  dl.arm(HEADERS_TIMEOUT)
  const fail = (e: Error): never => {
    if (dl.timedOut) throw new Error(t.kdTimeout)
    throw unreachable(e)
  }
  let res = await fetch(API + path, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'manual',
    signal: dl.signal
  }).catch(fail)
  const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
  if (location) {
    const url = new URL(location, API)
    if (url.protocol !== 'https:') throw new Error(t.kdInsecureRedirect)
    dl.arm(HEADERS_TIMEOUT)
    res = await fetch(url, { redirect: 'follow', signal: dl.signal }).catch(fail)
  }
  // Le délai reste armé pendant la lecture d'un corps d'erreur (un serveur figé ne doit pas bloquer l'appel)
  if (!res.ok) {
    let detail = ''
    try {
      detail = ((await res.json()) as Envelope<unknown>).error?.description ?? ''
    } catch {
      /* corps non JSON */
    }
    throw new Error(t.kdDownloadFailed(res.status, detail))
  }
  dl.clear()
  return res
}

async function downloadTo(driveId: number, fileId: number, target: string): Promise<void> {
  const dl = new Deadline()
  try {
    const res = await binaryGet(infomaniakToken(), `/2/drive/${driveId}/files/${fileId}/download`, dl)
    if (!res.body) throw new Error(t.kdEmptyResponse)
    await saveBodyIdle(res, dl, IDLE_TIMEOUT, target)
  } finally {
    dl.clear()
  }
}

// ───────────────────────────── Envoi ─────────────────────────────

interface Source {
  name: string
  size: number
  read: (start: number, length: number) => Promise<Buffer>
  close: () => Promise<void>
}

async function openSource(f: { filename: string; path?: string; contentBase64?: string }): Promise<Source> {
  const name = basename(f.filename).replace(/[\x00-\x1f/\\]/g, '_') || 'fichier'
  if (f.path) {
    if (!isPickedPath(f.path)) throw new Error(t.filePicked(f.filename))
    const size = (await stat(f.path)).size
    const fh = await open(f.path, 'r')
    return {
      name,
      size,
      read: async (start, length) => {
        const buf = Buffer.alloc(length)
        const { bytesRead } = await fh.read(buf, 0, length, start)
        if (bytesRead !== length) throw new Error(t.changedWhileSending(name))
        return buf
      },
      close: () => fh.close()
    }
  }
  if (f.contentBase64 === undefined) throw new Error(t.emptyFile(f.filename))
  const data = Buffer.from(f.contentBase64, 'base64')
  if (data.length > DROP_MAX) throw new Error(t.kdDropTooBig(name))
  return { name, size: data.length, read: async (s, l) => data.subarray(s, s + l), close: async () => undefined }
}

async function postBinary<T>(token: string, url: string, body: Buffer): Promise<T> {
  const u = new URL(url)
  if (u.protocol !== 'https:' || !(u.hostname === 'infomaniak.com' || u.hostname.endsWith('.infomaniak.com')))
    throw new Error(t.kdUploadUrlRefused)
  const res = await fetch(u, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', Accept: 'application/json' },
    body: new Uint8Array(body),
    redirect: 'error',
    signal: AbortSignal.timeout(10 * 60_000)
  }).catch((e: Error) => {
    throw unreachable(e)
  })
  let json: Envelope<T> | undefined
  try {
    json = (await res.json()) as Envelope<T>
  } catch {
    /* vide */
  }
  if (!res.ok || json?.result === 'error') {
    const detail = [json?.error?.description, ...(json?.error?.errors ?? []).map((e) => e.description)].filter(Boolean).join(' — ') || res.statusText
    if (res.status === 413 || json?.error?.code === 'quota_exceeded_error') throw new Error(t.kdQuota)
    throw new Error(t.kdSendFailed(res.status, detail))
  }
  return json?.data as T
}

/**
 * Adresse d'envoi des morceaux. `upload_url` (ouverture de session) n'est qu'un HÔTE d'envoi : comme l'app
 * Android officielle (ApiRoutes.uploadChunkUrl), on y ajoute `/3/drive/{d}/upload/session/{jeton}/chunk`.
 * Sans `upload_url`, route de l'API. Si un jour le serveur renvoie le chemin complet, il est utilisé tel quel.
 */
function chunkUrl(session: { token: string; upload_url?: string }, driveId: number): string {
  const path = `/3/drive/${driveId}/upload/session/${encodeURIComponent(session.token)}/chunk`
  if (!session.upload_url) return `${API}${path}`
  let u: URL
  try {
    u = new URL(session.upload_url)
  } catch {
    return `${API}${path}`
  }
  // Hôte seul (chemin vide ou « / ») : on y ajoute la route ; chemin présent : adresse complète, utilisée telle quelle
  if (u.pathname === '' || u.pathname === '/') return `${u.origin}${path}`
  return u.href
}

async function uploadOne(
  token: string,
  driveId: number,
  folderId: number,
  src: Source,
  onBytes: (n: number) => void
): Promise<KdriveFile> {
  if (src.size <= DIRECT_MAX) {
    const q = new URLSearchParams({ directory_id: String(folderId), file_name: src.name, total_size: String(src.size), conflict: 'rename' })
    const data = await postBinary<RawFile>(token, `${API}/3/drive/${driveId}/upload?${q}`, await src.read(0, src.size))
    onBytes(src.size)
    return toFile(data)
  }
  const total = Math.ceil(src.size / CHUNK)
  const session = await ikRequest<{ token: string; upload_url?: string }>(token, 'POST', `/3/drive/${driveId}/upload/session/start`, {
    directory_id: folderId,
    file_name: src.name,
    total_size: src.size,
    total_chunks: total,
    conflict: 'rename'
  })
  const base = chunkUrl(session, driveId)
  try {
    for (let i = 0; i < total; i++) {
      const start = i * CHUNK
      const length = Math.min(CHUNK, src.size - start)
      const u = new URL(base)
      u.searchParams.set('chunk_number', String(i + 1))
      u.searchParams.set('chunk_size', String(length))
      await postBinary(token, u.href, await src.read(start, length))
      onBytes(length)
    }
    const done = await ikRequest<{ file?: RawFile }>(token, 'POST', `/3/drive/${driveId}/upload/session/${session.token}/finish`, {}, { timeoutMs: 120_000 })
    if (!done?.file) throw new Error(t.kdUploadNotConfirmed)
    return toFile(done.file)
  } catch (e) {
    void ikRequest(token, 'DELETE', `/3/drive/${driveId}/upload/session/${session.token}`).catch(() => undefined)
    throw e
  }
}

// ───────────────────────────── Drives de l'utilisateur ─────────────────────────────

/** Hôte de l'API kDrive utilisé par les apps officielles (mêmes routes /2/drive que api.infomaniak.com) */
const KDRIVE_API = 'https://api.kdrive.infomaniak.com'

/** Rôles qui donnent accès aux fichiers (« none » et « external » sont écartés, comme dans les apps officielles) */
const isDriveUser = (role?: string): boolean => role !== 'none' && role !== 'external'

/**
 * Drives accessibles à l'utilisateur. Les apps officielles partent de l'utilisateur, pas de l'organisation :
 * un simple membre n'a pas forcément accès à GET /1/accounts ni à /2/drive?account_id=….
 *   1. GET /2/drive/users/current/drives (kDrive Lite Sync, desktop-kDrive getdriveslistjob.cpp)
 *   2. GET /2/drive/init?with=drives (apps mobiles, ApiRoutes.getAllDrivesData)
 *   3. GET /1/accounts puis /2/drive?account_id=… (ancienne méthode, administrateurs)
 */
async function userDrives(token: string): Promise<RawDrive[]> {
  try {
    const rows = await ikRequest<{ drive_id: number; drive_name?: string; role?: string; drive?: RawDrive }[]>(
      token,
      'GET',
      `${KDRIVE_API}/2/drive/users/current/drives?roles[]=admin&roles[]=user&with=drive&per_page=100`
    )
    const drives = (rows ?? []).filter((r) => isDriveUser(r.role)).map((r) => r.drive ?? { id: r.drive_id, name: r.drive_name ?? String(r.drive_id) })
    if (drives.length) return drives
  } catch {
    /* route suivante */
  }
  try {
    const init = await ikRequest<{ drives?: (RawDrive & { role?: string })[] }>(token, 'GET', `${KDRIVE_API}/2/drive/init?no_avatar_default=1&with=drives`)
    const drives = (init?.drives ?? []).filter((d) => isDriveUser(d.role))
    if (drives.length) return drives
  } catch {
    /* route suivante */
  }
  const accounts = await ikRequest<{ id: number }[]>(token, 'GET', '/1/accounts')
  const out: RawDrive[] = []
  for (const a of accounts ?? []) out.push(...((await ikRequest<RawDrive[]>(token, 'GET', `/2/drive?account_id=${a.id}&per_page=100`).catch(() => [])) ?? []))
  return out
}

/**
 * Diagnostic IA : la recherche dans le contenu des fichiers (`query_scope=content`) n'est offerte que si le drive a
 * la capacité `can_use_content_search`. Sonde en lecture seule sur le premier drive ; lève l'erreur du serveur sinon.
 */
export async function probeContentSearch(token: string): Promise<{ drive: string }> {
  const drive = (await userDrives(token))[0]
  if (!drive) throw new Error(t.kdNoDrive)
  await ikRequest(token, 'GET', `/3/drive/${drive.id}/files/search?query=test&query_scope=content&limit=5`)
  return { drive: drive.name }
}

// ───────────────────────────── Handlers ─────────────────────────────

const q = encodeURIComponent

/** Le serveur a refusé `type[]=dir` (HTTP 400) : inutile de le réessayer à chaque appel */
let dirFilterRefused = false

export const kdriveHandlers: Partial<Handlers> = {
  'kdrive:drives': async () => {
    const seen = new Map<number, KdriveDrive>()
    for (const d of await userDrives(infomaniakToken()))
      seen.set(d.id, { id: d.id, name: d.name, size: d.size ?? 0, usedSize: d.used_size ?? 0, inMaintenance: !!d.in_maintenance || !!d.is_locked })
    return [...seen.values()]
  },

  'kdrive:list': async (driveId, folderId, cursor, dirsOnly) => {
    const base = `/3/drive/${driveId}/files/${folderId || ROOT_ID}/files?limit=${PAGE_SIZE}&order_by[]=type&order_by[]=name&order=asc${cursor ? `&cursor=${q(cursor)}` : ''}`
    if (!dirsOnly) return page(base)
    // Filtre `type[]=dir` non vérifié sur un vrai serveur : en cas de refus (400), on relit sans filtre (et on s'en souvient)
    let res: KdrivePage
    if (dirFilterRefused) res = await page(base)
    else {
      try {
        res = await page(`${base}&type[]=dir`)
      } catch (e) {
        if ((e as { status?: number }).status !== 400) throw e
        dirFilterRefused = true
        res = await page(base)
      }
    }
    const dirs = res.items.filter((f) => f.isDir)
    // Les dossiers viennent en premier (order_by type) : dès qu'un fichier apparaît, il n'y a plus de dossier à suivre
    if (dirs.length < res.items.length) return { items: dirs, cursor: undefined, hasMore: false }
    return { ...res, items: dirs }
  },

  'kdrive:search': (driveId, query, cursor) => {
    if (query.trim().length < 3) throw new Error(t.kdSearchTooShort)
    return page(`/3/drive/${driveId}/files/search?query=${q(query.trim())}&depth=unlimited&with=path&limit=${PAGE_SIZE}${cursor ? `&cursor=${q(cursor)}` : ''}`)
  },

  'kdrive:download': async (driveId, fileId, name) => {
    const target = await dialog.showSaveDialog({ defaultPath: join(app.getPath('downloads'), safeFilename(name, 'fichier')) })
    if (target.canceled || !target.filePath) return null
    await downloadTo(driveId, fileId, target.filePath)
    await markAsDownloaded(target.filePath)
    return target.filePath
  },

  'kdrive:open': async (driveId, fileId, name) => {
    const safe = safeFilename(name, 'fichier')
    if (DANGEROUS_EXT.test(safe))
      throw new Error(t.kdNotOpenable)
    const dir = join(app.getPath('temp'), 'nexus-kdrive')
    mkdirSync(dir, { recursive: true })
    const path = join(mkdtempSync(join(dir, 'f-')), safe)
    await downloadTo(driveId, fileId, path)
    await markAsDownloaded(path)
    const err = await shell.openPath(path)
    if (err) throw new Error(t.kdOpenFailed(err))
  },

  'kdrive:pickFiles': async () => {
    const res = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] })
    if (res.canceled) return []
    rememberPickedPaths(res.filePaths)
    return Promise.all(res.filePaths.map(async (p) => ({ filename: basename(p), path: p, size: (await stat(p)).size })))
  },

  'kdrive:upload': async (driveId, folderId, files, uploadId) => {
    if (!files.length) return []
    const token = infomaniakToken()
    const sources: Source[] = []
    try {
      for (const f of files) sources.push(await openSource(f))
      const total = sources.reduce((n, s) => n + s.size, 0)
      let sent = 0
      const out: KdriveFile[] = []
      for (let i = 0; i < sources.length; i++) {
        const src = sources[i]
        const progress = (done = false): void =>
          emit('kdrive:progress', { uploadId, sent, total, filename: src.name, index: i + 1, count: sources.length, done })
        progress()
        out.push(
          await uploadOne(token, driveId, folderId || ROOT_ID, src, (n) => {
            sent += n
            progress()
          })
        )
      }
      emit('kdrive:progress', { uploadId, sent: total, total, filename: '', index: sources.length, count: sources.length, done: true })
      return out
    } catch (e) {
      emit('kdrive:progress', { uploadId, sent: 0, total: 0, filename: '', index: 0, count: files.length, done: true })
      throw e
    } finally {
      await Promise.all(sources.map((s) => s.close().catch(() => undefined)))
    }
  },

  'kdrive:mkdir': async (driveId, parentId, name) => {
    const clean = name.trim().replace(/[/\\]/g, '_')
    if (!clean) throw new Error(t.kdFolderNameEmpty)
    return toFile(await ikRequest<RawFile>(infomaniakToken(), 'POST', `/3/drive/${driveId}/files/${parentId || ROOT_ID}/directory`, { name: clean }))
  },

  'kdrive:rename': async (driveId, fileId, name) => {
    const clean = name.trim().replace(/[/\\]/g, '_')
    if (!clean) throw new Error(t.kdNameEmpty)
    await ikRequest(infomaniakToken(), 'POST', `/2/drive/${driveId}/files/${fileId}/rename`, { name: clean })
  },

  'kdrive:move': async (driveId, fileId, destinationId) => {
    await ikRequest(infomaniakToken(), 'POST', `/3/drive/${driveId}/files/${fileId}/move/${destinationId || ROOT_ID}`, { conflict: 'rename' })
  },

  'kdrive:trash': async (driveId, fileId) => {
    await ikRequest(infomaniakToken(), 'DELETE', `/2/drive/${driveId}/files/${fileId}`)
  },

  'kdrive:shareLink': async (driveId, fileId) => {
    const token = infomaniakToken()
    const path = `/2/drive/${driveId}/files/${fileId}/link`
    const existing = await ikRequest<{ url?: string }>(token, 'GET', path).catch(() => undefined)
    if (existing?.url) return existing.url
    const created = await ikRequest<{ url?: string }>(token, 'POST', path, { right: 'public', can_download: true })
    if (!created?.url) throw new Error(t.kdNoShareLink)
    return created.url
  }
}
