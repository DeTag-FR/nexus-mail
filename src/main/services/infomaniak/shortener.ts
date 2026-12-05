
import type { Handlers } from '@shared/ipc'
import type { ShortLink } from '@shared/types'
import { ikRequest } from './api'
import { infomaniakToken } from './token'
import { t } from './i18n'

/**
 * Liens courts chk.me : API publique /2/url-shortener (spec docs/infomaniak_api_*.json, tag « Short url »).
 * Les dates de l'API sont en secondes ; le lien court est https://chk.me/<code>.
 * Quota mensuel de créations (50 en kSuite Free, 100 en Standard) : GET /2/url-shortener/quota.
 */
const SHORT_HOST = 'https://chk.me/'

interface RawShortUrl {
  code: string
  url: string
  created_at: number
  expiration_date?: number | null
}

function toShortLink(r: RawShortUrl): ShortLink {
  return {
    code: r.code,
    url: r.url,
    shortUrl: SHORT_HOST + encodeURIComponent(r.code),
    createdAt: r.created_at * 1000,
    expiresAt: r.expiration_date ? r.expiration_date * 1000 : undefined
  }
}

function checkUrl(raw: string): string {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    throw new Error(t.urlInvalid)
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(t.urlProtocol)
  if (u.hostname === 'chk.me') throw new Error(t.urlAlreadyShort)
  return u.href
}

export const shortenerHandlers: Partial<Handlers> = {
  'shortener:create': async (url, expiresAt) => {
    const body: { url: string; expiration_date?: number } = { url: checkUrl(url) }
    if (expiresAt) {
      if (expiresAt <= Date.now()) throw new Error(t.expiryPast)
      body.expiration_date = Math.floor(expiresAt / 1000)
    }
    const res = await ikRequest<RawShortUrl>(infomaniakToken(), 'POST', '/2/url-shortener', body)
    if (!res?.code) throw new Error(t.shortNotCreated)
    return toShortLink(res)
  },

  'shortener:list': async (search) => {
    const q = new URLSearchParams({ per_page: '200', order_by: 'created_at', order_direction: 'DESC' })
    if (search?.trim()) q.set('search', search.trim())
    const list = await ikRequest<RawShortUrl[]>(infomaniakToken(), 'GET', `/2/url-shortener?${q}`)
    return (list ?? []).map(toShortLink)
  },

  'shortener:quota': async () => {
    const q = await ikRequest<{ quota: number; limit: number }>(infomaniakToken(), 'GET', '/2/url-shortener/quota')
    return { used: q?.quota ?? 0, limit: q?.limit ?? 0 }
  }
}
