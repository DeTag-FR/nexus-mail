import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlignLeft, Bell, Clock, MapPin, Pencil, Repeat, Tag, Trash2, Users, X } from 'lucide-react'
import type { CalendarEvent, CalendarInfo } from '@shared/types'
import { Button, IconButton, Modal } from '@/ui'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { useSettings } from '@/core/store'
import { alarmLabel, describeRrule, formatEventTime } from './layout'

const W = 340

export function EventPopover({
  event,
  anchor,
  calendar,
  color: eventColor,
  onClose,
  onEdit,
  onDelete
}: {
  event: CalendarEvent
  anchor: DOMRect
  calendar?: CalendarInfo
  /** Couleur affichée (celle de la catégorie si elle en a une) */
  color?: string
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: anchor.right + 8, top: anchor.top })

  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 260
    let left = anchor.right + 8
    if (left + W > window.innerWidth - 8) left = anchor.left - W - 8
    if (left < 8) left = Math.max(8, Math.min(window.innerWidth - W - 8, anchor.left))
    const top = Math.max(8, Math.min(anchor.top, window.innerHeight - h - 8))
    setPos({ left, top })
  }, [anchor])

  useEffect(() => {
    const down = (e: MouseEvent): void => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target)) onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
    }
  }, [onClose])

  const color = eventColor ?? calendar?.color ?? 'var(--accent)'
  const defined = useSettings().calendar.categories
  const editable = !calendar?.readOnly
  return createPortal(
    <div className="cal-pop" ref={ref} style={{ left: pos.left, top: pos.top, width: W }} role="dialog">
      <div className="cal-pop-head">
        <i className="dot" style={{ background: color, marginTop: 6 }} />
        <h3 className="selectable">{event.summary || t.untitled}</h3>
        <IconButton icon={X} label={common.close} size="sm" onClick={onClose} />
      </div>
      <div className="cal-pop-body selectable">
        <div className="cal-pop-row">
          <Clock size={14} />
          <span>{formatEventTime(event)}</span>
        </div>
        {event.rrule && (
          <div className="cal-pop-row">
            <Repeat size={14} />
            <span>{describeRrule(event.rrule)}</span>
          </div>
        )}
        {event.categories.length > 0 && (
          <div className="cal-pop-row">
            <Tag size={14} />
            <div className="cal-pop-cats">
              {event.categories.map((c) => (
                <span key={c} className="chip">
                  <i className="dot" style={{ background: defined.find((d) => d.name.toLowerCase() === c.toLowerCase())?.color ?? 'var(--text-faint)' }} />
                  {c}
                </span>
              ))}
            </div>
          </div>
        )}
        {event.location && (
          <div className="cal-pop-row">
            <MapPin size={14} />
            <span>{event.location}</span>
          </div>
        )}
        {event.description && (
          <div className="cal-pop-row">
            <AlignLeft size={14} />
            <span className="cal-pop-desc">{event.description}</span>
          </div>
        )}
        {event.attendees.length > 0 && (
          <div className="cal-pop-row">
            <Users size={14} />
            <span className="cal-pop-att">
              {event.attendees.map((a) => (
                <span key={a.email}>{a.name ? `${a.name} (${a.email})` : a.email}</span>
              ))}
            </span>
          </div>
        )}
        {event.alarms.length > 0 && (
          <div className="cal-pop-row">
            <Bell size={14} />
            <span>{event.alarms.map(alarmLabel).join(', ')}</span>
          </div>
        )}
        <div className="cal-pop-row">
          <i className="dot" style={{ background: color, margin: '0 2px' }} />
          <span className="muted">{calendar?.name ?? t.label}</span>
        </div>
      </div>
      {editable && (
        <div className="cal-pop-foot">
          <Button size="sm" icon={Pencil} onClick={onEdit}>
            {common.edit}
          </Button>
          <Button size="sm" variant="danger" icon={Trash2} onClick={onDelete}>
            {common.delete}
          </Button>
        </div>
      )}
    </div>,
    document.body
  )
}

/** Choix de suppression : occurrence seule ou série entière */
export function DeleteSeriesDialog({
  event,
  onChoose,
  onClose
}: {
  event: CalendarEvent
  onChoose: (scope: 'occurrence' | 'series') => void
  onClose: () => void
}) {
  return (
    <Modal
      title={t.deleteSeriesTitle}
      width={420}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{common.cancel}</Button>
          <Button variant="danger" onClick={() => onChoose('occurrence')}>
            {t.thisOccurrence}
          </Button>
          <Button variant="danger" onClick={() => onChoose('series')}>
            {t.wholeSeries}
          </Button>
        </>
      }
    >
      <p style={{ margin: 0 }} className="muted">
        {t.deleteSeriesHint(event.summary || t.untitled)}
      </p>
    </Modal>
  )
}
