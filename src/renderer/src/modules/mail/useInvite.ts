import { useEffect, useState } from 'react'
import type { CalendarInfo, InviteInfo, InviteResponse, MessageDetail } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { useAsync } from '@/core/hooks'
import { confirmDialog } from '@/ui'
import { findSpecial, mkey, useMail } from './store'
import { t } from './i18n-reader'

const SEND_REPLY_KEY = 'nexus.invite.sendReply'

/** Actions après lesquelles le mail d'invitation part à la corbeille */
const DISCARD_AFTER = new Set(['ACCEPTED', 'TENTATIVE', 'DECLINED', 'cancel'])

/** Données et actions de la carte d'invitation iMIP d'un message */
export function useInvite(message: MessageDetail) {
  const { accountId, folder, uid } = message
  const state = useAsync(() => invoke('mail:getInvite', accountId, folder, uid), [accountId, folder, uid])
  const info = state.data
  const [busy, setBusy] = useState<string>()
  const [chosen, setChosen] = useState<InviteResponse>()
  const [sendReply, setSendReplyState] = useState(() => localStorage.getItem(SEND_REPLY_KEY) !== '0')
  const [comment, setComment] = useState('')
  const [calendarId, setCalendarId] = useState<string>()
  const wantsCalendars = !!info && (info.method === 'REQUEST' || info.method === 'PUBLISH') && !info.organizerIsSelf
  const cals = useAsync(
    async () => (await invoke('calendar:listCalendars')).filter((c: CalendarInfo) => !c.readOnly),
    [wantsCalendars],
    { enabled: wantsCalendars }
  )

  useEffect(() => {
    setChosen(undefined)
    setComment('')
    setCalendarId(undefined)
  }, [accountId, folder, uid])

  const setSendReply = (v: boolean): void => {
    setSendReplyState(v)
    localStorage.setItem(SEND_REPLY_KEY, v ? '1' : '0')
  }

  /**
   * Après une réponse (ou une annulation reportée), l'invitation n'a plus d'utilité : à la corbeille
   * (réglage « mail.deleteInvitesAfterReply »). Jamais de suppression définitive : rien si elle y est déjà.
   */
  const discard = async (): Promise<boolean> => {
    if (!useApp.getState().settings?.mail.deleteInvitesAfterReply) return false
    const trash = findSpecial(useMail.getState().folders[accountId], 'trash')
    if (!trash || trash.path === folder) return false
    await useMail.getState().remove([mkey(message)], { exact: true })
    return true
  }

  const run = async (key: string, fn: () => Promise<InviteInfo>, done: string): Promise<void> => {
    setBusy(key)
    try {
      state.setData(await fn())
      const discarded = DISCARD_AFTER.has(key) && (await discard())
      toast.success(discarded ? t.discarded(done) : done)
    } catch (e) {
      toast.error(e)
    } finally {
      setBusy(undefined)
    }
  }

  const respond = (info: InviteInfo, r: InviteResponse): void => {
    const target = calendarId ?? info.defaultCalendarId
    void run(
      r,
      async () => {
        const next = await invoke('mail:respondInvite', accountId, folder, uid, r, { calendarId: info.existing ? undefined : target, comment: comment.trim() || undefined, sendReply: sendReply && !!info.organizer })
        setChosen(r)
        return next
      },
      r === 'DECLINED'
        ? sendReply ? t.declinedSent : t.declined
        : sendReply ? t.repliedAndUpdated : t.calendarUpdated
    )
  }

  const apply = (info: InviteInfo, key: string, done: string, force?: boolean): void =>
    void run(key, () => invoke('mail:applyInvite', accountId, folder, uid, { calendarId: calendarId ?? info.defaultCalendarId, force }), done)

  // Annulation jugée périmée : les copies modifiées par d'anciennes versions de Nexus ont pu voir leur SEQUENCE augmenter
  // localement ; l'utilisateur peut donc retirer l'événement malgré tout, après confirmation
  const forceCancel = async (info: InviteInfo): Promise<void> => {
    const ok = await confirmDialog({
      title: t.forceTitle,
      message: t.forceMessage,
      confirmLabel: t.remove,
      danger: true
    })
    if (ok) apply(info, 'cancel', t.removedFromCalendar, true)
  }

  return { state, info, busy, chosen, sendReply, setSendReply, comment, setComment, calendarId, setCalendarId, cals, respond, apply, forceCancel }
}
