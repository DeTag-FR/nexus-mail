import { useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { format } from 'date-fns'
import type { Task, TaskInput, TaskList } from '@shared/types'
import { IconButton } from '@/ui'
import { common } from '@/core/i18n'
import { dueDate, dueFromFields, hasTime, ymd } from './utils'
import { t as tr } from './i18n'

const PRIORITIES = [
  { value: 0, label: tr.prioNone },
  { value: 1, label: tr.prioHigh },
  { value: 5, label: tr.prioMid },
  { value: 9, label: tr.prioLow }
]

export function TaskDetail({
  task,
  list,
  subs,
  onPatch,
  onDelete,
  onClose,
  onAddSub,
  onToggle,
  onSelect
}: {
  task: Task
  list?: TaskList
  subs: Task[]
  onPatch: (id: string, over: Partial<TaskInput>) => Promise<Task | undefined>
  onDelete: () => void
  onClose: () => void
  onAddSub: (text: string) => Promise<void>
  onToggle: (t: Task) => void
  onSelect: (id: string) => void
}) {
  const d = dueDate(task)
  const [summary, setSummary] = useState(task.summary)
  const [notes, setNotes] = useState(task.description ?? '')
  const [date, setDate] = useState(d ? ymd(d) : '')
  const [time, setTime] = useState(d && hasTime(task) ? format(d, 'HH:mm') : '')
  const [sub, setSub] = useState('')
  const readOnly = !!list?.readOnly

  const patch = (over: Partial<TaskInput>): void => void onPatch(task.id, over)
  const commitDue = (nd: string, nt: string): void => patch({ due: dueFromFields(nd, nd ? nt : '') })

  return (
    <aside className="task-detail">
      <div className="pane-header window-edge">
        <h1 className="task-ellipsis">{tr.detail}</h1>
        <span className="spacer" />
        <IconButton icon={Trash2} label={common.delete} onClick={onDelete} disabled={readOnly} />
        <IconButton icon={X} label={common.close} onClick={onClose} />
      </div>
      <div className="task-detail-body">
        <label className="task-done-line">
          <input type="checkbox" checked={task.completed} onChange={() => onToggle(task)} /> {tr.finished}
        </label>
        <input
          className="task-detail-title"
          value={summary}
          disabled={readOnly}
          onChange={(e) => setSummary(e.target.value)}
          onBlur={() => summary.trim() && summary !== task.summary && patch({ summary })}
          aria-label={tr.title}
        />
        <div className="field">
          <label>{tr.notes}</label>
          <textarea
            rows={5}
            value={notes}
            disabled={readOnly}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes !== (task.description ?? '') && patch({ description: notes })}
          />
        </div>
        <div className="field">
          <label>{tr.due}</label>
          <div className="task-due-fields">
            <input
              type="date"
              value={date}
              disabled={readOnly}
              onChange={(e) => {
                setDate(e.target.value)
                if (!e.target.value) setTime('')
                commitDue(e.target.value, time)
              }}
            />
            <input
              type="time"
              value={time}
              disabled={readOnly || !date}
              onChange={(e) => {
                setTime(e.target.value)
                commitDue(date, e.target.value)
              }}
            />
          </div>
        </div>
        <div className="field">
          <label>{tr.priority}</label>
          <select value={task.priority >= 1 && task.priority <= 4 ? 1 : task.priority === 5 ? 5 : task.priority > 5 ? 9 : 0} disabled={readOnly} onChange={(e) => patch({ priority: Number(e.target.value) })}>
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>{tr.list}</label>
          <div className="task-list-name">
            <span className="task-dot" style={{ background: list?.color }} />
            {list?.name ?? '—'}
            {readOnly && <span className="faint">{tr.readOnly}</span>}
          </div>
        </div>
        <div className="field">
          <label>{tr.subtasks}</label>
          {subs.map((s) => (
            <div key={s.id} className="task-sub">
              <input type="checkbox" className="task-check" checked={s.completed} onChange={() => onToggle(s)} />
              <button className={`task-sub-title ${s.completed ? 'done' : ''}`} onClick={() => onSelect(s.id)}>
                {s.summary}
              </button>
            </div>
          ))}
          {!readOnly && (
            <input
              value={sub}
              placeholder={tr.addSubtask}
              onChange={(e) => setSub(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && sub.trim()) {
                  void onAddSub(sub.trim())
                  setSub('')
                }
              }}
            />
          )}
        </div>
      </div>
    </aside>
  )
}
