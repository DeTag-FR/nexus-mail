import { ShieldAlert, ShieldCheck } from 'lucide-react'
import type { MessageSummary } from '@shared/types'
import { spamKey } from '@shared/spam'
import { toast } from '@/core/store'
import { Button } from '@/ui'
import { mkey } from './store'
import { spamLabel, useSpam, useSpamBadge } from './spam'
import { useMessageActions } from './actions'
import { t } from './i18n-spam'

/**
 * Encadré du lecteur pour un message jugé « spam probable » ou « suspect » par le repérage des spams : la raison (texte
 * seul, jamais du HTML), « Déplacer dans le spam » et « Ce n'est pas un spam ». Rien ne bouge sans action de l'utilisateur.
 */
export function SpamCard({ message }: { message: MessageSummary }) {
  const badge = useSpamBadge(message)
  const actions = useMessageActions()
  if (!badge) return null
  return (
    <div className={`mail-ai-summary mail-spam-card ${badge.spam}`}>
      <div className="row" style={{ gap: 6 }}>
        <ShieldAlert size={14} />
        <b className="grow">{spamLabel(badge)}</b>
        <span className="faint" style={{ fontSize: 12 }}>{t.aiOpinion}</span>
      </div>
      {badge.reason && <div className="mail-ai-text">{t.reasonQuote(badge.reason)}</div>}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Button size="sm" variant="primary" icon={ShieldAlert} onClick={() => actions.junk([mkey(message)])}>
          {t.moveToSpam}
        </Button>
        <Button
          size="sm"
          icon={ShieldCheck}
          onClick={async () => {
            if (await useSpam.getState().dismiss(spamKey(message))) toast.success(t.notSpamDone)
          }}
        >
          {t.notSpam}
        </Button>
      </div>
    </div>
  )
}
