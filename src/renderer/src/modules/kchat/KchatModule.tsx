import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Hash, Lock, MessageSquarePlus, MessagesSquare, Sparkles, X } from 'lucide-react'
import type { KchatChannel, KchatUser } from '@shared/types'
import { Avatar, Button, EmptyState, ErrorBox, IconButton, Modal, Spinner, Resizer } from '@/ui'
import { invoke } from '@/core/ipc'
import { useApp, toast } from '@/core/store'
import { useHotkey, useIpcEvent } from '@/core/hooks'
import { Conversation } from './Conversation'
import { useKchat } from './store'
import { t } from './i18n'
import { intlLocale } from '@/core/i18n'
import { useAiEnabled } from '../mail/ai'
import { kchatChannelContext, summarizeInAssistant } from '../assistant/context'
import './kchat.css'

function ChannelItem({ c, active, onClick }: { c: KchatChannel; active: boolean; onClick: () => void }) {
  const Icon = c.type === 'P' ? Lock : Hash
  const dm = c.type === 'D' || c.type === 'G'
  return (
    <button className={`side-item kc-item${active ? ' active' : ''}${c.unread && !c.muted ? ' unread' : ''}${c.muted ? ' muted' : ''}`} onClick={onClick}>
      {dm ? <Avatar name={c.displayName} seed={c.otherUserId ?? c.id} size={18} /> : <Icon size={15} />}
      <span className="kc-name">{c.displayName}</span>
      {c.unread > 0 && !c.muted && <span className={`kc-badge${c.mentions > 0 ? ' mention' : ''}`}>{c.mentions > 0 ? c.mentions : c.unread}</span>}
    </button>
  )
}

