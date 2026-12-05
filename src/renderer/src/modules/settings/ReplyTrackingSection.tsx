import type { ReplyTrackingSettings } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast, useAccounts, useApp, useSettings } from '@/core/store'
import { Toggle } from '@/ui'
import { t } from '@/modules/mail/i18n-tracking'

const DAYS = [7, 14, 30, 60]
const WORK_DAYS = [1, 2, 3, 5, 10]

/**
 * Réglages › Général › Suivi des réponses (ticket #4) : activation (désactivée par défaut), comptes, fenêtre N,
 * délai D en jours ouvrés, notifications et IA. Chaque changement relance un balayage (services/mail/tracking.ts).
 */
export function ReplyTrackingSection() {
  const s = useSettings()
  const rt = s.mail.replyTracking
  const update = useApp((st) => st.updateSettings)
  const accounts = useAccounts().filter((a) => a.mail)
  const aiAvailable = s.ai.provider !== 'none' && !!s.ai.model

  // Activation, comptes et fenêtre N changent ce qu'il faut lire : nouveau balayage ; le reste se recalcule sans réseau
  const set = async (patch: Partial<ReplyTrackingSettings>): Promise<void> => {
    // (ou IA activée : ses avis ne sont demandés qu'au balayage)
    const rescan = patch.enabled !== undefined || patch.excludedAccounts !== undefined || patch.days !== undefined || patch.ai === true
    try {
      await update({ mail: { replyTracking: patch } })
      await invoke('tracking:refresh', undefined, rescan ? 'force' : 'local')
    } catch (e) {
      toast.error(e)
    }
  }

  return (
    <section>
      <h2>{t.section}</h2>
      <div className="settings-rows">
        <div className="settings-row">
          <span>
            {t.enable}
            <div className="faint" style={{ fontSize: 12 }}>{t.enableHint}</div>
          </span>
          <Toggle label={t.enable} checked={rt.enabled} onChange={(v) => void set({ enabled: v })} />
        </div>
        {rt.enabled && (
          <>
            {accounts.length > 1 && (
              <div className="settings-row" style={{ alignItems: 'flex-start' }}>
                <span>{t.accounts}</span>
                <div className="col" style={{ gap: 6, alignItems: 'flex-end' }}>
                  {accounts.map((a) => {
                    const on = !rt.excludedAccounts.includes(a.id)
                    const name = a.name || a.mail?.email || a.id
                    return (
                      <label key={a.id} className="row" style={{ gap: 8 }}>
                        <span className="truncate" style={{ maxWidth: 260 }}>{name}</span>
                        <Toggle
                          label={name}
                          checked={on}
                          onChange={(v) =>
                            void set({ excludedAccounts: v ? rt.excludedAccounts.filter((x) => x !== a.id) : [...rt.excludedAccounts, a.id] })
                          }
                        />
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="settings-row">
              <span>{t.days}</span>
              <select className="select" aria-label={t.days} value={rt.days} onChange={(e) => void set({ days: Number(e.target.value) })}>
                {DAYS.map((d) => (
                  <option key={d} value={d}>{t.lastDays(d)}</option>
                ))}
              </select>
            </div>
            <div className="settings-row">
              <span>{t.workDays}</span>
              <select className="select" aria-label={t.workDays} value={rt.workDays} onChange={(e) => void set({ workDays: Number(e.target.value) })}>
                {WORK_DAYS.map((d) => (
                  <option key={d} value={d}>{t.nWorkDays(d)}</option>
                ))}
              </select>
            </div>
            <div className="settings-row">
              <span>
                {t.notify}
                <div className="faint" style={{ fontSize: 12 }}>{t.notifyHint}</div>
              </span>
              <Toggle label={t.notify} checked={rt.notifications} onChange={(v) => void set({ notifications: v })} />
            </div>
            <div className="settings-row">
              <span>
                {t.ai}
                <div className="faint" style={{ fontSize: 12 }}>{aiAvailable ? t.aiHint : t.aiNeedsProvider} {t.ccNote}</div>
              </span>
              <Toggle label={t.ai} checked={rt.ai && aiAvailable} onChange={(v) => aiAvailable && void set({ ai: v })} />
            </div>
          </>
        )}
      </div>
    </section>
  )
}
