import { useState } from 'react'
import type { IkAutoReply, IkSnippet } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useAsync } from '@/core/hooks'
import { toast } from '@/core/store'
import { t } from './i18n'

export interface AccountTools {
  info: ReturnType<typeof useAsync<Awaited<ReturnType<typeof loadInfo>>>>
  replies: ReturnType<typeof useAsync<Awaited<ReturnType<typeof loadReplies>>>>
  snippets: ReturnType<typeof useAsync<Awaited<ReturnType<typeof loadSnippets>>>>
  signatures: ReturnType<typeof useAsync<Awaited<ReturnType<typeof loadSignatures>>>>
  editReply: IkAutoReply | 'new' | null
  setEditReply: (v: IkAutoReply | 'new' | null) => void
  editSnippet: IkSnippet | 'new' | null
  setEditSnippet: (v: IkSnippet | 'new' | null) => void
  setAutoReplyActive: (reply: IkAutoReply, active: boolean) => Promise<void>
  deleteSnippet: (snippet: IkSnippet) => Promise<void>
  updateSenders: (patch: { authorized?: string[]; blocked?: string[] }) => Promise<void>
  emptyFolder: (which: 'spam' | 'trash') => Promise<void>
}

const loadInfo = (id: string) => invoke('infomaniak:mailboxInfo', id)
const loadReplies = (id: string) => invoke('infomaniak:autoReplies', id)
const loadSnippets = (id: string) => invoke('infomaniak:snippets', id)
const loadSignatures = (id: string) => invoke('infomaniak:signatures', id)

/** Chargements et actions des outils d'une boîte Infomaniak (réponses automatiques, modèles, signatures, expéditeurs, nettoyage). */
export function useAccountTools(accountId: string): AccountTools {
  const info = useAsync(() => loadInfo(accountId), [accountId])
  const replies = useAsync(() => loadReplies(accountId), [accountId])
  const snippets = useAsync(() => loadSnippets(accountId), [accountId])
  const signatures = useAsync(() => loadSignatures(accountId), [accountId])
  const [editReply, setEditReply] = useState<IkAutoReply | 'new' | null>(null)
  const [editSnippet, setEditSnippet] = useState<IkSnippet | 'new' | null>(null)

  const setAutoReplyActive = async (r: IkAutoReply, v: boolean): Promise<void> => {
    try {
      await invoke('infomaniak:setAutoReplyActive', accountId, r.id, v)
      await replies.reload()
      toast.success(v ? t.autoReplyOn : t.autoReplyOff)
    } catch (e) {
      toast.error(e)
    }
  }

  const deleteSnippet = async (s: IkSnippet): Promise<void> => {
    try {
      await invoke('infomaniak:deleteSnippet', accountId, s.id)
      await snippets.reload()
    } catch (e) {
      toast.error(e)
    }
  }

  // Les erreurs remontent au SendersEditor, qui les affiche
  const updateSenders = async (patch: { authorized?: string[]; blocked?: string[] }): Promise<void> => {
    await invoke('infomaniak:updateSenders', accountId, patch)
    await info.reload()
  }

  const emptyFolder = async (w: 'spam' | 'trash'): Promise<void> => {
    try {
      await invoke('infomaniak:emptyFolder', accountId, w)
      toast.success(t.done)
    } catch (e) {
      toast.error(e)
    }
  }

  return { info, replies, snippets, signatures, editReply, setEditReply, editSnippet, setEditSnippet, setAutoReplyActive, deleteSnippet, updateSenders, emptyFolder }
}
