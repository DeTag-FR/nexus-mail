import { addDays, endOfWeek, format, startOfWeek } from 'date-fns'
import { CalendarDays } from 'lucide-react'
import type { CalendarEvent, CalendarViewMode } from '@shared/types'
import { locale } from '@/core/format'
import { useApp } from '@/core/store'
import { Button, EmptyState, Modal, Spinner, Resizer } from '@/ui'
import './calendar.css'
import { Toolbar } from './Toolbar'
import { MiniMonth } from './MiniMonth'
import { TimeGrid } from './TimeGrid'
import { MonthView } from './MonthView'
import { AgendaView, AGENDA_DAYS } from './AgendaView'
import { EventEditor } from './EventEditor'
import { DeleteSeriesDialog, EventPopover } from './EventPopover'
import { useCalendar } from './useCalendar'
import { common } from '@/core/i18n'
import { t } from './i18n'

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
  const navigate = useApp((s) => s.navigate)
  const {
    cal,
    view,
    setView,
    date,
    setDate,
    setMiniMonth,
    editor,
    popover,
    setPopover,
    deleting,
    setDeleting,
    pendingMove,
    setPendingMove,
    setEditor,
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
  } = useCalendar()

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
