import { useCallback, useEffect, useMemo, useState } from 'react'
import { addDays, endOfDay, format, startOfDay } from 'date-fns'
import type { CalendarEvent, KchatChannel, MessageSummary, ReplyTrackItem, Task } from '@shared/types'
import { spamKey } from '@shared/spam'
import { invoke } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { locale } from '@/core/format'
import { toast, useAccounts, useApp, useSettings } from '@/core/store'
import { useTracking } from '@/modules/mail/tracking'
import { useTriage } from '@/modules/mail/triage'
import { isDueByToday, isOverdue } from '@/modules/tasks/utils'
import { t } from './i18n'

/**
 * Module Aujourd'hui : agenda du jour et de demain, tâches du jour ou en retard, mails à traiter (tri par l'IA, suivi des
 * réponses) et mentions kChat, lus dans les modules existants. Rien n'est envoyé à l'IA sauf « Résumer ma journée ».
 * Une section dont la source n'a pas répondu est signalée, jamais remplacée par un message d'erreur.
 */

const INBOX_COUNT = 60
const MAX_MAILS = 8
const MAX_CHAT = 6
const REFRESH_MS = 5 * 60_000

export type Section = 'agenda' | 'tasks' | 'mails' | 'chat'

const dayStart = (d: Date): number => startOfDay(d).getTime()

/** Un événement rencontre-t-il le jour donné ? (journée entière : `end` exclusif, minuit local) */
function onDay(e: CalendarEvent, day: Date): boolean {
  const from = dayStart(day)
  const to = endOfDay(day).getTime()
  const start = e.allDay ? new Date(`${e.start}T00:00:00`).getTime() : Date.parse(e.start)
  const end = e.allDay ? new Date(`${e.end}T00:00:00`).getTime() : Date.parse(e.end)
  return start <= to && (end > from || start === end)
}

