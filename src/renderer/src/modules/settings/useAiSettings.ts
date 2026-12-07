import { useEffect, useRef, useState } from 'react'
import type { AiDiagnostic, AiModel, AiProduct, AiProviderId, Account } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast, useApp, useSettings } from '@/core/store'
import { t } from './i18n'
import { t as td } from './i18n-aidiag'

export interface AiSettings {
  s: ReturnType<typeof useSettings>['ai']
  accounts: Account[]
  update: ReturnType<typeof useApp.getState>['updateSettings']
  products?: AiProduct[]
  models?: AiModel[]
  url: string
  setUrl: (v: string) => void
  busy: boolean
  error: unknown
  loadModels: (override: { provider: AiProviderId; ollamaUrl?: string }) => Promise<void>
  saveUrl: () => Promise<void>
  test: () => Promise<void>
  diag?: AiDiagnostic
  diagBusy: boolean
  diagError: unknown
  runDiagnostic: () => Promise<void>
  copyDiagnostic: () => void
  /** Changement de fournisseur : annule les chargements en cours et remet à zéro modèles et erreur */
  changeProvider: (provider: AiProviderId) => void
  openExternal: (url: string) => void
}

/** Réglages de l'assistant IA : produits et modèles du fournisseur choisi, serveur Ollama, test de connexion. */
export function useAiSettings(): AiSettings {
  const s = useSettings().ai
  const accounts = useApp((st) => st.accounts).filter((a) => a.provider === 'infomaniak' && a.hasSecrets?.apiToken)
  const update = useApp((st) => st.updateSettings)
  const [products, setProducts] = useState<AiProduct[]>()
  const [models, setModels] = useState<AiModel[]>()
  const [url, setUrl] = useState(s.ollamaUrl)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [diag, setDiag] = useState<AiDiagnostic>()
  const [diagBusy, setDiagBusy] = useState(false)
  const [diagError, setDiagError] = useState<unknown>()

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

  const runDiagnostic = async (): Promise<void> => {
    setDiagBusy(true)
    setDiagError(undefined)
    try {
      setDiag(await invoke('ai:diagnose'))
    } catch (e) {
      setDiag(undefined)
      setDiagError(e)
    } finally {
      setDiagBusy(false)
    }
  }

  /** Rapport texte à coller dans un ticket : modèle, listes de modèles et résultat de chaque contrôle */
  const copyDiagnostic = (): void => {
    if (!diag) return
    const lines = [
      `provider: ${diag.provider}`,
      `model: ${diag.model ?? '-'}`,
      `chat: ${diag.models.chat.join(', ') || '-'}`,
      `embeddings: ${diag.models.embeddings.join(', ') || '-'}`,
      `rerank: ${diag.models.rerank.join(', ') || '-'}`,
      ...diag.checks.map((c) => `${c.id}: ${c.status}${c.detail ? ` (${c.detail})` : ''}`)
    ]
    void navigator.clipboard.writeText(lines.join('\n')).then(() => toast.success(td.copied))
  }

  const changeProvider = (provider: AiProviderId): void => {
    seq.current++
    setDiag(undefined)
    setDiagError(undefined)
    setBusy(false)
    setModels(undefined)
    setError(undefined)
    void update({ ai: { provider, model: undefined } })
  }

  const openExternal = (u: string): void => void invoke('app:openExternal', u)

  return { s, accounts, update, products, models, url, setUrl, busy, error, loadModels, saveUrl, test, diag, diagBusy, diagError, runDiagnostic, copyDiagnostic, changeProvider, openExternal }
}
