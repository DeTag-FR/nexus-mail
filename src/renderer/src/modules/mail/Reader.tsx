import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Archive,
  Download,
  FileText,
  Flag,
  FolderInput,
  Forward,
  ImageOff,
  Mail,
  MailOpen,
  PenSquare,
  Reply,
  ReplyAll,
  ShieldAlert,
  Trash2,
  UserPlus, ShieldQuestionMark, Sparkles, X } from 'lucide-react'
import type { MailAddress, MessageDetail } from '@shared/types'
import { invoke } from '@/core/ipc'
import { addressLabel, formatFullDate, formatSize } from '@/core/format'
import { toast, useAccounts, useSettings } from '@/core/store'
import { useAsync } from '@/core/hooks'
import { Avatar, Button, EmptyState, ErrorBox, IconButton, Spinner, useContextMenu } from '@/ui'
import { messageForAi, useAiEnabled } from './ai'
import { addressMenu, quickAddContact, useContactIndex, useContactIndexLoader, useKnownContact } from './contactsLookup'
import { conversationOf, findSpecial, mkey, parseKey, useMail } from './store'
import { ThreadReader } from './ThreadReader'
import { FORWARD_PREFIX } from './threads'
import { openMovePicker } from './MovePicker'
import { useMessageActions } from './actions'
import { plainMessageHtml, readerDocument, sanitizeForReading } from './sanitize'
import { InviteCard } from './InviteCard'
import { TrackCard } from './TrackCard'
import { SpamCard } from './SpamCard'
import { useSpam } from './spam'
import { t as ts } from './i18n-spam'
import { t as tm } from './i18n'
import { t } from './i18n-reader'
import { common } from '@/core/i18n'

/** Adresse cliquable (clic ou clic droit) : fiche du contact, ajout aux contacts, écrire, copier */
function AddressChip({ address, className, senderOf, children }: { address: MailAddress; className: string; senderOf?: string[]; children: ReactNode }) {
  const menu = useContextMenu()
  const known = useKnownContact(address.address)
  const open = menu.open(addressMenu(address, known, addressLabel(address), senderOf))
  return (
    <>
      <span
        className={`${className} ${known ? 'is-contact' : ''}`}
        title={t.addressTitle(address.address, !!known)}
        role="button"
        tabIndex={0}
        onClick={open}
        onContextMenu={open}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
          open({ clientX: r.left, clientY: r.bottom, preventDefault: () => e.preventDefault() })
        }}
      >
        {children}
      </span>
      {menu.element}
    </>
  )
}

function AddressLine({ label, list }: { label: string; list: MailAddress[] }) {
  if (list.length === 0) return null
  return (
    <div className="mail-addr-line">
      <span className="faint">{label}</span>
      {list.map((a, i) => (
        <AddressChip key={i} address={a} className="mail-addr">
          {addressLabel(a)}
          {i < list.length - 1 ? ',' : ''}
        </AddressChip>
      ))}
    </div>
  )
}

/** Bouton « ajouter aux contacts » affiché à côté de l'expéditeur quand il est inconnu */
function QuickAddSender({ address }: { address?: MailAddress }) {
  const known = useKnownContact(address?.address)
  const loaded = useContactIndex((s) => s.loaded)
  if (!address || known || !loaded) return null
  return <IconButton icon={UserPlus} size="sm" label={tm.addToContactsShort} onClick={() => void quickAddContact(address)} />
}

/** Domaines de messagerie publics : partager le domaine ne rend pas un expéditeur « interne » */
const PUBLIC_DOMAINS = new Set([
  'ik.me', 'ikmail.com', 'etik.com', 'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com',
  'yahoo.com', 'yahoo.fr', 'icloud.com', 'me.com', 'mac.com', 'gmx.ch', 'gmx.net', 'gmx.de', 'bluewin.ch',
  'protonmail.com', 'proton.me', 'orange.fr', 'free.fr', 'laposte.net', 'sunrise.ch', 'hispeed.ch'
])

/** Expéditeur de confiance : une de vos adresses, votre domaine (mail interne) ou un de vos contacts */
function useTrustedSender(address?: string): boolean {
  const accounts = useAccounts()
  const contact = useKnownContact(address)
  if (!address) return false
  const addr = address.trim().toLowerCase()
  const domain = addr.split('@')[1] ?? ''
  const own = accounts.map((a) => a.mail?.email.toLowerCase()).filter((x): x is string => !!x)
  if (own.includes(addr) || contact) return true
  return !!domain && !PUBLIC_DOMAINS.has(domain) && own.some((e) => e.endsWith('@' + domain))
}

