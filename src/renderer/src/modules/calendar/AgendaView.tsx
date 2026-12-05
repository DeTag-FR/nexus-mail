import { useMemo } from 'react'
import { addDays, format, isToday, startOfDay } from 'date-fns'
import { CalendarX2, MapPin } from 'lucide-react'
import type { CalendarEvent } from '@shared/types'
import { locale } from '@/core/format'
import { EmptyState } from '@/ui'
import { t } from './i18n'
import { eventBounds, overlapsDay, sortEvents } from './layout'
import type { EventHandlers } from './TimeGrid'

export const AGENDA_DAYS = 60

export function AgendaView({
  date,
  events,
  colorOf,
  onEventClick,
  onEventOpen
}: EventHandlers & { date: Date; events: CalendarEvent[]; colorOf: (ev: CalendarEvent) => string }) {
  const groups = useMemo(() => {
    const sorted = [...events].sort(sortEvents)
    const start = startOfDay(date)
    return Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(start, i))
      .map((day) => ({ day, items: sorted.filter((e) => overlapsDay(e, day)) }))
      .filter((g) => g.items.length > 0)
  }, [events, date])

  if (!groups.length) return <EmptyState icon={CalendarX2} title={t.noEvent}>{t.agendaEmpty(AGENDA_DAYS)}</EmptyState>

  return (
    <div className="cal-agenda">
      {groups.map(({ day, items }) => (
        <section key={day.toISOString()} className="cal-agenda-day">
          <h3 className={isToday(day) ? 'today' : ''}>
            <span className="num">{format(day, 'd')}</span>
            <span>
              {format(day, 'EEEE', { locale })}
              <small>{format(day, 'MMMM yyyy', { locale })}</small>
            </span>
          </h3>
          <div className="cal-agenda-list">
            {items.map((ev) => {
              const { start, end } = eventBounds(ev)
              return (
                <button
                  key={ev.id}
                  className="cal-agenda-item"
                  onClick={(e) => onEventClick(ev, e.currentTarget.getBoundingClientRect())}
                  onDoubleClick={() => onEventOpen(ev)}
                >
                  <span className="cal-agenda-time">{ev.allDay ? t.agendaAllDay : `${format(start, 'HH:mm')} – ${format(end, 'HH:mm')}`}</span>
                  <i className="dot" style={{ background: colorOf(ev) }} />
                  <span className="cal-agenda-title truncate">{ev.summary || t.untitled}</span>
                  {ev.location && (
                    <span className="cal-agenda-loc truncate">
                      <MapPin size={12} /> {ev.location}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
