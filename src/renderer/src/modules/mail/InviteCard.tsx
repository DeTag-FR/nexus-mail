import { useEffect, useState } from 'react'
import { addDays, format, isSameDay, parseISO } from 'date-fns'
import { AlertTriangle, CalendarCheck, CalendarDays, CalendarPlus, CalendarX, Check, HelpCircle, MapPin, Repeat, User, Users, X } from 'lucide-react'
import type { Attendee, CalendarInfo, InviteInfo, InviteResponse, MessageDetail } from '@shared/types'
import { invoke } from '@/core/ipc'
import { locale } from '@/core/format'
import { toast, useApp } from '@/core/store'
import { findSpecial, mkey, useMail } from './store'
import { useAsync } from '@/core/hooks'
import { Button, ErrorBox, confirmDialog } from '@/ui'
import { t } from './i18n-reader'

/**
 * Carte d'invitation iCalendar (iMIP) affichée au-dessus du corps d'un message :
 * REQUEST → Accepter / Peut-être / Refuser ; CANCEL → retirer du calendrier ; REPLY → reporter la réponse ;
 * PUBLISH → ajouter au calendrier. Ne s'affiche pas (rien pendant le chargement) pour un message sans invitation.
 */

const SEND_REPLY_KEY = 'nexus.invite.sendReply'

/** Libellé d'un statut de participant (ACCEPTED…) ; un statut inconnu est affiché tel quel */
function statusLabel(status: string): string {
  switch (status) {
    case 'ACCEPTED': return t.stAccepted
    case 'TENTATIVE': return t.stTentative
    case 'DECLINED': return t.stDeclined
    case 'NEEDS-ACTION': return t.stNeedsAction
    case 'DELEGATED': return t.stDelegated
    default: return status
  }
}

/** Phrase « a accepté l’invitation »… selon le statut de celui qui répond */
function replyVerb(status: string): string {
  switch (status) {
    case 'ACCEPTED': return t.verbAccepted
    case 'TENTATIVE': return t.verbTentative
    case 'DECLINED': return t.verbDeclined
    case 'DELEGATED': return t.verbDelegated
    case 'NEEDS-ACTION': return t.verbNeedsAction
    default: return t.verbOther(status)
  }
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** Date et heure dans la langue de l'interface ; journée entière : `end` exclusif */
function whenText(i: InviteInfo): string {
  if (!i.start) return ''
  if (i.allDay) {
    const s = parseISO(i.start)
    const last = i.end ? addDays(parseISO(i.end), -1) : s
    if (last <= s) return t.allDayOn(cap(format(s, t.dateLong, { locale })))
    return t.dateRange(format(s, t.dateLongNoYear, { locale }), format(last, t.dateLong, { locale }))
  }
  const s = new Date(i.start)
  const e = i.end ? new Date(i.end) : s
  if (isSameDay(s, e)) return `${cap(format(s, t.dateLong, { locale }))}, ${format(s, 'HH:mm')} – ${format(e, 'HH:mm')}`
  return `${cap(format(s, t.dateTimeLong, { locale }))} – ${format(e, t.dateTimeLong, { locale })}`
}

const who = (a?: { name?: string; email?: string; address?: string }): string => a?.name || a?.email || a?.address || ''

function attendeeSummary(list: Attendee[]): string {
  const count = (s: string): number => list.filter((a) => (a.status ?? 'NEEDS-ACTION') === s).length
  const parts = [
    [count('ACCEPTED'), t.stAccepted],
    [count('TENTATIVE'), t.stTentative],
    [count('DECLINED'), t.stDeclined],
    [count('NEEDS-ACTION'), t.stNeedsAction]
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, l]) => `${n} ${l}`)
  return `${t.attendeeCount(list.length)}${parts.length ? ' · ' + parts.join(', ') : ''}`
}

/** Actions après lesquelles le mail d'invitation part à la corbeille */
const DISCARD_AFTER = new Set(['ACCEPTED', 'TENTATIVE', 'DECLINED', 'cancel'])

