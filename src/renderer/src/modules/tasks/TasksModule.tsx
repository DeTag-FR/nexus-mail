import { Calendar, CalendarCheck, CalendarDays, CheckCircle2, Flag, ListTodo, Plus, RefreshCw } from 'lucide-react'
import type { Task } from '@shared/types'
import { Button, EmptyState, ErrorBox, IconButton, Spinner } from '@/ui'
import { useApp } from '@/core/store'
import { dueLabel, isOverdue } from './utils'
import { t as tr } from './i18n'
import { TaskDetail } from './TaskDetail'
import { useTasks, type View } from './useTasks'
import './tasks.css'

const SMART: { id: View; label: string; icon: typeof Calendar }[] = [
  { id: 'today', label: tr.today, icon: CalendarCheck },
  { id: 'planned', label: tr.planned, icon: CalendarDays },
  { id: 'all', label: tr.all, icon: ListTodo },
  { id: 'done', label: tr.done, icon: CheckCircle2 }
]

const prioClass = (p: number): string => (p >= 1 && p <= 4 ? 'high' : p === 5 ? 'mid' : p > 5 ? 'low' : '')
export default function TasksModule() {
  const navigate = useApp((s) => s.navigate)
  const k = useTasks()
  const { listsQ, tasksQ, lists, all, view, setView, selectedId, setSelectedId, selected, setTargetList, draft, setDraft, refreshing, pending, showDone, setShowDone, quickRef, counts, doneInList, rows, listOf, defaultList, update, toggle, remove, add, refresh } = k

  if (listsQ.loading && !listsQ.data) {
    return (
      <div className="task-center">
        <Spinner size={22} />
      </div>
    )
  }
  if (listsQ.error) return <div className="task-center"><ErrorBox error={listsQ.error} /></div>
  if (!lists.length) {
    return (
      <div className="task-center">
        <EmptyState
          icon={ListTodo}
          title={tr.noList}
          action={
            <Button variant="primary" onClick={() => navigate('settings', { section: 'accounts' })}>
              {tr.addAccount}
            </Button>
          }
        >
          {tr.noListHint}
        </EmptyState>
      </div>
    )
  }

  const title = SMART.find((s) => s.id === view)?.label ?? listOf(view)?.name ?? tr.label
  const renderRow = ({ task, depth }: { task: Task; depth: number }) => (
    <TaskRow
      key={task.id}
      task={task}
      depth={depth}
      checked={task.completed || pending.has(task.id)}
      active={task.id === selectedId}
      listColor={view === 'today' || view === 'planned' || view === 'all' || view === 'done' ? listOf(task.listId)?.color : undefined}
      onToggle={() => toggle(task)}
      onSelect={() => setSelectedId(task.id)}
    />
  )

  return (
    <div className="pane-layout task-layout">
      <aside className="pane-side">
        <div className="pane-header drag">
          <h1>{tr.label}</h1>
          <span className="spacer" />
          <IconButton icon={RefreshCw} label={tr.refresh} onClick={() => void refresh()} className={refreshing ? 'task-spin' : ''} />
        </div>
        <div className="pane-scroll">
          <div className="side-section">
            {SMART.map(({ id, label, icon: Icon }) => (
              <button key={id} className={`side-item ${view === id ? 'active' : ''}`} onClick={() => setView(id)}>
                <Icon size={16} />
                <span>{label}</span>
                {id !== 'done' && counts[id as 'today' | 'planned' | 'all'] > 0 && <span className="count">{counts[id as 'today' | 'planned' | 'all']}</span>}
              </button>
            ))}
          </div>
          <div className="side-section">
            <div className="side-title">{tr.lists}</div>
            {lists.map((l) => (
              <button key={l.id} className={`side-item ${view === l.id ? 'active' : ''}`} onClick={() => setView(l.id)}>
                <span className="task-dot" style={{ background: l.color }} />
                <span className="task-ellipsis">{l.name}</span>
                {!!counts.byList.get(l.id) && <span className="count">{counts.byList.get(l.id)}</span>}
              </button>
            ))}
          </div>
        </div>
      </aside>

      <section className="task-main">
        {/* Le panneau de détail, quand il est ouvert, est celui qui touche le bord droit de la fenêtre */}
        <div className={`pane-header drag ${selected ? '' : 'window-edge'}`}>
          <h1>{title}</h1>
          {tasksQ.loading && <Spinner size={14} />}
        </div>
        {view !== 'done' && (
          <form
            className="task-quick"
            onSubmit={(e) => {
              e.preventDefault()
              const text = draft.trim()
              if (!text) return
              setDraft('')
              void add(text)
            }}
          >
            <Plus size={16} />
            <input
              ref={quickRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={tr.quickPlaceholder}
              aria-label={tr.newTask}
            />
            {lists.length > 1 && !listOf(view) && (
              <select value={defaultList()} onChange={(e) => setTargetList(e.target.value)} aria-label={tr.targetList}>
                {lists.filter((l) => !l.readOnly).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}
          </form>
        )}
        <div className="pane-scroll task-scroll">
          {tasksQ.error && <ErrorBox error={tasksQ.error} />}
          {rows.length === 0 && !tasksQ.loading && (
            <div className="task-empty muted">{view === 'done' ? tr.emptyDone : tr.emptyHere}</div>
          )}
          {rows.map(renderRow)}
          {doneInList.length > 0 && (
            <>
              <button className="task-done-toggle" onClick={() => setShowDone((v) => !v)}>
                {tr.doneToggle(showDone, doneInList.length)}
              </button>
              {showDone && doneInList.map((task) => renderRow({ task, depth: 0 }))}
            </>
          )}
        </div>
      </section>

      {selected && (
        <TaskDetail
          key={selected.id}
          task={selected}
          list={listOf(selected.listId)}
          onPatch={update}
          onDelete={() => void remove(selected)}
          onClose={() => setSelectedId(undefined)}
          onAddSub={(text) => add(text, { listId: selected.listId, parentUid: selected.uid })}
          subs={all.filter((t) => t.parentUid === selected.uid)}
          onToggle={toggle}
          onSelect={setSelectedId}
        />
      )}
    </div>
  )
}

function TaskRow({
  task,
  depth,
  checked,
  active,
  listColor,
  onToggle,
  onSelect
}: {
  task: Task
  depth: number
  checked: boolean
  active: boolean
  listColor?: string
  onToggle: () => void
  onSelect: () => void
}) {
  const overdue = isOverdue(task)
  return (
    <div
      className={`task-row ${active ? 'active' : ''} ${checked ? 'done' : ''}`}
      style={{ paddingLeft: 14 + depth * 22 }}
      role="button"
      tabIndex={0}
      aria-current={active ? 'true' : undefined}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect()
        }
      }}
    >
      <input
        type="checkbox"
        className="task-check"
        checked={checked}
        onChange={onToggle}
        onClick={(e) => e.stopPropagation()}
        aria-label={checked ? tr.markTodo : tr.markDone}
      />
      <span className="task-title task-ellipsis">{task.summary}</span>
      {listColor && <span className="task-dot" style={{ background: listColor }} />}
      {task.due && <span className={`task-due ${overdue ? 'overdue' : ''}`}>{dueLabel(task)}</span>}
      {task.priority > 0 && <Flag size={13} className={`task-flag ${prioClass(task.priority)}`} />}
    </div>
  )
}
