import { useEffect, useRef, useState } from 'react'
import { Check, Copy, FilePlus2, Paperclip, Send, X } from 'lucide-react'
import type { SwissTransferAccount, SwissTransferFile, SwissTransferResult } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { formatSize, parseAddressList } from '@/core/format'
import { toast } from '@/core/store'
import { Button, ErrorBox, Field, Modal, openDialog } from '@/ui'
import { common, intlLocale } from '@/core/i18n'
import { t } from './i18n-tools'
import './tools.css'

/**
 * Envoi de fichiers par SwissTransfer (lien de téléchargement, jusqu'à 50 Go).
 * `forMail` : le lien est destiné au message en cours (pas de destinataires SwissTransfer, fermeture dès la fin).
 * Renvoie le lien et les fichiers effectivement envoyés.
 */
export interface SwissTransferOutcome {
  result: SwissTransferResult
  files: SwissTransferFile[]
}

export function openSwissTransferDialog(opts: { files?: SwissTransferFile[]; forMail?: boolean; title?: string } = {}): Promise<SwissTransferOutcome | null> {
  return openDialog<SwissTransferOutcome | null>((done) => <SwissTransferDialog {...opts} done={done} />)
}

const VALIDITY = [1, 3, 7, 15, 30]
const DOWNLOADS = [1, 20, 100, 250]

