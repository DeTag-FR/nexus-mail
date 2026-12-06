import { ShieldAlert, ShieldCheck, X } from 'lucide-react'
import type { MessageSummary } from '@shared/types'
import { spamKey } from '@shared/spam'
import { toast } from '@/core/store'
import { Button, IconButton } from '@/ui'
import { mkey } from './store'
import { spamLabel, useSpam, useSpamBadge } from './spam'
import { useMessageActions } from './actions'
import { t } from './i18n-spam'

/**
 * Encadré du lecteur pour un message jugé « spam probable » ou « suspect » (repérage automatique) ou examiné à la demande
 * (bouton « Est-ce un spam ? », y compris un avis « pas de spam ») : la raison (texte seul, jamais du HTML),
 * « Déplacer dans le spam » et « Ce n'est pas un spam ». Rien ne bouge sans action de l'utilisateur.
 */
export function SpamCard({ message }: { message: MessageSummary }) {
  const k = mkey(message)
  const auto = useSpamBadge(message)
  const manual = useSpam((s) => s.checks[k])
  const actions = useMessageActions()
  const shown = manual ?? auto
  if (!shown) return null
  const clean = shown.spam === 'clean'
  const close = (): void => useSpam.getState().clearCheck(k)
  return (
    <div className={`mail-ai-summary mail-spam-card ${shown.spam}`}>
      <div className="row" style={{ gap: 6 }}>
        {clean ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
        <b className="grow">{clean ? t.notSpamDetected : spamLabel(shown as { spam: 'spam' | 'suspicious'; reason: string })}</b>
        <span className="faint" style={{ fontSize: 12 }}>{t.aiOpinion}</span>
        {manual && <IconButton icon={X} size="sm" label={t.closeCheck} onClick={close} />}
      </div>
      {shown.reason && <div className="mail-ai-text">{t.reasonQuote(shown.reason)}</div>}
      {!clean && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <Button
            size="sm"
            variant="primary"
            icon={ShieldAlert}
            onClick={() => {
              close()
              actions.junk([k])
            }}
          >
            {t.moveToSpam}
          </Button>
          <Button
            size="sm"
            icon={ShieldCheck}
            onClick={async () => {
              if (await useSpam.getState().dismiss(manual?.key ?? spamKey(message))) {
                close()
                toast.success(t.notSpamDone)
              }
            }}
          >
            {t.notSpam}
          </Button>
        </div>
      )}
    </div>
  )
}
