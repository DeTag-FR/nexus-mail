import { dialog } from 'electron'
import { open, stat } from 'node:fs/promises'
import { request } from 'node:https'
import { basename } from 'node:path'
import type { Handlers } from '@shared/ipc'
import type { SwissTransferFile, SwissTransferResult } from '@shared/types'
import { emit } from '../ipc'
import { ikRequest } from './infomaniak/api'
import { t } from './i18n-cloud'
import { getLang } from '@shared/i18n'
import { infomaniakToken } from './infomaniak/token'
import { isPickedPath, rememberPickedPaths } from './mail/mail'
import { lookup as mimeLookup } from './mail/mime'

/**
 * SwissTransfer (API v2 des applications officielles, jeton Infomaniak en Bearer) :
 * https://swisstransfer.infomaniak.com/api/1/ — réf. github.com/Infomaniak/multiplatform-SwissTransfer
 * (STNetwork/…/ApiRoutes.kt, UploadRequest.kt) et android-SwissTransfer (TransferUploaderV2.kt).
 *
 *   1. GET  users/me?with=accounts,accounts.limits                → organisation par défaut
 *   2. POST accounts/{org}/transfers {title, message, password, language, expires_in_days, max_download, files[], recipients[]}
 *   3. par fichier, par morceau n (1…N, 50 Mio) : POST transfers/{t}/files/{f}/chunks/{n} → {url} présignée ;
 *      PUT url (corps brut, sans jeton) → en-tête ETag ; puis PATCH transfers/{t}/files/{f} {etags:[{etag, chunk_index}]}
 *   4. PATCH accounts/{org}/transfers/{t} {status:"completed"}      → link.id ; lien https://swisstransfer.infomaniak.com/dl/{link}
 *   En cas d'échec : PATCH … {status:"failed"} (ou "cancelled").
 * Lecture (1) vérifiée sur un vrai compte ; l'envoi suit l'application Android mais n'a pas encore été exécuté.
 */
const API = 'https://swisstransfer.infomaniak.com/api/1'
const SHARE = 'https://swisstransfer.infomaniak.com/dl/'
const CHUNK = 50 * 1024 * 1024
const PARALLEL = 4
const MAX_TOTAL = 50 * 1024 * 1024 * 1024

interface RawUserMe {
  default_account_id?: number | null
  accounts?: { id: number; name: string }[]
}
interface RawTransfer {
  id: string
  expires_at?: number
  total_size?: number
  files: { id: string; path: string; size: number }[]
}

const pickedHere = new Set<string>()
const running = new Map<string, AbortController>()

async function defaultOrganization(token: string): Promise<number> {
  const me = await ikRequest<RawUserMe>(token, 'GET', `${API}/users/me?with=accounts,accounts.limits`)
  const id = me?.default_account_id ?? me?.accounts?.[0]?.id
  if (!id) throw new Error(t.stNoSpace)
  return id
}

