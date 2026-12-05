import { useEffect, useState } from 'react'
import { addDays, addMonths, endOfWeek, format, isSameDay, isSameMonth, isToday, startOfMonth, startOfWeek } from 'date-fns'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { CalendarViewMode } from '@shared/types'
import { locale } from '@/core/format'
import { IconButton } from '@/ui'
import { DAY_FMT } from './layout'
import { t } from './i18n'

export function monthGridStart(month: Date, weekStartsOn: 0 | 1): Date {
  return startOfWeek(startOfMonth(month), { weekStartsOn })
}

export function MiniMonth({
  date,
  view,
  weekStartsOn,
  eventDays,
  onSelect,
  onMonthChange
}: {
  date: Date
  view: CalendarViewMode
  weekStartsOn: 0 | 1
  eventDays: Set<string>
  onSelect: (d: Date) => void
  onMonthChange: (month: Date) => void
}) {
  const [month, setMonth] = useState(startOfMonth(date))
  useEffect(() => {
    setMonth((m) => (isSameMonth(m, date) ? m : startOfMonth(date)))
  }, [date])
  useEffect(() => onMonthChange(month), [month, onMonthChange])

  const start = monthGridStart(month, weekStartsOn)
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const weekEnd = endOfWeek(date, { weekStartsOn })
  const weekStart = startOfWeek(date, { weekStartsOn })
  const inShownWeek = (d: Date): boolean => view === 'week' && d >= weekStart && d <= weekEnd

  return (
    <div className="cal-mini">
      <div className="cal-mini-head">
        <span className="cal-mini-title">{format(month, 'LLLL yyyy', { locale })}</span>
        <IconButton icon={ChevronLeft} label={t.prevMonth} size="sm" onClick={() => setMonth(addMonths(month, -1))} />
        <IconButton icon={ChevronRight} label={t.nextMonth} size="sm" onClick={() => setMonth(addMonths(month, 1))} />
      </div>
      <div className="cal-mini-grid">
        {days.slice(0, 7).map((d) => (
          <span key={d.toISOString()} className="cal-mini-dow">
            {format(d, 'EEEEE', { locale })}
          </span>
        ))}
        {days.map((d) => (
          <button
            key={d.toISOString()}
            className={[
              'cal-mini-day',
              !isSameMonth(d, month) && 'out',
              isToday(d) && 'today',
              isSameDay(d, date) && view !== 'week' && 'sel',
              inShownWeek(d) && 'inweek',
              inShownWeek(d) && isSameDay(d, weekStart) && 'wk-first',
              inShownWeek(d) && isSameDay(d, weekEnd) && 'wk-last'
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => onSelect(d)}
          >
            {format(d, 'd')}
            {eventDays.has(format(d, DAY_FMT)) && <i className="cal-mini-dot" />}
          </button>
        ))}
      </div>
    </div>
  )
}
