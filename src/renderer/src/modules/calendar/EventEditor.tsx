import { useEffect, useMemo, useRef, useState } from 'react'
import { addDays, addMinutes, format, parse } from 'date-fns'
import { Video, X } from 'lucide-react'
import type { Attendee, CalendarEvent, CalendarInfo } from '@shared/types'
import { useDebounced, useHotkey } from '@/core/hooks'
import { isValidEmail, locale } from '@/core/format'
import { toast, useApp, useSettings } from '@/core/store'
import { Button, Field, Modal, Toggle } from '@/ui'
import { openCategoryDialog } from './CategoryDialog'
import { autocompleteContacts, saveEvent } from './useEventEditor'
import { common } from '@/core/i18n'
import { t } from './i18n'
import {
  CATEGORY_PALETTE,
  RECURRENCE_OPTIONS,
  WEEKDAYS,
  alarmLabel,
  describeRrule,
  eventBounds,
  weekdayCode,
  weeklyDays,
  withWeeklyDays
} from './layout'

/** Valeur du menu « Récurrence » pour une règle hebdomadaire sur des jours choisis */
const DAYS_OPTION = '__days'

export interface EditorInit {
  /** Événement existant (modification) */
  event?: CalendarEvent
  /** Valeurs pour une création */
  start?: Date
  end?: Date
  allDay?: boolean
}

const ALARM_CHOICES = [5, 10, 15, 30, 60, 1440]

/** Lien de salle kMeet : nom aléatoire difficile à deviner (la salle est créée à la première connexion) */
function kmeetLink(): string {
  const alphabet = 'abcdefghijkmnopqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(14))
  const slug = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
  return `https://kmeet.infomaniak.com/${slug.slice(0, 7)}-${slug.slice(7)}`
}
const DATE = 'yyyy-MM-dd'
const TIME = 'HH:mm'

const toLocal = (date: string, time: string): Date => parse(`${date} ${time}`, `${DATE} ${TIME}`, new Date())
const toDay = (date: string): Date => parse(date, DATE, new Date())

