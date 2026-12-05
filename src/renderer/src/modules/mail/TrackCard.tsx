import { AlarmClock, Check, Forward, Hourglass, Reply, Sparkles } from 'lucide-react'
import type { ReplyTrackItem } from '@shared/types'
import { formatFullDate } from '@/core/format'
import { toast } from '@/core/store'
import { Button, useContextMenu, type MenuEntry } from '@/ui'
import { mkey, useMail } from './store'
import { useTracking, viewItems } from './tracking'
import { useMessageActions } from './actions'
import { t } from './i18n-tracking'

/**
 * Encadré du lecteur pour un message ouvert depuis « À répondre » / « En attente de réponse » : l'analyse en entier
 * (raison donnée par l'IA, ou délai sans réponse) et les actions du suivi. Rien hors de ces vues.
 */
export function TrackCard({ messageKey }: { messageKey: string }) {
  const { accountId, folder } = useMail()
  const item = useTracking((s) => viewItems(s.state, accountId, folder).find((i) => mkey(i.message) === messageKey))
  const actions = useMessageActions()
  const menu = useContextMenu()
  if (!item) return null

  const snooze = async (it: ReplyTrackItem, days: number, when: string): Promise<void> => {
    if (await useTracking.getState().act(it, { type: 'snooze', days })) toast.success(t.snoozed(when))
  }
  const snoozeItems: MenuEntry[] = [
    { label: t.in1d, icon: AlarmClock, onClick: () => void snooze(item, 1, t.in1d) },
    { label: t.in3d, icon: AlarmClock, onClick: () => void snooze(item, 3, t.in3d) },
    { label: t.in1w, icon: AlarmClock, onClick: () => void snooze(item, 7, t.in1w) }
  ]
  const awaiting = item.kind === 'awaiting'
  const Icon = item.aiReason ? Sparkles : awaiting ? Hourglass : Reply

  return (
    <div className="mail-ai-summary mail-track-card">
      <div className="row" style={{ gap: 6 }}>
        <Icon size={14} />
        <b className="grow">{item.aiReason ? t.aiAnalysis : awaiting ? t.awaiting : t.toReply}</b>
        {item.manual && <span className="faint" style={{ fontSize: 12 }}>{t.manual}</span>}
      </div>
      {item.aiReason ? (
        <div className="mail-ai-text">
          <b>{t.expectsReply}</b> — {item.aiReason}
        </div>
      ) : awaiting ? (
        <div className="mail-ai-text">{t.awaitingDetail(item.workDays, formatFullDate(item.since))}</div>
      ) : (
        <div className="mail-ai-text">{t.toReplyDetail(item.workDays)}</div>
      )}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {awaiting ? (
          <Button size="sm" variant="primary" icon={Forward} onClick={() => void actions.followUp(messageKey)}>
            {t.followUp}
          </Button>
        ) : (
          <Button size="sm" variant="primary" icon={Reply} onClick={() => void actions.reply(messageKey, 'reply')}>
            {t.reply}
          </Button>
        )}
        <Button size="sm" icon={Check} onClick={() => void useTracking.getState().act(item, { type: 'done' })}>
          {t.done}
        </Button>
        <Button
          size="sm"
          icon={AlarmClock}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            menu.openAt(r.left, r.bottom + 4, snoozeItems)
          }}
        >
          {t.remindIn}
        </Button>
      </div>
      {menu.element}
    </div>
  )
}
