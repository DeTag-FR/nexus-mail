import { useEffect } from 'react'
import { Mail } from 'lucide-react'
import { useApp, useAccounts } from '@/core/store'
import { useHotkey, useIpcEvent } from '@/core/hooks'
import { Button, EmptyState, Resizer } from '@/ui'
import { FolderPane } from './FolderPane'
import { MessageList } from './MessageList'
import { Reader } from './Reader'
import { Composer } from './Composer'
import { MovePicker, openMovePicker, useMovePicker } from './MovePicker'
import { conversationOf, currentConversations, mkey, useMail } from './store'
import { useMessageActions } from './actions'
import { createResync } from './resync'
import { t } from './i18n'
import './mail.css'

/** Dernière navigation traitée (évite de rejouer une action au remontage du module) */
let handledSeq = -1

/** Au plus autant de messages attendus par arrivée (les uid les plus récents) */
const MAX_EXPECTED = 5

/**
 * Resynchronisation de la vue ouverte à l'arrivée de messages : la même que le bouton « Actualiser »
 * (`loadMessages({ silent: true })`), relancée à 3 s, 10 s puis 30 s tant qu'un message annoncé manque
 * (la liste du serveur peut être en retard sur le sondage, ticket #2). Hors du composant : survit au démontage du module.
 */
const resync = createResync({
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (h) => window.clearTimeout(h as number),
  run: async () => {
    const st = useMail.getState()
    if (!st.accountId) return null
    const view = `${st.accountId}|${st.folder}|`
    // Pendant une recherche, `loadMessages` relance la recherche : rien à attendre dans ses résultats
    await st.loadMessages({ silent: true })
    if (st.query.trim()) return null
    const after = useMail.getState()
    if (after.accountId !== st.accountId || after.folder !== st.folder || after.query.trim()) return null
    const listed = new Set(after.messages.map(mkey))
    // Un message d'une autre vue n'est plus attendu ici
    return (key) => !key.startsWith(view) || listed.has(key)
  }
})
// Changement de vue : les messages attendus dans l'ancienne ne le sont plus
useMail.subscribe((s, prev) => {
  if (s.accountId !== prev.accountId || s.folder !== prev.folder) resync.reset()
})

