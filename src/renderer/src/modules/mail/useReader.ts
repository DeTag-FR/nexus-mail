import { useState } from 'react'
import type { MessageDetail } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'
import { useAsync } from '@/core/hooks'
import { messageForAi } from './ai'
import { parseKey, useMail } from './store'
import { t } from './i18n-reader'

/** Ouvre une pièce jointe avec l'application par défaut (erreur → toast) */
export function openAttachment(message: MessageDetail, index: number): void {
  invoke('mail:openAttachment', message.accountId, message.folder, message.uid, index).catch(toast.error)
}

/** Enregistre une pièce jointe (boîte de dialogue du système) ; toast si un fichier a été écrit */
export async function saveAttachment(message: MessageDetail, index: number): Promise<void> {
  try {
    const path = await invoke('mail:saveAttachment', message.accountId, message.folder, message.uid, index)
    if (path) toast.success(t.attachmentSaved)
  } catch (e) {
    toast.error(e)
  }
}

/** Message ouvert dans le lecteur simple : chargement et résumé IA */
export function useReader() {
  const openKey = useMail((s) => s.openKey)
  // Le message ouvert porte son propre compte et son propre dossier (résultats de recherche multi-dossiers)
  const open = openKey !== undefined ? parseKey(openKey) : undefined
  const accountId = open?.accountId
  const folder = open?.folder
  const openUid = open?.uid
  const [aiSummary, setAiSummary] = useState<{ key: string; text?: string; busy: boolean }>()

  const { data: loaded, error, loading } = useAsync(
    () => invoke('mail:getMessage', accountId!, folder!, openUid!),
    [openKey],
    { enabled: !!accountId && openUid !== undefined }
  )
  // N'affiche que le message demandé (pas un message de même UID d'un autre dossier encore en mémoire)
  const message = loaded && loaded.accountId === accountId && loaded.folder === folder && loaded.uid === openUid ? loaded : undefined

  const messageKey = message ? `${message.accountId}|${message.folder}|${message.uid}` : ''
  const summarize = async (): Promise<void> => {
    if (!message) return
    const key = messageKey
    setAiSummary({ key, busy: true })
    try {
      const text = await invoke('ai:run', { task: 'summarize', text: messageForAi(message) })
      setAiSummary((cur) => (cur?.key === key ? { key, text, busy: false } : cur))
    } catch (e) {
      setAiSummary((cur) => (cur?.key === key ? undefined : cur))
      toast.error(e)
    }
  }
  const summary = aiSummary?.key === messageKey ? aiSummary : undefined

  return { openUid, message, error, loading, summary, summarize, closeSummary: () => setAiSummary(undefined) }
}
