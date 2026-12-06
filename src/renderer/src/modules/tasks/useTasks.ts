import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Task, TaskInput, TaskList } from '@shared/types'
import { confirmDialog } from '@/ui'
import { invoke } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { useAsync, useIpcEvent } from '@/core/hooks'
import { common } from '@/core/i18n'
import { compareTasks, isDueByToday, parseQuickAdd, toInput, ymd } from './utils'
import { t as tr } from './i18n'

export type View = 'today' | 'planned' | 'all' | 'done' | string

/** Délai avant d'enregistrer une tâche cochée (laisse le temps d'annuler) */
const COMPLETE_DELAY = 3500

export interface Tasks {
  listsQ: { loading: boolean; error?: Error; data?: TaskList[] }
  tasksQ: { loading: boolean; error?: Error }
  lists: TaskList[]
  all: Task[]
  view: View
  setView: (v: View) => void
  selectedId?: string
  setSelectedId: (id: string | undefined) => void
  selected?: Task
  setTargetList: (id: string) => void
  draft: string
  setDraft: (v: string) => void
  refreshing: boolean
  pending: Map<string, ReturnType<typeof setTimeout>>
  showDone: boolean
  setShowDone: (fn: (v: boolean) => boolean) => void
  /** Champ de saisie rapide : posé par la vue, pris en focus par le hook (⌘K « Nouvelle tâche ») */
  quickRef: RefObject<HTMLInputElement | null>
  counts: { today: number; planned: number; all: number; byList: Map<string, number> }
  doneInList: Task[]
  rows: { task: Task; depth: number }[]
  listOf: (id: string) => TaskList | undefined
  defaultList: () => string | undefined
  update: (id: string, over: Partial<TaskInput>) => Promise<Task | undefined>
  toggle: (t: Task) => void
  remove: (t: Task) => Promise<void>
  add: (text: string, extra?: Partial<TaskInput>) => Promise<void>
  refresh: () => Promise<void>
}

export function useTasks(): Tasks {
  const nav = useApp((s) => s.nav)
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

  return {
    listsQ,
    tasksQ,
    lists,
    all,
    view,
    setView,
    selectedId,
    setSelectedId,
    selected,
    setTargetList,
    draft,
    setDraft,
    refreshing,
    pending,
    showDone,
    setShowDone,
    quickRef,
    counts,
    doneInList,
    rows,
    listOf,
    defaultList,
    update,
    toggle,
    remove,
    add,
    refresh
  }
}
