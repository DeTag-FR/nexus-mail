import { useEffect, useState } from 'react'
import type { UpdateStatus } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { toast } from '@/core/store'

export interface UpdateStatusState {
  /** État des mises à jour (indéfini tant que le premier état n'est pas reçu) */
  u?: UpdateStatus
  install: () => void
  check: () => void
  /** Ouvre un lien dans le navigateur du système */
  openExternal: (url: string) => void
}

/** État des mises à jour : lu au montage, puis poussé par l'événement `app:update`. */
export function useUpdateStatus(): UpdateStatusState {
  const [u, setU] = useState<UpdateStatus>()
  useEffect(() => {
    void invoke('app:updateStatus').then(setU)
  }, [])
  useIpcEvent('app:update', setU)
  const install = (): void => void invoke('app:installUpdate')
  const check = (): void => void invoke('app:checkUpdates').then(setU).catch((e) => toast.error(e))
  const openExternal = (url: string): void => void invoke('app:openExternal', url).catch((e) => toast.error(e))
  return { u, install, check, openExternal }
}
