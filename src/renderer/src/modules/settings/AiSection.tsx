import { useEffect, useRef, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import type { AiModel, AiProduct, AiProviderId } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast, useApp, useSettings } from '@/core/store'
import { Button, ErrorBox, Field, Segmented } from '@/ui'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { SpamSection } from './SpamSection'
import { getLang } from '@/core/i18n'

// Page AI Tools d'Infomaniak dans la langue de l'interface
const AI_TOOLS_URL = `https://www.infomaniak.com/${getLang() === 'fr' ? 'fr/hebergement' : `${getLang()}/hosting`}/ai-services`

/**
 * Réglages de l'assistant IA : Infomaniak AI Tools (jeton d'un compte Infomaniak) ou serveur Ollama personnel.
 * Les modèles sont chargés depuis le fournisseur choisi.
 */
export function AiSection() {
  const s = useSettings().ai
  const accounts = useApp((st) => st.accounts).filter((a) => a.provider === 'infomaniak' && a.hasSecrets?.apiToken)
  const update = useApp((st) => st.updateSettings)
  const [products, setProducts] = useState<AiProduct[]>()
  const [models, setModels] = useState<AiModel[]>()
  const [url, setUrl] = useState(s.ollamaUrl)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()

  // Seule la dernière demande compte : une réponse lente d'un autre fournisseur est ignorée
  const seq = useRef(0)
  const current = () => useApp.getState().settings!.ai

  const loadModels = async (override: { provider: AiProviderId; ollamaUrl?: string }): Promise<void> => {
    const mine = ++seq.current
    setBusy(true)
    setError(undefined)
    try {
      const list = await invoke('ai:models', override)
      if (mine !== seq.current || current().provider !== override.provider) return
      setModels(list)
      if (list.length && !list.some((m) => m.id === current().model)) await update({ ai: { model: list[0].id } })
    } catch (e) {
      if (mine !== seq.current) return
      setModels(undefined)
      setError(e)
    } finally {
      if (mine === seq.current) setBusy(false)
    }
  }

  // Infomaniak : produits AI Tools du compte, puis modèles
  useEffect(() => {
    if (s.provider !== 'infomaniak' || !accounts.length) return
    setProducts(undefined)
    setError(undefined)
    invoke('ai:products', s.infomaniakAccountId)
      .then(async (list) => {
        if (current().provider !== 'infomaniak') return
        setProducts(list)
        if (list.length && !list.some((p) => p.id === current().infomaniakProductId)) await update({ ai: { infomaniakProductId: list[0].id } })
      })
      .catch((e) => current().provider === 'infomaniak' && setError(e))
    void loadModels({ provider: 'infomaniak' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.provider, s.infomaniakAccountId])

  // Ollama : modèles du serveur enregistré
  useEffect(() => {
    if (s.provider === 'ollama') void loadModels({ provider: 'ollama', ollamaUrl: s.ollamaUrl })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.provider, s.ollamaUrl])

  const saveUrl = async (): Promise<void> => {
    const v = url.trim()
    if (v === s.ollamaUrl) return loadModels({ provider: 'ollama', ollamaUrl: v })
    await update({ ai: { ollamaUrl: v } })
  }

  const test = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const out = await invoke('ai:run', { task: 'custom', text: t.aiTestText, instructions: t.aiTestInstructions })
      toast.success(t.aiTestOk(out.slice(0, 40)))
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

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
              onChange={(provider) => {
                seq.current++
                setBusy(false)
                setModels(undefined)
                setError(undefined)
                void update({ ai: { provider, model: undefined } })
              }}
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
                    <button className="link-btn" onClick={() => invoke('app:openExternal', AI_TOOLS_URL)}>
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
