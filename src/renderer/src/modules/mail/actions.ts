import { useCallback } from 'react'
import { invoke } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { isMessageWindow, navigateMain } from '@/core/window'
import { buildForward, buildReply, findSpecial, parseKey, useMail } from './store'
import { sanitizeForQuote } from './sanitize'
import { myAddresses } from './identities'
import { isNoSubject, type Conversation } from './threads'
import { messageForAi, textToHtml } from './ai'
import { useTracking } from './tracking'
import { t as tt } from './i18n-tracking'

/**
 * Actions sur les messages, partagées par la liste, le lecteur, les menus, les raccourcis et les fenêtres message.
 * Depuis une fenêtre message, tout ce qui ouvre le compositeur est confié à la fenêtre principale (MailModule, `nav.params.action`).
 */
export function useMessageActions() {
  const reply = useCallback(async (key: string, mode: 'reply' | 'replyAll') => {
    if (isMessageWindow) return navigateMain('mail', { action: mode, key }).catch(toast.error)
    const { accountId, folder, uid } = parseKey(key)
    const { openComposer } = useMail.getState()
    try {
      const m = await invoke('mail:getMessage', accountId, folder, uid)
      const accounts = useApp.getState().accounts
      const mine = await myAddresses(accounts)
      const primaries = new Set(accounts.map((a) => a.mail?.email?.toLowerCase()).filter(Boolean))
      const sentByMe =
        findSpecial(useMail.getState().folders[accountId], 'sent')?.path === m.folder ||
        m.from.some((a) => primaries.has(a.address.toLowerCase()))
      openComposer(buildReply(m, mode, mine, sanitizeForQuote, sentByMe))
    } catch (e) {
      toast.error(e)
    }
  }, [])

  /**
   * Relance d'un message resté sans réponse : « Répondre à tous » sur mon message envoyé ; avec l'IA du suivi activée,
   * le corps commence par une relance courte rédigée dans la langue de la conversation (à relire avant l'envoi).
   */
  const followUp = useCallback(async (key: string) => {
    if (isMessageWindow) return navigateMain('mail', { action: 'replyAll', key }).catch(toast.error)
    const { accountId, folder, uid } = parseKey(key)
    try {
      const m = await invoke('mail:getMessage', accountId, folder, uid)
      const mine = await myAddresses(useApp.getState().accounts)
      const draft = buildReply(m, 'replyAll', mine, sanitizeForQuote, true)
      const st = useApp.getState().settings
      if (st?.mail.replyTracking.ai && st.ai.provider !== 'none' && st.ai.model) {
        toast.info(tt.draftingFollowUp)
        try {
          const text = await invoke('ai:run', { task: 'followup', text: '', context: messageForAi(m) })
          draft.html = `${textToHtml(text)}${draft.html ?? ''}`
        } catch (e) {
          toast.error(e)
        }
      }
      useMail.getState().openComposer(draft)
    } catch (e) {
      toast.error(e)
    }
  }, [])

  /** Suivi manuel : la conversation passe dans « En attente de réponse » si personne ne répond sous D jours ouvrés */
  const track = useCallback(async (conv: Conversation) => {
    try {
      const ids = conv.messages.flatMap((x) => [x.messageId, x.inReplyTo, ...(x.references ?? [])]).filter((x): x is string => !!x)
      useTracking.getState().set(await invoke('tracking:track', conv.latest, ids))
      toast.success(tt.tracked(useApp.getState().settings?.mail.replyTracking.workDays ?? 3))
    } catch (e) {
      toast.error(e)
    }
  }, [])

  const forward = useCallback(async (key: string) => {
    if (isMessageWindow) return navigateMain('mail', { action: 'forward', key }).catch(toast.error)
    const { accountId, folder, uid } = parseKey(key)
    const { openComposer } = useMail.getState()
    try {
      const [m, attachments] = await Promise.all([
        invoke('mail:getMessage', accountId, folder, uid),
        invoke('mail:getAttachmentsForForward', accountId, folder, uid)
      ])
      openComposer({ ...buildForward(m, sanitizeForQuote), attachments })
    } catch (e) {
      toast.error(e)
    }
  }, [])

  const editDraft = useCallback(async (key: string) => {
    if (isMessageWindow) return navigateMain('mail', { action: 'editDraft', key }).catch(toast.error)
    const { accountId, folder, uid } = parseKey(key)
    const { openComposer } = useMail.getState()
    try {
      const [m, attachments] = await Promise.all([
        invoke('mail:getMessage', accountId, folder, uid),
        invoke('mail:getAttachmentsForForward', accountId, folder, uid)
      ])
      openComposer({
        accountId,
        mode: 'draft',
        to: m.to,
        cc: m.cc,
        bcc: m.bcc,
        subject: isNoSubject(m.subject) ? '' : m.subject,
        html: m.html
          ? sanitizeForQuote(m.html)
          : (m.text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>'),
        attachments,
        inReplyTo: m.inReplyTo,
        references: m.references,
        draft: { folder, uid },
        // Brouillon écrit depuis un alias : le compositeur retrouve cette identité
        preferFrom: m.from.map((a) => a.address.toLowerCase())
      })
    } catch (e) {
      toast.error(e)
    }
  }, [])

  /**
   * Ouvre la conversation dans sa propre fenêtre, ou met au premier plan celle qui la montre déjà (main/windows.ts).
   * Un brouillon s'ouvre dans l'éditeur, comme dans les autres clients.
   */
  const openInWindow = useCallback(
    (conv: Conversation) => {
      const { accountId, folder } = parseKey(conv.key)
      if (findSpecial(useMail.getState().folders[accountId], 'drafts')?.path === folder) return void editDraft(conv.key)
      void invoke('window:openMessage', { key: conv.key, accountId, folder, messages: conv.messages }).catch(toast.error)
    },
    [editDraft]
  )

  const setSeen = useCallback((keys: string[], seen: boolean) => void useMail.getState().setFlags(keys, { seen }), [])
  const setFlagged = useCallback((keys: string[], flagged: boolean) => void useMail.getState().setFlags(keys, { flagged }), [])
  const archive = useCallback((keys: string[]) => void useMail.getState().moveToSpecial(keys, 'archive'), [])
  const junk = useCallback((keys: string[]) => void useMail.getState().moveToSpecial(keys, 'junk'), [])
  const remove = useCallback((keys: string[]) => void useMail.getState().remove(keys), [])

  return { reply, followUp, track, forward, editDraft, openInWindow, setSeen, setFlagged, archive, junk, remove }
}