function DirectModal({ onClose, onOpen }: { onClose: () => void; onOpen: (c: KchatChannel) => void }) {
  const [term, setTerm] = useState('')
  const [results, setResults] = useState<KchatUser[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  useEffect(() => {
    if (term.trim().length < 2) return setResults([])
    let dead = false
    const timer = setTimeout(() => {
      setBusy(true)
      invoke('kchat:searchUsers', term.trim())
        .then((r) => !dead && (setResults(r), setError(undefined)))
        .catch((e) => !dead && setError(e))
        .finally(() => !dead && setBusy(false))
    }, 250)
    return () => {
      dead = true
      clearTimeout(timer)
    }
  }, [term])
  const pick = async (u: KchatUser): Promise<void> => {
    try {
      onOpen(await invoke('kchat:direct', u.id))
    } catch (e) {
      toast.error(e)
    }
  }
  return (
    <Modal title={t.newDirect} onClose={onClose} width={420}>
      <input autoFocus className="input" style={{ width: '100%' }} placeholder={t.searchPerson} value={term} onChange={(e) => setTerm(e.target.value)} />
      <div className="kc-results">
        {busy && <div className="kc-center"><Spinner /></div>}
        <ErrorBox error={error} />
        {results.map((u) => (
          <button key={u.id} className="side-item kc-user" onClick={() => void pick(u)}>
            <Avatar name={u.displayName || u.username} seed={u.id} size={24} />
            <span className="kc-name">{u.displayName || u.username}</span>
            <span className="kc-muted">@{u.username}</span>
          </button>
        ))}
        {!busy && term.trim().length >= 2 && !results.length && !error && <div className="kc-center kc-muted">{t.noResult}</div>}
      </div>
    </Modal>
  )
}

function Connect({ error, onConnect }: { error: unknown; onConnect: (team?: string) => Promise<void> }) {
  const [team, setTeam] = useState('')
  const [busy, setBusy] = useState(false)
  const msg = error instanceof Error ? error.message : String(error ?? '')
  const go = async (): Promise<void> => {
    setBusy(true)
    await onConnect(team.trim() || undefined)
    setBusy(false)
  }
  return (
    <EmptyState
      icon={MessagesSquare}
      title={t.connectFailed}
      action={
        <div className="kc-connect">
          <input className="input" placeholder="mon-equipe.kchat.infomaniak.com" value={team} onChange={(e) => setTeam(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && team.trim() && void go()} />
          <Button variant="primary" loading={busy} disabled={!team.trim()} onClick={() => void go()}>{t.connect}</Button>
          <Button onClick={() => void go()} disabled={busy}>{t.retryAuto}</Button>
          <ErrorBox error={error} />
          {/jeton|token/i.test(msg) && <p className="kc-muted">{t.tokenHint}</p>}
        </div>
      }
    >
      {t.connectHint}
    </EmptyState>
  )
}

export default function KchatModule() {
  const { session, channels, activeId } = useKchat()
  const setSession = useKchat((s) => s.setSession)
  const setChannels = useKchat((s) => s.setChannels)
  const setActive = useKchat((s) => s.setActive)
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

  if (!session) {
    return (
      <div className="kc-full">
        {connecting ? <div className="kc-center"><Spinner size={24} /></div> : <Connect error={error} onConnect={connect} />}
      </div>
    )
  }

  return (
    <div className="pane-layout kc-layout">
      <div className="pane-side">
        <div className="pane-header drag">
          <h1 className="kc-title">{session.teamName}</h1>
          <span style={{ flex: 1 }} />
          <IconButton className="no-drag" icon={MessageSquarePlus} label={t.newDirect} onClick={() => setDmOpen(true)} />
        </div>
        <div className="pane-scroll">
          <div className="side-section">
            <div className="side-title">{t.channels}</div>
            {groups.chans.map((c) => <ChannelItem key={c.id} c={c} active={c.id === activeId} onClick={() => open(c.id)} />)}
            {!groups.chans.length && <div className="kc-muted kc-pad">{t.noChannel}</div>}
          </div>
          <div className="side-section">
            <div className="side-title">{t.directMessages}</div>
            {groups.dms.map((c) => <ChannelItem key={c.id} c={c} active={c.id === activeId} onClick={() => open(c.id)} />)}
            {!groups.dms.length && <div className="kc-muted kc-pad">{t.noDirect}</div>}
          </div>
        </div>
      </div>

      <Resizer cssVar="--pane-side-w" storageKey="kchat.side" min={180} max={460} />
      <div className="kc-main">
        {active ? (
          <>
            <div className="pane-header drag window-edge kc-head">
              <h2 className="kc-chan-title">{active.type === 'P' ? <Lock size={14} /> : active.type === 'O' ? <Hash size={14} /> : null}{active.displayName}</h2>
              {active.purpose && <span className="kc-muted kc-purpose" title={active.purpose}>{active.purpose}</span>}
              {aiEnabled && (
                <IconButton
                  className="no-drag kc-ai"
                  icon={Sparkles}
                  label={t.summarize}
                  onClick={() => summarizeInAssistant(() => kchatChannelContext(active.id, active.displayName))}
                />
              )}
            </div>
            <div className="kc-cols">
              <Conversation key={active.id} channelId={active.id} onOpenThread={setThread} onChanged={loadChannels} />
              {thread && (
                <>
                <Resizer cssVar="--kc-thread-w" storageKey="kchat.thread" min={280} max={720} side="next" />
                <div className="kc-thread">
                  <div className="kc-thread-head">
                    <strong>{t.thread}</strong>
                    <IconButton icon={X} label={t.closeThread} size="sm" onClick={() => setThread(undefined)} />
                  </div>
                  <Conversation key={thread} channelId={active.id} rootId={thread} />
                </div>
                </>
              )}
            </div>
          </>
        ) : (
          <EmptyState icon={MessagesSquare} title="kChat">{t.pickChannel}</EmptyState>
        )}
      </div>

      {dmOpen && (
        <DirectModal
          onClose={() => setDmOpen(false)}
          onOpen={(c) => {
            setDmOpen(false)
            useKchat.getState().setChannels(useKchat.getState().channels.some((x) => x.id === c.id) ? useKchat.getState().channels : [...useKchat.getState().channels, c])
            open(c.id)
            void loadChannels()
          }}
        />
      )}
    </div>
  )
}
