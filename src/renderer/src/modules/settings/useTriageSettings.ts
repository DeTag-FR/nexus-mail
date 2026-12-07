import { useState } from 'react'
import type { TriageSettings } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast, useAccounts, useApp, useSettings } from '@/core/store'
import { t } from '@/modules/mail/i18n-triage'

/** Réglages du tri des mails : état de l'interrupteur, comptes triés et lancement immédiat. */
export function useTriageSettings() {
  const s = useSettings()
  const tr = s.ai.triage
  const update = useApp((st) => st.updateSettings)
  const accounts = useAccounts().filter((a) => a.mail)
  const [busy, setBusy] = useState(false)
  const aiAvailable = s.ai.provider !== 'none' && !!s.ai.model
  const local = s.ai.provider === 'ollama' && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(s.ai.ollamaUrl.trim())
  const remote = s.ai.provider === 'ollama' && !local

  const set = async (patch: Partial<TriageSettings>): Promise<void> => {
    try {
      await update({ ai: { triage: patch } })
    } catch (e) {
      toast.error(e)
    }
  }

  /** Met en file les derniers messages de chaque compte trié */
  const run = async (): Promise<void> => {
    setBusy(true)
    try {
      let n = 0
      for (const a of accounts) if (!tr.excludedAccounts.includes(a.id)) n += await invoke('triage:run', a.id)
      toast.success(t.queued(n))
    } catch (e) {
      toast.error(e)
    } finally {
      setBusy(false)
    }
  }

  return { tr, accounts, aiAvailable, local, remote, busy, set, run }
}
