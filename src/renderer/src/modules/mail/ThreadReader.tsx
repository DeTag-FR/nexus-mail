import { Fragment, useEffect, useRef, useState } from 'react'
import { Archive, ChevronsDownUp, ChevronsUpDown, Flag, FolderInput, Forward, Mail, MailOpen, MoreHorizontal, PenSquare, Reply, ReplyAll, ShieldAlert, ShieldQuestionMark, Sparkles, Trash2 } from 'lucide-react'
import type { MessageSummary } from '@shared/types'
import { invoke } from '@/core/ipc'
import { addressLabel, formatFullDate } from '@/core/format'
import { useSettings } from '@/core/store'
import { useAsync } from '@/core/hooks'
import { Button, ErrorBox, IconButton, Spinner, useContextMenu } from '@/ui'
import { MessageView } from './Reader'
import { findSpecial, mkey, useMail } from './store'
import { earlierToFold, type Conversation } from './threads'
import { openMovePicker } from './MovePicker'
import { useMessageActions } from './actions'
import { useAiEnabled } from './ai'
import { useSpam } from './spam'
import { t as ts } from './i18n-spam'
import { mailThreadContext, summarizeInAssistant } from '../assistant/context'
import { t as tm } from './i18n'
import { t } from './i18n-reader'

/**
 * Lecteur de conversation : les messages du fil empilés du plus ancien au plus récent. Les anciens lus sont repliés
 * (expéditeur, date, aperçu) ; le dernier message et les non lus sont dépliés. Chaque message déplié a ses propres actions
 * (répondre, transférer, plus). Dans un long fil, les lignes des messages précédents (repliés à l'ouverture) sont regroupées
 * derrière une seule barre « N messages précédents » qui les affiche ou les masque (`earlierToFold`, threads.ts).
 * La barre d'outils du haut agit sur la conversation entière (messages du dossier courant, cf. `expandKeys` dans store.ts),
 * sauf répondre/transférer qui visent le dernier message.
 */

function CollapsedLine({ m, onOpen }: { m: MessageSummary; onOpen: () => void }) {
  return (
    <button type="button" className="mail-thread-collapsed" onClick={onOpen} title={t.expand}>
      <b className="truncate" style={{ maxWidth: 220 }}>{m.from[0] ? addressLabel(m.from[0]) : tm.unknown}</b>
      <span className="mail-thread-snippet truncate">{m.snippet ?? ''}</span>
      <span className="faint" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{formatFullDate(m.date)}</span>
    </button>
  )
}

function ExpandedMessage({ m, isDraft, onCollapse }: { m: MessageSummary; isDraft: boolean; onCollapse: () => void }) {
  const actions = useMessageActions()
  const menu = useContextMenu()
  const key = mkey(m)
  const { data, error, loading } = useAsync(() => invoke('mail:getMessage', m.accountId, m.folder, m.uid), [key])
  const message = data && data.accountId === m.accountId && data.folder === m.folder && data.uid === m.uid ? data : undefined
  // Drapeaux lus dans la liste (à jour après une action) plutôt que dans le détail chargé
  const live = useMail((s) => s.messages.find((x) => mkey(x) === key)) ?? m
  const more = menu.open([
    live.seen
      ? { label: t.markThisUnread, icon: Mail, onClick: () => void useMail.getState().setFlags([key], { seen: false }, { exact: true }) }
      : { label: t.markThisRead, icon: MailOpen, onClick: () => void useMail.getState().setFlags([key], { seen: true }, { exact: true }) },
    { label: live.flagged ? t.unflagThis : t.flagThis, icon: Flag, onClick: () => void useMail.getState().setFlags([key], { flagged: !live.flagged }, { exact: true }) },
    { separator: true },
    { label: t.collapse, onClick: onCollapse }
  ])
  return (
    <>
      {loading && !message && (
        <div className="empty" style={{ height: 120 }}>
          <Spinner />
        </div>
      )}
      {error && (
        <div style={{ padding: 12 }}>
          <ErrorBox error={error} />
        </div>
      )}
      {message && <MessageView message={message} compact />}
      <div className="mail-thread-actions">
        {isDraft ? (
          <Button size="sm" variant="primary" icon={PenSquare} onClick={() => actions.editDraft(key)}>
            {t.editDraft}
          </Button>
        ) : (
          <>
            <IconButton icon={Reply} label={tm.reply} onClick={() => actions.reply(key, 'reply')} />
            <IconButton icon={ReplyAll} label={tm.replyAll} onClick={() => actions.reply(key, 'replyAll')} />
            <IconButton icon={Forward} label={tm.forward} onClick={() => actions.forward(key)} />
          </>
        )}
        <span className="spacer" />
        <IconButton icon={MoreHorizontal} label={t.moreActions} onClick={more} />
      </div>
      {menu.element}
    </>
  )
}

