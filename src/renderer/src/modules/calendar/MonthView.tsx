import { useMemo, useState } from 'react'
import { addDays, differenceInCalendarDays, format, parseISO, isSameMonth, isToday, startOfDay } from 'date-fns'
import type { CalendarEvent } from '@shared/types'
import { locale } from '@/core/format'
import { eventStyle, type EventHandlers, type MoveHandlers } from './TimeGrid'
import { trackDrag, wasDragging } from './drag'
import { DAY_FMT, eventBounds, overlapsDay, shortTime, sortEvents } from './layout'
import { monthGridStart } from './MiniMonth'
import { t } from './i18n'

const MAX = 3

export function MonthView({
  date,
  weekStartsOn,
  events,
  colorOf,
  onEventClick,
  onEventOpen,
  onDayOpen,
  onCreateAllDay,
  canEdit,
  onEventMove
}: EventHandlers & MoveHandlers & {
  date: Date
  weekStartsOn: 0 | 1
  events: CalendarEvent[]
  colorOf: (ev: CalendarEvent) => string
  onDayOpen: (d: Date) => void
  onCreateAllDay: (d: Date) => void
}) {
  const days = useMemo(() => {
    const start = monthGridStart(date, weekStartsOn)
    return Array.from({ length: 42 }, (_, i) => addDays(start, i))
  }, [date, weekStartsOn])

  const [drag, setDrag] = useState<{ id: string; x: number; y: number; target: string | null; label: string } | null>(null)

  const startDrag = (e: React.PointerEvent, ev: CalendarEvent, from: Date): void => {
    if (e.button !== 0 || !onEventMove || (canEdit && !canEdit(ev))) return
    const label = ev.summary || t.untitled
    const cellAt = (pe: PointerEvent): string | null =>
      document.elementFromPoint(pe.clientX, pe.clientY)?.closest<HTMLElement>('.cal-month-cell')?.dataset.day ?? null
    trackDrag(e, {
      onMove: (pe) => setDrag({ id: ev.id, x: pe.clientX, y: pe.clientY, target: cellAt(pe), label }),
      onCancel: () => setDrag(null),
      onEnd: (pe) => {
        setDrag(null)
        const key = cellAt(pe)
        if (!key) return
        const delta = differenceInCalendarDays(parseISO(key), from)
        if (!delta) return
        const { start, end } = eventBounds(ev)
        onEventMove(ev, addDays(start, delta), addDays(end, delta))
      }
    })
  }

  const byDay = useMemo(() => {
    const sorted = [...events].sort(sortEvents)
    return days.map((d) => sorted.filter((e) => overlapsDay(e, d)))
  }, [events, days])

  return (
    <div className="cal-month">
      <div className="cal-month-dow">
        {days.slice(0, 7).map((d) => (
          <span key={d.toISOString()}>{format(d, 'EEE', { locale })}</span>
        ))}
      </div>
      <div className="cal-month-grid">
        {days.map((d, i) => {
          const list = byDay[i]
          const shown = list.length > MAX ? list.slice(0, MAX - 1) : list
          const extra = list.length - shown.length
          return (
            <div
              key={d.toISOString()}
              className={`cal-month-cell ${isSameMonth(d, date) ? '' : 'out'} ${isToday(d) ? 'today' : ''} ${drag?.target === format(d, DAY_FMT) ? 'cal-drop' : ''}`}
              data-day={format(d, DAY_FMT)}
              onDoubleClick={(e) => {
                if (!(e.target as HTMLElement).closest('.cal-event')) onCreateAllDay(startOfDay(d))
              }}
            >
              <button className="cal-month-num" onClick={() => onDayOpen(d)}>
                {format(d, d.getDate() === 1 ? t.dayMonthShort : 'd', { locale })}
              </button>
              {shown.map((ev) => (
                <button
                  key={ev.id}
                  className={`cal-event cal-event-chip ${ev.allDay ? 'allday' : ''} ${onEventMove && (!canEdit || canEdit(ev)) ? 'movable' : ''} ${drag?.id === ev.id ? 'cal-dragsrc' : ''}`}
                  style={eventStyle(colorOf(ev))}
                  onPointerDown={(e) => startDrag(e, ev, d)}
                  onClick={(e) => {
                    if (!wasDragging()) onEventClick(ev, e.currentTarget.getBoundingClientRect())
                  }}
                  onDoubleClick={() => onEventOpen(ev)}
                  title={ev.summary}
                >
                  {!ev.allDay && <span className="cal-chip-time">{shortTime(ev)}</span>}
                  <span className="truncate">{ev.summary || t.untitled}</span>
                </button>
              ))}
              {extra > 0 && (
                <button className="cal-month-more" onClick={() => onDayOpen(d)}>
                  {t.more(extra)}
                </button>
              )}
            </div>
          )
        })}
      </div>
      {drag && (
        <div className="cal-drag-float" style={{ left: drag.x + 12, top: drag.y + 12 }}>
          {drag.label}
        </div>
      )}
    </div>
  )
}
