import { useAccounts, useApp, useSettings } from '@/core/store'
import { Toggle } from '@/ui'
import { toast } from '@/core/store'
import type { SpamSettings } from '@shared/types'
import { t } from '@/modules/mail/i18n-spam'

/**
 * Réglages › IA › Repérage des spams (ticket #12) : désactivé par défaut, comptes examinés, déplacement automatique
 * (désactivé par défaut) et texte de confidentialité. Sans fournisseur d'IA ni modèle, l'interrupteur est inactif.
 */
export function SpamSection() {
  const s = useSettings()
  const sp = s.ai.spam
  const update = useApp((st) => st.updateSettings)
  const accounts = useAccounts().filter((a) => a.mail)
  const local = s.ai.provider === 'ollama' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(s.ai.ollamaUrl.trim())
  const aiAvailable = s.ai.provider !== 'none' && !!s.ai.model

  const set = async (patch: Partial<SpamSettings>): Promise<void> => {
    try {
      await update({ ai: { spam: patch } })
    } catch (e) {
      toast.error(e)
    }
  }

  return (
    <section>
      <h2>{t.section}</h2>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        <b>{t.privacyTitle}.</b> {t.privacy} {local ? t.privacyLocal : s.ai.provider === 'ollama' ? t.privacyRemote : ''}
      </p>
      <div className="settings-rows">
        <div className="settings-row">
          <span>
            {t.enable}
            <div className="faint" style={{ fontSize: 12 }}>{aiAvailable ? t.enableHint : t.needsProvider}</div>
          </span>
          <Toggle label={t.enable} checked={sp.enabled && aiAvailable} onChange={(v) => aiAvailable && void set({ enabled: v })} />
        </div>
        {sp.enabled && aiAvailable && (
          <>
            {accounts.length > 1 && (
              <div className="settings-row" style={{ alignItems: 'flex-start' }}>
                <span>{t.accounts}</span>
                <div className="col" style={{ gap: 6, alignItems: 'flex-end' }}>
                  {accounts.map((a) => {
                    const name = a.name || a.mail?.email || a.id
                    return (
                      <label key={a.id} className="row" style={{ gap: 8 }}>
                        <span className="truncate" style={{ maxWidth: 260 }}>{name}</span>
                        <Toggle
                          label={name}
                          checked={!sp.excludedAccounts.includes(a.id)}
                          onChange={(v) => void set({ excludedAccounts: v ? sp.excludedAccounts.filter((x) => x !== a.id) : [...sp.excludedAccounts, a.id] })}
                        />
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="settings-row">
              <span>
                {t.autoMove}
                <div className="faint" style={{ fontSize: 12 }}>{t.autoMoveHint}</div>
              </span>
              <Toggle label={t.autoMove} checked={sp.autoMove} onChange={(v) => void set({ autoMove: v })} />
            </div>
          </>
        )}
      </div>
    </section>
  )
}
