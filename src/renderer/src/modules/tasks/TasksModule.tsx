import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Calendar, CalendarCheck, CalendarDays, CheckCircle2, Flag, ListTodo, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import type { Task, TaskInput, TaskList } from '@shared/types'
import { Button, EmptyState, ErrorBox, IconButton, Spinner, confirmDialog } from '@/ui'
import { invoke } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { useAsync, useIpcEvent } from '@/core/hooks'
import { compareTasks, dueDate, dueFromFields, dueLabel, hasTime, isDueByToday, isOverdue, parseQuickAdd, toInput, ymd } from './utils'
import { format } from 'date-fns'
import { common } from '@/core/i18n'
import { t as tr } from './i18n'
import './tasks.css'

type View = 'today' | 'planned' | 'all' | 'done' | string

const SMART: { id: View; label: string; icon: typeof Calendar }[] = [
  { id: 'today', label: tr.today, icon: CalendarCheck },
  { id: 'planned', label: tr.planned, icon: CalendarDays },
  { id: 'all', label: tr.all, icon: ListTodo },
  { id: 'done', label: tr.done, icon: CheckCircle2 }
]
const PRIORITIES = [
  { value: 0, label: tr.prioNone },
  { value: 1, label: tr.prioHigh },
  { value: 5, label: tr.prioMid },
  { value: 9, label: tr.prioLow }
]
/** Délai avant d'enregistrer une tâche cochée (laisse le temps d'annuler) */
const COMPLETE_DELAY = 3500

const prioClass = (p: number): string => (p >= 1 && p <= 4 ? 'high' : p === 5 ? 'mid' : p > 5 ? 'low' : '')