function MessageFrame({ message }: { message: MessageDetail }) {
  const settings = useSettings()
  const trusted = useTrustedSender(message.from[0]?.address)
  const autoRemote = settings.mail.loadRemoteImages || (settings.mail.trustedSendersImages && trusted)
  const [allowRemote, setAllowRemote] = useState(autoRemote)
  const [height, setHeight] = useState(200)
  const ref = useRef<HTMLIFrameElement>(null)
  const dark = document.documentElement.dataset.theme === 'dark'
  const isHtml = !!message.html
  const quotedHistory = settings.mail.quotedHistory ?? 'collapsed'

  useEffect(() => setAllowRemote(autoRemote), [message.uid, autoRemote])

  const { doc, blocked } = useMemo(() => {
    const history = { mode: quotedHistory, label: t.quotedHistoryToggle, forward: FORWARD_PREFIX.test(message.subject) }
    if (message.html) {
      const r = sanitizeForReading(message.html, allowRemote, history)
      return { doc: readerDocument(r.html, dark, false, allowRemote), blocked: r.blocked }
    }
    return { doc: readerDocument(plainMessageHtml(message.text ?? '', history), dark, true), blocked: 0 }
  }, [message, allowRemote, dark, quotedHistory])

  /**
   * Hauteur de l'iframe = hauteur du contenu. Mesurée iframe réduite à 0 (sinon scrollHeight ne descend jamais sous la hauteur
   * actuelle : l'historique replié laisserait un blanc), le cadre gardant sa place pendant la mesure (pas de saut du défilement)
   * et sans barre de défilement verticale (qui réduirait la largeur, donc fausserait la hauteur).
   */
  const measure = (): void => {
    const frame = ref.current
    const d = frame?.contentDocument
    const box = frame?.parentElement
    const root = d?.documentElement
    if (!frame || !box || !root) return
    box.style.minHeight = `${box.offsetHeight}px`
    const overflow = root.style.overflowY
    root.style.overflowY = 'hidden'
    frame.style.height = '0px'
    const next = Math.max(120, root.scrollHeight + 8)
    frame.style.height = `${next}px`
    root.style.overflowY = overflow
    box.style.minHeight = ''
    setHeight(next)
  }
  // Chargements d'images groupés : une seule mesure par trame
  const pending = useRef(0)
  const measureSoon = (): void => {
    if (pending.current) return
    pending.current = requestAnimationFrame(() => {
      pending.current = 0
      measure()
    })
  }
  useEffect(() => () => cancelAnimationFrame(pending.current), [])

  return (
    <>
      {blocked > 0 && !allowRemote && (
        <div className="mail-banner">
          <ImageOff size={15} />
          <span className="grow">{t.remoteBlocked}</span>
          <Button size="sm" onClick={() => setAllowRemote(true)}>
            {t.showImages}
          </Button>
        </div>
      )}
      <div className={`mail-body ${isHtml ? 'html' : 'plain'}`}>
        <iframe
          ref={ref}
          title={t.frameTitle}
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          srcDoc={doc}
          style={{ height }}
          onLoad={() => {
            measure()
            // Les images se chargent après coup : on remesure
            const d = ref.current?.contentDocument
            d?.querySelectorAll('img').forEach((img) => img.addEventListener('load', measureSoon))
            // Historique cité déplié / replié (<details>, sans script dans l'iframe) : « toggle » ne remonte pas, capture
            d?.addEventListener('toggle', measure, true)
            setTimeout(measure, 300)
          }}
        />
      </div>
    </>
  )
}

/**
 * Corps d'un message (en-tête, résumé IA, pièces jointes, contenu) : utilisé par le lecteur simple et par chaque message
 * déplié d'une conversation (ThreadReader.tsx). `subject` : afficher l'objet ; `compact` : sans marges de page.
 */
