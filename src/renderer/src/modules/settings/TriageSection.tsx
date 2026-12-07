import { Button, Toggle } from '@/ui'
import { t } from '@/modules/mail/i18n-triage'
import { useTriageSettings } from './useTriageSettings'

/**
 * Réglages › IA › Tri des mails : désactivé par défaut, comptes triés, « Trier maintenant » et texte de confidentialité.
 * Sans fournisseur d'IA ni modèle, l'interrupteur est inactif.
 */
export function TriageSection() {
  const { tr, accounts, aiAvailable, local, remote, busy, set, run } = useTriageSettings()
  return (
    <section>
      <h2>{t.section}</h2>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
        <b>{t.privacyTitle}.</b> {t.privacy} {local ? t.privacyLocal : remote ? t.privacyRemote : ''}
      </p>
      <div className="settings-rows">
        <div className="settings-row">
          <span>
            {t.enable}
            <div className="faint" style={{ fontSize: 12 }}>{aiAvailable ? t.enableHint : t.needsProvider}</div>
          </span>
          <Toggle label={t.enable} checked={tr.enabled && aiAvailable} onChange={(v) => aiAvailable && void set({ enabled: v })} />
        </div>
        {tr.enabled && aiAvailable && (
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
                          checked={!tr.excludedAccounts.includes(a.id)}
                          onChange={(v) => void set({ excludedAccounts: v ? tr.excludedAccounts.filter((x) => x !== a.id) : [...tr.excludedAccounts, a.id] })}
                        />
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="settings-row">
              <span>
                {t.runNow}
                <div className="faint" style={{ fontSize: 12 }}>{t.runNowHint}</div>
              </span>
              <Button loading={busy} onClick={() => void run()}>
                {t.runNow}
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
