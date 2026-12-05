import { useEffect, useState } from 'react'
import { MailX } from 'lucide-react'
import type { MessageWindowContext } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useApp } from '@/core/store'
import { useHotkey, useIpcEvent } from '@/core/hooks'
import { closeSelf } from '@/core/window'
import { common } from '@/core/i18n'
import { Button, EmptyState, Spinner } from '@/ui'
import { Toasts } from '@/ui/Toasts'
import { Reader } from '@/modules/mail/Reader'
import { MovePicker, openMovePicker, useMovePicker } from '@/modules/mail/MovePicker'
import { conversationOf, mkey, seedMessageWindow, useMail } from '@/modules/mail/store'
import { useMessageActions } from '@/modules/mail/actions'
import { useContactIndexLoader } from '@/modules/mail/contactsLookup'
import { t } from '@/modules/mail/i18n'
import { useThemeSync } from './theme'
import '@/modules/mail/mail.css'

/**
 * Racine de la fenêtre « message » (#/message, ouverte par main/windows.ts) : le lecteur seul, sans barre des modules,
 * sans palette ni compositeur (répondre, transférer, contacts, calendrier et assistant renvoient à la fenêtre principale).
 * Le store Mail de cette fenêtre est amorcé avec la conversation reçue du processus principal ; les actions sont celles
 * de la fenêtre principale, et `mail:patched` reflète ici les écritures confirmées par le serveur, d'où qu'elles viennent.
 * Quand plus aucun message de la conversation ne reste dans son dossier (supprimé, déplacé, archivé), le processus
 * principal ferme la fenêtre (main/windows.ts).
 */
export default function MessageWindow() {
  const { ready, init, reloadAccounts } = useApp()
  /** undefined : pas encore demandé ; null : la fenêtre n'a pas de contexte */
  const [ctx, setCtx] = useState<MessageWindowContext | null>()
  const messages = useMail((s) => s.messages)
  // Dossiers du compte connus (corbeille, archives, brouillons…) : les actions en dépendent
  const foldersReady = useMail((s) => !!ctx && (s.folders[ctx.accountId] !== undefined || s.foldersError[ctx.accountId] !== undefined))
  const pickerOpen = !!useMovePicker((st) => st.uids)
  const actions = useMessageActions()
  useThemeSync()
  useContactIndexLoader()

  useEffect(() => {
    void init()
    invoke('window:context')
      .then((c) => {
        if (c) {
          seedMessageWindow(c)
          void useMail.getState().loadFolders(c.accountId)
        }
        setCtx(c)
      })
      .catch(() => setCtx(null))
  }, [init])

  useIpcEvent('accounts:changed', () => void reloadAccounts())
  // Réglages changés dans la fenêtre principale (thème, densité, images distantes…)
  useIpcEvent('settings:changed', (settings) => useApp.setState({ settings }))
  // Écriture confirmée par le serveur, d'où qu'elle vienne : appliquée ici sans recharger. La fermeture de la fenêtre,
  // elle, est décidée par le processus principal sur son état confirmé (patchMessageWindows), jamais ici.
  useIpcEvent('mail:patched', ({ accountId, folder, uids, flags, gone }) => {
    const keys = new Set(uids.map((uid) => mkey({ accountId, folder, uid })))
    const st = useMail.getState()
    const mine = st.messages.filter((m) => keys.has(mkey(m))).map(mkey)
    if (!mine.length) return
    if (gone) st.removeMessages(mine)
    else if (flags) st.patchMessages(mine, flags)
  })

  // Titre de la fenêtre : l'objet du message ouvert
  useEffect(() => {
    const opened = ctx ? (messages.find((m) => mkey(m) === ctx.key) ?? messages[messages.length - 1]) : undefined
    document.title = opened?.subject || 'Nexus'
  }, [messages, ctx])

  // Raccourcis du lecteur : mêmes touches que la fenêtre principale, sur le message ouvert
  const enabled = !!ctx && foldersReady && !pickerOpen
  const withKey = (fn: (key: string) => void) => (): void => {
    const key = useMail.getState().openKey
    if (key !== undefined) fn(key)
  }
  useHotkey('r', withKey((k) => void actions.reply(k, 'reply')), { enabled })
  useHotkey('a', withKey((k) => void actions.reply(k, 'replyAll')), { enabled })
  useHotkey('f', withKey((k) => void actions.forward(k)), { enabled })
  useHotkey('e', withKey((k) => actions.archive([k])), { enabled })
  useHotkey('v', withKey((k) => openMovePicker([k])), { enabled })
  useHotkey('backspace', withKey((k) => actions.remove([k])), { enabled })
  useHotkey('delete', withKey((k) => actions.remove([k])), { enabled })
  useHotkey('#', withKey((k) => actions.remove([k])), { enabled })
  useHotkey('shift+#', withKey((k) => actions.remove([k])), { enabled })
  useHotkey(
    'u',
    withKey((k) => {
      const c = conversationOf(k)
      if (c) actions.setSeen([k], c.unread === 0)
    }),
    { enabled }
  )
  useHotkey(
    's',
    withKey((k) => {
      const c = conversationOf(k)
      if (c) actions.setFlagged([k], !c.flagged)
    }),
    { enabled }
  )
  // Windows / Linux : le menu natif n'a pas de rôle « Fermer » (sur macOS, ⌘W est pris par le menu)
  useHotkey('mod+w', () => closeSelf())

  // Les dossiers du compte conditionnent les actions (corbeille ou suppression définitive, archives…) : on les attend
  if (!ready || ctx === undefined || (ctx && !foldersReady)) {
    return (
      <div className="empty">
        <Spinner size={22} />
      </div>
    )
  }
  // Plus rien dans le dossier après une action d'ici : le serveur va confirmer (le processus principal ferme la fenêtre)
  // ou refuser (toast, puis `loadMessages` reprend le contexte confirmé et le lecteur revient)
  const pending = !!ctx && !messages.some((m) => m.accountId === ctx.accountId && m.folder === ctx.folder)
  return (
    <div className="app">
      {ctx ? (
        pending ? (
          <div className="empty">
            <Spinner size={22} />
          </div>
        ) : (
          <Reader />
        )
      ) : (
        <section className="mail-reader">
          <div className="pane-header drag window-edge mail-toolbar" />
          <EmptyState icon={MailX} title={t.windowNoMessage} action={<Button onClick={closeSelf}>{common.close}</Button>} />
        </section>
      )}
      <MovePicker />
      <Toasts />
    </div>
  )
}
