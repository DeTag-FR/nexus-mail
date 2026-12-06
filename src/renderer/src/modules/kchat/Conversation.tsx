import { useLayoutEffect, useRef, useState } from 'react'
import { Download, MessageSquare, Paperclip, SendHorizontal, SmilePlus, X } from 'lucide-react'
import { Avatar, ErrorBox, IconButton, Spinner } from '@/ui'
import { formatSize, locale } from '@/core/format'
import { format, isSameDay } from 'date-fns'
import { emojiOf, renderMessage } from './render'
import { useKchat } from './store'
import { useConversation } from './useConversation'
import { t } from './i18n'

const GROUP_MS = 5 * 60 * 1000

function dayLabel(ts: number): string {
  return format(ts, t.dayLabelFormat, { locale })
}

/** Liste de messages + zone de saisie : sert pour un canal (rootId absent) ou pour un fil */
export function Conversation({ channelId, rootId, onOpenThread, onChanged }: {
  channelId: string
  rootId?: string
  onOpenThread?: (id: string) => void
  onChanged?: () => void
}) {
  const session = useKchat((s) => s.session)
  const users = useKchat((s) => s.users)
  const [dragOver, setDragOver] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const restore = useRef<number | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const me = session?.me

  const { posts, loading, loadingOlder, error, text, setText, sending, files, setFiles, loadOlder, pickFiles, addLocalFiles, send, react, download } =
    useConversation({ channelId, rootId, onChanged, stick, restore })

  // Défilement : coller en bas, ou conserver la position après chargement d'anciens messages
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (restore.current !== null) {
      el.scrollTop = el.scrollHeight - restore.current
      restore.current = null
    } else if (stick.current) el.scrollTop = el.scrollHeight
  }, [posts, loading])

  const onScroll = (): void => {
    const el = scroller.current
    if (!el) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    if (el.scrollTop < 60) loadOlder(el.scrollHeight)
  }

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  const focusArea = (): void => void requestAnimationFrame(() => area.current?.focus())

  const nameOf = (id: string): string => users[id]?.displayName || users[id]?.username || t.user

  return (
    <div className="kc-conv">
      <div className="kc-feed" ref={scroller} onScroll={onScroll}>
        {loadingOlder && <div className="kc-center"><Spinner /></div>}
        {loading && <div className="kc-center"><Spinner size={22} /></div>}
        {error ? <ErrorBox error={error} /> : null}
        {!loading && !error && !posts.length && <div className="kc-center kc-muted">{t.noMessage}</div>}
        {posts.map((p, i) => {
          const prev = posts[i - 1]
          const newDay = !prev || !isSameDay(prev.createAt, p.createAt)
          const grouped = !newDay && !!prev && !p.system && !prev.system && prev.userId === p.userId && p.createAt - prev.createAt < GROUP_MS
          return (
            <div key={p.id}>
              {newDay && <div className="kc-day"><span>{dayLabel(p.createAt)}</span></div>}
              {p.system ? (
                <div className="kc-system">{renderMessage(p.message, me?.username ?? '')}</div>
              ) : (
                <div className={`kc-post${grouped ? ' grouped' : ''}`}>
                  <div className="kc-gutter">
                    {grouped ? <span className="kc-hour">{format(p.createAt, 'HH:mm')}</span> : <Avatar name={nameOf(p.userId)} seed={p.userId} size={34} />}
                  </div>
                  <div className="kc-body">
                    {!grouped && (
                      <div className="kc-meta">
                        <strong>{nameOf(p.userId)}</strong>
                        <span className="kc-muted">{format(p.createAt, 'HH:mm')}</span>
                        {p.editAt ? <span className="kc-muted">{t.edited}</span> : null}
                      </div>
                    )}
                    {p.message && <div className="kc-text">{renderMessage(p.message, me?.username ?? '')}</div>}
                    {p.files.length > 0 && (
                      <div className="kc-files">
                        {p.files.map((f) => (
                          <button key={f.id} className="kc-chip" title={t.download} onClick={() => void download(f.id, f.name)}>
                            <Download size={13} /> {f.name} <span className="kc-muted">{formatSize(f.size)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {p.reactions.length > 0 && (
                      <div className="kc-files">
                        {p.reactions.map((r) => (
                          <button key={r.emoji} className={`kc-chip${r.mine ? ' mine' : ''}`} onClick={() => react(p, r.emoji)}>
                            {emojiOf(r.emoji)} <span>{r.count}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {!rootId && p.replyCount > 0 && (
                      <button className="kc-replies" onClick={() => onOpenThread?.(p.id)}>
                        {t.replies(p.replyCount)}
                      </button>
                    )}
                  </div>
                  <div className="kc-actions">
                    <IconButton icon={SmilePlus} label={t.reactTitle} size="sm" onClick={() => react(p, '+1')} />
                    {!rootId && <IconButton icon={MessageSquare} label={t.replyInThread} size="sm" onClick={() => onOpenThread?.(p.id)} />}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {files.length > 0 && (
        <div className="kc-files kc-pending">
          {files.map((f, i) => (
            <span key={`${f.filename}-${i}`} className="kc-chip">
              <Paperclip size={12} /> {f.filename} {f.size ? <span className="kc-muted">{formatSize(f.size)}</span> : null}
              {!sending && (
                <button className="icon-btn sm" aria-label={t.remove} onClick={() => setFiles((l) => l.filter((_, j) => j !== i))}>
                  <X size={11} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <div
        className={`kc-composer${dragOver ? ' drag-over' : ''}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          setDragOver(false)
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          void addLocalFiles(e.dataTransfer.files)
        }}
      >
        <IconButton icon={Paperclip} label={t.attach} disabled={sending} onClick={() => void pickFiles()} />
        <textarea
          ref={area}
          className="textarea kc-input"
          rows={1}
          value={text}
          disabled={sending}
          placeholder={rootId ? t.placeholderThread : t.placeholder}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return
            e.preventDefault()
            void addLocalFiles(e.clipboardData.files)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send(focusArea)
            }
          }}
        />
        <IconButton icon={SendHorizontal} label={t.send} disabled={sending || (!text.trim() && !files.length)} onClick={() => void send(focusArea)} />
      </div>
    </div>
  )
}
