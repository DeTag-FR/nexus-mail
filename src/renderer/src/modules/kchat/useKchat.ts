import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KchatChannel } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useApp } from '@/core/store'
import { useHotkey, useIpcEvent } from '@/core/hooks'
import { intlLocale } from '@/core/i18n'
import { useAiEnabled } from '../mail/ai'
import { useKchat as useKchatStore } from './store'

/** Logique du module kChat : session, canaux, fil ouvert, canal actif, navigation entrante */
export function useKchat() {
  const { session, channels, activeId } = useKchatStore()
  const setSession = useKchatStore((s) => s.setSession)
  const setChannels = useKchatStore((s) => s.setChannels)
  const setActive = useKchatStore((s) => s.setActive)
  const nav = useApp((s) => s.nav)
  const [connecting, setConnecting] = useState(!session)
  const [error, setError] = useState<unknown>()
  const [thread, setThread] = useState<string>()
  const aiEnabled = useAiEnabled()
  const [dmOpen, setDmOpen] = useState(false)
  const handledSeq = useRef(0)
  const pendingChannel = useRef<string | undefined>(undefined)

  const loadChannels = useCallback(async () => {
    try {
      setChannels(await invoke('kchat:channels'))
    } catch {
      /* silencieux : sondage périodique */
    }
  }, [setChannels])

  const connect = useCallback(
    async (team?: string) => {
      setConnecting(true)
      try {
        setSession(await invoke('kchat:connect', team))
        setError(undefined)
        await loadChannels()
      } catch (e) {
        setError(e)
        setSession(undefined)
      } finally {
        setConnecting(false)
      }
    },
    [setSession, loadChannels]
  )

  useEffect(() => {
    void connect()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!session) return
    const timer = setInterval(() => void loadChannels(), 30000)
    return () => clearInterval(timer)
  }, [session, loadChannels])
  useIpcEvent('kchat:changed', () => void loadChannels())
  // Pas de notification système pour le canal affiché (quand la fenêtre est active)
  useEffect(() => {
    void invoke('kchat:setActive', activeId ?? null).catch(() => undefined)
  }, [activeId])
  useEffect(() => () => void invoke('kchat:setActive', null).catch(() => undefined), [])
  useHotkey('Escape', () => setThread(undefined), { enabled: !!thread, allowInInputs: true })

  const open = (id: string): void => {
    setActive(id)
    setThread(undefined)
  }

  // Paramètres de navigation : { channel } ou { action: 'dm' }
  useEffect(() => {
    if (nav.module === 'kchat' && handledSeq.current !== nav.seq) {
      handledSeq.current = nav.seq
      if (nav.params?.channel) pendingChannel.current = String(nav.params.channel)
      if (nav.params?.action === 'dm') setDmOpen(true)
    }
    // Canal mémorisé : ouvert dès que la session est disponible
    if (pendingChannel.current && session) {
      open(pendingChannel.current)
      pendingChannel.current = undefined
    }
  }, [nav.seq, nav.module, session]) // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    const chans = channels.filter((c) => c.type === 'O' || c.type === 'P').sort((a, b) => a.displayName.localeCompare(b.displayName, intlLocale()))
    const dms = channels.filter((c) => c.type === 'D' || c.type === 'G').sort((a, b) => b.lastPostAt - a.lastPostAt)
    return { chans, dms }
  }, [channels])
  const active = channels.find((c) => c.id === activeId)

  /** Message direct créé : l'ajoute à la liste s'il manque, l'ouvre et rafraîchit */
  const openDirect = (c: KchatChannel): void => {
    setDmOpen(false)
    const cur = useKchatStore.getState().channels
    useKchatStore.getState().setChannels(cur.some((x) => x.id === c.id) ? cur : [...cur, c])
    open(c.id)
    void loadChannels()
  }

  return { session, activeId, connecting, error, thread, setThread, aiEnabled, dmOpen, setDmOpen, loadChannels, connect, open, openDirect, groups, active }
}
