import { useEffect, useState } from 'react'
import { Check, Copy, Link2 } from 'lucide-react'
import type { ShortLink, ShortLinkQuota } from '@shared/types'
import { invoke } from '@/core/ipc'
import { formatListDate } from '@/core/format'
import { toast } from '@/core/store'
import { Button, ErrorBox, Field, Modal, openDialog } from '@/ui'
import { common } from '@/core/i18n'
import { t } from './i18n-tools'
import './tools.css'

/**
 * Lien court chk.me (API Infomaniak /2/url-shortener).
 * `insert` : la fenêtre se ferme dès le lien créé et le renvoie (compositeur) ;
 * sinon elle affiche le lien à copier et les derniers liens (palette ⌘K).
 */
export function openShortLinkDialog(opts: { url?: string; insert?: boolean } = {}): Promise<ShortLink | null> {
  return openDialog<ShortLink | null>((done) => <ShortLinkDialog {...opts} done={done} />)
}

/** Durées de validité en jours (même ordre que les libellés `t.expiry`) ; undefined = sans expiration */
const EXPIRY_DAYS: (number | undefined)[] = [undefined, 7, 30, 365]

function ShortLinkDialog({ url: initial, insert, done }: { url?: string; insert?: boolean; done: (v: ShortLink | null) => void }) {
  const [url, setUrl] = useState(initial ?? '')
  const [expiry, setExpiry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [result, setResult] = useState<ShortLink>()
  const [quota, setQuota] = useState<ShortLinkQuota>()
  const [recent, setRecent] = useState<ShortLink[]>()
  const [copied, setCopied] = useState<string>()

  useEffect(() => {
    invoke('shortener:quota').then(setQuota).catch(() => undefined)
    if (!insert) invoke('shortener:list').then((l) => setRecent(l.slice(0, 6))).catch(() => undefined)
  }, [insert])

  const create = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const days = EXPIRY_DAYS[expiry]
      const link = await invoke('shortener:create', url.trim(), days ? Date.now() + days * 86_400_000 : undefined)
      if (insert) return done(link)
      setResult(link)
      setQuota((q) => (q ? { ...q, used: q.used + 1 } : q))
      setRecent((r) => [link, ...(r ?? [])].slice(0, 6))
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const copy = (s: string): void => {
    void navigator.clipboard.writeText(s)
    setCopied(s)
    toast.success(t.linkCopied)
  }

  return (
    <Modal
      title={t.shortTitle}
      onClose={() => done(result ?? null)}
      width={500}
      footer={
        <>
          {quota && quota.limit > 0 && (
            <span className="faint grow" style={{ fontSize: 12 }}>
              {t.quota(quota.used, quota.limit)}
            </span>
          )}
          <Button onClick={() => done(result ?? null)}>{result ? common.close : common.cancel}</Button>
          <Button variant="primary" icon={Link2} loading={busy} disabled={!url.trim()} onClick={() => void create()}>
            {t.shorten}
          </Button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <Field label={t.linkToShorten}>
          <input
            className="input"
            autoFocus
            value={url}
            placeholder="https://…"
            onChange={(e) => (setUrl(e.target.value), setResult(undefined))}
            onKeyDown={(e) => e.key === 'Enter' && url.trim() && void create()}
          />
        </Field>
        <Field label={t.validity}>
          <select className="select" value={expiry} onChange={(e) => setExpiry(Number(e.target.value))}>
            {t.expiry.map((label, i) => (
              <option key={i} value={i}>{label}</option>
            ))}
          </select>
        </Field>
        {result && (
          <div className="tool-result">
            <a className="grow truncate selectable" onClick={() => invoke('app:openExternal', result.shortUrl)}>{result.shortUrl}</a>
            <Button size="sm" icon={copied === result.shortUrl ? Check : Copy} onClick={() => copy(result.shortUrl)}>
              {t.copy}
            </Button>
          </div>
        )}
        <ErrorBox error={error} />
        {!insert && recent && recent.length > 0 && (
          <div className="col" style={{ gap: 4 }}>
            <span className="faint" style={{ fontSize: 12 }}>{t.recentLinks}</span>
            {recent.map((l) => (
              <div key={l.code} className="tool-row">
                <span className="truncate" style={{ minWidth: 0, flex: '0 0 auto', maxWidth: '40%' }}>{l.shortUrl.replace('https://', '')}</span>
                <span className="faint truncate grow" title={l.url}>{l.url}</span>
                <span className="faint" style={{ fontSize: 11.5 }}>{formatListDate(l.createdAt)}</span>
                <button className="icon-btn sm" aria-label={t.copy} onClick={() => copy(l.shortUrl)}>
                  {copied === l.shortUrl ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
