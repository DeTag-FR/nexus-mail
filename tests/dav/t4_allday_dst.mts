// Journée entière, heures ambiguës, zoneWall, EXDATE en UTC/flottant/date, conversion journée entière <-> horaire
import { createEventIcs, updateEventIcs, expandEvents, excludeOccurrence } from '../../src/main/services/dav/ical.ts'
import { check, done, ctx, ics, wall } from './h.mts'
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
const cal = (...ev: string[]) => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR', 'BEGIN:VEVENT', 'UID:a@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:S', ...ev, 'END:VEVENT', 'END:VCALENDAR')
const inp = (o: Record<string, unknown>) => ({ calendarId: 'c', url: ctx.url, summary: 'S', allDay: false, alarms: [], attendees: [], ...o }) as never

// 1. Série journée entière (UNTIL DATE) : édition depuis une occurrence décalée d'un jour
const a = cal('DTSTART;VALUE=DATE:20260325', 'DTEND;VALUE=DATE:20260326', 'RRULE:FREQ=WEEKLY;UNTIL=20260415', 'EXDATE;VALUE=DATE:20260401')
const ao = expandEvents(a, ctx, new Date(2026, 3, 8), new Date(2026, 3, 9))[0]
check('occurrence journée entière 08/04', ao?.start === '2026-04-08' && ao.end === '2026-04-09' && ao.recurrenceId === '2026-04-08', ao)
const au = updateEventIcs(a, inp({ start: '2026-04-09', end: '2026-04-10', allDay: true, rrule: ao.rrule, recurrenceId: ao.recurrenceId }))
check('DTSTART 26/03, UNTIL 16/04, EXDATE 02/04', /DTSTART;VALUE=DATE:20260326/.test(au) && /UNTIL=20260416(?!T)/.test(au) && /EXDATE;VALUE=DATE:20260402/.test(au), [au.match(/(DTSTART|RRULE|EXDATE).*/g)])
const aall = expandEvents(au, ctx, new Date(2026, 2, 1), new Date(2026, 5, 1)).map(o => o.start)
check('jeudis 26/03, 09/04, 16/04', JSON.stringify(aall) === '["2026-03-26","2026-04-09","2026-04-16"]', aall)
// Suppression d'une occurrence journée entière
const ax = excludeOccurrence(a, '2026-04-08')
check('EXDATE DATE ajoutée', /EXDATE;VALUE=DATE:20260408/.test(ax), ax.match(/EXDATE.*/g))

// 2. Conversion horaire -> journée entière d'une série UTC avec UNTIL
const h = cal('DTSTART:20260316T080000Z', 'DTEND:20260316T090000Z', 'RRULE:FREQ=DAILY;UNTIL=20260320T080000Z')
const hu = updateEventIcs(h, inp({ start: '2026-03-16', end: '2026-03-17', allDay: true, rrule: 'FREQ=DAILY;UNTIL=20260320T080000Z' }))
check('UNTIL devient DATE', /UNTIL=20260320(?!T)/.test(hu), hu.match(/RRULE.*/g))
check('5 jours', expandEvents(hu, ctx, new Date(2026, 2, 1), new Date(2026, 3, 1)).length === 5, expandEvents(hu, ctx, new Date(2026, 2, 1), new Date(2026, 3, 1)).map(o => o.start))
// et retour : journée entière -> horaire
const hb = updateEventIcs(a, inp({ start: new Date(2026, 2, 25, 9).toISOString(), end: new Date(2026, 2, 25, 10).toISOString(), allDay: false, rrule: 'FREQ=WEEKLY;UNTIL=20260415' }))
const hbo = expandEvents(hb, ctx, new Date(2026, 2, 1), new Date(2026, 5, 1))
check('journée entière -> horaire : 25/03 et 08/04 et 15/04 (EXDATE 01/04 suit)', hbo.map(o => o.start.slice(0, 10)).join(',') === [new Date(2026, 2, 25, 9), new Date(2026, 3, 8, 9), new Date(2026, 3, 15, 9)].map(d => d.toISOString().slice(0, 10)).join(','), [hbo.map(o => o.start), hb.match(/(EXDATE|RRULE).*/g)])

// 3. Création à une heure répétée (25/10/2026 02:30 à Zurich, 1er passage = CEST) -> repli UTC si ambiguë dans le fuseau système
const amb = Date.UTC(2026, 9, 25, 0, 30) // 02:30 CEST
const c3 = createEventIcs({ calendarId: 'c', summary: 'x', start: new Date(amb).toISOString(), end: new Date(amb + 3600e3).toISOString(), allDay: false, alarms: [], attendees: [] }).ics
const r3 = expandEvents(c3, ctx, new Date(amb - 864e5), new Date(amb + 864e5))[0]
check('heure répétée : instant conservé', r3.start === new Date(amb).toISOString() && r3.end === new Date(amb + 3600e3).toISOString(), [r3.start, r3.end, c3.match(/DT(START|END).*/g)])
// heure juste avant le passage à l'heure d'été (zoneWall) : 01:30 le 29/03 à Zurich / 01:30 le 05/04 à Sydney (heure d'hiver)
for (const ms of [Date.UTC(2026, 2, 29, 0, 30), Date.UTC(2026, 3, 4, 14, 30), Date.UTC(2026, 9, 3, 15, 30), Date.UTC(2026, 2, 8, 6, 30), Date.UTC(2026, 9, 25, 1, 30)]) {
  const c = createEventIcs({ calendarId: 'c', summary: 'x', start: new Date(ms).toISOString(), end: new Date(ms + 1800e3).toISOString(), allDay: false, rrule: 'FREQ=DAILY;COUNT=3', alarms: [], attendees: [] }).ics
  const r = expandEvents(c, ctx, new Date(ms - 864e5), new Date(ms + 4 * 864e5))
  check(`création ${new Date(ms).toISOString()} relue au même instant`, r[0]?.start === new Date(ms).toISOString(), [r[0]?.start, c.match(/DTSTART.*/g)])
  const sameWall = r.every(o => wall(o.start, tz).slice(-5) === wall(r[0].start, tz).slice(-5))
  check(`  … occurrences à la même heure murale ${wall(r[0].start, tz)}`, sameWall, r.map(o => wall(o.start, tz)))
}
// 4. EXDATE sur série UTC et flottante
const u = cal('DTSTART:20260316T080000Z', 'DTEND:20260316T090000Z', 'RRULE:FREQ=DAILY;COUNT=5')
const occU = expandEvents(u, ctx, new Date('2026-03-18T00:00:00Z'), new Date('2026-03-19T00:00:00Z'))[0]
const ux = excludeOccurrence(u, occU.recurrenceId!)
check('EXDATE UTC', /EXDATE:20260318T080000Z/.test(ux), ux.match(/EXDATE.*/g))
const f = cal('DTSTART:20260316T090000', 'DTEND:20260316T100000', 'RRULE:FREQ=DAILY;COUNT=5')
const occF = expandEvents(f, ctx, new Date(2026, 2, 18), new Date(2026, 2, 19))[0]
const fx = excludeOccurrence(f, occF.recurrenceId!)
check('EXDATE flottante', /EXDATE:20260318T090000\r/.test(fx), fx.match(/EXDATE.*/g))
check('4 occurrences flottantes', expandEvents(fx, ctx, new Date(2026, 2, 1), new Date(2026, 3, 1)).length === 4)
done()