export function EventEditor({
  init,
  calendars,
  defaultCalendarId,
  onClose,
  onSaved
}: {
  init: EditorInit
  calendars: CalendarInfo[]
  defaultCalendarId?: string
  onClose: () => void
  onSaved: () => void
}) {
  const ev = init.event
  const writable = calendars.filter((c) => !c.readOnly)

  const initial = useMemo(() => {
    if (ev) {
      const { start, end } = eventBounds(ev)
      return {
        allDay: ev.allDay,
        start,
        end: ev.allDay ? addDays(end, -1) : end
      }
    }
    const start = init.start ?? new Date()
    return { allDay: !!init.allDay, start, end: init.end ?? addMinutes(start, 60), ...(init.allDay && init.end ? { end: addDays(init.end, -1) } : {}) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [summary, setSummary] = useState(ev?.summary ?? '')
  const [calendarId, setCalendarId] = useState(
    ev?.calendarId ?? (writable.find((c) => c.id === defaultCalendarId) ?? writable[0])?.id ?? ''
  )
  const [allDay, setAllDay] = useState(initial.allDay)
  const [startDate, setStartDate] = useState(format(initial.start, DATE))
  const [startTime, setStartTime] = useState(format(initial.start, TIME))
  const [endDate, setEndDate] = useState(format(initial.end, DATE))
  const [endTime, setEndTime] = useState(format(initial.end, TIME))
  const [rrule, setRrule] = useState((ev?.rrule ?? '').replace(/^RRULE:/i, ''))
  const [location, setLocation] = useState(ev?.location ?? '')
  const [description, setDescription] = useState(ev?.description ?? '')
  const [alarms, setAlarms] = useState<number[]>(ev?.alarms ?? [])
  const [attendees, setAttendees] = useState<Attendee[]>(ev?.attendees ?? [])
  const calSettings = useSettings().calendar
  const definedCategories = calSettings.categories
  // Nouvel événement : catégorie par défaut des réglages (si elle existe toujours)
  const [categories, setCategories] = useState<string[]>(() => {
    if (ev) return ev.categories
    const def = definedCategories.find((c) => c.name.toLowerCase() === calSettings.defaultCategory.toLowerCase())
    return def ? [def.name] : []
  })
  const updateSettings = useApp((st) => st.updateSettings)
  const [saving, setSaving] = useState(false)
  const pendingAttendee = useRef('')

  const isOccurrence = !!ev && !!(ev.recurrenceId || ev.isRecurring)
  /** Occurrence déjà modifiée individuellement : seule elle change, sa récurrence n'est pas modifiable */
  const isException = !!ev?.isException

  /** La fin suit le début en conservant la durée */
  const changeStart = (date: string, time: string): void => {
    const oldStart = allDay ? toDay(startDate) : toLocal(startDate, startTime)
    const oldEnd = allDay ? toDay(endDate) : toLocal(endDate, endTime)
    const dur = oldEnd.getTime() - oldStart.getTime()
    setStartDate(date)
    setStartTime(time)
    const ns = allDay ? toDay(date) : toLocal(date, time)
    if (Number.isNaN(ns.getTime()) || Number.isNaN(dur)) return
    const ne = new Date(ns.getTime() + Math.max(0, dur))
    setEndDate(format(ne, DATE))
    setEndTime(format(ne, TIME))
  }

  const save = async (): Promise<void> => {
    if (saving) return
    if (!calendarId) return toast.error(new Error(t.errPickCalendar))
    if (!startDate || !endDate) return toast.error(new Error(t.errIncompleteDates))
    // Récurrence sur des jours choisis : la série doit commencer un de ces jours (sinon le premier jour
    // apparaîtrait quand même, iCalendar comptant toujours DTSTART comme une occurrence)
    const shift = isOccurrence ? 0 : firstDayShift
    const sd = shift ? format(addDays(toDay(startDate), shift), DATE) : startDate
    const ed = shift ? format(addDays(toDay(endDate), shift), DATE) : endDate
    let start: string
    let end: string
    if (allDay) {
      if (toDay(ed) < toDay(sd)) return toast.error(new Error(t.errEndAfterStart))
      start = sd
      end = format(addDays(toDay(ed), 1), DATE)
    } else {
      const s = toLocal(sd, startTime || '00:00')
      const e = toLocal(ed, endTime || '00:00')
      if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return toast.error(new Error(t.errInvalidDate))
      if (e < s) return toast.error(new Error(t.errEndAfterStart))
      start = s.toISOString()
      end = e.toISOString()
    }
    setSaving(true)
    try {
      await saveEvent({
        calendarId,
        url: ev?.url,
        etag: ev?.etag,
        uid: ev?.uid,
        summary: summary.trim() || t.untitled,
        description: description.trim() || undefined,
        location: location.trim() || undefined,
        start,
        end,
        allDay,
        rrule: rrule || undefined,
        alarms,
        attendees: withPending(attendees, pendingAttendee.current),
        categories,
        recurrenceId: ev?.recurrenceId
      })
      onSaved()
    } catch (e) {
      toast.error(e)
      setSaving(false)
    }
  }

  useHotkey('mod+enter', () => void save(), { allowInInputs: true })

  const startDay = toDay(startDate)
  /** Jours de la récurrence hebdomadaire (null : autre type de récurrence) */
  const days = useMemo(() => (Number.isNaN(startDay.getTime()) ? null : weeklyDays(rrule, startDay)), [rrule, startDate])
  const known = RECURRENCE_OPTIONS.some((o) => o.value === rrule)
  const selectValue = known ? rrule : days ? DAYS_OPTION : rrule
  const recurrenceOptions = useMemo(() => {
    const opts = [...RECURRENCE_OPTIONS, { value: DAYS_OPTION, label: t.someDays }]
    return known || days ? opts : [...opts, { value: rrule, label: t.custom(describeRrule(rrule)) }]
  }, [rrule, known, days])
  const chooseRecurrence = (value: string): void => {
    // Par défaut tous les jours cochés : il suffit de décocher ceux à exclure (ex. le vendredi)
    setRrule(value === DAYS_OPTION ? withWeeklyDays(rrule, WEEKDAYS.map((w) => w.code)) : value)
  }
  const toggleDay = (code: string): void => {
    if (!days) return
    const next = days.includes(code) ? days.filter((d) => d !== code) : [...days, code]
    if (next.length === 0) return
    setRrule(withWeeklyDays(rrule, next))
  }
  /** Décalage (jours) jusqu'au premier jour choisi, si la date de début n'en fait pas partie */
  const firstDayShift = useMemo(() => {
    if (!days || Number.isNaN(startDay.getTime()) || days.includes(weekdayCode(startDay))) return 0
    for (let i = 1; i < 7; i++) if (days.includes(weekdayCode(addDays(startDay, i)))) return i
    return 0
  }, [days, startDate])

  const addCategory = async (value: string): Promise<void> => {
    if (!value) return
    let name = value
    if (value === '__new') {
      const created = await openCategoryDialog({
        title: t.newCategoryTitle,
        suggestedColor: CATEGORY_PALETTE[definedCategories.length % CATEGORY_PALETTE.length],
        taken: definedCategories.map((c) => c.name)
      })
      if (!created) return
      name = created.name
      await updateSettings({ calendar: { categories: [...definedCategories, created] } })
    }
    if (!categories.some((c) => c.toLowerCase() === name.toLowerCase())) setCategories([...categories, name])
  }
  const categoryColor = (name: string): string | undefined => definedCategories.find((c) => c.name.toLowerCase() === name.toLowerCase())?.color

  const availableAlarms = ALARM_CHOICES.filter((a) => !alarms.includes(a))

  return (
    <Modal
      title={ev ? t.editEvent : t.cmdNew}
      width={580}
      onClose={onClose}
      footer={
        <>
          <span className="faint cal-ed-hint">{t.saveHint}</span>
          <div className="spacer" />
          <Button onClick={onClose}>{common.cancel}</Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            {common.save}
          </Button>
        </>
      }
    >
      <div className="cal-ed">
        <input
          className="input cal-ed-title"
          placeholder={t.titlePlaceholder}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          autoFocus
        />

        <Field label={t.calendar}>
          <select className="select" value={calendarId} onChange={(e) => setCalendarId(e.target.value)} disabled={!!ev}>
            {(ev ? calendars : writable).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>

        <div className="row">
          <Toggle checked={allDay} onChange={setAllDay} label={t.allDay} />
          <span>{t.allDay}</span>
        </div>

        <div className="cal-ed-dates">
          <Field label={t.start}>
            <div className="row">
              <input type="date" className="input grow" value={startDate} onChange={(e) => changeStart(e.target.value, startTime)} />
              {!allDay && <input type="time" className="input" value={startTime} onChange={(e) => changeStart(startDate, e.target.value)} />}
            </div>
          </Field>
          <Field label={allDay ? t.endIncluded : t.end}>
            <div className="row">
              <input type="date" className="input grow" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />
              {!allDay && <input type="time" className="input" value={endTime} onChange={(e) => setEndTime(e.target.value)} />}
            </div>
          </Field>
        </div>

        <Field
          label={t.recurrence}
          hint={
            isException
              ? t.recurrenceException
              : isOccurrence ? t.recurrenceSeries : undefined
          }
        >
          <select className="select" value={selectValue} disabled={isException} onChange={(e) => chooseRecurrence(e.target.value)}>
            {recurrenceOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {days && !isException && (
            <div className="cal-ed-days" role="group" aria-label={t.weekdaysGroup}>
              {WEEKDAYS.map((w) => (
                <button
                  key={w.code}
                  type="button"
                  className={`cal-ed-day ${days.includes(w.code) ? 'on' : ''}`}
                  title={w.name}
                  aria-pressed={days.includes(w.code)}
                  onClick={() => toggleDay(w.code)}
                >
                  {w.short}
                </button>
              ))}
              <span className="faint cal-ed-days-text">{describeRrule(rrule)}</span>
            </div>
          )}
          {firstDayShift > 0 && !isException && (
            <div className="faint cal-ed-days-text">
              {isOccurrence
                ? t.dayNotChosenOccurrence(format(startDay, 'EEEE', { locale }))
                : t.dayNotChosen(format(startDay, t.dayLong, { locale }), format(addDays(startDay, firstDayShift), t.dayLong, { locale }))}
            </div>
          )}
        </Field>

        <Field label={t.categories}>
          <div className="cal-chips">
            {categories.map((c) => (
              <span key={c} className="chip">
                <i className="dot" style={{ background: categoryColor(c) ?? 'var(--text-faint)' }} />
                {c}
                <button className="cal-chip-x" aria-label={t.removeItem(c)} onClick={() => setCategories(categories.filter((x) => x !== c))}>
                  <X size={11} />
                </button>
              </span>
            ))}
            <select className="select cal-alarm-add" value="" onChange={(e) => void addCategory(e.target.value)}>
              <option value="">{categories.length ? t.addMore : t.noneAdd}</option>
              {definedCategories
                .filter((d) => !categories.some((c) => c.toLowerCase() === d.name.toLowerCase()))
                .map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name}
                  </option>
                ))}
              <option value="__new">{t.newCategory}</option>
            </select>
          </div>
        </Field>

        <Field label={t.location}>
          <div className="row">
            <input className="input grow" value={location} onChange={(e) => setLocation(e.target.value)} placeholder={t.addLocation} />
            {!/kmeet\.infomaniak\.com/.test(location + description) && (
              <Button
                icon={Video}
                title={t.kmeetTitle}
                onClick={() => {
                  const url = kmeetLink()
                  if (!location.trim()) setLocation(url)
                  setDescription((d) => `${d.trim() ? d.trim() + '\n\n' : ''}${t.kmeetJoin(url)}`)
                }}
              >
                {t.kmeetButton}
              </Button>
            )}
          </div>
        </Field>

        <Field label={t.attendees}>
          <AttendeeInput value={attendees} onChange={setAttendees} pendingRef={pendingAttendee} />
        </Field>

        <Field label={t.reminders}>
          <div className="cal-chips">
            {alarms.map((a) => (
              <span key={a} className="chip">
                {alarmLabel(a)}
                <button className="cal-chip-x" aria-label={t.remove} onClick={() => setAlarms(alarms.filter((x) => x !== a))}>
                  <X size={11} />
                </button>
              </span>
            ))}
            {availableAlarms.length > 0 && (
              <select
                className="select cal-alarm-add"
                value=""
                onChange={(e) => e.target.value && setAlarms([...alarms, Number(e.target.value)].sort((x, y) => x - y))}
              >
                <option value="">{alarms.length ? t.addReminder : t.noReminderAdd}</option>
                {availableAlarms.map((a) => (
                  <option key={a} value={a}>
                    {alarmLabel(a)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </Field>

        <Field label={t.description}>
          <textarea className="textarea" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

/** Ajoute l'adresse en cours de saisie (non validée par Entrée) si elle est valide */
function withPending(list: Attendee[], text: string): Attendee[] {
  const e = text.trim()
  if (!isValidEmail(e) || list.some((a) => a.email.toLowerCase() === e.toLowerCase())) return list
  return [...list, { email: e, status: 'NEEDS-ACTION' }]
}

function AttendeeInput({
  value,
  onChange,
  pendingRef
}: {
  value: Attendee[]
  onChange: (v: Attendee[]) => void
  pendingRef: React.MutableRefObject<string>
}) {
  const [text, setTextState] = useState('')
  const setText = (t: string): void => {
    pendingRef.current = t
    setTextState(t)
  }
  const [suggestions, setSuggestions] = useState<{ name?: string; address: string }[]>([])
  const [open, setOpen] = useState(false)
  const q = useDebounced(text.trim(), 200)
  const seq = useRef(0)

  useEffect(() => {
    if (q.length < 2) return setSuggestions([])
    const id = ++seq.current
    autocompleteContacts(q)
      .then((r) => id === seq.current && setSuggestions(r.filter((s) => !value.some((a) => a.email.toLowerCase() === s.address.toLowerCase())).slice(0, 6)))
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const add = (email: string, name?: string): void => {
    const e = email.trim().replace(/^<|>$/g, '')
    if (!e) return
    if (!isValidEmail(e)) return toast.error(new Error(t.invalidAddress(e)))
    if (!value.some((a) => a.email.toLowerCase() === e.toLowerCase())) onChange([...value, { email: e, name, status: 'NEEDS-ACTION' }])
    setText('')
    setSuggestions([])
  }

  return (
    <div className="cal-att">
      {value.length > 0 && (
        <div className="cal-chips">
          {value.map((a) => (
            <span key={a.email} className="chip" title={a.email}>
              {a.name || a.email}
              <button className="cal-chip-x" aria-label={t.remove} onClick={() => onChange(value.filter((x) => x.email !== a.email))}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        className="input"
        value={text}
        placeholder={t.addEmail}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
            e.preventDefault()
            if (text.trim()) add(text)
          } else if (e.key === ',' || e.key === ';') {
            e.preventDefault()
            add(text)
          } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
        }}
      />
      {open && suggestions.length > 0 && (
        <div className="cal-suggest">
          {suggestions.map((s) => (
            <button key={s.address} onMouseDown={(e) => e.preventDefault()} onClick={() => add(s.address, s.name)}>
              <strong>{s.name || s.address}</strong>
              {s.name && <span className="muted">{s.address}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