/** PUT d'un morceau vers l'URL présignée, avec progression ; renvoie l'ETag */
function putChunk(url: string, body: Buffer, signal: AbortSignal, onBytes: (n: number) => void): Promise<string> {
  const u = new URL(url)
  if (u.protocol !== 'https:') return Promise.reject(new Error(t.stInsecureUrl))
  return new Promise((resolve, reject) => {
    const req = request(u, { method: 'PUT', headers: { 'Content-Length': body.length }, signal, timeout: 120_000 }, (res) => {
      res.resume()
      res.on('end', () => {
        const etag = res.headers.etag
        if ((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300 && etag) resolve(etag)
        else reject(new Error(t.stChunkRefused(res.statusCode)))
      })
    })
    req.on('timeout', () => req.destroy(new Error(t.stTimeout)))
    req.on('error', (e) => reject(signal.aborted ? new Error(t.stCancelled) : e))
    // Écriture par tranches de 1 Mio pour suivre la progression
    let offset = 0
    const step = (): void => {
      while (offset < body.length) {
        const slice = body.subarray(offset, Math.min(offset + 1024 * 1024, body.length))
        offset += slice.length
        const ok = req.write(slice, () => onBytes(slice.length))
        if (!ok) return void req.once('drain', step)
      }
      req.end()
    }
    step()
  })
}

async function readChunk(file: SwissTransferFile, index: number): Promise<Buffer> {
  const start = index * CHUNK
  const length = Math.min(CHUNK, file.size - start)
  if (file.contentBase64 !== undefined) return Buffer.from(file.contentBase64, 'base64').subarray(start, start + length)
  const fh = await open(file.path!, 'r')
  try {
    const buf = Buffer.alloc(length)
    const { bytesRead } = await fh.read(buf, 0, length, start)
    if (bytesRead !== length) throw new Error(t.changedWhileSending(file.filename))
    return buf
  } finally {
    await fh.close()
  }
}

async function checkFiles(files: SwissTransferFile[]): Promise<SwissTransferFile[]> {
  if (!files.length) throw new Error(t.stNoFiles)
  const out: SwissTransferFile[] = []
  for (const f of files) {
    if (f.path) {
      if (!pickedHere.has(f.path) && !isPickedPath(f.path)) throw new Error(t.filePicked(f.filename))
      const size = (await stat(f.path)).size
      out.push({ ...f, size, contentType: f.contentType || mimeLookup(f.path) })
    } else if (f.contentBase64 !== undefined) {
      out.push({ ...f, size: Buffer.byteLength(f.contentBase64, 'base64') })
    } else throw new Error(t.emptyFile(f.filename))
  }
  if (out.some((f) => f.size === 0)) throw new Error(t.stEmptyFiles)
  if (out.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) throw new Error(t.stLimit)
  return out
}

/** Noms uniques (SwissTransfer range les fichiers par chemin) */
function uniqueNames(files: SwissTransferFile[]): string[] {
  const seen = new Map<string, number>()
  return files.map((f) => {
    const name = basename(f.filename).replace(/[\x00-\x1f/\\]/g, '_') || 'fichier'
    const n = seen.get(name) ?? 0
    seen.set(name, n + 1)
    if (!n) return name
    const dot = name.lastIndexOf('.')
    return dot > 0 ? `${name.slice(0, dot)} (${n + 1})${name.slice(dot)}` : `${name} (${n + 1})`
  })
}

export const swissTransferHandlers: Partial<Handlers> = {
  'swisstransfer:accounts': async () => {
    const me = await ikRequest<RawUserMe>(infomaniakToken(), 'GET', `${API}/users/me?with=accounts,accounts.limits`)
    return (me?.accounts ?? []).map((a) => ({ id: a.id, name: a.name, isDefault: a.id === me?.default_account_id }))
  },

  'swisstransfer:pickFiles': async () => {
    const res = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] })
    if (res.canceled) return []
    for (const p of res.filePaths) pickedHere.add(p)
    rememberPickedPaths(res.filePaths)
    return Promise.all(res.filePaths.map(async (p) => ({ filename: basename(p), path: p, size: (await stat(p)).size, contentType: mimeLookup(p) })))
  },

  'swisstransfer:cancel': async (uploadId) => {
    running.get(uploadId)?.abort()
  },

  'swisstransfer:send': async (input) => {
    if (running.has(input.uploadId)) throw new Error(t.stAlreadyRunning)
    const files = await checkFiles(input.files)
    const token = infomaniakToken()
    const org = input.organizationAccountId ?? (await defaultOrganization(token))
    const names = uniqueNames(files)
    const total = files.reduce((n, f) => n + f.size, 0)
    const abort = new AbortController()
    running.set(input.uploadId, abort)
    let sent = 0
    let lastEmit = 0
    const progress = (n: number): void => {
      sent += n
      const now = Date.now()
      if (now - lastEmit > 200 || sent >= total) {
        lastEmit = now
        emit('swisstransfer:progress', { uploadId: input.uploadId, sent: Math.min(sent, total), total })
      }
    }

    let transfer: RawTransfer | undefined
    try {
      const body: Record<string, unknown> = {
        language: getLang(),
        expires_in_days: input.expiresInDays,
        max_download: input.maxDownload,
        files: files.map((f, i) => ({ path: names[i], size: f.size, mime_type: f.contentType ?? '' })),
        recipients: input.recipients
      }
      if (input.title?.trim()) body.title = input.title.trim()
      if (input.message?.trim()) body.message = input.message.trim()
      if (input.password) body.password = input.password
      transfer = await ikRequest<RawTransfer>(token, 'POST', `${API}/accounts/${org}/transfers`, body)
      if (!transfer?.id || transfer.files?.length !== files.length) throw new Error(t.stUnexpected)

      for (const [i, file] of files.entries()) {
        const remote = transfer.files.find((f) => f.path === names[i]) ?? transfer.files[i]
        const count = Math.max(1, Math.ceil(file.size / CHUNK))
        const etags: { etag: string; chunk_index: number }[] = new Array(count)
        let next = 0
        // Premier échec d'un morceau : on arrête les autres workers au lieu de les laisser envoyer
        const attempt = new AbortController()
        const signal = AbortSignal.any([abort.signal, attempt.signal])
        let firstError: unknown
        const worker = async (): Promise<void> => {
          while (next < count) {
            const index = next++
            if (signal.aborted) throw new Error(t.stCancelled)
            const { url } = await ikRequest<{ url: string }>(token, 'POST', `${API}/transfers/${transfer!.id}/files/${remote.id}/chunks/${index + 1}`)
            const data = await readChunk(file, index)
            let done = 0
            try {
              const etag = await putChunk(url, data, signal, (n) => ((done += n), progress(n)))
              etags[index] = { etag, chunk_index: index + 1 }
            } catch (e) {
              progress(-done)
              throw e
            }
          }
        }
        await Promise.allSettled(
          Array.from({ length: Math.min(PARALLEL, count) }, () =>
            worker().catch((e) => {
              if (firstError === undefined) firstError = e
              attempt.abort()
            })
          )
        )
        if (firstError !== undefined) throw firstError
        await ikRequest(token, 'PATCH', `${API}/transfers/${transfer.id}/files/${remote.id}`, { etags })
      }

      const done = await ikRequest<{ link?: { id?: string } }>(token, 'PATCH', `${API}/accounts/${org}/transfers/${transfer.id}`, { status: 'completed' }, { timeoutMs: 120_000 })
      const linkId = done?.link?.id
      if (!linkId) throw new Error(t.stNoLink)
      const result: SwissTransferResult = {
        linkId,
        url: SHARE + encodeURIComponent(linkId),
        expiresAt: transfer.expires_at ? transfer.expires_at * 1000 : undefined,
        totalSize: total
      }
      return result
    } catch (e) {
      if (transfer?.id) {
        const status = abort.signal.aborted ? 'cancelled' : 'failed'
        await ikRequest(token, 'PATCH', `${API}/accounts/${org}/transfers/${transfer.id}`, { status }).catch(() => undefined)
      }
      throw abort.signal.aborted ? new Error(t.stCancelled) : e
    } finally {
      running.delete(input.uploadId)
    }
  }
}
