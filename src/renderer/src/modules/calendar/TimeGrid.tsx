import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { addDays, addMinutes, format, isToday, startOfDay } from 'date-fns'
import type { CalendarEvent } from '@shared/types'
import { locale } from '@/core/format'
import { DAY_FMT, eventBounds, layoutAllDay, layoutColumns, shortTime, sortEvents } from './layout'
import { trackDrag, wasDragging } from './drag'
import { t } from './i18n'

export const HOUR_H = 52
const SNAP = 15

export interface EventHandlers {
  onEventClick: (ev: CalendarEvent, rect: DOMRect) => void
  onEventOpen: (ev: CalendarEvent) => void
}

export function eventStyle(color: string): React.CSSProperties {
  return { ['--ev' as string]: color }
}

/** Déplacement / redimensionnement : `start`/`end` en dates locales (fin exclusive pour la journée entière) */
export interface MoveHandlers {
  canEdit?: (ev: CalendarEvent) => boolean
  onEventMove?: (ev: CalendarEvent, start: Date, end: Date) => void
}

interface Props extends EventHandlers, MoveHandlers {
  days: Date[]
  events: CalendarEvent[]
  colorOf: (ev: CalendarEvent) => string
  dayStartHour: number
  dayEndHour: number
  onCreate: (start: Date, end: Date, allDay: boolean) => void
  onDayClick: (d: Date) => void
}

