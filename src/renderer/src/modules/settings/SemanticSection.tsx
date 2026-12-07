import { Button, Toggle } from '@/ui'
import { t } from '@/modules/mail/i18n-semantic'
import { useSemanticSettings } from './useSemanticSettings'

/** Réglages › IA › Recherche par sens : désactivée par défaut, Ollama seulement ; comptes, indexation, effacement, confidentialité. */
export function SemanticSection() {
  const { sem, accounts, state, ollama, local, remote, set, run, clear } = useSemanticSettings()
  const on = sem.enabled && ollama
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
            <div className="faint" style={{ fontSize: 12 }}>{ollama ? t.enableHint : t.needsOllama}</div>
          </span>
          <Toggle label={t.enable} checked={on} onChange={(v) => ollama && void set({ enabled: v })} />
        </div>
        {on && (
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
                          checked={!sem.excludedAccounts.includes(a.id)}
                          onChange={(v) => void set({ excludedAccounts: v ? sem.excludedAccounts.filter((x) => x !== a.id) : [...sem.excludedAccounts, a.id] })}
                        />
                      </label>
                    )
                  })}
                </div>
              </div>
            )}
            <div className="settings-row">
              <span>
                {state.indexing ? t.indexing : t.status(state.count, state.model)}
                <div className="faint" style={{ fontSize: 12 }}>{state.error ?? t.runNowHint}</div>
              </span>
              <div className="row" style={{ gap: 8 }}>
                <Button loading={state.indexing} onClick={() => void run()}>
                  {t.runNow}
                </Button>
                <Button disabled={!state.count || state.indexing} onClick={() => void clear()}>
                  {t.clear}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
