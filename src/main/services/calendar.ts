import type { DAVCalendar } from 'tsdav'
import type { Handlers } from '@shared/ipc'
import type { CalendarEvent, CalendarInfo } from '@shared/types'
import { listAccounts } from '../store/accounts'
import { emit } from '../ipc'
import { displayName, getDav } from './dav/client'
import { t as dm, type DavAction } from './dav/i18n'
import { createEventIcs, excludeOccurrence, expandEvents, updateEventIcs } from './dav/ical'

/**
 * Calendriers CalDAV, tous comptes confondus.
 * Les calendriers sont mis en cache en mémoire ; les événements sont lus à la demande par plage de dates.
 */
const PALETTE = ['#4f7cff', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#d6409f', '#0090ff']

interface CalEntry {
  info: CalendarInfo
  raw: DAVCalendar
}

let calendars: CalEntry[] | undefined
/** Dernière version connue de chaque objet (pour les modifications) */
const objects = new Map<string, { data: string; etag?: string; calendarId: string }>()

function normalizeColor(c: string | undefined, i: number): string {
  if (c && /^#[0-9a-f]{6}/i.test(c)) return c.slice(0, 7)
  return PALETTE[i % PALETTE.length]
}

async function loadCalendars(refresh = false): Promise<CalEntry[]> {
  if (calendars && !refresh) return calendars
  const out: CalEntry[] = []
  for (const account of listAccounts()) {
    if (!account.dav?.caldavUrl) continue
    try {
      const dav = await getDav(account.id, 'caldav')
      const list = await dav.fetchCalendars()
      for (const raw of list) {
        if (raw.components && !raw.components.includes('VEVENT')) continue
        out.push({
          raw,
          info: {
            id: raw.url,
            accountId: account.id,
            name: displayName(raw.displayName, raw.url),
            color: normalizeColor(raw.calendarColor, out.length),
            readOnly: false
          }
        })
      }
    } catch (err) {
      console.warn(`[calendar] ${account.name}:`, (err as Error).message)
      // Erreur passagère : on garde les calendriers connus de ce compte
      out.push(...(calendars ?? []).filter((c) => c.info.accountId === account.id))
    }
  }
  calendars = out
  return out
}

async function entry(calendarId: string): Promise<CalEntry> {
  const e = (await loadCalendars()).find((c) => c.info.id === calendarId) ?? (await loadCalendars(true)).find((c) => c.info.id === calendarId)
  if (!e) throw new Error(dm.calendarNotFound)
  return e
}

async function getObject(cal: CalEntry, url: string): Promise<{ data: string; etag?: string }> {
  const cached = objects.get(url)
  if (cached) return cached
  const dav = await getDav(cal.info.accountId, 'caldav')
  const [obj] = await dav.fetchCalendarObjects({ calendar: cal.raw, objectUrls: [url] })
  if (!obj || typeof obj.data !== 'string') throw new Error(dm.eventNotFound)
  return { data: obj.data, etag: obj.etag }
}

function checkResponse(res: Response, action: DavAction): void {
  if (res.ok) return
  if (res.status === 412) throw new Error(dm.eventModifiedElsewhere)
  if (res.status === 403) throw new Error(dm.calendarReadOnly)
  throw new Error(dm.refused(action, res.status))
}

/**
 * Adresses de l'utilisateur (tous comptes : adresse mail, identifiant DAV en forme d'adresse) : sert à savoir
 * s'il est l'organisateur d'un événement modifié (seul l'organisateur incrémente SEQUENCE, RFC 5546 §2.1.4).
 */
function ownAddresses(): string[] {
  const out = new Set<string>()
  for (const a of listAccounts()) {
    for (const v of [a.mail?.email, a.dav?.username]) {
      const x = v?.trim().toLowerCase()
      if (x && x.includes('@')) out.add(x)
    }
  }
  return [...out]
}

export function resetCalendarCache(): void {
  calendars = undefined
  objects.clear()
}

export const calendarHandlers: Partial<Handlers> = {
  'calendar:listCalendars': async (refresh) => (await loadCalendars(refresh)).map((c) => c.info),

  'calendar:listEvents': async ({ from, to, calendarIds }) => {
    const cals = (await loadCalendars()).filter((c) => !calendarIds || calendarIds.includes(c.info.id))
    const fromD = new Date(from)
    const toD = new Date(to)
    const results = await Promise.all(
      cals.map(async (cal) => {
        try {
          const dav = await getDav(cal.info.accountId, 'caldav')
          const objs = await dav.fetchCalendarObjects({
            calendar: cal.raw,
            timeRange: { start: fromD.toISOString(), end: toD.toISOString() }
          })
          const events: CalendarEvent[] = []
          for (const o of objs) {
            if (typeof o.data !== 'string') continue
            objects.set(o.url, { data: o.data, etag: o.etag, calendarId: cal.info.id })
            try {
              events.push(
                ...expandEvents(o.data, { url: o.url, etag: o.etag, calendarId: cal.info.id, accountId: cal.info.accountId }, fromD, toD)
              )
            } catch (err) {
              console.warn('[calendar] objet illisible', o.url, (err as Error).message)
            }
          }
          return events
        } catch (err) {
          console.warn(`[calendar] ${cal.info.name}:`, (err as Error).message)
          return []
        }
      })
    )
    return results.flat().sort((a, b) => a.start.localeCompare(b.start))
  },

  'calendar:saveEvent': async (input) => {
    const cal = await entry(input.calendarId)
    const dav = await getDav(cal.info.accountId, 'caldav')
    let url: string
    let ics: string
    if (input.url) {
      const current = await getObject(cal, input.url)
      ics = updateEventIcs(current.data, input, ownAddresses())
      const res = await dav.updateCalendarObject({ calendarObject: { url: input.url, data: ics, etag: input.etag ?? current.etag } })
      checkResponse(res, 'update')
      url = input.url
    } else {
      const created = createEventIcs(input)
      ics = created.ics
      const filename = `${created.uid}.ics`
      const res = await dav.createCalendarObject({ calendar: cal.raw, filename, iCalString: ics })
      checkResponse(res, 'create')
      url = new URL(filename, cal.info.id.endsWith('/') ? cal.info.id : cal.info.id + '/').href
    }
    const [fresh] = await dav.fetchCalendarObjects({ calendar: cal.raw, objectUrls: [url] }).catch(() => [])
    const data = typeof fresh?.data === 'string' ? fresh.data : ics
    objects.set(url, { data, etag: fresh?.etag, calendarId: cal.info.id })
    emit('calendar:changed', {})
    const start = new Date(input.start)
    const [first] = expandEvents(
      data,
      { url, etag: fresh?.etag, calendarId: cal.info.id, accountId: cal.info.accountId },
      new Date(start.getTime() - 366 * 86400_000),
      new Date(start.getTime() + 366 * 86400_000)
    )
    return first
  },

  'calendar:deleteEvent': async ({ calendarId, url, etag, onlyOccurrence }) => {
    const cal = await entry(calendarId)
    const dav = await getDav(cal.info.accountId, 'caldav')
    if (onlyOccurrence) {
      const current = await getObject(cal, url)
      const res = await dav.updateCalendarObject({
        calendarObject: { url, data: excludeOccurrence(current.data, onlyOccurrence), etag: etag ?? current.etag }
      })
      checkResponse(res, 'delete')
    } else {
      const res = await dav.deleteCalendarObject({ calendarObject: { url, etag } })
      if (res.status !== 404) checkResponse(res, 'delete')
    }
    objects.delete(url)
    emit('calendar:changed', {})
  }
}

// ───────────────────────────── Invitations iMIP (services/invites.ts) ─────────────────────────────

/** Calendriers d'événements modifiables, avec l'objet tsdav (recherche par UID, écriture directe) */
export async function writableCalendars(refresh = false): Promise<{ info: CalendarInfo; raw: DAVCalendar }[]> {
  return (await loadCalendars(refresh)).filter((c) => !c.info.readOnly)
}

/** Oublie la version en cache d'un objet modifié hors de ce service (sinon la prochaine modification partirait d'un ETag périmé) */
export function forgetCalendarObject(url: string): void {
  objects.delete(url)
}
