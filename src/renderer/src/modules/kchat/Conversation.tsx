import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Download, MessageSquare, Paperclip, SendHorizontal, SmilePlus, X } from 'lucide-react'
import type { KchatPost, KchatPostPage, OutgoingAttachment } from '@shared/types'
import { Avatar, ErrorBox, IconButton, Spinner } from '@/ui'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'
import { formatSize, locale } from '@/core/format'
import { format, isSameDay } from 'date-fns'
import { emojiOf, renderMessage } from './render'
import { useKchat } from './store'
import { t } from './i18n'

const GROUP_MS = 5 * 60 * 1000

function merge(prev: KchatPost[], next: KchatPost[]): KchatPost[] {
  const map = new Map(prev.map((p) => [p.id, p]))
  for (const p of next) map.set(p.id, p)
  return [...map.values()].sort((a, b) => a.createAt - b.createAt)
}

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
  const addUsers = useKchat((s) => s.addUsers)
  const [posts, setPosts] = useState<KchatPost[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState<unknown>()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [files, setFiles] = useState<OutgoingAttachment[]>([])
  const [dragOver, setDragOver] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const restore = useRef<number | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const me = session?.me

  const fetchPage = useCallback(
    (before?: string): Promise<KchatPostPage> =>
      rootId ? invoke('kchat:thread', rootId) : invoke('kchat:posts', channelId, before),
    [channelId, rootId]
  )
  const markRead = useCallback(() => {
    if (rootId) return
    void invoke('kchat:markRead', channelId).then(() => onChanged?.()).catch(() => undefined)
  }, [channelId, rootId, onChanged])

  // Ouverture
  useEffect(() => {
    let dead = false
    setPosts([])
    setHasMore(false)
    setLoading(true)
    setError(undefined)
    stick.current = true
    fetchPage()
      .then((page) => {
        if (dead) return
        addUsers(page.users)
        setPosts(merge([], page.posts))
        setHasMore(!rootId && page.hasMore)
        markRead()
      })
      .catch((e) => !dead && setError(e))
      .finally(() => !dead && setLoading(false))
    return () => {
      dead = true
    }
  }, [channelId, rootId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Sondage toutes les 5 s
  useEffect(() => {
    const t = setInterval(() => {
      fetchPage()
        .then((page) => {
          addUsers(page.users)
          setPosts((prev) => {
            const known = new Set(prev.map((p) => p.id))
            const fresh = page.posts.some((p) => !known.has(p.id))
            if (fresh && document.hasFocus()) markRead()
            return merge(prev, page.posts)
          })
        })
        .catch(() => undefined)
    }, 5000)
    return () => clearInterval(t)
  }, [fetchPage, addUsers, markRead])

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
    if (el.scrollTop < 60 && hasMore && !loadingOlder && !loading && posts.length) {
      setLoadingOlder(true)
      restore.current = el.scrollHeight
      fetchPage(posts[0].id)
        .then((page) => {
          addUsers(page.users)
          setHasMore(page.hasMore)
          if (!page.posts.length) restore.current = null
          setPosts((prev) => merge(prev, page.posts))
        })
        .catch((e) => {
          restore.current = null
          toast.error(e)
        })
        .finally(() => setLoadingOlder(false))
    }
  }

  const pickFiles = async (): Promise<void> => {
    try {
      const picked = await invoke('kchat:pickFiles')
      setFiles((l) => [...l, ...picked].slice(0, 10))
    } catch (e) {
      toast.error(e)
    }
  }

  /** Fichiers déposés ou collés : lus en mémoire (100 Mo au plus chacun) */
  const addLocalFiles = async (list: FileList): Promise<void> => {
    const tooBig = Array.from(list).find((f) => f.size > 100 * 1024 * 1024)
    if (tooBig) return toast.error(t.tooBig(tooBig.name))
    const read = await Promise.all(
      Array.from(list).map(
        (f) =>
          new Promise<OutgoingAttachment>((resolve, reject) => {
            const r = new FileReader()
            r.onload = () => resolve({ filename: f.name || 'image.png', contentType: f.type || undefined, size: f.size, contentBase64: String(r.result).split(',')[1] })
            r.onerror = () => reject(r.error)
            r.readAsDataURL(f)
          })
      )
    )
    setFiles((l) => [...l, ...read].slice(0, 10))
  }

  const send = async (): Promise<void> => {
    const msg = text.trim()
    if ((!msg && !files.length) || sending) return
    setSending(true)
    try {
      const p = await invoke('kchat:send', channelId, msg, rootId, files.length ? files : undefined)
      stick.current = true
      setPosts((prev) => merge(prev, [p]))
      setText('')
      setFiles([])
      onChanged?.()
    } catch (e) {
      toast.error(e)
    } finally {
      setSending(false)
      requestAnimationFrame(() => area.current?.focus())
    }
  }

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  const react = (post: KchatPost, emoji: string): void => {
    const cur = post.reactions.find((r) => r.emoji === emoji)
    const on = !cur?.mine
    const reactions = cur
      ? post.reactions
          .map((r) => (r.emoji === emoji ? { ...r, mine: on, count: r.count + (on ? 1 : -1) } : r))
          .filter((r) => r.count > 0)
      : [...post.reactions, { emoji, count: 1, mine: true }]
    setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, reactions } : p)))
    invoke('kchat:react', post.id, emoji, on).catch((e) => {
      toast.error(e)
      setPosts((prev) => prev.map((p) => (p.id === post.id ? post : p)))
    })
  }

  const download = async (id: string, name: string): Promise<void> => {
    try {
      const path = await invoke('kchat:downloadFile', id, name)
      if (path) toast.success(t.fileSaved(path))
    } catch (e) {
      toast.error(e)
    }
  }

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
              void send()
            }
          }}
        />
        <IconButton icon={SendHorizontal} label={t.send} disabled={sending || (!text.trim() && !files.length)} onClick={() => void send()} />
      </div>
    </div>
  )
}
