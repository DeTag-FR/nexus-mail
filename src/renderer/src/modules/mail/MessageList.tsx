import { useEffect, useMemo, useRef, useState } from 'react'
import { AlarmClock, AppWindow, Archive, CheckCheck, BellPlus, Check, Flag, Forward, Hourglass, Mail, MailOpen, Paperclip, Reply, ReplyAll, Search, Star, Trash2, X, FolderInput, Eye, UserPlus, UserPen, Ban } from 'lucide-react'
import type { MailAddress, MailFolder, MessageSummary, ReplyTrackItem } from '@shared/types'
import { addressLabel, formatListDate } from '@/core/format'
import { modKey } from '@/core/ipc'
import { toast, useAccounts, useApp, useSettings } from '@/core/store'
import { useDebounced } from '@/core/hooks'
import { Avatar, EmptyState, IconButton, Segmented, Spinner, useContextMenu, type MenuEntry } from '@/ui'
import { DRAG_MIME } from './FolderPane'
import { currentConversations, effectiveScope, mkey, parseKey, useMail, type SearchScope } from './store'
import { participants, type Conversation } from './threads'
import { useMessageActions } from './actions'
import { openMovePicker } from './MovePicker'
import { t } from './i18n'
import { common } from '@/core/i18n'
import { REPLY_VIEW, isReplyView, trackingEnabledFor, useTracking, viewItems } from './tracking'
import { t as tt } from './i18n-tracking'
import { spamLabel, useSpamBadge } from './spam'
import { triageKeysOf, triageLabel, triageTitle, useTriage, useTriageBadge } from './triage'
import { spamKey } from '@shared/spam'
import { t as tTriage } from './i18n-triage'
import { blockSender, canBlockSenders, knownContact, quickAddContact, useContactIndexLoader, useKnownContact } from './contactsLookup'

function flattenFolders(list: MailFolder[], out: MailFolder[] = []): MailFolder[] {
  for (const f of list) {
    if (!f.noselect) out.push(f)
    flattenFolders(f.children, out)
  }
  return out
}

/** Motif affiché dans les vues du suivi des réponses */
function trackReason(item: ReplyTrackItem): string {
  if (item.kind === 'awaiting') return [tt.noReplyFor(item.workDays), item.manual ? tt.manual : ''].filter(Boolean).join(' · ')
  return item.aiReason ?? ''
}

function Row({ conv, selected, showTo, place, track, trackActions, onMouseDown, onDoubleClick, onContextMenu }: {
  conv: Conversation
  selected: boolean
  showTo: boolean
  /** Libellé « Compte › Dossier » affiché dans les résultats de recherche */
  place?: string
  /** Vue du suivi des réponses : élément suivi et ses actions (au survol) */
  track?: ReplyTrackItem
  trackActions?: React.ReactNode
  onMouseDown: (e: React.MouseEvent) => void
  onDoubleClick: (e: React.MouseEvent) => void
  onContextMenu: (e: React.MouseEvent) => void
}) {
  const m = conv.latest
  const count = conv.messages.length
  // Fil : participants distincts ; message seul : expéditeur (ou destinataires) comme avant
  const people = count > 1 ? participants(conv, showTo) : showTo ? m.to : m.from
  const who = people.map(addressLabel).join(', ') || t.unknown
  const unread = conv.unread > 0
  const contact = useKnownContact(people[0]?.address)
  const spam = useSpamBadge(m)
  const triage = useTriageBadge(m)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  return (
    <div
      ref={ref}
      className={`mail-row ${selected ? 'selected' : ''} ${unread ? 'unread' : ''}`}
      onMouseDown={onMouseDown}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      draggable
      onDragStart={(e) => {
        const { selected: sel } = useMail.getState()
        const keys = sel.includes(conv.key) ? sel : [conv.key]
        e.dataTransfer.setData(DRAG_MIME, JSON.stringify({ keys }))
        e.dataTransfer.effectAllowed = 'move'
      }}
    >
      <div className="mail-row-avatar">
        {unread && <span className="unread-dot" />}
        <Avatar name={contact?.fullName || (people[0] ? addressLabel(people[0]) : '?')} src={contact?.photo} seed={people[0]?.address} size={34} />
      </div>
      <div className="mail-row-main">
        <div className="row" style={{ gap: 6 }}>
          <span className="mail-row-from truncate grow">{showTo ? t.toLine(who) : who}</span>
          {count > 1 && <span className="mail-row-count" title={t.convCountTitle(count)}>{count}</span>}
          {conv.hasAttachments && <Paperclip size={12} className="faint" />}
          {conv.flagged && <Star size={12} fill="var(--star)" color="var(--star)" />}
          {conv.answered && <Reply size={12} className="faint" />}
          <span className="mail-row-date">{formatListDate(m.date)}</span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {spam && (
            <span className={`mail-spam-badge ${spam.spam}`} title={spam.reason}>
              {spamLabel(spam)}
            </span>
          )}
          {!spam && triage && (
            <button
              type="button"
              className={`mail-triage-badge ${triage.category} ${triage.priority}`}
              title={tTriage.markDoneHint(triageTitle(triage))}
              aria-label={`${triageLabel(triage)} — ${tTriage.markDone}`}
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                void useTriage.getState().markDone([spamKey(m)])
              }}
            >
              {triage.priority === 'high' && <b aria-label={tTriage.urgent}>!</b>}
              {triageLabel(triage)}
            </button>
          )}
          <div className="mail-row-subject truncate grow">{m.subject}</div>
          {place && <span className="mail-row-place truncate" title={place}>{place}</span>}
          {track && trackReason(track) && (
            <span className="mail-row-place mail-row-track truncate" title={trackReason(track)}>
              {trackReason(track)}
            </span>
          )}
        </div>
      </div>
      {trackActions}
    </div>
  )
}