export function MessageView({ message, subject, compact, summary, onCloseSummary }: {
  message: MessageDetail
  subject?: boolean
  compact?: boolean
  summary?: { text?: string; busy: boolean }
  onCloseSummary?: () => void
}) {
  const senderContact = useKnownContact(message.from[0]?.address)
  return (
    <article className={`mail-article selectable ${compact ? 'compact' : ''}`}>
      {subject && <h2 className="mail-subject">{message.subject}</h2>}
      <div className="mail-head">
        <Avatar name={senderContact?.fullName || addressLabel(message.from[0])} src={senderContact?.photo} seed={message.from[0]?.address} size={40} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 8 }}>
            {message.from[0] ? (
              <AddressChip address={message.from[0]} className="mail-from" senderOf={[mkey(message)]}>
                {addressLabel(message.from[0])}
              </AddressChip>
            ) : (
              <span className="mail-from">{t.unknownSender}</span>
            )}
            {message.from[0]?.name && <span className="faint truncate">{message.from[0].address}</span>}
            <QuickAddSender address={message.from[0]} />
            <span className="spacer" />
            <span className="faint" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{formatFullDate(message.date)}</span>
          </div>
          <AddressLine label={tm.to} list={message.to} />
          <AddressLine label={tm.cc} list={message.cc} />
          <AddressLine label={tm.bcc} list={message.bcc} />
        </div>
      </div>
      {!compact && <TrackCard messageKey={mkey(message)} />}
      <SpamCard message={message} />
      {summary && (
        <div className="mail-ai-summary">
          <div className="row" style={{ gap: 6 }}>
            <Sparkles size={14} />
            <b className="grow">{t.summary}</b>
            <IconButton icon={X} size="sm" label={t.closeSummary} onClick={() => onCloseSummary?.()} />
          </div>
          {summary.busy ? (
            <div className="row faint" style={{ gap: 8 }}>
              <Spinner /> {t.aiReading}
            </div>
          ) : (
            <div className="mail-ai-text">{summary.text}</div>
          )}
        </div>
      )}
      {message.attachments.length > 0 && (
        <div className="mail-attachments">
          {message.attachments.map((a) => (
            <div
              key={a.index}
              className="mail-attachment"
              title={t.open}
              onDoubleClick={() => invoke('mail:openAttachment', message.accountId, message.folder, message.uid, a.index).catch(toast.error)}
            >
              <FileText size={18} className="faint" />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="truncate" style={{ fontWeight: 550 }}>{a.filename}</div>
                <div className="faint" style={{ fontSize: 11.5 }}>{formatSize(a.size)}</div>
              </div>
              <IconButton
                icon={Download}
                size="sm"
                label={common.save}
                onClick={async () => {
                  try {
                    const path = await invoke('mail:saveAttachment', message.accountId, message.folder, message.uid, a.index)
                    if (path) toast.success(t.attachmentSaved)
                  } catch (e) {
                    toast.error(e)
                  }
                }}
              />
            </div>
          ))}
        </div>
      )}
      <InviteCard message={message} />
      <MessageFrame key={`${message.accountId}|${message.folder}|${message.uid}`} message={message} />
    </article>
  )
}

