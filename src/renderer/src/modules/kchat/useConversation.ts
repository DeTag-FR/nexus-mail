import { useCallback, useEffect, useState, type MutableRefObject } from 'react'
import type { KchatPost, KchatPostPage, OutgoingAttachment } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'
import { useKchat } from './store'
import { t } from './i18n'

function merge(prev: KchatPost[], next: KchatPost[]): KchatPost[] {
  const map = new Map(prev.map((p) => [p.id, p]))
  for (const p of next) map.set(p.id, p)
  return [...map.values()].sort((a, b) => a.createAt - b.createAt)
}

/**
 * Données d'un canal ou d'un fil (rootId) : messages, envoi, réactions, fichiers.
 * `stick` et `restore` sont les refs de défilement de la vue : le hook les écrit aux mêmes
 * moments qu'avant (ouverture, envoi, chargement d'anciens messages), la vue les lit.
 */
export function useConversation({ channelId, rootId, onChanged, stick, restore }: {
  channelId: string
  rootId?: string
  onChanged?: () => void
  stick: MutableRefObject<boolean>
  restore: MutableRefObject<number | null>
}) {
  const addUsers = useKchat((s) => s.addUsers)
  const [posts, setPosts] = useState<KchatPost[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState<unknown>()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [files, setFiles] = useState<OutgoingAttachment[]>([])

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

  /** Appelé par la vue près du haut du défilement (`scrollHeight` mesuré à ce moment) */
  const loadOlder = (scrollHeight: number): void => {
    if (hasMore && !loadingOlder && !loading && posts.length) {
      setLoadingOlder(true)
      restore.current = scrollHeight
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

  /** Envoie le brouillon ; `afterSend` (focus du champ) est appelé dans tous les cas */
  const send = async (afterSend?: () => void): Promise<void> => {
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
      afterSend?.()
    }
  }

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

  return { posts, hasMore, loading, loadingOlder, error, text, setText, sending, files, setFiles, loadOlder, pickFiles, addLocalFiles, send, react, download }
}
