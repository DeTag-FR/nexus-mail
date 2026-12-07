import { create } from 'zustand'
import type { AiAgentProposal, AiAgentStep, AiChatContext, AiChatMessage } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'
import { t } from './i18n'

/**
 * Conversation de l'assistant : gardée sur cet ordinateur uniquement (localStorage), jamais envoyée ailleurs
 * qu'au fournisseur d'IA choisi, et seulement quand l'utilisateur pose une question.
 */
const KEY = 'nexus.assistant'
/** Recherche dans mes données (assistant à outils) : choix gardé sur cet ordinateur, désactivé par défaut */
const TOOLS_KEY = 'nexus.assistant.tools'

export interface AssistantMessage extends AiChatMessage {
  at: number
  /** Réponse en échec : le message d'erreur est affiché à la place */
  error?: boolean
  /** Recherches faites par l'assistant pour répondre (assistant à outils) */
  steps?: AiAgentStep[]
  /** Actions proposées par l'assistant : rien n'est fait tant que l'utilisateur ne confirme pas */
  proposals?: AssistantProposal[]
}

export interface AssistantProposal extends AiAgentProposal {
  /** Absent = en attente de confirmation */
  status?: 'done' | 'ignored' | 'failed'
}

interface AssistantState {
  messages: AssistantMessage[]
  context?: AiChatContext
  busy: boolean
  /** Laisse l'assistant chercher lui-même dans les mails, fichiers, discussions, agenda et tâches (Ollama) */
  tools: boolean
  setTools: (on: boolean) => void
  /** Confirme une proposition (exécutée une seule fois côté processus principal) ou l'ignore */
  applyProposal: (messageAt: number, proposalId: string) => Promise<void>
  ignoreProposal: (messageAt: number, proposalId: string) => void
  send: (text: string) => Promise<void>
  /** Relance la dernière question (après une erreur) */
  retry: () => Promise<void>
  reset: () => void
  removeContext: () => void
  /** Nouvelle conversation sur une discussion jointe, avec une première question (ex. le résumé) */
  startWithContext: (context: AiChatContext, question: string) => Promise<void>
}

function load(): Pick<AssistantState, 'messages' | 'context'> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AssistantState>
    return { messages: Array.isArray(v.messages) ? v.messages : [], context: v.context }
  } catch {
    return { messages: [] }
  }
}

function loadTools(): boolean {
  try {
    return localStorage.getItem(TOOLS_KEY) === '1'
  } catch {
    return false
  }
}

function save(s: Pick<AssistantState, 'messages' | 'context'>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ messages: s.messages.slice(-60), context: s.context }))
  } catch {
    /* stockage plein : la conversation reste en mémoire */
  }
}

/** Question de départ quand on joint une discussion */
export const SUMMARY_QUESTION = t.summaryQuestion

let seq = 0

export const useAssistant = create<AssistantState>((set, get) => {
  const ask = async (): Promise<void> => {
    const id = ++seq
    set({ busy: true })
    try {
      const history = get().messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content }))
      // Assistant à outils : seulement sans discussion jointe (qui est déjà son propre contexte)
      const useTools = get().tools && !get().context
      const answer = useTools ? await invoke('ai:agent', { messages: history }) : { text: await invoke('ai:chat', { messages: history, context: get().context }), steps: undefined, proposals: undefined }
      if (id !== seq) return // conversation remise à zéro entre-temps
      set({ messages: [...get().messages, { role: 'assistant', content: answer.text, at: Date.now(), ...(answer.steps?.length ? { steps: answer.steps } : {}), ...(answer.proposals?.length ? { proposals: answer.proposals } : {}) }] })
    } catch (e) {
      if (id !== seq) return
      const msg = e instanceof Error ? e.message : String(e)
      set({ messages: [...get().messages, { role: 'assistant', content: msg, at: Date.now(), error: true }] })
    } finally {
      if (id === seq) {
        set({ busy: false })
        save(get())
      }
    }
  }

  return {
    ...load(),
    busy: false,
    tools: loadTools(),
    setTools: (on) => {
      try {
        localStorage.setItem(TOOLS_KEY, on ? '1' : '0')
      } catch {
        /* préférence non gardée */
      }
      set({ tools: on })
    },
    applyProposal: async (messageAt, proposalId) => {
      const mark = (status: AssistantProposal['status']): void => {
        set({ messages: get().messages.map((m) => (m.at === messageAt ? { ...m, proposals: m.proposals?.map((p) => (p.id === proposalId ? { ...p, status } : p)) } : m)) })
        save(get())
      }
      try {
        await invoke('ai:agentApply', proposalId)
        mark('done')
      } catch (e) {
        mark('failed')
        toast.error(e)
      }
    },
    ignoreProposal: (messageAt, proposalId) => {
      set({ messages: get().messages.map((m) => (m.at === messageAt ? { ...m, proposals: m.proposals?.map((p) => (p.id === proposalId ? { ...p, status: 'ignored' as const } : p)) } : m)) })
      save(get())
    },
    send: async (text) => {
      const content = text.trim()
      if (!content || get().busy) return
      set({ messages: [...get().messages, { role: 'user', content, at: Date.now() }] })
      save(get())
      await ask()
    },
    retry: async () => {
      if (get().busy) return
      const msgs = get().messages
      if (!msgs.length || !msgs[msgs.length - 1].error) return
      set({ messages: msgs.slice(0, -1) })
      await ask()
    },
    reset: () => {
      seq++
      set({ messages: [], context: undefined, busy: false })
      save(get())
    },
    removeContext: () => {
      set({ context: undefined })
      save(get())
    },
    startWithContext: async (context, question) => {
      seq++
      set({ messages: [{ role: 'user', content: question, at: Date.now() }], context, busy: false })
      save(get())
      await ask()
    }
  }
})
