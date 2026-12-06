import { create } from 'zustand'
import type { MessageSummary, SpamBadge, SpamCheckResult, SpamMoved } from '@shared/types'
import { spamKey } from '@shared/spam'
import { invoke, onEvent } from '@/core/ipc'
import { toast, useApp, useToasts } from '@/core/store'
import { isMessageWindow } from '@/core/window'
import { findSpecial, mkey, useMail } from './store'
import { t } from './i18n-spam'

/**
 * Repérage des spams côté interface : verdicts calculés par le processus principal (services/mail/spam.ts), reçus par
 * `spam:changed`. Une raison est un texte : elle n'est jamais injectée comme HTML.
 */
interface SpamStore {
  badges: Record<string, SpamBadge>
  /** Avis demandés par l'utilisateur (« Est-ce un spam ? »), par `compte|dossier|uid` ; montrés jusqu'à fermeture */
  checks: Record<string, SpamCheckResult>
  /** Messages en cours d'examen */
  checking: Record<string, true>
  check: (m: SpamRef) => Promise<void>
  clearCheck: (messageKey: string) => void
  set: (badges: Record<string, SpamBadge>) => void
  load: () => Promise<void>
  /** « Ce n'est pas un spam » : le verdict n'est plus montré */
  dismiss: (key: string) => Promise<boolean>
}

export const useSpam = create<SpamStore>((set) => ({
  badges: {},
  checks: {},
  checking: {},
  check: async (m) => {
    const k = mkey(m)
    if (useSpam.getState().checking[k]) return
    useSpam.setState((s) => ({ checking: { ...s.checking, [k]: true } }))
    try {
      const r = await invoke('spam:check', { accountId: m.accountId, folder: m.folder, uid: m.uid, messageId: m.messageId, subject: m.subject, from: m.from, date: m.date })
      useSpam.setState((s) => ({ checks: { ...s.checks, [k]: r } }))
    } catch (e) {
      toast.error(e)
    } finally {
      useSpam.setState((s) => {
        const { [k]: _done, ...rest } = s.checking
        return { checking: rest }
      })
    }
  },
  clearCheck: (messageKey) =>
    useSpam.setState((s) => {
      const { [messageKey]: _gone, ...rest } = s.checks
      return { checks: rest }
    }),
  set: (badges) => set({ badges }),
  load: async () => {
    try {
      set({ badges: await invoke('spam:state') })
    } catch {
      /* verdicts indisponibles : aucun badge */
    }
  },
  dismiss: async (key) => {
    try {
      set({ badges: await invoke('spam:dismiss', key) })
      return true
    } catch (e) {
      toast.error(e)
      return false
    }
  }
}))

/** Message à examiner : un résumé de la liste (ou le détail, qui en a tous les champs) */
export type SpamRef = Pick<MessageSummary, 'accountId' | 'folder' | 'uid' | 'messageId' | 'subject' | 'from' | 'date'>

type Keyed = Parameters<typeof spamKey>[0] & { folder: string }

/** Badge d'un message, sauf s'il est déjà dans le dossier spam de son compte */
export function useSpamBadge(m: Keyed | undefined): SpamBadge | undefined {
  const badge = useSpam((s) => (m ? s.badges[spamKey(m)] : undefined))
  // Fonction coupée ou compte exclu : plus de badge, même si d'anciens verdicts sont en cache
  const on = useApp((s) => !!m && !!s.settings?.ai.spam.enabled && !s.settings.ai.spam.excludedAccounts.includes(m.accountId))
  const junk = useMail((s) => (m ? findSpecial(s.folders[m.accountId], 'junk')?.path : undefined))
  return m && badge && on && junk !== m.folder ? badge : undefined
}

export const spamLabel = (b: SpamBadge): string => (b.spam === 'spam' ? t.likelySpam : t.suspicious)

// Pas dans les fenêtres message : elles ne s'abonnent qu'à mail:patched, settings:changed et accounts:changed
if (!isMessageWindow) {
  onEvent('spam:changed', (badges) => useSpam.getState().set(badges))
  onEvent('spam:moved', (m) => offerUndo(m))
  void useSpam.getState().load()
}

const norm = (s?: string): string => (s ?? '').trim().replace(/^<|>$/g, '').toLowerCase()

/** Toast « Annuler » après un déplacement automatique : retrouve le message dans le dossier spam et le remet où il était */
function offerUndo(m: SpamMoved): void {
  const undo = async (): Promise<void> => {
    try {
      const page = await invoke('mail:listMessages', { accountId: m.accountId, folder: m.to, offset: 0, limit: 100 })
      const found = page.messages.find((x) => (m.messageId ? norm(x.messageId) === norm(m.messageId) : x.date === m.date && x.subject === m.subject))
      if (!found) throw new Error(t.undoFailed)
      await invoke('mail:move', m.accountId, m.to, [found.uid], m.from)
      // Annuler vaut « ce n'est pas un spam » : le verdict n'est plus montré
      await useSpam.getState().dismiss(m.key)
      toast.success(t.undone)
    } catch (e) {
      toast.error(e)
    }
  }
  useToasts.getState().push({ kind: 'info', message: t.movedToSpam(m.subject.slice(0, 80)), action: { label: t.undo, run: () => void undo() } }, 15_000)
}