export function MessageList() {
  const { accountId, folder, folders, messages, total, loading, loadingMore, listError, selected, query, searching, nextOffset, searchScope, select, loadMore, search, setSearchScope } = useMail()
  const accounts = useAccounts()
  const actions = useMessageActions()
  const menu = useContextMenu()
  useContactIndexLoader()
  const [q, setQ] = useState(query)
  const debounced = useDebounced(q, 350)
  const searchRef = useRef<HTMLInputElement>(null)
  const anchor = useRef<string | undefined>(undefined)
  const [searchFocus, setSearchFocus] = useState(false)
  const ai = useSettings().ai
  // Recherche par sens : offerte seulement si elle est activée (Réglages › Assistant IA), avec Ollama
  const meaning = ai.provider === 'ollama' && !!ai.semantic?.enabled
  const scope = effectiveScope(searchScope)
  const mailAccounts = accounts.filter((a) => a.mail)

  useEffect(() => setQ(query), [folder, accountId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (debounced !== useMail.getState().query) void search(debounced)
  }, [debounced, search])
  useEffect(() => {
    const focus = (): void => searchRef.current?.focus()
    // Recherche quittée de l'extérieur (clic sur une notification) : le champ suit, sans relancer de recherche
    const clear = (): void => setQ('')
    window.addEventListener('nexus:mail-search', focus)
    window.addEventListener('nexus:mail-search-clear', clear)
    return () => {
      window.removeEventListener('nexus:mail-search', focus)
      window.removeEventListener('nexus:mail-search-clear', clear)
    }
  }, [])

  const folderInfo = useMemo(() => flattenFolders(folders[accountId ?? ''] ?? []).find((f) => f.path === folder), [folders, accountId, folder])
  const showTo = folderInfo?.specialUse === 'sent' || folderInfo?.specialUse === 'drafts'
  // Dossiers de tous les comptes, par « compte|chemin » : nom affiché et type (Envoyés → destinataire)
  const folderIndex = useMemo(() => {
    const idx = new Map<string, MailFolder>()
    for (const [acc, list] of Object.entries(folders)) for (const f of flattenFolders(list)) idx.set(`${acc}|${f.path}`, f)
    return idx
  }, [folders])
  // Conversations (un message par ligne si le regroupement est désactivé ou pendant une recherche)
  const threadingSetting = useApp((st) => st.settings?.mail.threading)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const convs = useMemo(() => currentConversations(), [messages, folder, accountId, query, threadingSetting])
  // Changement du réglage : recharge (l'API Mail ne renvoie pas les mêmes données en mode conversations)
  const firstThreading = useRef(true)
  useEffect(() => {
    if (firstThreading.current) {
      firstThreading.current = false
      return
    }
    if (!useMail.getState().query.trim()) void useMail.getState().loadMessages()
  }, [threadingSetting])
  const placeOf = (m: MessageSummary): string => {
    const name = folderIndex.get(`${m.accountId}|${m.folder}`)?.name ?? m.folder
    if ((scope !== 'all' && scope !== 'meaning') || mailAccounts.length < 2) return name
    const acc = accounts.find((a) => a.id === m.accountId)
    return `${acc?.name || acc?.mail?.email || m.accountId} › ${name}`
  }
  const account = accounts.find((a) => a.id === accountId)
  // Suivi des réponses : vue ouverte et éléments par clé de message
  const replyView = isReplyView(folder)
  const trackState = useTracking((st) => st.state)
  const trackItems = useMemo(() => {
    const idx = new Map<string, ReplyTrackItem>()
    for (const it of viewItems(trackState, accountId, folder)) idx.set(mkey(it.message), it)
    return idx
  }, [trackState, accountId, folder])
  const trackingOn = useApp((st) => st.settings?.mail.replyTracking)
  const snoozeEntries = (item: ReplyTrackItem): MenuEntry[] => [
    { heading: tt.remindIn },
    { label: tt.in1d, icon: AlarmClock, onClick: () => void snooze(item, 1, tt.in1d) },
    { label: tt.in3d, icon: AlarmClock, onClick: () => void snooze(item, 3, tt.in3d) },
    { label: tt.in1w, icon: AlarmClock, onClick: () => void snooze(item, 7, tt.in1w) }
  ]
  const snooze = async (item: ReplyTrackItem, days: number, when: string): Promise<void> => {
    if (await useTracking.getState().act(item, { type: 'snooze', days })) toast.success(tt.snoozed(when))
  }
  const trackEntries = (item: ReplyTrackItem, k: string): MenuEntry[] => [
    item.kind === 'awaiting'
      ? { label: tt.followUp, icon: Forward, onClick: () => void actions.followUp(k) }
      : { label: tt.reply, icon: Reply, onClick: () => void actions.reply(k, 'reply') },
    { label: tt.done, icon: Check, onClick: () => void useTracking.getState().act(item, { type: 'done' }) },
    ...snoozeEntries(item),
    { separator: true }
  ]
  const trackActionsFor = (item: ReplyTrackItem, k: string): React.ReactNode => (
    <div className="mail-row-actions" onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {item.kind === 'awaiting' ? (
        <IconButton size="sm" icon={Forward} label={tt.followUp} onClick={() => void actions.followUp(k)} />
      ) : (
        <IconButton size="sm" icon={Reply} label={tt.reply} onClick={() => void actions.reply(k, 'reply')} />
      )}
      <IconButton size="sm" icon={Check} label={tt.done} onClick={() => void useTracking.getState().act(item, { type: 'done' })} />
      <IconButton
        size="sm"
        icon={AlarmClock}
        label={tt.remindIn}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          menu.openAt(r.left, r.bottom + 4, snoozeEntries(item))
        }}
      />
    </div>
  )

  const onRowMouseDown = (c: Conversation, idx: number) => (e: React.MouseEvent) => {
    if (e.button !== 0) return
    const k = c.key
    if (e.shiftKey && anchor.current !== undefined) {
      const a = convs.findIndex((x) => x.messages.some((y) => mkey(y) === anchor.current))
      const [from, to] = a < idx ? [a, idx] : [idx, a]
      select(convs.slice(Math.max(0, from), to + 1).map((x) => x.key), k)
    } else if (e.metaKey || e.ctrlKey) {
      select(isSel(c) ? selected.filter((u) => !c.messages.some((y) => mkey(y) === u)) : [...selected, k], k)
      anchor.current = k
    } else {
      if (!isSel(c) || selected.length === 1) select([k], k)
      anchor.current = k
    }
  }
  // Double-clic : la conversation dans sa propre fenêtre (main/windows.ts) ; un brouillon s'ouvre dans l'éditeur
  const onRowDoubleClick = (c: Conversation) => (e: React.MouseEvent) => {
    if (e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey) return
    actions.openInWindow(c)
  }
  const isDraft = (c: Conversation): boolean => {
    const k = parseKey(c.key)
    return folderIndex.get(`${k.accountId}|${k.folder}`)?.specialUse === 'drafts'
  }
  // Une conversation est sélectionnée si l'une de ses clés l'est (le message représentatif peut changer au rechargement)
  const isSel = (c: Conversation): boolean => selected.length > 0 && c.messages.some((y) => selected.includes(mkey(y)))

  const contextItems = (c: Conversation): MenuEntry[] => {
    const m = c.latest
    const k = c.key
    const uids = isSel(c) ? selected : [k]
    if (!isSel(c)) select([k], k)
    const single = uids.length === 1
    const sameAccount = new Set(uids.map((u) => parseKey(u).accountId)).size === 1
    const showToFor = folderIndex.get(`${m.accountId}|${m.folder}`)?.specialUse === 'sent' || folderIndex.get(`${m.accountId}|${m.folder}`)?.specialUse === 'drafts'
    const item = trackItems.get(k)
    const canTrack = single && !replyView && !isDraft(c) && !!trackingOn && trackingEnabledFor(m.accountId)
    return [
      ...(single && item ? trackEntries(item, k) : []),
      ...(canTrack ? ([{ label: tt.trackThis, icon: BellPlus, onClick: () => void actions.track(c) }, { separator: true }] as MenuEntry[]) : []),
      ...(single
        ? ([
            { label: t.reply, icon: Reply, shortcut: 'R', onClick: () => actions.reply(k, 'reply') },
            { label: t.replyAll, icon: ReplyAll, shortcut: 'A', onClick: () => actions.reply(k, 'replyAll') },
            { label: t.forward, icon: Forward, shortcut: 'F', onClick: () => actions.forward(k) },
            ...(isDraft(c) ? [] : [{ label: t.openInWindow, icon: AppWindow, shortcut: `${modKey}↵`, onClick: () => actions.openInWindow(c) }]),
            { separator: true },
            ...personEntries(showToFor ? m.to[0] : m.from[0], showToFor ? undefined : [k])
          ] as MenuEntry[])
        : []),
      ...(() => {
        // Tri IA : masque le badge des messages sélectionnés (le plus récent de chaque conversation, celui qui le porte)
        const done = triageKeysOf(uids.map((u) => (u === k ? m : messages.find((x) => mkey(x) === u))).filter((x): x is MessageSummary => !!x))
        return done.length ? ([{ label: tTriage.markDone, icon: CheckCheck, onClick: () => void useTriage.getState().markDone(done) }] as MenuEntry[]) : []
      })(),
      c.unread === 0
        ? { label: t.markUnread, icon: Mail, shortcut: 'U', onClick: () => actions.setSeen(uids, false) }
        : { label: t.markRead, icon: MailOpen, shortcut: 'U', onClick: () => actions.setSeen(uids, true) },
      { label: c.flagged ? t.unflag : t.flag, icon: Flag, shortcut: 'S', onClick: () => actions.setFlagged(uids, !c.flagged) },
      { separator: true },
      { label: t.archive, icon: Archive, shortcut: 'E', onClick: () => actions.archive(uids) },
      ...(sameAccount ? [{ label: t.moveTo, icon: FolderInput, shortcut: 'V', onClick: () => openMovePicker(uids) }] : []),
      { separator: true },
      { label: common.delete, icon: Trash2, danger: true, shortcut: '⌫', onClick: () => actions.remove(uids) }
    ]
  }

  /** Contact de l'expéditeur (ou du destinataire dans Envoyés/Brouillons) */
  const personEntries = (a?: MailAddress, senderOf?: string[]): MenuEntry[] => {
    if (!a) return []
    const known = knownContact(a.address)
    const label = known?.fullName || addressLabel(a)
    const open = () => useApp.getState().navigate('contacts', { email: a.address, ...(a.name ? { name: a.name } : {}) })
    return [
      ...(known
        ? [{ label: t.viewContact(label), icon: Eye, onClick: open }]
        : [
            { label: t.addToContacts(label), icon: UserPlus, onClick: () => void quickAddContact(a) },
            { label: t.addAndComplete, icon: UserPen, onClick: open }
          ]),
      ...(senderOf && canBlockSenders() ? [{ label: t.blockSender, icon: Ban, danger: true, onClick: () => void blockSender(a, senderOf) }] : []),
      { separator: true }
    ]
  }

  if (!accountId) return <section className="mail-list" />

  return (
    <section className="mail-list">
      <div className="pane-header drag">
        <div className="grow" style={{ minWidth: 0 }}>
          <h1 className="truncate">{query ? t.searchResults : replyView ? (folder === REPLY_VIEW.awaiting ? tt.awaiting : tt.toReply) : (folderInfo?.name ?? folder)}</h1>
        </div>
        <span className="faint no-drag" style={{ fontSize: 12 }}>
          {query ? t.resultCount(messages.length) : total ? t.messageCount(total) : ''}
        </span>
      </div>
      <div
        onFocus={() => setSearchFocus(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSearchFocus(false)
        }}
      >
      <div className="mail-search">
        <Search size={14} className="faint" />
        <input
          ref={searchRef}
          className="input-bare grow"
          placeholder={scope === 'folder' ? t.searchInFolder(folderInfo?.name) : scope === 'mailbox' ? t.searchInMailbox : scope === 'meaning' ? t.searchByMeaning : t.searchInAll}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQ('')
              ;(e.target as HTMLInputElement).blur()
            }
          }}
        />
        {searching && <Spinner size={13} />}
        {q && !searching && <IconButton icon={X} size="sm" label={t.clear} onClick={() => setQ('')} />}
      </div>
      {(searchFocus || !!q) && (
        <div className="mail-scope">
          <Segmented<SearchScope>
            value={scope}
            onChange={setSearchScope}
            options={[
              { value: 'folder', label: t.scopeFolder },
              { value: 'mailbox', label: t.scopeMailbox },
              ...(mailAccounts.length > 1 ? [{ value: 'all' as const, label: t.scopeAll }] : []),
              ...(meaning ? [{ value: 'meaning' as const, label: t.scopeMeaning }] : [])
            ]}
          />
        </div>
      )}
      </div>
      <div
        className="mail-list-scroll"
        onScroll={(e) => {
          const el = e.currentTarget
          if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) void loadMore()
        }}
      >
        {listError && <div className="error-box" style={{ margin: 12 }}>{listError}</div>}
        {loading && messages.length === 0 && (
          <div className="empty" style={{ height: 200 }}>
            <Spinner />
          </div>
        )}
        {!loading && !listError && messages.length === 0 && replyView && !query && (
          <EmptyState icon={folder === REPLY_VIEW.awaiting ? Hourglass : Reply} title={folder === REPLY_VIEW.awaiting ? tt.emptyAwaiting : tt.emptyToReply}>
            {trackState.scanning ? (
              <span className="row" style={{ gap: 6, justifyContent: 'center' }}>
                <Spinner size={12} /> {tt.scanning}
              </span>
            ) : (
              tt.emptyHint
            )}
          </EmptyState>
        )}
        {!loading && !listError && messages.length === 0 && !(replyView && !query) && (
          <EmptyState icon={query ? Search : Mail} title={query ? t.noResult : t.noMessage}>
            {query ? t.tryOtherKeywords : account ? t.folderEmpty : ''}
          </EmptyState>
        )}
        {convs.map((c, i) => (
          <Row
            key={c.key}
            conv={c}
            showTo={folderIndex.get(`${c.latest.accountId}|${c.latest.folder}`)?.specialUse === 'sent' || folderIndex.get(`${c.latest.accountId}|${c.latest.folder}`)?.specialUse === 'drafts' || (!query && showTo)}
            place={query ? placeOf(c.latest) : undefined}
            track={!query ? trackItems.get(c.key) : undefined}
            trackActions={!query && trackItems.get(c.key) ? trackActionsFor(trackItems.get(c.key)!, c.key) : undefined}
            selected={isSel(c)}
            onMouseDown={onRowMouseDown(c, i)}
            onDoubleClick={onRowDoubleClick(c)}
            onContextMenu={(e) => menu.open(contextItems(c))(e)}
          />
        ))}
        {(loadingMore || nextOffset !== undefined) && messages.length > 0 && (
          <div className="row" style={{ justifyContent: 'center', padding: 14 }}>
            <Spinner size={14} />
          </div>
        )}
      </div>
      {menu.element}
    </section>
  )
}