export default function MailModule() {
  const accounts = useAccounts().filter((a) => a.mail)
  const nav = useApp((s) => s.nav)
  const navigate = useApp((s) => s.navigate)
  const { accountId, composer, selectFolder, loadFolders, loadMessages, openComposer } = useMail()
  const actions = useMessageActions()
  const { reply, forward, editDraft } = actions

  // Initialisation : premier compte, boîte de réception
  useEffect(() => {
    if (accounts.length === 0) return
    const valid = accounts.some((a) => a.id === accountId)
    for (const a of accounts) if (!useMail.getState().folders[a.id]) void loadFolders(a.id)
    if (!valid) selectFolder(accounts[0].id, 'INBOX')
    else void loadMessages({ silent: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts.map((a) => a.id).join(',')])

  // Navigation entrante (notification, contacts, menu)
  useEffect(() => {
    if (nav.module !== 'mail' || nav.seq === handledSeq) return
    handledSeq = nav.seq
    const p = nav.params ?? {}
    if (p.action === 'compose') {
      openComposer({ ...(p.accountId ? { accountId: String(p.accountId) } : {}), to: p.to ? [{ address: String(p.to), name: p.name ? String(p.name) : undefined }] : [] })
    } else if ((p.action === 'reply' || p.action === 'replyAll') && p.key) {
      // Demandes d'une fenêtre message (shell/MessageWindow.tsx) : le compositeur n'existe qu'ici
      void reply(String(p.key), p.action)
    } else if (p.action === 'forward' && p.key) {
      void forward(String(p.key))
    } else if (p.action === 'editDraft' && p.key) {
      void editDraft(String(p.key))
    } else if (p.accountId && p.folder) {
      const st = useMail.getState()
      if (st.accountId !== p.accountId || st.folder !== p.folder) selectFolder(String(p.accountId), String(p.folder))
      if (p.uid) {
        const k = mkey({ accountId: String(p.accountId), folder: String(p.folder), uid: Number(p.uid) })
        // Message ouvert depuis une notification : on quitte la recherche pour montrer sa ligne dans le dossier
        const searching = !!useMail.getState().query
        if (searching) {
          useMail.setState({ query: '', searching: false })
          window.dispatchEvent(new Event('nexus:mail-search-clear'))
        }
        useMail.getState().select([k], k)
        // Sa ligne apparaît (sélectionnée) dès que le serveur la liste
        if (searching || !useMail.getState().messages.some((m) => mkey(m) === k)) resync.request([k])
      }
    }
  }, [nav, openComposer, selectFolder, reply, forward, editDraft])

  // Rafraîchissement sur événement du processus principal
  useIpcEvent('mail:changed', ({ accountId: changed, folder, added }) => {
    void loadFolders(changed)
    const st = useMail.getState()
    if (st.accountId !== changed || (folder && folder !== st.folder)) return
    // Messages arrivés : les plus récents doivent apparaître (sinon nouvelles tentatives)
    const at = folder ?? st.folder
    const newest = folder ? [...(added ?? [])].sort((a, b) => b - a).slice(0, MAX_EXPECTED) : []
    resync.request(newest.map((uid) => mkey({ accountId: changed, folder: at, uid })))
  })

  // Raccourcis clavier
  const pickerOpen = !!useMovePicker((st) => st.uids)
  const enabled = !composer && !pickerOpen
  const current = (): { uid?: string; uids: string[] } => {
    const { openKey, selected } = useMail.getState()
    return { uid: openKey, uids: selected.length ? selected : openKey !== undefined ? [openKey] : [] }
  }
  const step = (dir: 1 | -1): void => {
    // Navigation au niveau des conversations (un message par ligne hors regroupement)
    const convs = currentConversations()
    const { openKey, select } = useMail.getState()
    const idx = convs.findIndex((c) => c.messages.some((m) => mkey(m) === openKey))
    const next = convs[Math.min(Math.max(idx + dir, 0), convs.length - 1)]
    if (next) select([next.key], next.key)
  }
  useHotkey('j', () => step(1), { enabled })
  useHotkey('arrowdown', () => step(1), { enabled })
  useHotkey('k', () => step(-1), { enabled })
  useHotkey('arrowup', () => step(-1), { enabled })
  useHotkey('r', () => current().uid !== undefined && actions.reply(current().uid!, 'reply'), { enabled })
  useHotkey('a', () => current().uid !== undefined && actions.reply(current().uid!, 'replyAll'), { enabled })
  useHotkey('f', () => current().uid !== undefined && actions.forward(current().uid!), { enabled })
  useHotkey('e', () => actions.archive(current().uids), { enabled })
  useHotkey('v', () => openMovePicker(current().uids), { enabled })
  useHotkey('backspace', () => actions.remove(current().uids), { enabled })
  useHotkey('delete', () => actions.remove(current().uids), { enabled })
  useHotkey('#', () => actions.remove(current().uids), { enabled })
  useHotkey('shift+#', () => actions.remove(current().uids), { enabled })
  useHotkey('c', () => openComposer({}), { enabled })
  useHotkey('mod+n', () => openComposer({}), { enabled })
  useHotkey('/', () => window.dispatchEvent(new Event('nexus:mail-search')), { enabled })
  useHotkey('mod+f', () => window.dispatchEvent(new Event('nexus:mail-search')), { enabled })
  useHotkey('u', () => {
    const { uids } = current()
    const c = conversationOf(uids[0])
    if (c) actions.setSeen(uids, c.unread === 0)
  }, { enabled })
  useHotkey('s', () => {
    const { uids } = current()
    const c = conversationOf(uids[0])
    if (c) actions.setFlagged(uids, !c.flagged)
  }, { enabled })
  useHotkey('mod+a', () => {
    const { select, openKey } = useMail.getState()
    select(currentConversations().map((c) => c.key), openKey)
  }, { enabled })
  useHotkey('mod+enter', () => {
    const c = conversationOf(current().uid)
    if (c) actions.openInWindow(c)
  }, { enabled })

  if (accounts.length === 0) {
    return (
      <EmptyState
        icon={Mail}
        title={t.noAccount}
        action={
          <Button variant="primary" onClick={() => navigate('settings', { section: 'accounts', action: 'add' })}>
            {t.addAccount}
          </Button>
        }
      >
        {t.connectHint}
      </EmptyState>
    )
  }

  return (
    <div className="pane-layout">
      <FolderPane />
      <Resizer cssVar="--pane-side-w" storageKey="mail.folders" min={170} max={460} />
      <MessageList />
      <Resizer cssVar="--mail-list-w" storageKey="mail.list" min={260} max={760} />
      <Reader />
      {composer && <Composer key={composer.key} draft={composer} />}
      <MovePicker />
    </div>
  )
}
