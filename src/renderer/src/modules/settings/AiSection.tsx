import { Check, ExternalLink, Minus, RefreshCw, TriangleAlert, X } from 'lucide-react'
import type { AiDiagCheck, AiDiagnostic, AiModel, AiProviderId } from '@shared/types'
import { Button, ErrorBox, Field, Segmented } from '@/ui'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { t as td } from './i18n-aidiag'
import { SpamSection } from './SpamSection'
import { TriageSection } from './TriageSection'
import { SemanticSection } from './SemanticSection'
import { useAiSettings } from './useAiSettings'
import { getLang } from '@/core/i18n'

// Page AI Tools d'Infomaniak dans la langue de l'interface
const AI_TOOLS_URL = `https://www.infomaniak.com/${getLang() === 'fr' ? 'fr/hebergement' : `${getLang()}/hosting`}/ai-services`

/**
 * Réglages de l'assistant IA : Infomaniak AI Tools (jeton d'un compte Infomaniak) ou serveur Ollama personnel.
 * Les modèles sont chargés depuis le fournisseur choisi.
 */
export function AiSection() {
  const { s, accounts, update, products, models, url, setUrl, busy, error, loadModels, saveUrl, test, diag, diagBusy, diagError, runDiagnostic, copyDiagnostic, changeProvider, openExternal } = useAiSettings()

  return (
    <div className="col" style={{ gap: 26 }}>
      <section>
        <h2>{t.secAi}</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          {t.aiIntro}
        </p>
        <div className="settings-rows">
          <div className="settings-row">
            <span>{t.provider}</span>
            <Segmented<AiProviderId>
              value={s.provider}
              onChange={changeProvider}
              options={[
                { value: 'none', label: t.providerNone },
                { value: 'infomaniak', label: 'Infomaniak AI' },
                { value: 'ollama', label: 'Ollama' }
              ]}
            />
          </div>
        </div>
      </section>

      {s.provider === 'infomaniak' && (
        <section>
          <h2>{t.aiToolsTitle}</h2>
          {!accounts.length ? (
            <p className="muted">{t.needAccount}</p>
          ) : (
            <div className="col" style={{ gap: 12 }}>
              {accounts.length > 1 && (
                <Field label={t.tokenOfAccount}>
                  <select className="select" value={s.infomaniakAccountId ?? accounts[0].id} onChange={(e) => void update({ ai: { infomaniakAccountId: e.target.value } })}>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                </Field>
              )}
              {products && !products.length && (
                <div className="setup-need">
                  <div className="grow col" style={{ gap: 6 }}>
                    <b>{t.noAiProduct}</b>
                    <span className="muted" style={{ fontSize: 12.5 }}>
                      {t.noAiProductHint}
                    </span>
                    <button className="link-btn" onClick={() => openExternal(AI_TOOLS_URL)}>
                      {t.discoverAiTools} <ExternalLink size={11} />
                    </button>
                  </div>
                </div>
              )}
              {products && products.length > 1 && (
                <Field label={t.aiToolsProduct}>
                  <select className="select" value={s.infomaniakProductId} onChange={(e) => void update({ ai: { infomaniakProductId: Number(e.target.value) } })}>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </Field>
              )}
              <ModelPicker models={models} value={s.model} busy={busy} onChange={(model) => void update({ ai: { model } })} onReload={() => loadModels({ provider: 'infomaniak' })} />
            </div>
          )}
        </section>
      )}

      {s.provider === 'ollama' && (
        <section>
          <h2>{t.ollamaTitle}</h2>
          <div className="col" style={{ gap: 12 }}>
            <Field label={t.serverAddress} hint={t.serverAddressHint}>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input grow"
                  value={url}
                  placeholder="http://192.168.1.20:11434"
                  onChange={(e) => setUrl(e.target.value)}
                  onBlur={() => void saveUrl()}
                  onKeyDown={(e) => e.key === 'Enter' && void saveUrl()}
                />
                <Button icon={RefreshCw} loading={busy} onClick={() => void saveUrl()}>
                  {t.connectServer}
                </Button>
              </div>
            </Field>
            <ModelPicker models={models} value={s.model} busy={busy} onChange={(model) => void update({ ai: { model } })} />
          </div>
        </section>
      )}

      {s.provider !== 'none' && (
        <section>
          <div className="row" style={{ gap: 10 }}>
            <Button variant="primary" loading={busy} disabled={!s.model} onClick={() => void test()}>
              {t.testAssistant}
            </Button>
          </div>
        </section>
      )}

      {(s.provider === 'ollama' || accounts.length > 0) && (
        <section>
          <h2>{td.title}</h2>
          <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
            {td.hint}
          </p>
          <div className="row" style={{ gap: 10 }}>
            <Button loading={diagBusy} onClick={() => void runDiagnostic()}>
              {td.run}
            </Button>
            {diag && <Button onClick={copyDiagnostic}>{td.copy}</Button>}
          </div>
          <ErrorBox error={diagError} />
          {diag && <DiagnosticReport diag={diag} />}
        </section>
      )}

      <TriageSection />

      <SemanticSection />

      <SpamSection />

      <ErrorBox error={error} />
    </div>
  )
}

function ModelPicker({
  models,
  value,
  busy,
  onChange,
  onReload
}: {
  models?: AiModel[]
  value?: string
  busy: boolean
  onChange: (id: string) => void
  onReload?: () => void
}) {
  return (
    <Field label={t.model}>
      <div className="row" style={{ gap: 8 }}>
        <select className="select grow" value={value ?? ''} disabled={!models?.length} onChange={(e) => onChange(e.target.value)}>
          {!models?.length && <option value="">{busy ? common.loading : t.noModel}</option>}
          {models?.map((m) => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
        {onReload && <Button icon={RefreshCw} loading={busy} onClick={onReload} aria-label={t.reloadModels} />}
      </div>
    </Field>
  )
}

const DIAG_ICON = { ok: Check, warn: TriangleAlert, ko: X, skip: Minus } as const
const DIAG_COLOR = { ok: 'var(--success)', warn: 'var(--warning)', ko: 'var(--danger)', skip: 'var(--text-faint)' } as const

function DiagnosticReport({ diag }: { diag: AiDiagnostic }) {
  const { chat, embeddings, rerank } = diag.models
  return (
    <div className="col" style={{ gap: 8, marginTop: 12 }}>
      <span className="muted" style={{ fontSize: 12.5 }}>
        {td.models(chat.length, embeddings.length, rerank.length)}
      </span>
      <div className="settings-rows">
        {diag.checks.map((c: AiDiagCheck) => {
          const Icon = DIAG_ICON[c.status]
          return (
            <div className="settings-row" key={c.id}>
              <span>{td[c.id]}</span>
              <span className="row" style={{ gap: 6, color: DIAG_COLOR[c.status], fontSize: 12.5 }} title={c.detail}>
                <Icon size={14} aria-hidden />
                {td[c.status]}
                {c.detail && <span className="muted">· {c.detail}</span>}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
