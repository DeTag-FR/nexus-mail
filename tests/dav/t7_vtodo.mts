// VTODO : DUE/DTSTART/COMPLETED/STATUS/PERCENT-COMPLETE, journée entière, fuseau conservé
import { createTodoIcs, updateTodoIcs, parseTodo } from '../../src/main/services/dav/vtodo.ts'
import { check, known, done, ics } from './h.mts'
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
const c = { url: 'https://dav.example.com/t/1.ics', listId: 'l' }
const base = { listId: 'l', summary: 'Tâche', completed: false, priority: 0, categories: [] as string[] }
// 1. création échéance jour entier
const a = createTodoIcs({ ...base, due: '2026-03-29' }).ics
check('DUE;VALUE=DATE', /DUE;VALUE=DATE:20260329/.test(a), a.match(/DUE.*/g))
check('relue 2026-03-29', parseTodo(a, c)!.due === '2026-03-29')
// 2. création échéance horaire juste avant/au passage à l'heure d'été
for (const local of [new Date(2026, 2, 29, 1, 30), new Date(2026, 2, 8, 1, 30), new Date(2026, 3, 5, 1, 30), new Date(2026, 9, 25, 2, 30)]) {
  const iso = local.toISOString()
  const t = createTodoIcs({ ...base, due: iso }).ics
  check(`échéance ${iso} relue à l’identique`, parseTodo(t, c)!.due === iso, [parseTodo(t, c)!.due, t.match(/^DUE.*/mg)])
}
// 3. Modification : TZID d'origine conservé, X- conservées, VALARM conservée, STATUS/PERCENT
const VTZ = ['BEGIN:VTIMEZONE', 'TZID:Europe/Zurich', 'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT', 'END:VTIMEZONE']
const src = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple//FR', ...VTZ, 'BEGIN:VTODO', 'UID:t1@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:Rapport',
  'DTSTART;TZID=Europe/Zurich:20260320T090000', 'DUE;TZID=Europe/Zurich:20260330T170000', 'STATUS:NEEDS-ACTION', 'X-APPLE-SORT-ORDER:12', 'RRULE:FREQ=WEEKLY',
  'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER;VALUE=DATE-TIME:20260330T070000Z', 'END:VALARM', 'END:VTODO', 'END:VCALENDAR')
const p = parseTodo(src, c)!
check('due lu (17:00 Zurich = 15:00Z)', p.due === '2026-03-30T15:00:00.000Z', p.due)
const due2 = '2026-03-31T15:00:00.000Z'
const u = updateTodoIcs(src, { ...base, summary: 'Rapport', due: due2, start: p.start, percent: 40 })
check('DUE réécrit en TZID Zurich 17:00', /DUE;TZID=Europe\/Zurich:20260331T170000/.test(u), u.match(/^DUE.*/mg))
check('DTSTART intact', /DTSTART;TZID=Europe\/Zurich:20260320T090000/.test(u))
check('X-, RRULE, VALARM conservés', /X-APPLE-SORT-ORDER:12/.test(u) && /RRULE:FREQ=WEEKLY/.test(u) && /BEGIN:VALARM/.test(u))
check('STATUS IN-PROCESS + PERCENT 40', /STATUS:IN-PROCESS/.test(u) && /PERCENT-COMPLETE:40/.test(u), u.match(/^(STATUS|PERCENT).*/mg))
const done1 = updateTodoIcs(u, { ...base, summary: 'Rapport', due: due2, start: p.start, completed: true })
check('terminée : STATUS COMPLETED, COMPLETED UTC, 100 %', /STATUS:COMPLETED/.test(done1) && /COMPLETED:\d{8}T\d{6}Z/.test(done1) && /PERCENT-COMPLETE:100/.test(done1), done1.match(/^(STATUS|PERCENT|COMPLETED).*/mg))
const reopen = updateTodoIcs(done1, { ...base, summary: 'Rapport', due: due2, start: p.start, completed: false })
check('rouverte : COMPLETED retiré, NEEDS-ACTION, pas de PERCENT', !/^COMPLETED/m.test(reopen) && /STATUS:NEEDS-ACTION/.test(reopen) && !/PERCENT-COMPLETE/.test(reopen), reopen.match(/^(STATUS|PERCENT|COMPLETED).*/mg))
// 4. échéance passée en jour entier alors que DTSTART est horaire (types différents)
const mix = updateTodoIcs(src, { ...base, summary: 'Rapport', due: '2026-03-31', start: p.start })
known('DUE DATE + DTSTART DATE-TIME : types identiques (RFC 5545 §3.8.2.3 / sabre VTodo::validate)', !(/DUE;VALUE=DATE:/.test(mix) && /DTSTART;TZID/.test(mix)), mix.match(/^(DUE|DTSTART).*/mg))
// 5. échéance avant le début
const before = updateTodoIcs(src, { ...base, summary: 'Rapport', due: '2026-03-10T10:00:00.000Z', start: p.start })
known('DUE avant DTSTART refusé ou corrigé', !(/DUE;TZID=Europe\/Zurich:20260310/.test(before) && /DTSTART;TZID=Europe\/Zurich:20260320/.test(before)), before.match(/^(DUE|DTSTART).*/mg))
done()
