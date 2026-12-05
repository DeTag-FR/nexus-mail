// Création « tous les jours sauf le vendredi » + DST, dans le fuseau système
import { createEventIcs, expandEvents } from '../../src/main/services/dav/ical.ts'
import { check, done, ctx, wall, wd } from './h.mts'
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
// Samedi 21 mars 2026, 09:00 locale (l'éditeur a déjà avancé le début du vendredi au samedi)
const localStart = new Date(2026, 2, 21, 9, 0)
const localEnd = new Date(2026, 2, 21, 10, 0)
const { ics } = createEventIcs({ calendarId: 'c', summary: 'Sauf vendredi', start: localStart.toISOString(), end: localEnd.toISOString(), allDay: false,
  rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU', alarms: [], attendees: [] })
check('TZID système écrit', tz === 'UTC' ? !/TZID=/.test(ics) : ics.includes(`DTSTART;TZID=${tz}:20260321T090000`), ics.split('\r\n').filter(l => l.startsWith('DT')))
check('pas de RDATE dans VTIMEZONE', !/^RDATE/m.test(ics))
const occ = expandEvents(ics, ctx, new Date(Date.UTC(2026, 2, 15)), new Date(Date.UTC(2026, 3, 30)))
check('aucun vendredi', occ.every(o => wd(o.start, tz) !== 'Fri'), occ.filter(o => wd(o.start, tz) === 'Fri').map(o => o.start))
check('toujours 09:00 locale (traverse le changement d’heure)', occ.every(o => new Date(o.start).getHours() === 9), occ.filter(o => new Date(o.start).getHours() !== 9).map(o => wall(o.start, tz)))
check('6 occurrences / semaine', occ.filter(o => o.start >= '2026-03-23' && o.start < '2026-03-30').length === 6, occ.length)
// Création qui commence un jour non coché (pas de décalage côté main : DTSTART compte)
const fri = createEventIcs({ calendarId: 'c', summary: 'x', start: new Date(2026, 2, 20, 9).toISOString(), end: new Date(2026, 2, 20, 10).toISOString(), allDay: false,
  rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU', alarms: [], attendees: [] }).ics
const occ2 = expandEvents(fri, ctx, new Date(Date.UTC(2026, 2, 15)), new Date(Date.UTC(2026, 3, 30)))
console.log('  info : DTSTART un vendredi non coché -> vendredis développés :', occ2.filter(o => wd(o.start, tz) === 'Fri').map(o => o.start.slice(0, 10)).join(' '))
// Sydney : avril / octobre
const s = createEventIcs({ calendarId: 'c', summary: 'x', start: new Date(2026, 3, 1, 9).toISOString(), end: new Date(2026, 3, 1, 10).toISOString(), allDay: false,
  rrule: 'FREQ=DAILY;COUNT=200', alarms: [], attendees: [] }).ics
const o3 = expandEvents(s, ctx, new Date(Date.UTC(2026, 2, 1)), new Date(Date.UTC(2026, 11, 1)))
check('quotidienne 09:00 sur 200 j (avril + octobre)', o3.length === 200 && o3.every(o => new Date(o.start).getHours() === 9), o3.filter(o => new Date(o.start).getHours() !== 9).slice(0, 3).map(o => o.start))
// Journée entière : end exclusif
const ad = createEventIcs({ calendarId: 'c', summary: 'j', start: '2026-03-29', end: '2026-03-30', allDay: true, alarms: [], attendees: [] }).ics
check('journée entière DATE', /DTSTART;VALUE=DATE:20260329/.test(ad) && /DTEND;VALUE=DATE:20260330/.test(ad), ad)
const ao = expandEvents(ad, ctx, new Date(2026, 2, 29), new Date(2026, 2, 30))
check('journée entière relue start/end', ao.length === 1 && ao[0].start === '2026-03-29' && ao[0].end === '2026-03-30', ao)
const ao2 = expandEvents(ad, ctx, new Date(2026, 2, 30), new Date(2026, 2, 31))
check('journée entière absente le lendemain (end exclusif)', ao2.length === 0, ao2.length)
done()
