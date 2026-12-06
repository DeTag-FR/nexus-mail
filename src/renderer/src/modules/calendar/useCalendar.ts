import { useCallback, useEffect, useMemo, useState } from 'react'
import { addDays, addMonths, addWeeks, format, isSameDay, setHours, startOfDay, startOfHour, startOfWeek, addHours } from 'date-fns'
import type { CalendarEvent, CalendarInfo, CalendarViewMode } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useHotkey } from '@/core/hooks'
import { toast, useAccounts, useApp, useSettings } from '@/core/store'
import { confirmDialog } from '@/ui'
import { monthGridStart } from './MiniMonth'
import { AGENDA_DAYS } from './AgendaView'
import type { EditorInit } from './EventEditor'
import { DAY_FMT, eventDays } from './layout'
import { useCalendarData } from './useEvents'
import { common } from '@/core/i18n'
import { t } from './i18n'

/** Dernière navigation déjà traitée (évite de rejouer une action au remontage du module) */
let handledSeq = -1

/** État et actions du module Calendrier (la vue garde le JSX, le glisser et les popovers) */
export function useCalendar() {
  const settings = useSettings()
  const cal = settings.calendar
  const accounts = useAccounts()
  const nav = useApp((s) => s.nav)

  const [view, setView] = useState<CalendarViewMode>(cal.defaultView)
  const [date, setDate] = useState(() => new Date())
  const [miniMonth, setMiniMonth] = useState(() => new Date())
  const [editor, setEditor] = useState<EditorInit | null>(null)
  const [popover, setPopover] = useState<{ event: CalendarEvent; rect: DOMRect } | null>(null)
  const [deleting, setDeleting] = useState<CalendarEvent | null>(null)

  const week = cal.weekStartsOn
  const weekDays = useMemo(() => {
    const s = startOfWeek(date, { weekStartsOn: week })
    return Array.from({ length: 7 }, (_, i) => addDays(s, i))
  }, [date, week])
  const dayList = useMemo(() => [startOfDay(date)], [date])

  // Plage chargée : plage de la vue ∪ grille du mini-calendrier, élargie d'un jour
  const [from, to] = useMemo(() => {
    let a: Date
    let b: Date
    if (view === 'day') [a, b] = [startOfDay(date), addDays(startOfDay(date), 1)]
    else if (view === 'week') [a, b] = [weekDays[0], addDays(weekDays[6], 1)]
    else if (view === 'month') [a, b] = [monthGridStart(date, week), addDays(monthGridStart(date, week), 42)]
    else [a, b] = [startOfDay(date), addDays(startOfDay(date), AGENDA_DAYS)]
    const ms = monthGridStart(miniMonth, week)
    const me = addDays(ms, 42)
    return [addDays(a < ms ? a : ms, -1), addDays(b > me ? b : me, 1)]
  }, [view, date, weekDays, miniMonth, week])

  const { calendars, events, setEvents, loading, reload } = useCalendarData(from, to)

  const hidden = useMemo(() => new Set(cal.hiddenCalendars), [cal.hiddenCalendars])
  const colors = useMemo(() => new Map((calendars ?? []).map((c) => [c.id, c.color])), [calendars])
  // Couleur d'un événement : celle de sa première catégorie définie dans les réglages, sinon celle du calendrier
  const categoryColors = useMemo(() => new Map(cal.categories.map((c) => [c.name.toLowerCase(), c.color])), [cal.categories])
  const colorOf = useCallback(
    (ev: CalendarEvent): string => {
      for (const c of ev.categories) {
        const color = categoryColors.get(c.toLowerCase())
        if (color) return color
      }
      return colors.get(ev.calendarId) ?? 'var(--accent)'
    },
    [colors, categoryColors]
  )
  const visible = useMemo(() => events.filter((e) => !hidden.has(e.calendarId)), [events, hidden])
  const markedDays = useMemo(() => {
    const set = new Set<string>()
    for (const e of visible) for (const d of eventDays(e)) set.add(format(d, DAY_FMT))
    return set
  }, [visible])

  const groups = useMemo(() => {
    const map = new Map<string, NonNullable<typeof calendars>>()
    for (const c of calendars ?? []) map.set(c.accountId, [...(map.get(c.accountId) ?? []), c])
    return [...map.entries()].map(([accountId, list]) => ({
      accountId,
      name: accounts.find((a) => a.id === accountId)?.name ?? t.account,
      list
    }))
  }, [calendars, accounts])

  // ───────── Actions ─────────
  const defaultStart = useCallback((): Date => {
    const base = isSameDay(date, new Date()) ? addHours(startOfHour(new Date()), 1) : setHours(startOfDay(date), 9)
    return base
  }, [date])

  const openNew = useCallback(
    (start?: Date, end?: Date, allDay = false) => {
      setPopover(null)
      const s = start ?? defaultStart()
      setEditor({ start: s, end: end ?? addHours(s, 1), allDay })
    },
    [defaultStart]
  )

  const step = (dir: 1 | -1): void => {
    setDate((d) => (view === 'day' ? addDays(d, dir) : view === 'month' ? addMonths(d, dir) : addWeeks(d, dir)))
  }
  const goToday = useCallback(() => setDate(new Date()), [])
  const goDay = (d: Date, v: CalendarViewMode = 'day'): void => {
    setDate(d)
    setView(v)
  }

  useEffect(() => {
    if (nav.module !== 'calendar' || nav.seq === handledSeq) return
    handledSeq = nav.seq
    const action = nav.params?.action
    if (action === 'new') openNew()
    else if (action === 'today') goToday()
    // Aller à une date (ex. « Voir dans le calendrier » d'une invitation) : ISO, ou YYYY-MM-DD lu en heure locale
    else if (typeof nav.params?.date === 'string') {
      const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(nav.params.date) ? `${nav.params.date}T00:00:00` : nav.params.date)
      if (!Number.isNaN(d.getTime())) setDate(d)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.seq])

  const toggleCalendar = (id: string): void => {
    const next = hidden.has(id) ? cal.hiddenCalendars.filter((x) => x !== id) : [...cal.hiddenCalendars, id]
    void useApp.getState().updateSettings({ calendar: { hiddenCalendars: next } }).catch(toast.error)
  }

  const doDelete = async (ev: CalendarEvent, onlyOccurrence?: string): Promise<void> => {
    try {
      await invoke('calendar:deleteEvent', { calendarId: ev.calendarId, url: ev.url, etag: ev.etag, onlyOccurrence })
      void reload()
    } catch (e) {
      toast.error(e)
    }
  }

  const askDelete = async (ev: CalendarEvent): Promise<void> => {
    setPopover(null)
    if (ev.isRecurring) return setDeleting(ev)
    if (await confirmDialog({ title: t.deleteTitle, message: t.deleteMessage(ev.summary || t.untitled), confirmLabel: common.delete, danger: true }))
      await doDelete(ev)
  }

  // ───────── Déplacement / redimensionnement par glisser-déposer ─────────
  const [pendingMove, setPendingMove] = useState<{ ev: CalendarEvent; start: string; end: string } | null>(null)

  const canEdit = useCallback((ev: CalendarEvent) => !calendars?.find((c) => c.id === ev.calendarId)?.readOnly, [calendars])

  const applyMove = async (ev: CalendarEvent, start: string, end: string): Promise<void> => {
    const before = events
    setEvents((list) => list.map((e) => (e.id === ev.id ? { ...e, start, end } : e)))
    try {
      await invoke('calendar:saveEvent', {
        calendarId: ev.calendarId,
        url: ev.url,
        etag: ev.etag,
        uid: ev.uid,
        summary: ev.summary,
        description: ev.description,
        location: ev.location,
        start,
        end,
        allDay: ev.allDay,
        rrule: ev.rrule?.replace(/^RRULE:/i, '') || undefined,
        alarms: ev.alarms,
        attendees: ev.attendees,
        recurrenceId: ev.recurrenceId
      })
    } catch (e) {
      setEvents(before)
      toast.error(e)
    } finally {
      void reload()
    }
  }

  const moveEvent = (ev: CalendarEvent, s: Date, e: Date): void => {
    const start = ev.allDay ? format(s, DAY_FMT) : s.toISOString()
    const end = ev.allDay ? format(e, DAY_FMT) : e.toISOString()
    if (ev.isRecurring || ev.recurrenceId) setPendingMove({ ev, start, end })
    else void applyMove(ev, start, end)
  }

  const openEditor = (ev: CalendarEvent): void => {
    setPopover(null)
    setEditor({ event: ev })
  }

  // ───────── Raccourcis ─────────
  const keys = !editor && !deleting
  useHotkey('t', goToday, { enabled: keys })
  useHotkey('j', () => step(1), { enabled: keys })
  useHotkey('k', () => step(-1), { enabled: keys })
  useHotkey('arrowright', () => step(1), { enabled: keys })
  useHotkey('arrowleft', () => step(-1), { enabled: keys })
  useHotkey('d', () => setView('day'), { enabled: keys })
  useHotkey('w', () => setView('week'), { enabled: keys })
  useHotkey('m', () => setView('month'), { enabled: keys })
  useHotkey('a', () => setView('agenda'), { enabled: keys })
  useHotkey('n', () => openNew(), { enabled: keys })

  return {
    cal,
    view,
    setView,
    date,
    setDate,
    setMiniMonth,
    editor,
    setEditor,
    popover,
    setPopover,
    deleting,
    setDeleting,
    pendingMove,
    setPendingMove,
    week,
    weekDays,
    dayList,
    calendars,
    loading,
    reload,
    hidden,
    colorOf,
    visible,
    markedDays,
    groups,
    openNew,
    step,
    goToday,
    goDay,
    toggleCalendar,
    doDelete,
    askDelete,
    canEdit,
    applyMove,
    moveEvent,
    openEditor
  }
}
