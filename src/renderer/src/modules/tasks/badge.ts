import { useCallback, useEffect, useState } from 'react'
import { invoke } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { useAccounts } from '@/core/store'
import { isDueByToday } from './utils'

/** Nombre de tâches à échéance aujourd'hui ou en retard (rafraîchi toutes les 5 minutes et à chaque modification) */
export function useTasksBadge(): number | undefined {
  const accounts = useAccounts()
  const [count, setCount] = useState<number>()
  const hasDav = accounts.some((a) => a.dav?.caldavUrl)

  const refresh = useCallback(() => {
    if (!hasDav) return setCount(undefined)
    invoke('tasks:list')
      .then((tasks) => setCount(tasks.filter((t) => !t.completed && isDueByToday(t)).length || undefined))
      .catch(() => undefined)
  }, [hasDav])

  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 5 * 60_000)
    return () => clearInterval(timer)
  }, [refresh])
  useIpcEvent('tasks:changed', refresh)
  return count
}
