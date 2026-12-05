import { create } from 'zustand'
import type { ReplyTrackAction, ReplyTrackItem, ReplyTrackKind, ReplyTrackState } from '@shared/types'
import { REPLY_VIEW, isReplyView } from '@shared/replyTracking'
import { invoke, onEvent } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { isMessageWindow } from '@/core/window'

export { REPLY_VIEW, isReplyView }

/**
 * Suivi des réponses côté interface : état calculé par le processus principal (services/mail/tracking.ts),
 * reçu par `tracking:changed`. Les vues « À répondre » / « En attente de réponse » sont des dossiers fictifs
 * (`REPLY_VIEW`) dont les messages gardent leur vrai dossier : lecteur, actions et glisser-déposer fonctionnent tels quels.
 */
interface TrackingStore {
  state: ReplyTrackState
  loaded: boolean
  set: (state: ReplyTrackState) => void
  /** Relit l'état du processus principal (à chaque montage du module : un balayage a pu finir entre-temps) */
  load: () => Promise<void>
  refresh: (accountId?: string, mode?: 'auto' | 'force' | 'local') => Promise<void>
  /** Vrai si l'action a été enregistrée (l'erreur est déjà affichée) */
  act: (item: ReplyTrackItem, action: ReplyTrackAction) => Promise<boolean>
}

export const useTracking = create<TrackingStore>((set) => ({
  state: { scanning: false, accounts: {} },
  loaded: false,
  set: (state) => set({ state, loaded: true }),
  load: async () => {
    try {
      set({ state: await invoke('tracking:state'), loaded: true })
    } catch {
      /* état indisponible : les vues restent vides */
    }
  },
  refresh: async (accountId, mode) => {
    try {
      set({ state: await invoke('tracking:refresh', accountId, mode), loaded: true })
    } catch (e) {
      toast.error(e)
    }
  },
  act: async (item, action) => {
    try {
      set({ state: await invoke('tracking:action', item.message.accountId, item.key, action), loaded: true })
      return true
    } catch (e) {
      toast.error(e)
      return false
    }
  }
}))

// Mises à jour poussées par le processus principal, reçues même quand le module Mail est démonté
// (pas dans les fenêtres message : elles ne s'abonnent qu'à mail:patched, settings:changed et accounts:changed)
if (!isMessageWindow) onEvent('tracking:changed', (state) => useTracking.getState().set(state))

export function trackingEnabledFor(accountId: string | undefined): boolean {
  const s = useApp.getState().settings?.mail.replyTracking
  return !!accountId && !!s?.enabled && !s.excludedAccounts.includes(accountId)
}

export const viewKind = (folder: string): ReplyTrackKind => (folder === REPLY_VIEW.awaiting ? 'awaiting' : 'toReply')

/** Éléments d'une vue pour un compte */
export function viewItems(state: ReplyTrackState, accountId: string | undefined, folder: string): ReplyTrackItem[] {
  if (!accountId || !isReplyView(folder)) return []
  const acc = state.accounts[accountId]
  if (!acc) return []
  return viewKind(folder) === 'awaiting' ? acc.awaiting : acc.toReply
}
