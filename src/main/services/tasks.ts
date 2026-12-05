import type { DAVCalendar } from 'tsdav'
import type { Handlers } from '@shared/ipc'
import type { Task, TaskList } from '@shared/types'
import { listAccounts } from '../store/accounts'
import { emit } from '../ipc'
import { displayName, getDav } from './dav/client'
import { t as dm, type DavAction } from './dav/i18n'
import { createTodoIcs, parseTodo, updateTodoIcs } from './dav/vtodo'

/**
 * Tâches : objets VTODO des collections CalDAV, tous comptes confondus.
 * Une collection est une « liste » si elle annonce VTODO dans supported-calendar-component-set
 * (ou n'annonce rien, comme certains serveurs).
 */
const PALETTE = ['#4f7cff', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#d6409f', '#0090ff']
/** Les tâches terminées plus anciennes ne sont pas renvoyées */
const COMPLETED_DAYS = 30

interface ListEntry {
  info: TaskList
  raw: DAVCalendar
}

let lists: ListEntry[] | undefined
const objects = new Map<string, { data: string; etag?: string }>()

function color(c: string | undefined, i: number): string {
  return c && /^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7) : PALETTE[i % PALETTE.length]
}

async function loadLists(refresh = false): Promise<ListEntry[]> {
  if (lists && !refresh) return lists
  const out: ListEntry[] = []
  for (const account of listAccounts()) {
    if (!account.dav?.caldavUrl) continue
    try {
      const dav = await getDav(account.id, 'caldav')
      for (const raw of await dav.fetchCalendars()) {
        if (raw.components && raw.components.length && !raw.components.includes('VTODO')) continue
        out.push({
          raw,
          info: { id: raw.url, accountId: account.id, name: displayName(raw.displayName, raw.url), color: color(raw.calendarColor, out.length), readOnly: false }
        })
      }
    } catch (err) {
      console.warn(`[tasks] ${account.name}:`, (err as Error).message)
      out.push(...(lists ?? []).filter((l) => l.info.accountId === account.id))
    }
  }
  lists = out
  return out
}

async function entry(listId: string): Promise<ListEntry> {
  const e = (await loadLists()).find((l) => l.info.id === listId) ?? (await loadLists(true)).find((l) => l.info.id === listId)
  if (!e) throw new Error(dm.taskListNotFound)
  return e
}

const VTODO_FILTER = [{ 'comp-filter': { _attributes: { name: 'VCALENDAR' }, 'comp-filter': { _attributes: { name: 'VTODO' } } } }]

async function getObject(list: ListEntry, url: string): Promise<{ data: string; etag?: string }> {
  const cached = objects.get(url)
  if (cached) return cached
  const dav = await getDav(list.info.accountId, 'caldav')
  const [obj] = await dav.fetchCalendarObjects({ calendar: list.raw, objectUrls: [url] })
  if (!obj || typeof obj.data !== 'string') throw new Error(dm.taskNotFound)
  return { data: obj.data, etag: obj.etag }
}

function check(res: Response, action: DavAction): void {
  if (res.ok) return
  if (res.status === 412) throw new Error(dm.taskModifiedElsewhere)
  if (res.status === 403) throw new Error(dm.listReadOnly)
  throw new Error(dm.refused(action, res.status))
}

export function resetTasksCache(): void {
  lists = undefined
  objects.clear()
}

export const tasksHandlers: Partial<Handlers> = {
  'tasks:listLists': async (refresh) => (await loadLists(refresh)).map((l) => l.info),

  'tasks:list': async (listId) => {
    const cutoff = Date.now() - COMPLETED_DAYS * 86_400_000
    const targets = (await loadLists()).filter((l) => !listId || l.info.id === listId)
    const results = await Promise.all(
      targets.map(async (list) => {
        try {
          const dav = await getDav(list.info.accountId, 'caldav')
          const objs = await dav.fetchCalendarObjects({ calendar: list.raw, filters: VTODO_FILTER })
          const tasks: Task[] = []
          for (const o of objs) {
            if (typeof o.data !== 'string') continue
            objects.set(o.url, { data: o.data, etag: o.etag })
            try {
              const t = parseTodo(o.data, { url: o.url, etag: o.etag, listId: list.info.id })
              if (!t || t.status === 'CANCELLED') continue
              if (t.completed && t.completedAt && new Date(t.completedAt).getTime() < cutoff) continue
              tasks.push(t)
            } catch (err) {
              console.warn('[tasks] objet illisible', o.url, (err as Error).message)
            }
          }
          return tasks
        } catch (err) {
          console.warn(`[tasks] ${list.info.name}:`, (err as Error).message)
          return []
        }
      })
    )
    return results.flat()
  },

  'tasks:save': async (input) => {
    const list = await entry(input.listId)
    const dav = await getDav(list.info.accountId, 'caldav')
    let url: string
    let ics: string
    if (input.id) {
      const current = await getObject(list, input.id)
      ics = updateTodoIcs(current.data, input)
      check(await dav.updateCalendarObject({ calendarObject: { url: input.id, data: ics, etag: input.etag ?? current.etag } }), 'update')
      url = input.id
    } else {
      const created = createTodoIcs(input)
      ics = created.ics
      const filename = `${created.uid}.ics`
      check(await dav.createCalendarObject({ calendar: list.raw, filename, iCalString: ics }), 'create')
      url = new URL(filename, list.info.id.endsWith('/') ? list.info.id : list.info.id + '/').href
    }
    const [fresh] = await dav.fetchCalendarObjects({ calendar: list.raw, objectUrls: [url] }).catch(() => [])
    const data = typeof fresh?.data === 'string' ? fresh.data : ics
    objects.set(url, { data, etag: fresh?.etag })
    emit('tasks:changed', {})
    const task = parseTodo(data, { url, etag: fresh?.etag, listId: list.info.id })
    if (!task) throw new Error(dm.taskUnreadable)
    return task
  },

  'tasks:delete': async ({ listId, id, etag }) => {
    const list = await entry(listId)
    const dav = await getDav(list.info.accountId, 'caldav')
    const res = await dav.deleteCalendarObject({ calendarObject: { url: id, etag } })
    if (res.status !== 404) check(res, 'delete')
    objects.delete(id)
    emit('tasks:changed', {})
  }
}