/** Bloc HTML inséré dans un message */
export function swissTransferHtml(o: SwissTransferOutcome): string {
  const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  const n = o.files.length
  const what = n === 1 ? esc(o.files[0].filename) : t.nFiles(n)
  const until = o.result.expiresAt
    ? t.availableUntil(new Date(o.result.expiresAt).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' }))
    : ''
  return (
    `<p>${t.sharedVia(what, esc(formatSize(o.result.totalSize)))}<br>` +
    `<a href="${esc(o.result.url)}">${esc(o.result.url)}</a><br><small>${n > 1 ? esc(o.files.map((f) => f.filename).join(', ')) : ''}${until}</small></p>`
  )
}

function SwissTransferDialog({ files: initial, forMail, title, done }: { files?: SwissTransferFile[]; forMail?: boolean; title?: string; done: (v: SwissTransferOutcome | null) => void }) {
  const [files, setFiles] = useState<SwissTransferFile[]>(initial ?? [])
  const [validity, setValidity] = useState(30)
  const [downloads, setDownloads] = useState(250)
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [recipients, setRecipients] = useState('')
  const [accounts, setAccounts] = useState<SwissTransferAccount[]>()
  const [org, setOrg] = useState<number>()
  const [progress, setProgress] = useState<{ sent: number; total: number }>()
  const [error, setError] = useState<unknown>()
  const [outcome, setOutcome] = useState<SwissTransferOutcome>()
  const [copied, setCopied] = useState(false)
  const uploadId = useRef(crypto.randomUUID())
  const sending = progress !== undefined && !outcome

  useEffect(() => {
    invoke('swisstransfer:accounts')
      .then((list) => {
        setAccounts(list)
        setOrg((list.find((a) => a.isDefault) ?? list[0])?.id)
      })
      .catch(setError)
  }, [])

  useIpcEvent('swisstransfer:progress', (p) => {
    if (p.uploadId === uploadId.current) setProgress({ sent: p.sent, total: p.total })
  })

  const total = files.reduce((n, f) => n + f.size, 0)

  const add = async (): Promise<void> => {
    try {
      const picked = await invoke('swisstransfer:pickFiles')
      setFiles((l) => [...l, ...picked])
    } catch (e) {
      toast.error(e)
    }
  }

  const send = async (): Promise<void> => {
    const to = parseAddressList(recipients).map((a) => a.address)
    setError(undefined)
    setProgress({ sent: 0, total })
    try {
      const result = await invoke('swisstransfer:send', {
        uploadId: uploadId.current,
        files,
        title: title?.trim() || undefined,
        message: message.trim() || undefined,
        password: password || undefined,
        expiresInDays: validity,
        maxDownload: downloads,
        recipients: forMail ? [] : to,
        organizationAccountId: org
      })
      const o = { result, files }
      if (forMail) return done(o)
      setOutcome(o)
    } catch (e) {
      setProgress(undefined)
      uploadId.current = crypto.randomUUID()
      setError(e)
    }
  }

  const close = (): void => {
    if (sending) {
      void invoke('swisstransfer:cancel', uploadId.current)
      return
    }
    done(outcome ?? null)
  }

  const pct = progress && progress.total ? Math.round((progress.sent / progress.total) * 100) : 0

  return (
    <Modal
      title={t.swissTitle}
      onClose={close}
      width={540}
      footer={
        outcome ? (
          <Button variant="primary" onClick={() => done(outcome)}>
            {t.done}
          </Button>
        ) : (
          <>
            <span className="faint grow" style={{ fontSize: 12 }}>
              {files.length ? t.filesAndSize(files.length, formatSize(total)) : t.upTo50}
            </span>
            <Button onClick={close}>{sending ? t.cancelSending : common.cancel}</Button>
            <Button variant="primary" icon={Send} loading={sending} disabled={!files.length} onClick={() => void send()}>
              {forMail ? t.sendAndInsert : t.send}
            </Button>
          </>
        )
      }
    >
      {outcome ? (
        <div className="col" style={{ gap: 12 }}>
          <p style={{ margin: 0 }}>{t.transferReady}</p>
          <div className="tool-result">
            <a className="grow truncate selectable" onClick={() => invoke('app:openExternal', outcome.result.url)}>{outcome.result.url}</a>
            <Button
              size="sm"
              icon={copied ? Check : Copy}
              onClick={() => {
                void navigator.clipboard.writeText(outcome.result.url)
                setCopied(true)
              }}
            >
              {t.copy}
            </Button>
          </div>
        </div>
      ) : (
        <div className="col" style={{ gap: 12 }}>
          <div className="st-files">
            {files.map((f, i) => (
              <div key={`${f.filename}-${i}`} className="tool-row">
                <Paperclip size={12} />
                <span className="truncate grow">{f.filename}</span>
                <span className="faint" style={{ fontSize: 11.5 }}>{formatSize(f.size)}</span>
                {!sending && (
                  <button className="icon-btn sm" aria-label={t.remove} onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}>
                    <X size={12} />
                  </button>
                )}
              </div>
            ))}
            {!sending && (
              <Button size="sm" variant="ghost" icon={FilePlus2} onClick={() => void add()}>
                {t.addFiles}
              </Button>
            )}
          </div>

          {progress && (
            <div className="col" style={{ gap: 4 }}>
              <div className="st-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div style={{ width: `${pct}%` }} />
              </div>
              <span className="faint" style={{ fontSize: 12 }}>
                {t.progress(pct, formatSize(progress.sent), formatSize(progress.total))}
              </span>
            </div>
          )}

          <fieldset className="st-options" disabled={sending}>
            <div className="row" style={{ gap: 12 }}>
              <Field label={t.validity}>
                <select className="select" value={validity} onChange={(e) => setValidity(Number(e.target.value))}>
                  {VALIDITY.map((d) => (
                    <option key={d} value={d}>{t.days(d)}</option>
                  ))}
                </select>
              </Field>
              <Field label={t.maxDownloads}>
                <select className="select" value={downloads} onChange={(e) => setDownloads(Number(e.target.value))}>
                  {DOWNLOADS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </Field>
              {accounts && accounts.length > 1 && (
                <Field label={t.space}>
                  <select className="select" value={org} onChange={(e) => setOrg(Number(e.target.value))}>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
            <Field label={t.password}>
              <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {!forMail && (
              <>
                <Field label={t.notify} hint={t.notifyHint}>
                  <input className="input" value={recipients} placeholder={t.notifyPlaceholder} onChange={(e) => setRecipients(e.target.value)} />
                </Field>
                <Field label={t.message}>
                  <textarea className="input" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
                </Field>
              </>
            )}
          </fieldset>
          <ErrorBox error={error} />
        </div>
      )}
    </Modal>
  )
}
