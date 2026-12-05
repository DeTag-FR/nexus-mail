import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  addDays,
  addMonths,
  addWeeks,
  endOfWeek,
  format,
  isSameDay,
  setHours,
  startOfDay,
  startOfHour,
  startOfWeek,
  addHours
} from 'date-fns'
import { CalendarDays } from 'lucide-react'
import type { CalendarEvent, CalendarViewMode } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useHotkey } from '@/core/hooks'
import { locale } from '@/core/format'
import { toast, useAccounts, useApp, useSettings } from '@/core/store'
import { Button, EmptyState, Modal, Spinner, confirmDialog, Resizer } from '@/ui'
import './calendar.css'
import { Toolbar } from './Toolbar'
import { MiniMonth, monthGridStart } from './MiniMonth'
import { TimeGrid } from './TimeGrid'
import { MonthView } from './MonthView'
import { AgendaView, AGENDA_DAYS } from './AgendaView'
import { EventEditor, type EditorInit } from './EventEditor'
import { DeleteSeriesDialog, EventPopover } from './EventPopover'
import { DAY_FMT, eventDays } from './layout'
import { useCalendarData } from './useEvents'
import { common } from '@/core/i18n'
import { t } from './i18n'

/** Dernière navigation déjà traitée (évite de rejouer une action au remontage du module) */
let handledSeq = -1

function titleFor(view: CalendarViewMode, date: Date, weekStartsOn: 0 | 1): string {
  switch (view) {
    case 'day':
      return format(date, t.fullDay, { locale })
    case 'month':
      return format(date, 'LLLL yyyy', { locale })
    case 'agenda':
      return t.agendaTitle(AGENDA_DAYS)
    case 'week': {
      const s = startOfWeek(date, { weekStartsOn })
      const e = endOfWeek(date, { weekStartsOn })
      if (s.getFullYear() !== e.getFullYear()) return `${format(s, t.dayMonthYear, { locale })} – ${format(e, t.dayMonthYear, { locale })}`
      if (s.getMonth() !== e.getMonth()) return `${format(s, t.dayMonthShort, { locale })} – ${format(e, t.dayMonthYear, { locale })}`
      return `${format(s, t.dayOnly, { locale })} – ${format(e, t.dayMonthYear, { locale })}`
    }
  }
}

export default function CalendarModule() {
  const settings = useSettings()
  const cal = settings.calendar
  const accounts = useAccounts()
  const nav = useApp((s) => s.nav)
  const navigate = useApp((s) => s.navigate)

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

  if (calendars && calendars.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={t.noCalendar}
        action={
          <Button variant="primary" onClick={() => navigate('settings', { section: 'accounts' })}>
            {t.addAccount}
          </Button>
        }
      >
        {t.noCalendarHint}
      </EmptyState>
    )
  }
  if (!calendars) {
    return (
      <div className="empty">
        <Spinner size={22} />
      </div>
    )
  }

  const eventProps = {
    onEventClick: (event: CalendarEvent, rect: DOMRect) => setPopover({ event, rect }),
    onEventOpen: openEditor
  }

  return (
    <div className="pane-layout cal">
      <aside className="pane-side">
        <div className="pane-header drag" />
        <div className="pane-scroll">
          <MiniMonth
            date={date}
            view={view}
            weekStartsOn={week}
            eventDays={markedDays}
            onSelect={(d) => setDate(d)}
            onMonthChange={setMiniMonth}
          />
          {groups.map((g) => (
            <div key={g.accountId} className="side-section">
              <div className="side-title">{g.name}</div>
              {g.list.map((c) => (
                <label key={c.id} className="side-item cal-cal-item" title={c.name}>
                  <input type="checkbox" className="checkbox cal-check" style={{ accentColor: c.color }} checked={!hidden.has(c.id)} onChange={() => toggleCalendar(c.id)} />
                  <span className="truncate">{c.name}</span>
                </label>
              ))}
            </div>
          ))}
        </div>
      </aside>
      <Resizer cssVar="--pane-side-w" storageKey="calendar.side" min={190} max={420} />

      <div className="cal-main">
        <Toolbar
          title={titleFor(view, date, week)}
          view={view}
          loading={loading}
          onToday={goToday}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          onView={setView}
          onRefresh={() => void reload(true)}
          onNew={() => openNew()}
        />
        <div className="cal-content">
          {(view === 'week' || view === 'day') && (
            <TimeGrid
              key={view}
              days={view === 'week' ? weekDays : dayList}
              events={visible}
              colorOf={colorOf}
              dayStartHour={cal.dayStartHour}
              dayEndHour={cal.dayEndHour}
              onCreate={(s, e, allDay) => openNew(s, e, allDay)}
              canEdit={canEdit}
              onEventMove={moveEvent}
              onDayClick={(d) => goDay(d)}
              {...eventProps}
            />
          )}
          {view === 'month' && (
            <MonthView
              date={date}
              weekStartsOn={week}
              events={visible}
              colorOf={colorOf}
              onDayOpen={(d) => goDay(d)}
              canEdit={canEdit}
              onEventMove={moveEvent}
              onCreateAllDay={(d) => openNew(d, addDays(d, 1), true)}
              {...eventProps}
            />
          )}
          {view === 'agenda' && <AgendaView date={date} events={visible} colorOf={colorOf} {...eventProps} />}
        </div>
      </div>

      {popover && (
        <EventPopover
          event={popover.event}
          anchor={popover.rect}
          calendar={calendars.find((c) => c.id === popover.event.calendarId)}
          color={colorOf(popover.event)}
          onClose={() => setPopover(null)}
          onEdit={() => openEditor(popover.event)}
          onDelete={() => void askDelete(popover.event)}
        />
      )}
      {pendingMove && (
        <Modal
          title={pendingMove.ev.isException ? t.moveException : t.moveSeries}
          width={440}
          onClose={() => setPendingMove(null)}
          footer={
            <>
              <Button onClick={() => setPendingMove(null)}>{common.cancel}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  const m = pendingMove
                  setPendingMove(null)
                  void applyMove(m.ev, m.start, m.end)
                }}
              >
                {pendingMove.ev.isException ? t.moveThisOccurrence : t.wholeSeries}
              </Button>
            </>
          }
        >
          <p style={{ margin: 0 }} className="muted">
            {pendingMove.ev.isException
              ? t.moveExceptionHint(pendingMove.ev.summary || t.untitled)
              : t.moveSeriesHint(pendingMove.ev.summary || t.untitled)}
          </p>
        </Modal>
      )}
      {deleting && (
        <DeleteSeriesDialog
          event={deleting}
          onClose={() => setDeleting(null)}
          onChoose={(scope) => {
            const ev = deleting
            setDeleting(null)
            void doDelete(ev, scope === 'occurrence' ? ev.recurrenceId : undefined)
          }}
        />
      )}
      {editor && (
        <EventEditor
          init={editor}
          calendars={calendars}
          defaultCalendarId={cal.defaultCalendarId}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null)
            void reload()
          }}
        />
      )}
    </div>
  )
}
