// C3 (séries flottantes / journée entière -> horaire), C4 (heure murale près des changements d'heure), C14 (seul DTSTART décide)
import { createEventIcs, updateEventIcs, expandEvents } from '../../src/main/services/dav/ical.ts'
import { offsetMinutes } from '../../src/main/services/dav/vtimezone.ts'
import { check, known, done, ctx, ics, wall } from './h.mts'
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
const sys = tz !== 'UTC' && tz.includes('/')
const cal = (...ev: string[]) => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR', 'BEGIN:VEVENT', 'UID:z@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:S', ...ev, 'END:VEVENT', 'END:VCALENDAR')
const inp = (o: Record<string, unknown>) => ({ calendarId: 'c', url: ctx.url, summary: 'S', allDay: false, alarms: [], attendees: [], ...o }) as never
const range = (d: string) => expandEvents(d, ctx, new Date(2026, 0, 1), new Date(2027, 0, 1))
const hm = (iso: string) => wall(iso, tz).slice(-5)

// C3a. Série flottante avec EXDATE flottante, déplacée de 30 min depuis une occurrence : reste flottante, EXDATE suit
const f = cal('DTSTART:20260105T090000', 'DTEND:20260105T100000', 'RRULE:FREQ=WEEKLY;COUNT=40', 'EXDATE:20260406T090000')
check('C3a avant : 39 occurrences à 09:00', range(f).length === 39 && range(f).every(o => hm(o.start) === '09:00'))
const fo = expandEvents(f, ctx, new Date(2026, 5, 1), new Date(2026, 5, 2))[0]
const fu = updateEventIcs(f, inp({ start: new Date(new Date(fo.start).getTime() + 1800e3).toISOString(), end: new Date(new Date(fo.end).getTime() + 1800e3).toISOString(), rrule: fo.rrule, recurrenceId: fo.recurrenceId }))
check('C3a DTSTART/DTEND restent flottants (sans TZID ni Z)', /DTSTART:20260105T093000\r/.test(fu) && /DTEND:20260105T103000\r/.test(fu), fu.match(/^DT(START|END).*$/mg))
check('C3a EXDATE flottante décalée', /EXDATE:20260406T093000\r/.test(fu), fu.match(/^EXDATE.*$/mg))
const fr = range(fu)
check('C3a 39 occurrences, toutes à 09:30 (hiver et été)', fr.length === 39 && fr.every(o => hm(o.start) === '09:30'), [fr.length, [...new Set(fr.map(o => hm(o.start)))]])

// C3b. Série journée entière avec EXDATE et exception (RECURRENCE-ID DATE) passée en horaire 09:00
const a = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR',
  'BEGIN:VEVENT', 'UID:j@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:Jour', 'DTSTART;VALUE=DATE:20260302', 'DTEND;VALUE=DATE:20260303', 'RRULE:FREQ=WEEKLY;COUNT=12', 'EXDATE;VALUE=DATE:20260316', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:j@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:Jour spécial', 'RECURRENCE-ID;VALUE=DATE:20260323', 'DTSTART;VALUE=DATE:20260324', 'DTEND;VALUE=DATE:20260325', 'END:VEVENT', 'END:VCALENDAR')
const ao = expandEvents(a, ctx, new Date(2026, 3, 6), new Date(2026, 3, 7))[0]
const au = updateEventIcs(a, inp({ summary: 'Jour', start: new Date(2026, 3, 6, 9).toISOString(), end: new Date(2026, 3, 6, 10).toISOString(), rrule: ao.rrule, recurrenceId: ao.recurrenceId }))
if (sys) {
  check('C3b DTSTART dans le fuseau système + VTIMEZONE', au.includes(`DTSTART;TZID=${tz}:20260302T090000`) && au.includes(`TZID:${tz}`) && au.indexOf('BEGIN:VTIMEZONE') < au.indexOf('BEGIN:VEVENT'), au.match(/^(DTSTART|EXDATE|RECURRENCE-ID).*$/mg))
  check('C3b EXDATE et RECURRENCE-ID à 09:00 dans ce fuseau', au.includes(`EXDATE;TZID=${tz}:20260316T090000`) && au.includes(`RECURRENCE-ID;TZID=${tz}:20260323T090000`), au.match(/^(EXDATE|RECURRENCE-ID).*$/mg))
} else check('C3b UTC (système en UTC)', /DTSTART:20260302T090000Z/.test(au) && /EXDATE:20260316T090000Z/.test(au), au.match(/^(DTSTART|EXDATE|RECURRENCE-ID).*$/mg))
const ar = range(au)
const plain = ar.filter(o => !o.isException)
check('C3b 10 occurrences horaires à 09:00 locale (traverse le changement d’heure), 16/03 toujours exclu', plain.length === 10 && plain.every(o => hm(o.start) === '09:00') && !ar.some(o => o.start.startsWith('2026-03-16') && hm(o.start) === '09:00'), [plain.length, [...new Set(plain.map(o => hm(o.start)))]])
check('C3b exception toujours rattachée (une seule occurrence la semaine du 23/03)', ar.filter(o => o.start >= '2026-03-22' && o.start < '2026-03-29').length === 1 && ar.some(o => o.summary === 'Jour spécial'), ar.filter(o => o.start >= '2026-03-22' && o.start < '2026-03-29').map(o => [o.start, o.summary]))

