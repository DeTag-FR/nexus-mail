import { useCallback, useEffect, useRef, useState } from 'react'
import type { CalendarEvent, CalendarInfo } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { toast } from '@/core/store'

/** Calendriers + événements de la plage [from, to[ ; recharge sur `calendar:changed` */
export function useCalendarData(from: Date, to: Date) {
  const [calendars, setCalendars] = useState<CalendarInfo[]>()
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)
  const fromMs = from.getTime()
  const toMs = to.getTime()

  const load = useCallback(
    async (refreshCalendars = false) => {
      const id = ++seq.current
      setLoading(true)
      try {
        const [cals, evs] = await Promise.all([
          invoke('calendar:listCalendars', refreshCalendars || undefined),
          invoke('calendar:listEvents', { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() })
        ])
        if (id !== seq.current) return
        setCalendars(cals)
        setEvents(evs)
      } catch (e) {
        if (id === seq.current) {
          setCalendars((c) => c ?? [])
          toast.error(e)
        }
      } finally {
        if (id === seq.current) setLoading(false)
      }
    },
    [fromMs, toMs]
  )

  useEffect(() => {
    void load()
  }, [load])

  useIpcEvent('calendar:changed', () => void load())

  return { calendars, events, setEvents, loading, reload: load }
}