export function InviteCard({ message }: { message: MessageDetail }) {
  const { accountId, folder, uid } = message
  const state = useAsync(() => invoke('mail:getInvite', accountId, folder, uid), [accountId, folder, uid])
  const info = state.data
  const [busy, setBusy] = useState<string>()
  const [chosen, setChosen] = useState<InviteResponse>()
  const [sendReply, setSendReply] = useState(() => localStorage.getItem(SEND_REPLY_KEY) !== '0')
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

  if (state.error) return <ErrorBox error={state.error} />
  if (!info) return null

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

  const respond = (r: InviteResponse): void => {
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

  const apply = (key: string, done: string, force?: boolean): void =>
    void run(key, () => invoke('mail:applyInvite', accountId, folder, uid, { calendarId: calendarId ?? info.defaultCalendarId, force }), done)

  // Annulation jugée périmée : les copies modifiées par d'anciennes versions de Nexus ont pu voir leur SEQUENCE augmenter
  // localement ; l'utilisateur peut donc retirer l'événement malgré tout, après confirmation
  const forceCancel = async (): Promise<void> => {
    const ok = await confirmDialog({
      title: t.forceTitle,
      message: t.forceMessage,
      confirmLabel: t.remove,
      danger: true
    })
    if (ok) apply('cancel', t.removedFromCalendar, true)
  }

  const showInCalendar = (): void => {
    if (info.start) useApp.getState().navigate('calendar', { date: info.start })
    else useApp.getState().navigate('calendar')
  }

  const current = chosen ?? (info.existing?.partstat !== 'NEEDS-ACTION' ? info.existing?.partstat : undefined)
  const occurrence = info.recurrenceId ? t.occurrence : ''
  const cancelled = info.method === 'CANCEL'
  const Icon = cancelled ? CalendarX : info.method === 'REPLY' ? CalendarCheck : CalendarDays
  const heading =
    info.method === 'REQUEST'
      ? info.existing && !info.outdated && info.sequence > info.existing.sequence ? t.headingUpdated : t.headingInvitation
      : cancelled ? t.headingCancelled : info.method === 'REPLY' ? t.headingReply : info.method === 'PUBLISH' ? t.headingEvent : t.headingOther(info.method)
  const calendarName = info.existing && cals.data?.find((c) => c.id === info.existing!.calendarId)?.name

  return (
    <div className={`mail-invite ${cancelled ? 'cancelled' : ''}`}>
      <div className="mail-invite-head">
        <Icon size={18} className="mail-invite-icon" />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="mail-invite-kind">{heading}{occurrence}</div>
          <div className="mail-invite-title">{info.summary}</div>
        </div>
      </div>

      <div className="mail-invite-details">
        {info.start && (
          <div className="mail-invite-row">
            <CalendarDays size={14} />
            <span>{whenText(info)}</span>
          </div>
        )}
        {info.recurrenceText && (
          <div className="mail-invite-row">
            <Repeat size={14} />
            <span>{info.recurrenceText}</span>
          </div>
        )}
        {info.location && (
          <div className="mail-invite-row">
            <MapPin size={14} />
            <span className="selectable">{info.location}</span>
          </div>
        )}
        {info.organizer && (
          <div className="mail-invite-row">
            <User size={14} />
            <span>
              {info.organizerIsSelf ? t.organisedByYou : t.organisedBy(who(info.organizer))}
              {!info.organizerIsSelf && info.organizer.name && <span className="faint"> · {info.organizer.address}</span>}
            </span>
          </div>
        )}
        {info.method !== 'REPLY' && info.attendees.length > 0 && (
          <details className="mail-invite-attendees">
            <summary className="mail-invite-row">
              <Users size={14} />
              <span>{attendeeSummary(info.attendees)}</span>
            </summary>
            <ul>
              {info.attendees.map((a) => (
                <li key={a.email}>
                  <span className="truncate">{who(a)}</span>
                  <span className={`mail-invite-status s-${(a.status ?? 'NEEDS-ACTION').toLowerCase()}`}>{statusLabel(a.status ?? 'NEEDS-ACTION')}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {info.senderMismatch && (
        <div className="mail-invite-note warn">
          <AlertTriangle size={14} />
          <span>
            {info.method === 'REPLY'
              ? t.mismatchReply
              : t.mismatchRequest}
          </span>
        </div>
      )}
      {info.outdated && info.method === 'REQUEST' && (
        <div className="mail-invite-note">
          <HelpCircle size={14} />
          <span>{t.outdatedRequest}</span>
        </div>
      )}
      {info.outdated && cancelled && (
        <div className="mail-invite-note">
          <HelpCircle size={14} />
          <span>{t.outdatedCancel}</span>
        </div>
      )}
      {info.outdated && cancelled && info.existing && (info.recurrenceId ? info.existing.occurrencePresent : true) && (
        <div className="mail-invite-actions">
          <Button size="sm" variant="ghost" icon={CalendarX} loading={busy === 'cancel'} disabled={!!busy} onClick={() => void forceCancel()}>
            {t.removeAnyway}
          </Button>
        </div>
      )}

      {info.method === 'REQUEST' && !info.organizerIsSelf && (
        <>
          {!info.self && (
            <div className="mail-invite-note">
              <HelpCircle size={14} />
              <span>{t.notAmongAttendees}</span>
            </div>
          )}
          <div className="mail-invite-options">
            {info.existing ? (
              <span className="faint">
                {t.inYourCalendar(calendarName || undefined)}
                {info.existing.partstat ? t.yourReply(statusLabel(info.existing.partstat)) : ''}
              </span>
            ) : (
              <CalendarPicker cals={cals.data} value={calendarId ?? info.defaultCalendarId} onChange={setCalendarId} />
            )}
            {info.organizer && (
              <label className="mail-invite-check">
                <input
                  type="checkbox"
                  className="checkbox"
                  checked={sendReply}
                  onChange={(e) => {
                    setSendReply(e.target.checked)
                    localStorage.setItem(SEND_REPLY_KEY, e.target.checked ? '1' : '0')
                  }}
                />
                {t.sendReplyToOrganiser}
              </label>
            )}
          </div>
          {sendReply && info.organizer && (
            <input
              className="input mail-invite-comment"
              placeholder={t.commentPlaceholder}
              value={comment}
              maxLength={500}
              onChange={(e) => setComment(e.target.value)}
            />
          )}
          <div className="mail-invite-actions">
            <Button size="sm" icon={Check} variant={current === 'ACCEPTED' ? 'primary' : 'default'} loading={busy === 'ACCEPTED'} disabled={!!busy} onClick={() => respond('ACCEPTED')}>
              {t.accept}
            </Button>
            <Button size="sm" icon={HelpCircle} variant={current === 'TENTATIVE' ? 'primary' : 'default'} loading={busy === 'TENTATIVE'} disabled={!!busy} onClick={() => respond('TENTATIVE')}>
              {t.maybe}
            </Button>
            <Button size="sm" icon={X} variant={current === 'DECLINED' ? 'danger' : 'default'} loading={busy === 'DECLINED'} disabled={!!busy} onClick={() => respond('DECLINED')}>
              {t.decline}
            </Button>
            <span className="spacer" />
            {info.existing && (
              <Button size="sm" variant="ghost" icon={CalendarDays} onClick={showInCalendar}>
                {t.viewInCalendar}
              </Button>
            )}
          </div>
        </>
      )}

      {info.method === 'REQUEST' && info.organizerIsSelf && <div className="mail-invite-note">{t.youAreOrganiser}</div>}

      {cancelled && !info.outdated && (
        <div className="mail-invite-actions">
          {info.existing && (info.recurrenceId ? info.existing.occurrencePresent : true) ? (
            <Button size="sm" variant="danger" icon={CalendarX} loading={busy === 'cancel'} disabled={!!busy} onClick={() => apply('cancel', t.removedFromCalendar)}>
              {t.removeFromCalendar}
            </Button>
          ) : (
            <span className="faint">{info.existing ? t.occurrenceRemoved : t.notInCalendars}</span>
          )}
        </div>
      )}

      {info.method === 'REPLY' && info.replier && (
        <>
          <div className="mail-invite-reply">
            <b>{who(info.replier)}</b> {replyVerb(info.replier.status ?? 'NEEDS-ACTION')}.
            {info.comment && <div className="mail-invite-quote">{t.quoted(info.comment)}</div>}
          </div>
          {info.organizerIsSelf && info.existing && (
            <div className="mail-invite-actions">
              {info.existing.replierStatus && info.existing.replierStatus !== info.replier.status ? (
                <Button size="sm" icon={CalendarCheck} loading={busy === 'reply'} disabled={!!busy} onClick={() => apply('reply', t.replyApplied)}>
                  {t.updateCalendar}
                </Button>
              ) : (
                <span className="faint">{info.existing.replierStatus ? t.calendarUpToDate : t.attendeeNotInEvent}</span>
              )}
              <span className="spacer" />
              <Button size="sm" variant="ghost" icon={CalendarDays} onClick={showInCalendar}>
                {t.viewInCalendar}
              </Button>
            </div>
          )}
        </>
      )}

      {info.method === 'PUBLISH' && (
        <div className="mail-invite-options">
          {info.existing ? (
            <>
              <span className="faint">{t.alreadyInCalendar}</span>
              <span className="spacer" />
              <Button size="sm" variant="ghost" icon={CalendarDays} onClick={showInCalendar}>
                {t.viewInCalendar}
              </Button>
            </>
          ) : (
            <>
              <CalendarPicker cals={cals.data} value={calendarId ?? info.defaultCalendarId} onChange={setCalendarId} />
              <Button size="sm" icon={CalendarPlus} loading={busy === 'publish'} disabled={!!busy} onClick={() => apply('publish', t.addedToCalendar)}>
                {t.addToCalendar}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function CalendarPicker({ cals, value, onChange }: { cals?: CalendarInfo[]; value?: string; onChange: (id: string) => void }) {
  if (!cals) return null
  if (!cals.length) return <span className="faint">{t.noEditableCalendar}</span>
  return (
    <label className="mail-invite-check">
      {t.calendar}
      <select className="select mail-invite-select" value={value ?? cals[0].id} onChange={(e) => onChange(e.target.value)}>
        {cals.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  )
}