export function TimeGrid({ days, events, colorOf, dayStartHour, dayEndHour, onCreate, onDayClick, onEventClick, onEventOpen, canEdit, onEventMove }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(new Date())
  const [drag, setDrag] = useState<{ day: number; a: number; b: number } | null>(null)
  const colsRef = useRef<HTMLDivElement>(null)
  const alldayRef = useRef<HTMLDivElement>(null)
  /** Aperçu du déplacement / redimensionnement d'un événement horaire (minutes depuis minuit) */
  const [moving, setMoving] = useState<{ id: string; day: number; a: number; b: number } | null>(null)
  /** Décalage (en jours) d'un événement de la rangée « journée » en cours de déplacement */
  const [dayShift, setDayShift] = useState<{ id: string; delta: number; w: number } | null>(null)
  const editable = (ev: CalendarEvent): boolean => !!onEventMove && (canEdit ? canEdit(ev) : true)

  const startTimedDrag = (e: React.PointerEvent, ev: CalendarEvent, di: number, mode: 'move' | 'resize'): void => {
    if (e.button !== 0 || !editable(ev) || !colsRef.current) return
    e.stopPropagation()
    const { start, end } = eventBounds(ev)
    const startMin = start.getHours() * 60 + start.getMinutes()
    const endMin = format(end, DAY_FMT) === format(start, DAY_FMT) ? end.getHours() * 60 + end.getMinutes() || 1440 : 1440
    const dur = Math.max(SNAP, endMin - startMin)
    const rect = colsRef.current.getBoundingClientRect()
    const snap = (m: number): number => Math.round(m / SNAP) * SNAP
    const calc = (pe: PointerEvent, dy: number): { day: number; a: number; b: number } => {
      const dm = (dy / HOUR_H) * 60
      if (mode === 'resize') return { day: di, a: startMin, b: Math.min(1440, Math.max(startMin + SNAP, snap(endMin + dm))) }
      const day = Math.max(0, Math.min(days.length - 1, Math.floor(((pe.clientX - rect.left) / rect.width) * days.length)))
      const a = Math.max(0, Math.min(1440 - dur, snap(startMin + dm)))
      return { day, a, b: a + dur }
    }
    trackDrag(e, {
      onMove: (pe, _dx, dy) => setMoving({ id: ev.id, ...calc(pe, dy) }),
      onCancel: () => setMoving(null),
      onEnd: (pe, _dx, dy) => {
        setMoving(null)
        const r = calc(pe, dy)
        if (mode === 'resize') {
          if (r.b === endMin) return
          onEventMove?.(ev, start, addMinutes(startOfDay(start), r.b))
        } else {
          if (r.day === di && r.a === startMin) return
          const ns = addMinutes(startOfDay(addDays(start, r.day - di)), r.a)
          onEventMove?.(ev, ns, addMinutes(ns, dur))
        }
      }
    })
  }

  const startDayDrag = (e: React.PointerEvent, ev: CalendarEvent): void => {
    if (e.button !== 0 || !editable(ev) || !alldayRef.current) return
    const rect = alldayRef.current.getBoundingClientRect()
    const w = rect.width / days.length
    const col = (x: number): number => Math.floor((x - rect.left) / w)
    const from = col(e.clientX)
    const delta = (pe: PointerEvent): number => col(pe.clientX) - from
    trackDrag(e, {
      onMove: (pe) => setDayShift({ id: ev.id, delta: delta(pe), w }),
      onCancel: () => setDayShift(null),
      onEnd: (pe) => {
        setDayShift(null)
        const d = delta(pe)
        if (!d) return
        const { start, end } = eventBounds(ev)
        onEventMove?.(ev, addDays(start, d), addDays(end, d))
      }
    })
  }

  /** Clavier : Alt + flèches déplace (±15 min / ±1 jour), Alt + Maj + haut/bas change la durée */
  const keyMove = (e: React.KeyboardEvent, ev: CalendarEvent): void => {
    if (!e.altKey || !editable(ev) || !e.key.startsWith('Arrow')) return
    e.preventDefault()
    e.stopPropagation()
    const { start, end } = eventBounds(ev)
    const vert = e.key === 'ArrowUp' ? -SNAP : e.key === 'ArrowDown' ? SNAP : 0
    const horiz = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (ev.allDay) {
      if (horiz) onEventMove?.(ev, addDays(start, horiz), addDays(end, horiz))
    } else if (e.shiftKey && vert) {
      if (end.getTime() + vert * 60000 > start.getTime()) onEventMove?.(ev, start, addMinutes(end, vert))
    } else onEventMove?.(ev, addMinutes(addDays(start, horiz), vert), addMinutes(addDays(end, horiz), vert))
  }

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(t)
  }, [])
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = Math.max(0, dayStartHour * HOUR_H - 8)
    // défilement initial uniquement au montage de la vue
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const allDayEvents = useMemo(() => events.filter((e) => e.allDay || spansDays(e)), [events])
  const timed = useMemo(() => events.filter((e) => !e.allDay && !spansDays(e)), [events])
  const { segments, lanes } = useMemo(() => layoutAllDay([...allDayEvents].sort(sortEvents), days), [allDayEvents, days])

  const perDay = useMemo(
    () =>
      days.map((day) => {
        const key = format(day, DAY_FMT)
        const items = timed
          .filter((e) => format(eventBounds(e).start, DAY_FMT) === key)
          .map((e) => {
            const { start, end } = eventBounds(e)
            const s = start.getHours() * 60 + start.getMinutes()
            const endMin = format(end, DAY_FMT) === key ? end.getHours() * 60 + end.getMinutes() : 1440
            return { item: e, start: s, end: Math.max(endMin || 1440, s + 24) }
          })
        return layoutColumns(items)
      }),
    [days, timed]
  )

  const startDrag = (e: React.MouseEvent<HTMLDivElement>, dayIdx: number): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.cal-event')) return
    const col = e.currentTarget
    const floor = (ev: { clientY: number }): number => {
      const y = ev.clientY - col.getBoundingClientRect().top
      return Math.max(0, Math.min(1440 - SNAP, Math.floor(((y / HOUR_H) * 60) / SNAP) * SNAP))
    }
    const anchor = floor(e)
    let cur = anchor
    let moved = false
    setDrag({ day: dayIdx, a: anchor, b: anchor + SNAP })
    const move = (ev: MouseEvent): void => {
      const m = floor(ev)
      if (m !== anchor) moved = true
      cur = m
      setDrag({ day: dayIdx, a: Math.min(anchor, cur), b: Math.max(anchor, cur) + SNAP })
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      setDrag(null)
      const base = startOfDay(days[dayIdx])
      if (!moved) {
        // simple clic : 1 h à partir du créneau (arrondi à l'heure pleine la plus proche en dessous du clic)
        const s = Math.floor(anchor / 30) * 30
        onCreate(addMinutes(base, s), addMinutes(base, s + 60), false)
      } else onCreate(addMinutes(base, Math.min(anchor, cur)), addMinutes(base, Math.max(anchor, cur) + SNAP), false)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const nowMin = now.getHours() * 60 + now.getMinutes()
  const hours = Array.from({ length: 24 }, (_, i) => i)
  const cols = { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }

  return (
    <div className="cal-tg">
      <div className="cal-tg-head">
        <div className="cal-tg-gutter" />
        <div className="cal-tg-cols" style={cols}>
          {days.map((d) => (
            <button key={d.toISOString()} className={`cal-tg-dayhead ${isToday(d) ? 'today' : ''}`} onClick={() => onDayClick(d)}>
              <span className="dow">{format(d, 'EEE', { locale })}</span>
              <span className="num">{format(d, 'd')}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="cal-tg-allday">
        <div className="cal-tg-gutter cal-tg-allday-label">{t.gridAllDay}</div>
        <div
          ref={alldayRef}
          className="cal-tg-allday-grid"
          style={{ ...cols, gridTemplateRows: `repeat(${Math.max(1, lanes)}, 22px)`, minHeight: Math.max(1, lanes) * 24 + 6 }}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest('.cal-event')) return
            const r = e.currentTarget.getBoundingClientRect()
            const idx = Math.min(days.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * days.length)))
            onCreate(startOfDay(days[idx]), addDays(startOfDay(days[idx]), 1), true)
          }}
        >
          {days.map((d, i) => (
            <div key={i} className="cal-tg-allday-cell" style={{ gridColumn: i + 1, gridRow: `1 / span ${Math.max(1, lanes)}` }} />
          ))}
          {segments.map((s) => (
            <button
              key={s.ev.id}
              className={`cal-event cal-event-allday ${editable(s.ev) ? 'movable' : ''} ${dayShift?.id === s.ev.id ? 'cal-dragsrc' : ''}`}
              style={{
                ...eventStyle(colorOf(s.ev)),
                gridColumn: `${s.from + 1} / ${s.to + 2}`,
                gridRow: s.lane + 1,
                ...(dayShift?.id === s.ev.id ? { transform: `translateX(${dayShift.delta * dayShift.w}px)` } : null)
              }}
              onPointerDown={(e) => startDayDrag(e, s.ev)}
              onKeyDown={(e) => keyMove(e, s.ev)}
              onClick={(e) => {
                if (!wasDragging()) onEventClick(s.ev, e.currentTarget.getBoundingClientRect())
              }}
              onDoubleClick={() => onEventOpen(s.ev)}
              title={s.ev.summary}
            >
              <span className="truncate">{s.ev.summary || t.untitled}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="cal-tg-scroll" ref={scrollRef}>
        <div className="cal-tg-body" style={{ height: 24 * HOUR_H }}>
          <div className="cal-tg-gutter cal-tg-hours">
            {hours.map((h) => (
              <span key={h} style={{ top: h * HOUR_H }}>
                {h === 0 ? '' : `${String(h).padStart(2, '0')}:00`}
              </span>
            ))}
          </div>
          <div className="cal-tg-cols" style={cols} ref={colsRef}>
            {days.map((d, di) => (
              <div key={d.toISOString()} className={`cal-tg-col ${isToday(d) ? 'today' : ''}`} onMouseDown={(e) => startDrag(e, di)}>
                {hours.map((h) => (
                  <div key={h} className={`cal-tg-hour ${h < dayStartHour || h >= dayEndHour ? 'off' : ''}`} style={{ height: HOUR_H }} />
                ))}
                {perDay[di].map((p) => {
                  const ev = p.item
                  const top = (p.start / 60) * HOUR_H
                  const height = Math.max(18, ((p.end - p.start) / 60) * HOUR_H - 1)
                  const w = 100 / p.cols
                  return (
                    <button
                      key={ev.id}
                      className={`cal-event cal-event-timed ${editable(ev) ? 'movable' : ''} ${moving?.id === ev.id ? 'cal-dragsrc' : ''}`}
                      style={{
                        ...eventStyle(colorOf(ev)),
                        top,
                        height,
                        left: `calc(${p.col * w}% + 1px)`,
                        width: `calc(${w}% - 3px)`
                      }}
                      onMouseDown={(e) => e.stopPropagation()}
                      onPointerDown={(e) => startTimedDrag(e, ev, di, 'move')}
                      onKeyDown={(e) => keyMove(e, ev)}
                      onClick={(e) => {
                        if (!wasDragging()) onEventClick(ev, e.currentTarget.getBoundingClientRect())
                      }}
                      onDoubleClick={() => onEventOpen(ev)}
                      title={ev.summary}
                    >
                      <span className="cal-event-title">{ev.summary || t.untitled}</span>
                      {height > 34 && <span className="cal-event-sub">{shortTime(ev)}{ev.location ? ` · ${ev.location}` : ''}</span>}
                      {editable(ev) && <span className="cal-event-resize" onPointerDown={(e) => startTimedDrag(e, ev, di, 'resize')} />}
                    </button>
                  )
                })}
                {moving && moving.day === di && (
                  <div className="cal-tg-ghost" style={{ top: (moving.a / 60) * HOUR_H, height: Math.max(18, ((moving.b - moving.a) / 60) * HOUR_H) }}>
                    {format(addMinutes(startOfDay(d), moving.a), 'HH:mm')} – {format(addMinutes(startOfDay(d), moving.b), 'HH:mm')}
                  </div>
                )}
                {drag && drag.day === di && (
                  <div className="cal-tg-sel" style={{ top: (drag.a / 60) * HOUR_H, height: ((drag.b - drag.a) / 60) * HOUR_H }}>
                    {format(addMinutes(startOfDay(d), drag.a), 'HH:mm')} – {format(addMinutes(startOfDay(d), drag.b), 'HH:mm')}
                  </div>
                )}
                {isToday(d) && (
                  <div className="cal-tg-now" style={{ top: (nowMin / 60) * HOUR_H }}>
                    <i />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Événement horaire à cheval sur plusieurs jours : affiché dans la rangée du haut */
function spansDays(ev: CalendarEvent): boolean {
  const { start, end } = eventBounds(ev)
  const endDay = startOfDay(end)
  const lastDay = end.getTime() === endDay.getTime() ? addDays(endDay, -1) : endDay
  return format(start, DAY_FMT) !== format(lastDay, DAY_FMT) && lastDay > startOfDay(start)
}