export default function TasksModule() {
  const nav = useApp((s) => s.nav)
  const navigate = useApp((s) => s.navigate)
  const listsQ = useAsync(() => invoke('tasks:listLists'), [])
  const tasksQ = useAsync(() => invoke('tasks:list'), [])
  const lists: TaskList[] = listsQ.data ?? []
  const all: Task[] = tasksQ.data ?? []

  const [view, setView] = useState<View>('today')
  const [selectedId, setSelectedId] = useState<string>()
  const [targetList, setTargetList] = useState<string>()
  const [draft, setDraft] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  /** Tâches cochées dont l'enregistrement est différé : id → minuterie */
  const [pending, setPending] = useState<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const [showDone, setShowDone] = useState(false)
  const quickRef = useRef<HTMLInputElement>(null)

  useIpcEvent('tasks:changed', () => void tasksQ.reload())

  /** Dernière version connue de chaque tâche (retour de sauvegarde ou rechargement) */
  const latest = useRef(new Map<string, Task>())
  /** Écritures en cours, chaînées par id de tâche */
  const queues = useRef(new Map<string, Promise<unknown>>())
  useEffect(() => {
    for (const t of tasksQ.data ?? []) latest.current.set(t.id, t)
  }, [tasksQ.data])

  const upsert = useCallback(
    (t: Task) => {
      latest.current.set(t.id, t)
      tasksQ.setData((prev) => [...(prev ?? []).filter((x) => x.id !== t.id), t])
    },
    [tasksQ.setData] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const save = useCallback(
    async (input: TaskInput): Promise<Task | undefined> => {
      try {
        const t = await invoke('tasks:save', input)
        upsert(t)
        return t
      } catch (e) {
        toast.error(e)
        void tasksQ.reload()
        return undefined
      }
    },
    [upsert] // eslint-disable-line react-hooks/exhaustive-deps
  )

  /** Modifie quelques champs d'une tâche : écritures sérialisées, reconstruites sur la dernière version connue (etag à jour) */
  const update = useCallback(
    (id: string, over: Partial<TaskInput>): Promise<Task | undefined> => {
      const prev = queues.current.get(id) ?? Promise.resolve()
      const run = prev.then(() => {
        const cur = latest.current.get(id)
        return cur ? save(toInput(cur, over)) : undefined
      })
      queues.current.set(id, run.catch(() => undefined))
      return run
    },
    [save]
  )

  const listOf = (id: string): TaskList | undefined => lists.find((l) => l.id === id)
  const defaultList = (): string | undefined => {
    if (listOf(view)) return view
    if (targetList && listOf(targetList)) return targetList
    return lists.find((l) => !l.readOnly)?.id
  }

  // Navigation entrante (⌘K « Nouvelle tâche »)
  const handled = useRef(-1)
  useEffect(() => {
    if (nav.module !== 'tasks' || handled.current === nav.seq) return
    handled.current = nav.seq
    if (nav.params?.action === 'new') setTimeout(() => quickRef.current?.focus(), 50)
  }, [nav.seq, nav.module, nav.params])

  const open = useMemo(() => all.filter((t) => !t.completed), [all])
  const counts = useMemo(() => {
    const byList = new Map<string, number>()
    for (const t of open) byList.set(t.listId, (byList.get(t.listId) ?? 0) + 1)
    return {
      today: open.filter((t) => isDueByToday(t)).length,
      planned: open.filter((t) => t.due).length,
      all: open.length,
      byList
    }
  }, [open])

  const visible = useMemo(() => {
    let rows: Task[]
    if (view === 'today') rows = open.filter((t) => isDueByToday(t))
    else if (view === 'planned') rows = open.filter((t) => t.due)
    else if (view === 'all') rows = open
    else if (view === 'done') rows = all.filter((t) => t.completed)
    else rows = open.filter((t) => t.listId === view)
    return rows.sort(view === 'done' ? (a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '') : compareTasks)
  }, [all, open, view])

  const doneInList = useMemo(() => (listOf(view) ? all.filter((t) => t.completed && t.listId === view).sort(compareTasks) : []), [all, view, lists]) // eslint-disable-line react-hooks/exhaustive-deps

  // Arbre : les sous-tâches se rangent sous leur parent (présent dans la même liste affichée)
  const rows = useMemo(() => {
    const uids = new Map(visible.map((t) => [t.uid, t]))
    const children = new Map<string, Task[]>()
    const roots: Task[] = []
    for (const t of visible) {
      const parent = t.parentUid ? uids.get(t.parentUid) : undefined
      if (parent && parent.id !== t.id && parent.listId === t.listId && view !== 'done') {
        const arr = children.get(parent.uid) ?? []
        arr.push(t)
        children.set(parent.uid, arr)
      } else roots.push(t)
    }
    const out: { task: Task; depth: number }[] = []
    const walk = (t: Task, depth: number, seen: Set<string>): void => {
      if (seen.has(t.uid)) return
      seen.add(t.uid)
      out.push({ task: t, depth })
      for (const c of children.get(t.uid) ?? []) walk(c, Math.min(depth + 1, 3), seen)
    }
    for (const r of roots) walk(r, 0, new Set())
    return out
  }, [visible, view])

  const selected = all.find((t) => t.id === selectedId)

  // ── Actions ──
  const toggle = (t: Task): void => {
    const timer = pending.get(t.id)
    if (timer) {
      // Recoché pendant le délai : on annule
      clearTimeout(timer)
      setPending((p) => {
        const n = new Map(p)
        n.delete(t.id)
        return n
      })
      return
    }
    if (t.completed) {
      void update(t.id, { completed: false })
      return
    }
    const timeout = setTimeout(async () => {
      setPending((p) => {
        const n = new Map(p)
        n.delete(t.id)
        return n
      })
      const done = await update(t.id, { completed: true })
      undoRef.current.set(t.id, done)
    }, COMPLETE_DELAY)
    setPending((p) => new Map(p).set(t.id, timeout))
    toast.success(tr.completed, {
      label: tr.undo,
      run: () => {
        clearTimeout(timeout)
        setPending((p) => {
          const n = new Map(p)
          n.delete(t.id)
          return n
        })
        const done = undoRef.current.get(t.id)
        if (done) void update(done.id, { completed: false })
      }
    })
  }
  const undoRef = useRef(new Map<string, Task | undefined>())

  const remove = async (t: Task): Promise<void> => {
    const ok = await confirmDialog({ title: tr.deleteTitle, message: tr.deleteMessage(t.summary), confirmLabel: common.delete, danger: true })
    if (!ok) return
    try {
      await invoke('tasks:delete', { listId: t.listId, id: t.id, etag: t.etag })
      tasksQ.setData((prev) => (prev ?? []).filter((x) => x.id !== t.id))
      setSelectedId((cur) => (cur === t.id ? undefined : cur))
    } catch (e) {
      toast.error(e)
    }
  }

  const add = async (text: string, extra: Partial<TaskInput> = {}): Promise<void> => {
    const listId = extra.listId ?? defaultList()
    if (!listId) return toast.error(new Error(tr.noWritableList))
    const parsed = parseQuickAdd(text)
    const due = parsed.due ?? (view === 'today' ? ymd(new Date()) : undefined)
    const t = await save({ listId, summary: parsed.summary, due, completed: false, priority: 0, categories: [], ...extra })
    if (t && !extra.parentUid) setSelectedId(undefined)
  }

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    try {
      const [l, t] = await Promise.all([invoke('tasks:listLists', true), invoke('tasks:list')])
      listsQ.setData(l)
      tasksQ.setData(t)
    } catch (e) {
      toast.error(e)
    } finally {
      setRefreshing(false)
    }
  }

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

function TaskDetail({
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