// C2+C3. Exception journée entière d'une série TZID passée en horaire : écrite dans le fuseau de la série
const VTZ = ['BEGIN:VTIMEZONE', 'TZID:Europe/Zurich', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE']
const e = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR', ...VTZ,
  'BEGIN:VEVENT', 'UID:e@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:Cours', 'DTSTART;TZID=Europe/Zurich:20260302T180000', 'DTEND;TZID=Europe/Zurich:20260302T190000', 'RRULE:FREQ=WEEKLY;COUNT=5', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:e@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:Sortie', 'RECURRENCE-ID;TZID=Europe/Zurich:20260309T180000', 'DTSTART;VALUE=DATE:20260309', 'DTEND;VALUE=DATE:20260310', 'END:VEVENT', 'END:VCALENDAR')
const eo = expandEvents(e, ctx, new Date('2026-03-08T12:00:00Z'), new Date('2026-03-10T12:00:00Z')).find(o => o.isException)!
const eu = updateEventIcs(e, inp({ summary: 'Sortie', start: '2026-03-09T16:00:00.000Z', end: '2026-03-09T17:00:00.000Z', recurrenceId: eo.recurrenceId, rrule: eo.rrule }))
check('C2/C3 exception passée en horaire : TZID de la série, série intacte', /DTSTART;TZID=Europe\/Zurich:20260309T170000/.test(eu) && /DTSTART;TZID=Europe\/Zurich:20260302T180000/.test(eu), eu.match(/^DTSTART.*$/mg))

// C4. Fuseau système : création à l'heure qui précède chaque changement d'heure de 2026 ; série quotidienne
if (sys) {
  const trans: number[] = []
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 3600e3) if (offsetMinutes(tz, t) !== offsetMinutes(tz, t + 3600e3)) trans.push(t + 3600e3)
  // Création 1 h 30 avant chaque changement (sur 1 h : la fin tombe dans l'heure répétée en automne), et 30 min avant
  // le passage à l'heure d'été (01:30 à New York le 08/03 : ne doit pas être écrit 02:30, heure inexistante)
  const cases = trans.flatMap((at) => (offsetMinutes(tz, at) > offsetMinutes(tz, at - 1) ? [[at, 90], [at, 30]] : [[at, 90]]))
  for (const [at, lead] of cases) {
    const before = offsetMinutes(tz, at - 1)
    const after = offsetMinutes(tz, at)
    const ms = at - lead * 60e3
    const c = createEventIcs({ calendarId: 'c', summary: 'x', start: new Date(ms).toISOString(), end: new Date(ms + 3600e3).toISOString(), allDay: false, rrule: 'FREQ=DAILY;COUNT=3', alarms: [], attendees: [] }).ics
    const r = expandEvents(c, ctx, new Date(ms - 864e5), new Date(ms + 4 * 864e5))
    const label = `${after > before ? 'été' : 'hiver'} ${new Date(at).toISOString().slice(0, 10)} ${hm(new Date(ms).toISOString())}`
    const wallStart = new Date(ms + before * 60e3).toISOString().replace(/[-:]/g, '').slice(0, 15)
    check(`C4/C14 ${label} : DTSTART dans le fuseau, à l’heure murale réelle (pas de repli UTC)`, c.includes(`DTSTART;TZID=${tz}:${wallStart}`), [wallStart, c.match(/^DT(START|END).*$/mg)])
    check(`C4 ${label} : relu au même instant, 3 occurrences à la même heure murale`, r.length === 3 && r[0].start === new Date(ms).toISOString() && r.every(o => hm(o.start) === hm(r[0].start)), r.map(o => wall(o.start, tz)))
    check(`C14 ${label} : occurrences suivantes d’une heure exactement`, r.slice(1).every(o => Date.parse(o.end) - Date.parse(o.start) === 3600e3), r.map(o => [o.start, o.end]))
    // ical.js calcule la fin d'une occurrence en heure murale (début + durée) : si cette fin tombe dans l'heure répétée,
    // elle est relue une heure plus tard pour la 1re occurrence (DTEND reste exact pour les autres clients, RFC 5545 §3.3.5)
    known(`C14 ${label} : fin de la 1re occurrence (limite ical.js)`, r[0]?.end === new Date(ms + 3600e3).toISOString(), [r[0]?.end, c.match(/^DTEND.*$/mg)])
    const single = createEventIcs({ calendarId: 'c', summary: 'x', start: new Date(ms).toISOString(), end: new Date(ms + 3600e3).toISOString(), allDay: false, alarms: [], attendees: [] }).ics
    const s1 = expandEvents(single, ctx, new Date(ms - 864e5), new Date(ms + 864e5))[0]
    check(`C14 ${label} : événement simple, début et fin exacts`, s1?.start === new Date(ms).toISOString() && s1.end === new Date(ms + 3600e3).toISOString() && single.includes(`DTSTART;TZID=${tz}:`), [s1?.start, s1?.end, single.match(/^DT(START|END).*$/mg)])
  }
  check('C4 deux changements d’heure trouvés', trans.length === 2, trans.map(t => new Date(t).toISOString()))
}
done()
