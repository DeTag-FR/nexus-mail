import { useEffect, useState } from 'react'
import type { SemanticSettings, SemanticState } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { toast, useAccounts, useApp, useSettings } from '@/core/store'
import { t } from '@/modules/mail/i18n-semantic'

/** Réglages de la recherche par sens : interrupteur, comptes indexés, état de l'index, indexation et effacement. */
export function useSemanticSettings() {
  const s = useSettings()
  const sem = s.ai.semantic
  const update = useApp((st) => st.updateSettings)
  const accounts = useAccounts().filter((a) => a.mail)
  const [state, setState] = useState<SemanticState>({ count: 0, indexing: false })
  const ollama = s.ai.provider === 'ollama' && !!s.ai.model
  const local = s.ai.provider === 'ollama' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(s.ai.ollamaUrl.trim())
  const remote = s.ai.provider === 'ollama' && !local

  useEffect(() => {
    void invoke('semantic:state').then(setState, () => undefined)
  }, [])
  useIpcEvent('semantic:changed', setState)

  const set = async (patch: Partial<SemanticSettings>): Promise<void> => {
    try {
      await update({ ai: { semantic: patch } })
    } catch (e) {
      toast.error(e)
    }
  }

  const run = async (): Promise<void> => {
    try {
      await invoke('semantic:run')
    } catch (e) {
      toast.error(e)
    }
  }

  const clear = async (): Promise<void> => {
    try {
      setState(await invoke('semantic:clear'))
      toast.success(t.cleared)
    } catch (e) {
      toast.error(e)
    }
  }

  return { sem, accounts, state, ollama, local, remote, set, run, clear }
}
