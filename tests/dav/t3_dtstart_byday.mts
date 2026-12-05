// DTSTART hors BYDAY : RFC 5545 §3.8.5.3 (DTSTART = première occurrence, comptée dans COUNT) vs ical.js
import { updateEventIcs, expandEvents } from '../../src/main/services/dav/ical.ts'
import { check, done, ctx, ics, wd } from './h.mts'
const tz = 'Europe/Zurich'
const d = (rrule: string) => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR', 'BEGIN:VEVENT', 'UID:x@example.com', 'DTSTAMP:20260101T000000Z',
  'SUMMARY:S', 'DTSTART:20260320T080000Z', 'DTEND:20260320T090000Z', `RRULE:${rrule}`, 'END:VEVENT', 'END:VCALENDAR')
// Série existante tous les jours (BYDAY 7 jours) commençant vendredi 20/03 ; l'utilisateur décoche le vendredi depuis une occurrence (mardi 24/03)
const src = d('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU')
const occ = expandEvents(src, ctx, new Date('2026-03-24T00:00:00Z'), new Date('2026-03-25T00:00:00Z'))[0]
const out = updateEventIcs(src, { calendarId: 'c', url: ctx.url, summary: 'S', start: occ.start, end: occ.end, allDay: false, alarms: [], attendees: [],
  rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU', recurrenceId: occ.recurrenceId } as never)
check('C15 DTSTART avancé du vendredi 20/03 au samedi 21/03 (premier jour retenu)', /DTSTART:20260321T080000Z/.test(out) && /DTEND:20260321T090000Z/.test(out), out.match(/DT(START|END).*/g))
const all = expandEvents(out, ctx, new Date('2026-03-19T00:00:00Z'), new Date('2026-03-29T00:00:00Z'))
check('C15 aucun vendredi, première occurrence le 21/03', !all.some(o => wd(o.start, 'UTC') === 'Fri') && all[0]?.start.startsWith('2026-03-21'), all.map(o => o.start.slice(0, 10)))
// règle inchangée (seul le titre change) : DTSTART hors BYDAY laissé tel quel
const keep = updateEventIcs(src.replace('BYDAY=MO,TU,WE,TH,FR,SA,SU', 'BYDAY=MO,TU,WE,TH,SA,SU'), { calendarId: 'c', url: ctx.url, summary: 'Autre', start: occ.start, end: occ.end, allDay: false, alarms: [], attendees: [],
  rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU', recurrenceId: occ.recurrenceId } as never)
check('C15 règle inchangée : DTSTART non déplacé', /DTSTART:20260320T080000Z/.test(keep), keep.match(/DTSTART.*/g))
// heure murale du fuseau de l'événement : série TZID Sydney 08:00 un vendredi -> samedi 08:00 Sydney
const syd = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR', 'BEGIN:VEVENT', 'UID:y@example.com', 'DTSTAMP:20260101T000000Z',
  'SUMMARY:S', 'DTSTART;TZID=Australia/Sydney:20260320T080000', 'DTEND;TZID=Australia/Sydney:20260320T090000', 'RRULE:FREQ=WEEKLY;COUNT=6', 'END:VEVENT', 'END:VCALENDAR')
const so = expandEvents(syd, ctx, new Date('2026-03-19T00:00:00Z'), new Date('2026-03-21T00:00:00Z'))[0]
const su = updateEventIcs(syd, { calendarId: 'c', url: ctx.url, summary: 'S', start: so.start, end: so.end, allDay: false, alarms: [], attendees: [], rrule: 'FREQ=WEEKLY;COUNT=6;BYDAY=MO,SA', recurrenceId: so.recurrenceId } as never)
check('C15 avance en heure murale du TZID (samedi 21/03 08:00 Sydney)', /DTSTART;TZID=Australia\/Sydney:20260321T080000/.test(su) && /DTEND;TZID=Australia\/Sydney:20260321T090000/.test(su), su.match(/DT(START|END).*/g))
// COUNT : RFC compte DTSTART
const c = expandEvents(d('FREQ=WEEKLY;BYDAY=MO;COUNT=3'), ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z'))
console.log('  info : COUNT=3 BYDAY=MO DTSTART vendredi -> ical.js', c.map(o => o.start.slice(0, 10)).join(' '), '(RFC : ven 20/03 + 2 lundis)')
done()
