// Séries flottantes ou journée entière converties en UTC à la modification : dérive au changement d'heure
import { updateEventIcs, expandEvents, createEventIcs } from '../../src/main/services/dav/ical.ts'
import { check, done, ctx, ics, wall } from './h.mts'
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
const cal = (...ev: string[]) => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR', 'BEGIN:VEVENT', 'UID:f@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:S', ...ev, 'END:VEVENT', 'END:VCALENDAR')
const inp = (o: Record<string, unknown>) => ({ calendarId: 'c', url: ctx.url, allDay: false, alarms: [], attendees: [], ...o }) as never
const hours = (data: string) => [...new Set(expandEvents(data, ctx, new Date(2026, 0, 1), new Date(2026, 11, 31)).map(o => wall(o.start, tz).slice(-5)))]
// 1. Série flottante 09:00 tous les lundis : on ne change QUE le titre
const f = cal('DTSTART:20260105T090000', 'DTEND:20260105T100000', 'RRULE:FREQ=WEEKLY;COUNT=52')
check('avant : toujours 09:00', JSON.stringify(hours(f)) === '["09:00"]', hours(f))
const o = expandEvents(f, ctx, new Date(2026, 0, 5), new Date(2026, 0, 6))[0]
const fu = updateEventIcs(f, inp({ summary: 'Nouveau titre', start: o.start, end: o.end, rrule: o.rrule }))
check('après changement de titre : toujours 09:00', JSON.stringify(hours(fu)) === '["09:00"]', [hours(fu), fu.match(/DTSTART.*/g)])
// 2. Série journée entière convertie en horaire 09:00
const a = cal('DTSTART;VALUE=DATE:20260105', 'DTEND;VALUE=DATE:20260106', 'RRULE:FREQ=WEEKLY;COUNT=52')
const au = updateEventIcs(a, inp({ summary: 'S', start: new Date(2026, 0, 5, 9).toISOString(), end: new Date(2026, 0, 5, 10).toISOString(), rrule: 'FREQ=WEEKLY;COUNT=52' }))
check('journée entière -> 09:00 : toujours 09:00', JSON.stringify(hours(au)) === '["09:00"]', [hours(au), au.match(/DTSTART.*/g)])
// 3. Gap de printemps : création à 01:30 (heure qui précède le passage à l'heure d'été) — America/New_York le 08/03/2026
if (tz === 'America/New_York') {
  const ms = Date.UTC(2026, 2, 8, 6, 30)
  const c = createEventIcs({ calendarId: 'c', summary: 'x', start: new Date(ms).toISOString(), end: new Date(ms + 1800e3).toISOString(), allDay: false, rrule: 'FREQ=DAILY;COUNT=3', alarms: [], attendees: [] }).ics
  check('création 01:30 EST le 08/03 : DTSTART 01:30 (pas 02:30, heure inexistante)', /DTSTART;TZID=America\/New_York:20260308T013000/.test(c), c.match(/DTSTART;TZID.*/g))
}
done()
