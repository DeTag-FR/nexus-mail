import { useState } from 'react'
import { Hash, Lock, MessageSquarePlus, MessagesSquare, Sparkles, X } from 'lucide-react'
import type { KchatChannel } from '@shared/types'
import { Avatar, Button, EmptyState, ErrorBox, IconButton, Spinner, Resizer } from '@/ui'
import { Conversation } from './Conversation'
import { DirectModal } from './DirectModal'
import { useKchat } from './useKchat'
import { t } from './i18n'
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
  const { session, activeId, connecting, error, thread, setThread, aiEnabled, dmOpen, setDmOpen, loadChannels, connect, open, openDirect, groups, active } = useKchat()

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
        <DirectModal onClose={() => setDmOpen(false)} onOpen={openDirect} />
      )}
    </div>
  )
}