function SingleReader() {
  const { folders, openKey, selected, messages } = useMail()
  // Le message ouvert porte son propre compte et son propre dossier (résultats de recherche multi-dossiers)
  const open = openKey !== undefined ? parseKey(openKey) : undefined
  const accountId = open?.accountId
  const folder = open?.folder
  const openUid = open?.uid
  const settings = useSettings()
  const actions = useMessageActions()
  const summary = messages.find((m) => mkey(m) === openKey)
  const isDrafts = findSpecial(folders[accountId ?? ''], 'drafts')?.path === folder
  const isJunk = findSpecial(folders[accountId ?? ''], 'junk')?.path === folder
  const aiEnabled = useAiEnabled()
  const checkingSpam = useSpam((s) => !!s.checking[openKey ?? ''])
  const [aiSummary, setAiSummary] = useState<{ key: string; text?: string; busy: boolean }>()

  const { data: loaded, error, loading } = useAsync(
    () => invoke('mail:getMessage', accountId!, folder!, openUid!),
    [openKey],
    { enabled: !!accountId && openUid !== undefined }
  )
  // N'affiche que le message demandé (pas un message de même UID d'un autre dossier encore en mémoire)
  const message = loaded && loaded.accountId === accountId && loaded.folder === folder && loaded.uid === openUid ? loaded : undefined
  useContactIndexLoader()

  const messageKey = message ? `${message.accountId}|${message.folder}|${message.uid}` : ''
  const summarize = async (): Promise<void> => {
    if (!message) return
    const key = messageKey
    setAiSummary({ key, busy: true })
    try {
      const text = await invoke('ai:run', { task: 'summarize', text: messageForAi(message) })
      setAiSummary((cur) => (cur?.key === key ? { key, text, busy: false } : cur))
    } catch (e) {
      setAiSummary((cur) => (cur?.key === key ? undefined : cur))
      toast.error(e)
    }
  }
  const shownSummary = aiSummary?.key === messageKey ? aiSummary : undefined

  // Marquer comme lu après un court délai, seulement un message qui était NON LU à l'ouverture et une seule fois :
  // un « marquer comme non lu » manuel (sur un message déjà lu ou tout juste lu) ne doit jamais être annulé
  const autoRead = useRef<{ open?: string; armed: Map<string, boolean> }>({ armed: new Map() })
  if (autoRead.current.open !== openKey) autoRead.current = { open: openKey, armed: new Map() }
  if (summary && !autoRead.current.armed.has(mkey(summary))) autoRead.current.armed.set(mkey(summary), !summary.seen)
  const armedNow = !!summary && !summary.seen && autoRead.current.armed.get(mkey(summary)) === true
  useEffect(() => {
    if (!summary || !armedNow || !message || mkey(message) !== mkey(summary)) return
    const key = mkey(summary)
    const timer = setTimeout(() => {
      autoRead.current.armed.set(key, false)
      actions.setSeen([key], true)
    }, settings.mail.markAsReadDelayMs)
    return () => clearTimeout(timer)
  }, [message, summary, armedNow, actions, settings.mail.markAsReadDelayMs])

  if (selected.length > 1) {
    return (
      <section className="mail-reader">
        <div className="pane-header drag window-edge" />
        <EmptyState icon={Mail} title={t.selectedCount(selected.length)}>
          <span className="row" style={{ justifyContent: 'center', marginTop: 8 }}>
            <Button icon={MailOpen} onClick={() => actions.setSeen(selected, true)}>{t.markAllRead}</Button>
            <Button icon={Archive} onClick={() => actions.archive(selected)}>{tm.archive}</Button>
            <Button icon={Trash2} variant="danger" onClick={() => actions.remove(selected)}>{common.delete}</Button>
          </span>
        </EmptyState>
      </section>
    )
  }

  if (openUid === undefined) {
    return (
      <section className="mail-reader">
        <div className="pane-header drag window-edge" />
        <EmptyState icon={Mail} title={t.noneSelected}>
          {t.shortcuts} <span className="kbd">J</span>/<span className="kbd">K</span> {t.scNavigate}, <span className="kbd">R</span> {t.scReply},{' '}
          <span className="kbd">E</span> {t.scArchive}, <span className="kbd">C</span> {t.scNew}
        </EmptyState>
      </section>
    )
  }

  const uid = openKey!
  const flagged = summary?.flagged ?? message?.flagged
  const seen = summary?.seen ?? true

  return (
    <section className="mail-reader">
      <div className="pane-header drag window-edge mail-toolbar">
        <div className="row no-drag" style={{ gap: 2 }}>
          {isDrafts ? (
            <Button size="sm" variant="primary" icon={PenSquare} onClick={() => actions.editDraft(uid)}>
              {t.editDraft}
            </Button>
          ) : (
            <>
              <IconButton icon={Reply} label={`${tm.reply} (R)`} onClick={() => actions.reply(uid, 'reply')} />
              <IconButton icon={ReplyAll} label={`${tm.replyAll} (A)`} onClick={() => actions.reply(uid, 'replyAll')} />
              <IconButton icon={Forward} label={`${tm.forward} (F)`} onClick={() => actions.forward(uid)} />
            </>
          )}
          <span className="toolbar-sep" />
          <IconButton icon={Archive} label={`${tm.archive} (E)`} onClick={() => actions.archive([uid])} />
          <IconButton icon={FolderInput} label={`${tm.moveTo} (V)`} onClick={() => openMovePicker([uid])} />
          {!isJunk && <IconButton icon={ShieldAlert} label={t.junk} onClick={() => actions.junk([uid])} />}
          <IconButton icon={Trash2} label={`${common.delete} (⌫)`} onClick={() => actions.remove([uid])} />
          <span className="toolbar-sep" />
          <IconButton icon={seen ? Mail : MailOpen} label={`${seen ? tm.markUnread : tm.markRead} (U)`} onClick={() => actions.setSeen([uid], !seen)} />
          <IconButton icon={Flag} label={`${tm.flag} (S)`} active={flagged} onClick={() => actions.setFlagged([uid], !flagged)} />
          {aiEnabled && (
            <>
              <span className="toolbar-sep" />
              <IconButton icon={Sparkles} label={t.summarizeAi} disabled={!message || shownSummary?.busy} onClick={() => void summarize()} />
              <IconButton
                icon={ShieldQuestionMark}
                label={ts.checkSpam}
                disabled={!message || !!checkingSpam}
                onClick={() => message && void useSpam.getState().check(summary ?? message)}
              />
            </>
          )}
        </div>
      </div>
      <div className="pane-scroll">
        {loading && !message && (
          <div className="empty" style={{ height: 240 }}>
            <Spinner />
          </div>
        )}
        {error && (
          <div style={{ padding: 20 }}>
            <ErrorBox error={error} />
          </div>
        )}
        {message && (
          <MessageView
            message={message}
            subject
            summary={shownSummary}
            onCloseSummary={() => setAiSummary(undefined)}
          />
        )}
      </div>
    </section>
  )
}

/** Lecteur : conversation (plusieurs messages, regroupement actif) ou message seul */
export function Reader() {
  const { openKey, selected, messages, query, folder, accountId } = useMail()
  const threading = useSettings().mail.threading
  // `messages`/`query`/`folder` forcent le recalcul quand la liste change
  void [messages, query, folder, accountId, threading]
  const conv = selected.length <= 1 ? conversationOf(openKey) : undefined
  if (conv && conv.messages.length > 1) return <ThreadReader key={mkey(conv.messages[0])} conv={conv} />
  return <SingleReader />
}
