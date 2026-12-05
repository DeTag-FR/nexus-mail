import { useEffect, useState } from 'react'
import { Pencil, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import type { IkAutoReply, IkSnippet } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useAsync } from '@/core/hooks'
import { toast, useAccounts } from '@/core/store'
import { Button, EmptyState, ErrorBox, Field, IconButton, Modal, Spinner, Toggle, confirmDialog } from '@/ui'
import { formatSize } from '@/core/format'
import { common } from '@/core/i18n'
import { t } from './i18n'

function toLocalInput(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function fromLocalInput(v: string): number | undefined {
  return v ? Math.floor(new Date(v).getTime() / 1000) : undefined
}

function AutoReplyEditor({ accountId, reply, onClose, onSaved }: { accountId: string; reply?: IkAutoReply; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(reply?.name ?? t.defaultReplyName)
  const [message, setMessage] = useState(reply?.message ?? t.defaultReplyMessage)
  const [start, setStart] = useState(toLocalInput(reply?.startedAt))
  const [end, setEnd] = useState(toLocalInput(reply?.endedAt))
  const [busy, setBusy] = useState(false)
  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      await invoke('infomaniak:saveAutoReply', accountId, {
        ...reply,
        name,
        message,
        startedAt: fromLocalInput(start),
        endedAt: fromLocalInput(end)
      })
      onSaved()
      onClose()
    } catch (e) {
      toast.error(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={reply ? t.editAutoReply : t.newAutoReply}
      onClose={onClose}
      width={560}
      footer={
        <>
          <Button onClick={onClose}>{common.cancel}</Button>
          <Button variant="primary" loading={busy} onClick={save}>{common.save}</Button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <Field label={t.name}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t.message}>
          <textarea className="textarea" rows={7} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <div className="form-grid">
          <Field label={t.startOptional}>
            <input className="input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label={t.endOptional}>
            <input className="input" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  )
}

function SnippetEditor({ accountId, snippet, onClose, onSaved }: { accountId: string; snippet?: IkSnippet; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(snippet?.title ?? '')
  const [content, setContent] = useState((snippet?.content ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
  const [busy, setBusy] = useState(false)
  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const html = content
        .split(/\n{2,}/)
        .map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`)
        .join('')
      await invoke('infomaniak:saveSnippet', accountId, { id: snippet?.id, title, content: html })
      onSaved()
      onClose()
    } catch (e) {
      toast.error(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={snippet ? t.editSnippet : t.newSnippet}
      onClose={onClose}
      width={560}
      footer={
        <>
          <Button onClick={onClose}>{common.cancel}</Button>
          <Button variant="primary" loading={busy} disabled={!title.trim()} onClick={save}>{common.save}</Button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <Field label={t.title}>
          <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label={t.content}>
          <textarea className="textarea" rows={8} value={content} onChange={(e) => setContent(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

function SendersEditor({ label, values, onSave }: { label: string; values: string[]; onSave: (v: string[]) => Promise<void> }) {
  const [text, setText] = useState(values.join('\n'))
  const [busy, setBusy] = useState(false)
  useEffect(() => setText(values.join('\n')), [values])
  const changed = text.trim() !== values.join('\n').trim()
  return (
    <Field label={label} hint={t.sendersHint}>
      <textarea className="textarea" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      {changed && (
        <div>
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onSave(text.split('\n').map((s) => s.trim()).filter(Boolean))
                toast.success(t.listUpdated)
              } catch (e) {
                toast.error(e)
              } finally {
                setBusy(false)
              }
            }}
          >
            {common.save}
          </Button>
        </div>
      )}
    </Field>
  )
}

function AccountTools({ accountId }: { accountId: string }) {
  const info = useAsync(() => invoke('infomaniak:mailboxInfo', accountId), [accountId])
  const replies = useAsync(() => invoke('infomaniak:autoReplies', accountId), [accountId])
  const snippets = useAsync(() => invoke('infomaniak:snippets', accountId), [accountId])
  const signatures = useAsync(() => invoke('infomaniak:signatures', accountId), [accountId])
  const [editReply, setEditReply] = useState<IkAutoReply | 'new' | null>(null)
  const [editSnippet, setEditSnippet] = useState<IkSnippet | 'new' | null>(null)

  if (info.error) return <ErrorBox error={info.error} />
  if (info.loading && !info.data) return <Spinner />

  return (
    <div className="col" style={{ gap: 22 }}>
      {info.data && (
        <div className="settings-stats">
          <div><span className="faint">{t.address}</span><b>{info.data.email}</b></div>
          {info.data.sizeBytes !== undefined && <div><span className="faint">{t.usedSpace}</span><b>{formatSize(info.data.sizeBytes)}</b></div>}
          <div><span className="faint">{t.aliases}</span><b>{info.data.aliases.length ? info.data.aliases.join(', ') : '—'}</b></div>
        </div>
      )}

      <section>
        <div className="settings-section-head">
          <h3>{t.autoReplies}</h3>
          <Button size="sm" icon={Plus} onClick={() => setEditReply('new')}>{t.newOne}</Button>
        </div>
        {replies.error && <ErrorBox error={replies.error} />}
        {replies.data?.length === 0 && <p className="faint">{t.noAutoReply}</p>}
        <div className="settings-list">
          {replies.data?.map((r) => (
            <div key={r.id} className="settings-list-item">
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{r.name}</div>
                <div className="faint truncate" style={{ fontSize: 12 }}>{r.message}</div>
              </div>
              <IconButton icon={Pencil} size="sm" label={common.edit} onClick={() => setEditReply(r)} />
              <Toggle
                checked={r.isActive}
                label={t.enableAutoReply(r.name)}
                onChange={async (v) => {
                  try {
                    await invoke('infomaniak:setAutoReplyActive', accountId, r.id, v)
                    await replies.reload()
                    toast.success(v ? t.autoReplyOn : t.autoReplyOff)
                  } catch (e) {
                    toast.error(e)
                  }
                }}
              />
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="settings-section-head">
          <h3>{t.snippets}</h3>
          <Button size="sm" icon={Plus} onClick={() => setEditSnippet('new')}>{t.newOne}</Button>
        </div>
        <p className="faint" style={{ marginTop: 0, fontSize: 12.5 }}>{t.snippetsHint}</p>
        {snippets.error && <ErrorBox error={snippets.error} />}
        <div className="settings-list">
          {snippets.data?.map((s) => (
            <div key={s.id} className="settings-list-item">
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{s.title}</div>
                <div className="faint truncate" style={{ fontSize: 12 }}>{s.preview}</div>
              </div>
              <IconButton icon={Pencil} size="sm" label={common.edit} onClick={() => setEditSnippet(s)} />
              <IconButton
                icon={Trash2}
                size="sm"
                label={common.delete}
                onClick={async () => {
                  if (!(await confirmDialog({ title: t.deleteSnippetTitle(s.title), danger: true, confirmLabel: common.delete }))) return
                  try {
                    await invoke('infomaniak:deleteSnippet', accountId, s.id)
                    await snippets.reload()
                  } catch (e) {
                    toast.error(e)
                  }
                }}
              />
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="settings-section-head">
          <h3>{t.signatures}</h3>
        </div>
        <p className="faint" style={{ marginTop: 0, fontSize: 12.5 }}>
          {t.signaturesHint}
        </p>
        {signatures.error && <ErrorBox error={signatures.error} />}
        <div className="settings-list">
          {signatures.data?.signatures.map((s) => (
            <div key={s.id} className="settings-list-item">
              <span style={{ fontWeight: 600 }} className="grow">{s.name}</span>
              {s.id === signatures.data?.defaultSignatureId && <span className="badge soft">{t.defaultBadge}</span>}
              {s.id === signatures.data?.defaultReplySignatureId && <span className="badge soft">{t.forReplies}</span>}
            </div>
          ))}
        </div>
      </section>

      {info.data && (
        <section>
          <div className="settings-section-head">
            <h3>{t.senders}</h3>
          </div>
          <div className="form-grid">
            <SendersEditor
              label={t.alwaysAllowed}
              values={info.data.authorizedSenders}
              onSave={async (v) => {
                await invoke('infomaniak:updateSenders', accountId, { authorized: v })
                await info.reload()
              }}
            />
            <SendersEditor
              label={t.blocked}
              values={info.data.blockedSenders}
              onSave={async (v) => {
                await invoke('infomaniak:updateSenders', accountId, { blocked: v })
                await info.reload()
              }}
            />
          </div>
        </section>
      )}

      <section>
        <div className="settings-section-head">
          <h3>{t.cleanup}</h3>
        </div>
        <div className="row">
          {(['spam', 'trash'] as const).map((w) => (
            <Button
              key={w}
              variant="danger"
              icon={w === 'spam' ? ShieldAlert : Trash2}
              onClick={async () => {
                if (!(await confirmDialog({ title: w === 'spam' ? t.emptySpamTitle : t.emptyTrashTitle, message: t.irreversible, danger: true, confirmLabel: t.empty }))) return
                try {
                  await invoke('infomaniak:emptyFolder', accountId, w)
                  toast.success(t.done)
                } catch (e) {
                  toast.error(e)
                }
              }}
            >
              {w === 'spam' ? t.emptySpam : t.emptyTrash}
            </Button>
          ))}
        </div>
      </section>

      {editReply && (
        <AutoReplyEditor accountId={accountId} reply={editReply === 'new' ? undefined : editReply} onClose={() => setEditReply(null)} onSaved={() => void replies.reload()} />
      )}
      {editSnippet && (
        <SnippetEditor accountId={accountId} snippet={editSnippet === 'new' ? undefined : editSnippet} onClose={() => setEditSnippet(null)} onSaved={() => void snippets.reload()} />
      )}
    </div>
  )
}

export function InfomaniakPanel() {
  const accounts = useAccounts().filter((a) => a.provider === 'infomaniak' && a.hasSecrets?.apiToken && a.infomaniak?.mailboxName)
  const [current, setCurrent] = useState(accounts[0]?.id)
  if (accounts.length === 0) {
    return (
      <EmptyState title={t.apiNotConfigured}>
        {t.apiNotConfiguredHint}
      </EmptyState>
    )
  }
  const id = accounts.some((a) => a.id === current) ? current! : accounts[0].id
  return (
    <div className="col" style={{ gap: 16 }}>
      {accounts.length > 1 && (
        <select className="select" style={{ width: 280 }} value={id} onChange={(e) => setCurrent(e.target.value)}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name} — {a.mail?.email}</option>
          ))}
        </select>
      )}
      <AccountTools key={id} accountId={id} />
    </div>
  )
}