export function ThreadReader({ conv }: { conv: Conversation }) {
  const { folders } = useMail()
  const settings = useSettings()
  const actions = useMessageActions()
  const latest = conv.messages[conv.messages.length - 1]
  const keys = conv.messages.map(mkey)

  // Dépliés : le dernier message et les non lus au moment de l'ouverture ; l'utilisateur ajuste ensuite à la main
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([mkey(latest), ...conv.messages.filter((m) => !m.seen).map(mkey)]))
  // Messages précédents derrière la barre : choisis à l'ouverture. Un message qui en sort (déplié, ou repassé en non lu)
  // n'y retourne jamais : replié ensuite à la main, il reste affiché.
  const [earlier, setEarlier] = useState(() => new Set(earlierToFold(conv.messages)))
  const [showEarlier, setShowEarlier] = useState(false)
  const release = (list: string[]): void =>
    setEarlier((cur) => {
      if (!list.some((k) => cur.has(k))) return cur
      const n = new Set(cur)
      list.forEach((k) => n.delete(k))
      return n
    })
  const toggle = (k: string): void => {
    setExpanded((cur) => {
      const n = new Set(cur)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })
    release([k])
  }
  const unreadNow = conv.messages.filter((m) => !m.seen).map(mkey)
  useEffect(() => release(unreadNow), [unreadNow.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const behindBar = (m: MessageSummary): boolean => m.seen && earlier.has(mkey(m))
  const earlierCount = conv.messages.filter(behindBar).length
  // La barre se place devant le premier message qu'elle regroupe encore
  const barAt = conv.messages.find(behindBar)
  // Un nouveau message arrivé dans le fil pendant la lecture s'affiche déplié
  const known = useRef(new Set(keys))
  useEffect(() => {
    const fresh = keys.filter((k) => !known.current.has(k))
    if (!fresh.length) return
    fresh.forEach((k) => known.current.add(k))
    setExpanded((cur) => new Set([...cur, ...fresh]))
  }, [keys.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  // Lecture : après le délai habituel, les messages du fil qui étaient NON LUS quand ils sont apparus passent en lu, une
  // seule fois chacun ; un « marquer comme non lu » manuel (sur un message déjà lu ou tout juste lu) n'est jamais annulé
  const armed = useRef(new Map<string, boolean>())
  for (const m of conv.messages) if (!armed.current.has(mkey(m))) armed.current.set(mkey(m), !m.seen)
  const unreadKeys = conv.messages.filter((m) => !m.seen && armed.current.get(mkey(m)) === true).map(mkey)
  useEffect(() => {
    if (!unreadKeys.length) return
    const timer = setTimeout(() => {
      unreadKeys.forEach((k) => armed.current.set(k, false))
      void useMail.getState().setFlags(unreadKeys, { seen: true }, { exact: true })
    }, settings.mail.markAsReadDelayMs)
    return () => clearTimeout(timer)
  }, [unreadKeys.join(','), settings.mail.markAsReadDelayMs]) // eslint-disable-line react-hooks/exhaustive-deps

  const isDraftMsg = (m: MessageSummary): boolean => findSpecial(folders[m.accountId], 'drafts')?.path === m.folder
  const isJunk = findSpecial(folders[latest.accountId], 'junk')?.path === latest.folder
  // Répondre/transférer : dernier message qui n'est pas un brouillon
  const target = [...conv.messages].reverse().find((m) => !isDraftMsg(m)) ?? latest
  const targetKey = mkey(target)
  // Actions de conversation : n'importe quelle clé du fil, `expandKeys` retient les messages du dossier courant
  const ck = conv.key
  const aiEnabled = useAiEnabled()
  const checkingSpam = useSpam((s) => !!s.checking[mkey(latest)])

  return (
    <section className="mail-reader">
      <div className="pane-header drag window-edge mail-toolbar">
        <div className="row no-drag" style={{ gap: 2 }}>
          <IconButton icon={Reply} label={`${tm.reply} (R)`} onClick={() => actions.reply(targetKey, 'reply')} />
          <IconButton icon={ReplyAll} label={`${tm.replyAll} (A)`} onClick={() => actions.reply(targetKey, 'replyAll')} />
          <IconButton icon={Forward} label={`${tm.forward} (F)`} onClick={() => actions.forward(targetKey)} />
          <span className="toolbar-sep" />
          <IconButton icon={Archive} label={t.archiveConv} onClick={() => actions.archive([ck])} />
          <IconButton icon={FolderInput} label={`${tm.moveTo} (V)`} onClick={() => openMovePicker([ck])} />
          {!isJunk && <IconButton icon={ShieldAlert} label={t.junk} onClick={() => actions.junk([ck])} />}
          <IconButton icon={Trash2} label={t.deleteConv} onClick={() => actions.remove([ck])} />
          <span className="toolbar-sep" />
          <IconButton
            icon={conv.unread === 0 ? Mail : MailOpen}
            label={`${conv.unread === 0 ? tm.markUnread : tm.markRead} (U)`}
            onClick={() => actions.setSeen([ck], conv.unread === 0 ? false : true)}
          />
          <IconButton icon={Flag} label={`${tm.flag} (S)`} active={conv.flagged} onClick={() => actions.setFlagged([ck], !conv.flagged)} />
          {aiEnabled && (
            <>
              <span className="toolbar-sep" />
              <IconButton
                icon={Sparkles}
                label={t.summarizeConv}
                onClick={() => summarizeInAssistant(() => mailThreadContext(conv.messages))}
              />
              <IconButton
                icon={ShieldQuestionMark}
                label={ts.checkSpam}
                disabled={checkingSpam}
                onClick={() => void useSpam.getState().check(latest)}
              />
            </>
          )}
        </div>
      </div>
      <div className="pane-scroll">
        <div className="mail-thread selectable">
          <h2 className="mail-subject">
            {latest.subject} <span className="faint" style={{ fontSize: 13, fontWeight: 400 }}>· {tm.messageCount(conv.messages.length)}</span>
          </h2>
          {conv.messages.map((m) => {
            const k = mkey(m)
            const bar = m === barAt && (
              <button type="button" className="mail-thread-earlier" aria-expanded={showEarlier} onClick={() => setShowEarlier((v) => !v)}>
                {showEarlier ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
                {showEarlier ? t.hideEarlier : t.earlierMessages(earlierCount)}
              </button>
            )
            const open = expanded.has(k)
            return (
              <Fragment key={k}>
                {bar}
                {(showEarlier || !behindBar(m)) && (
                  <div className={`mail-thread-msg ${m.seen ? '' : 'unread'}`}>
                    {open ? <ExpandedMessage m={m} isDraft={isDraftMsg(m)} onCollapse={() => toggle(k)} /> : <CollapsedLine m={m} onOpen={() => toggle(k)} />}
                  </div>
                )}
              </Fragment>
            )
          })}
        </div>
      </div>
    </section>
  )
}
