import { ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react'
import type { CalendarViewMode } from '@shared/types'
import { Button, IconButton, Segmented, Spinner } from '@/ui'
import { t } from './i18n'

const VIEWS: { value: CalendarViewMode; label: string }[] = [
  { value: 'day', label: t.viewDay },
  { value: 'week', label: t.viewWeek },
  { value: 'month', label: t.viewMonth },
  { value: 'agenda', label: t.viewAgenda }
]

export function Toolbar(props: {
  title: string
  view: CalendarViewMode
  loading: boolean
  onToday: () => void
  onPrev: () => void
  onNext: () => void
  onView: (v: CalendarViewMode) => void
  onRefresh: () => void
  onNew: () => void
}) {
  return (
    <div className="pane-header drag window-edge cal-toolbar">
      <Button className="no-drag" size="sm" onClick={props.onToday}>
        {t.today}
      </Button>
      <IconButton className="no-drag" icon={ChevronLeft} label={t.prevPeriod} onClick={props.onPrev} />
      <IconButton className="no-drag" icon={ChevronRight} label={t.nextPeriod} onClick={props.onNext} />
      <h1 className="cal-title truncate">{props.title}</h1>
      <span className="cal-loading">{props.loading && <Spinner size={13} />}</span>
      <div className="spacer" />
      <div className="no-drag">
        <Segmented value={props.view} options={VIEWS} onChange={props.onView} />
      </div>
      <IconButton className="no-drag" icon={RefreshCw} label={t.refresh} onClick={props.onRefresh} />
      <Button className="no-drag" variant="primary" size="sm" icon={Plus} onClick={props.onNew}>
        {t.newEvent}
      </Button>
    </div>
  )
}