export function useToday() {
  const accounts = useAccounts()
  const settings = useSettings()
  const navigate = useApp((s) => s.navigate)
  const tracking = useTracking((s) => s.state)
  const badges = useTriage((s) => s.badges)
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [inbox, setInbox] = useState<MessageSummary[]>([])
  const [channels, setChannels] = useState<KchatChannel[]>([])
  const [failed, setFailed] = useState<Section[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [brief, setBrief] = useState<{ text?: string; busy: boolean }>()

  const hasDav = accounts.some((a) => a.dav?.caldavUrl)
  const mailAccounts = accounts.filter((a) => a.mail)
  const triageOn = settings.ai.triage.enabled && settings.ai.provider !== 'none' && !!settings.ai.model
  const kchatOn = !!settings.kchat.team && !!settings.modules.find((m) => m.id === 'kchat')?.enabled
  const aiOn = settings.ai.provider !== 'none' && !!settings.ai.model
  const hidden = useMemo(() => new Set(settings.calendar.hiddenCalendars), [settings.calendar.hiddenCalendars])
  const excluded = settings.ai.triage.excludedAccounts

  const load = useCallback(async (): Promise<void> => {
    const now = new Date()
    const bad: Section[] = []
    const run = async <T,>(section: Section, enabled: boolean, job: () => Promise<T>, apply: (v: T) => void): Promise<void> => {
      if (!enabled) return apply([] as unknown as T)
      try {
        apply(await job())
      } catch {
        bad.push(section)
      }
    }
    await Promise.all([
      run('agenda', hasDav, () => invoke('calendar:listEvents', { from: startOfDay(now).toISOString(), to: endOfDay(addDays(now, 1)).toISOString() }), setEvents),
      run('tasks', hasDav, () => invoke('tasks:list'), setTasks),
      run(
        'mails',
        triageOn,
        async () => (await Promise.all(mailAccounts.filter((a) => !excluded.includes(a.id)).map((a) => invoke('mail:listMessages', { accountId: a.id, folder: 'INBOX', offset: 0, limit: INBOX_COUNT })))).flatMap((p) => p.messages),
        setInbox
      ),
      run('chat', kchatOn, () => invoke('kchat:channels'), setChannels),
      useTracking.getState().load()
    ])
    setFailed(bad)
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasDav, triageOn, kchatOn, mailAccounts.map((a) => a.id).join(), excluded.join()])

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [load])
  useIpcEvent('calendar:changed', () => void load())
  useIpcEvent('tasks:changed', () => void load())
  useIpcEvent('mail:newMessages', () => void load())

  const today = new Date()
  const tomorrow = addDays(today, 1)
  const visible = events.filter((e) => e.status !== 'CANCELLED' && !hidden.has(e.calendarId))
  const byTime = (a: CalendarEvent, b: CalendarEvent): number => Number(b.allDay) - Number(a.allDay) || Date.parse(a.start) - Date.parse(b.start)
  const agendaToday = visible.filter((e) => onDay(e, today)).sort(byTime)
  const agendaTomorrow = visible.filter((e) => onDay(e, tomorrow) && !onDay(e, today)).sort(byTime)

  const taskLate = tasks.filter((x) => !x.completed && isOverdue(x))
  const taskToday = tasks.filter((x) => !x.completed && isDueByToday(x) && !isOverdue(x))

  // Mails à traiter : verdict « à traiter » ou priorité haute, pas encore répondus (jointure par clé, sans stockage de plus)
  const urgent = inbox
    .filter((m) => {
      const b = badges[spamKey(m)]
      return !!b && !m.answered && (b.category === 'action' || b.priority === 'high')
    })
    .sort((a, b) => Number(badges[spamKey(b)]?.priority === 'high') - Number(badges[spamKey(a)]?.priority === 'high') || b.date - a.date)
    .slice(0, MAX_MAILS)

  const toReply: ReplyTrackItem[] = Object.values(tracking.accounts).flatMap((a) => a.toReply)
  const awaiting: ReplyTrackItem[] = Object.values(tracking.accounts).flatMap((a) => a.awaiting)

  const chat = channels
    .filter((c) => c.mentions > 0 || (c.type === 'D' && c.unread > 0))
    .sort((a, b) => b.mentions - a.mentions || b.lastPostAt - a.lastPostAt)
    .slice(0, MAX_CHAT)

  const empty =
    !agendaToday.length && !agendaTomorrow.length && !taskLate.length && !taskToday.length && !urgent.length && !toReply.length && !awaiting.length && !chat.length

  const timeOf = (e: CalendarEvent): string => (e.allDay ? t.allDay : format(new Date(e.start), t.timeFormat, { locale }))
  const dayLabel = format(today, t.dayTitle, { locale })

  /** « Résumer ma journée » : les titres affichés (jamais le corps des mails) sont envoyés au fournisseur d'IA, à la demande */
  const summarize = async (): Promise<void> => {
    const lines: string[] = []
    for (const e of agendaToday) lines.push(`${t.agendaToday}: ${timeOf(e)} ${e.summary}`)
    for (const e of agendaTomorrow) lines.push(`${t.agendaTomorrow}: ${timeOf(e)} ${e.summary}`)
    for (const x of taskLate) lines.push(`${t.overdue}: ${x.summary}`)
    for (const x of taskToday) lines.push(`${t.dueToday}: ${x.summary}`)
    for (const m of urgent) lines.push(`${t.mails}: ${m.from[0]?.name || m.from[0]?.address || '?'} — ${m.subject}${badges[spamKey(m)]?.summary ? ` (${badges[spamKey(m)].summary})` : ''}`)
    for (const i of toReply) lines.push(`${t.toReply}: ${i.message.from[0]?.name || i.message.from[0]?.address || '?'} — ${i.message.subject}`)
    for (const i of awaiting) lines.push(`${t.awaiting}: ${i.message.to[0]?.name || i.message.to[0]?.address || '?'} — ${i.message.subject}`)
    for (const c of chat) lines.push(`${t.chat}: ${c.displayName} (${c.mentions > 0 ? t.mention(c.mentions) : t.unread(c.unread)})`)
    if (!lines.length) return
    setBrief({ busy: true })
    try {
      const text = await invoke('ai:run', { task: 'custom', text: `${t.briefIntro}\n${lines.join('\n')}`, instructions: t.briefInstructions })
      setBrief({ text, busy: false })
    } catch (e) {
      setBrief(undefined)
      toast.error(e)
    }
  }

  const failedNames = failed.map((s) => ({ agenda: t.sectionAgenda, tasks: t.sectionTasks, mails: t.sectionMails, chat: t.sectionChat })[s]).join(', ')

  return {
    loading,
    empty,
    dayLabel,
    agendaToday,
    agendaTomorrow,
    taskLate,
    taskToday,
    urgent,
    badges,
    toReply,
    awaiting,
    chat,
    failedNames,
    aiOn,
    brief,
    closeBrief: () => setBrief(undefined),
    summarize,
    timeOf,
    refreshing,
    refresh: () => {
      setRefreshing(true)
      void load().finally(() => setRefreshing(false))
    },
    openMessage: (m: MessageSummary) => navigate('mail', { accountId: m.accountId, folder: m.folder, uid: m.uid }),
    openChannel: (c: KchatChannel) => navigate('kchat', { channel: c.id }),
    openCalendar: () => navigate('calendar'),
    openTasks: () => navigate('tasks')
  }
}
