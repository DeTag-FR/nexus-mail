import { create } from 'zustand'
import type { TriageBadge } from '@shared/types'
import { spamKey } from '@shared/spam'
import { invoke, onEvent } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { isMessageWindow } from '@/core/window'
import { t } from './i18n-triage'

/**
 * Tri des mails côté interface : verdicts calculés par le processus principal (services/mail/triage.ts), reçus par
 * `triage:changed`. Un résumé est un texte : il n'est jamais injecté comme HTML.
 */
interface TriageStore {
  badges: Record<string, TriageBadge>
  set: (badges: Record<string, TriageBadge>) => void
  load: () => Promise<void>
  dismiss: (key: string) => Promise<void>
  /** « Marquer comme traité » : masque le badge de ces messages (clés `spamKey`), une par une */
  markDone: (keys: string[]) => Promise<void>
}

export const useTriage = create<TriageStore>((set, get) => ({
  badges: {},
  set: (badges) => set({ badges }),
  load: async () => {
    try {
      set({ badges: await invoke('triage:state') })
    } catch {
      /* verdicts indisponibles : aucun badge */
    }
  },
  dismiss: async (key) => {
    try {
      set({ badges: await invoke('triage:dismiss', key) })
    } catch (e) {
      toast.error(e)
    }
  },
  markDone: async (keys) => {
    for (const key of keys) if (get().badges[key]) await get().dismiss(key)
  }
}))

type Keyed = Parameters<typeof spamKey>[0] & { answered?: boolean }

/** Badge d'un message ; aucun si la fonction est coupée, le compte exclu, ou le message déjà répondu (répondu = traité) */
export function useTriageBadge(m: Keyed | undefined): TriageBadge | undefined {
  const badge = useTriage((s) => (m ? s.badges[spamKey(m)] : undefined))
  const on = useApp((s) => !!m && !!s.settings?.ai.triage.enabled && !s.settings.ai.triage.excludedAccounts.includes(m.accountId))
  return m && badge && on && !m.answered ? badge : undefined
}

/** Clés des messages qui portent un badge visible (pour « Marquer comme traité » sur une sélection) */
export function triageKeysOf(messages: Keyed[]): string[] {
  const { badges } = useTriage.getState()
  return messages.filter((m) => !m.answered && badges[spamKey(m)]).map((m) => spamKey(m))
}

export const triageLabel = (b: TriageBadge): string => t[b.category]
export const triageTitle = (b: TriageBadge): string | undefined => (b.summary ? t.aiSummary(b.summary) : undefined)

// Pas dans les fenêtres message : elles ne s'abonnent qu'à mail:patched, settings:changed et accounts:changed
if (!isMessageWindow) {
  onEvent('triage:changed', (badges) => useTriage.getState().set(badges))
  void useTriage.getState().load()
}
