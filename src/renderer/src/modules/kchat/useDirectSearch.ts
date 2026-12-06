import { useEffect, useState } from 'react'
import type { KchatChannel, KchatUser } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'

/** Recherche de personnes (anti-rebond 250 ms) et création du message direct */
export function useDirectSearch(onOpen: (c: KchatChannel) => void) {
  const [term, setTerm] = useState('')
  const [results, setResults] = useState<KchatUser[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  useEffect(() => {
    if (term.trim().length < 2) return setResults([])
    let dead = false
    const timer = setTimeout(() => {
      setBusy(true)
      invoke('kchat:searchUsers', term.trim())
        .then((r) => !dead && (setResults(r), setError(undefined)))
        .catch((e) => !dead && setError(e))
        .finally(() => !dead && setBusy(false))
    }, 250)
    return () => {
      dead = true
      clearTimeout(timer)
    }
  }, [term])
  const pick = async (u: KchatUser): Promise<void> => {
    try {
      onOpen(await invoke('kchat:direct', u.id))
    } catch (e) {
      toast.error(e)
    }
  }
  return { term, setTerm, results, busy, error, pick }
}
