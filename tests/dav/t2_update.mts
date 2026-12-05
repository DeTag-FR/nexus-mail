// Modifications : UNTIL/COUNT conservés, TZID/VTIMEZONE conservés, édition depuis une occurrence, EXDATE, CATEGORIES
import { updateEventIcs, expandEvents, excludeOccurrence } from '../../src/main/services/dav/ical.ts'
import { check, done, ctx, ics, wall } from './h.mts'
const VTZ = ['BEGIN:VTIMEZONE', 'TZID:Europe/Zurich', 'X-LIC-LOCATION:Europe/Zurich',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE']
const base = (rrule: string, extra: string[] = [], exc: string[] = []) => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//FR', 'X-WR-CALNAME:Perso', ...VTZ,
  'BEGIN:VEVENT', 'UID:serie-1@example.com', 'DTSTAMP:20260101T000000Z', 'SEQUENCE:2', 'SUMMARY:Réunion',
  'DTSTART;TZID=Europe/Zurich:20260316T090000', 'DTEND;TZID=Europe/Zurich:20260316T100000', `RRULE:${rrule}`,
  'CATEGORIES:Travail', 'CATEGORIES:Projet A,Urgent', 'X-MOZ-GENERATION:3', ...extra,
  'BEGIN:VALARM', 'ACTION:AUDIO', 'TRIGGER:-PT15M', 'X-WR-ALARMUID:abc', 'END:VALARM', 'END:VEVENT', ...exc, 'END:VCALENDAR')
const Z = 'Europe/Zurich'
const inp = (o: Record<string, unknown>) => ({ calendarId: 'c', url: ctx.url, summary: 'Réunion', start: '', end: '', allDay: false, alarms: [15], attendees: [], ...o }) as never

// 1. CATEGORIES sur deux lignes : lues, et inchangées si categories absent / identique
const d1 = base('FREQ=WEEKLY;BYDAY=MO;UNTIL=20260601T070000Z')
const ev = expandEvents(d1, ctx, new Date('2026-03-16T00:00:00Z'), new Date('2026-03-17T00:00:00Z'))[0]
check('CATEGORIES multi-lignes lues', JSON.stringify(ev.categories) === '["Travail","Projet A","Urgent"]', ev.categories)
const occStart = ev.start // 08:00Z
const u1 = updateEventIcs(d1, inp({ start: occStart, end: ev.end, rrule: ev.rrule, categories: undefined }))
check('categories absent : 2 lignes conservées', /CATEGORIES:Travail\r\nCATEGORIES:Projet A,Urgent/.test(u1), u1.match(/CATEGORIES.*/g))
const u1b = updateEventIcs(d1, inp({ start: occStart, end: ev.end, rrule: ev.rrule, categories: ['Travail', 'Projet A', 'Urgent'] }))
check('categories identiques : 2 lignes conservées', /CATEGORIES:Travail\r\nCATEGORIES:Projet A,Urgent/.test(u1b), u1b.match(/CATEGORIES.*/g))
const u1c = updateEventIcs(d1, inp({ start: occStart, end: ev.end, rrule: ev.rrule, categories: ['Travail'] }))
check('categories modifiées : une ligne', (u1c.match(/^CATEGORIES/mg) ?? []).length === 1 && /CATEGORIES:Travail\r\n/.test(u1c), u1c.match(/CATEGORIES.*/g))
check('VTIMEZONE + X- conservés', u1.includes('X-LIC-LOCATION:Europe/Zurich') && u1.includes('X-MOZ-GENERATION:3') && u1.includes('X-WR-CALNAME:Perso') && u1.includes('X-WR-ALARMUID:abc'))
check('TZID conservé', /DTSTART;TZID=Europe\/Zurich:20260316T090000/.test(u1), u1.match(/DTSTART.*/g))
check('UNTIL conservé', /UNTIL=20260601T070000Z/.test(u1), u1.match(/RRULE.*/g))

// 2. Edition depuis une occurrence après le changement d'heure (lundi 30 mars, 09:00 CEST) déplacée à 10:00
const occ = expandEvents(d1, ctx, new Date('2026-03-30T00:00:00Z'), new Date('2026-03-31T00:00:00Z'))[0]
check('occurrence 30/03 à 09:00 Zurich', wall(occ.start, Z).endsWith('09:00'), wall(occ.start, Z))
const ns = new Date(new Date(occ.start).getTime() + 3600e3).toISOString(), ne = new Date(new Date(occ.end).getTime() + 3600e3).toISOString()
const u2 = updateEventIcs(d1, inp({ start: ns, end: ne, rrule: occ.rrule, recurrenceId: occ.recurrenceId }))
check('série décalée à 10:00 (DTSTART 16/03 10:00)', /DTSTART;TZID=Europe\/Zurich:20260316T100000/.test(u2), u2.match(/DTSTART.*/g))
check('UNTIL décalé d’une heure', /UNTIL=20260601T080000Z/.test(u2), u2.match(/RRULE.*/g))
const all2 = expandEvents(u2, ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-07-01T00:00:00Z'))
check('toutes à 10:00 Zurich, dernière le 01/06', all2.every(o => wall(o.start, Z).endsWith('10:00')) && all2.at(-1)!.start.startsWith('2026-06-01'), all2.map(o => wall(o.start, Z)))

// 3. COUNT conservé, déplacement d'un jour (lundi -> mardi) depuis une occurrence : BYDAY suit
const d3 = base('FREQ=WEEKLY;COUNT=10;BYDAY=MO')
const o3 = expandEvents(d3, ctx, new Date('2026-04-06T00:00:00Z'), new Date('2026-04-07T00:00:00Z'))[0]
const u3 = updateEventIcs(d3, inp({ start: new Date(new Date(o3.start).getTime() + 86400e3).toISOString(), end: new Date(new Date(o3.end).getTime() + 86400e3).toISOString(), rrule: o3.rrule, recurrenceId: o3.recurrenceId }))
check('COUNT conservé + BYDAY=TU', /RRULE:FREQ=WEEKLY;COUNT=10;BYDAY=TU/.test(u3) || (/COUNT=10/.test(u3) && /BYDAY=TU/.test(u3)), u3.match(/RRULE.*/g))
const all3 = expandEvents(u3, ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-07-01T00:00:00Z'))
check('10 mardis à 09:00', all3.length === 10 && all3.every(o => wall(o.start, Z).includes('tis') || new Date(o.start).getUTCDay() === 2), all3.map(o => wall(o.start, Z)))

// 4. EXDATE (TZID) suit un décalage horaire ; exclusion d'une occurrence après DST
const d4 = base('FREQ=WEEKLY;BYDAY=MO;COUNT=8', ['EXDATE;TZID=Europe/Zurich:20260406T090000'])
const ex4 = excludeOccurrence(d4, expandEvents(d4, ctx, new Date('2026-04-13T00:00:00Z'), new Date('2026-04-14T00:00:00Z'))[0].recurrenceId!)
check('EXDATE ajoutée dans la forme du DTSTART', /EXDATE;TZID=Europe\/Zurich:20260413T090000/.test(ex4), ex4.match(/EXDATE.*/g))
const all4 = expandEvents(ex4, ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-07-01T00:00:00Z'))
check('6 occurrences restantes (COUNT=8 - 2 EXDATE)', all4.length === 6, all4.map(o => o.start))
const o4 = all4[0]
const u4 = updateEventIcs(ex4, inp({ start: new Date(new Date(o4.start).getTime() + 1800e3).toISOString(), end: new Date(new Date(o4.end).getTime() + 1800e3).toISOString(), rrule: o4.rrule, recurrenceId: o4.recurrenceId }))
check('EXDATE suivent (+30 min)', /20260406T093000/.test(u4) && /20260413T093000/.test(u4), u4.match(/EXDATE.*/g))
check('toujours 6 occurrences après décalage', expandEvents(u4, ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-07-01T00:00:00Z')).length === 6)

// 5. Édition d'une exception personnalisée : la série ne doit pas reprendre ses champs
const exc = ['BEGIN:VEVENT', 'UID:serie-1@example.com', 'DTSTAMP:20260101T000000Z', 'RECURRENCE-ID;TZID=Europe/Zurich:20260323T090000',
  'SUMMARY:Réunion spéciale (client)', 'CATEGORIES:Client', 'DTSTART;TZID=Europe/Zurich:20260323T140000', 'DTEND;TZID=Europe/Zurich:20260323T150000', 'END:VEVENT']
const d5 = base('FREQ=WEEKLY;BYDAY=MO;COUNT=5', [], exc)
const e5 = expandEvents(d5, ctx, new Date('2026-03-23T00:00:00Z'), new Date('2026-03-24T00:00:00Z'))[0]
check('exception lue avec son titre', e5.summary === 'Réunion spéciale (client)', e5.summary)
// glisser-déposer de l'exception de 30 min plus tard (CalendarModule.tsx : summary = celui de l'occurrence, categories absent)
const u5 = updateEventIcs(d5, inp({ summary: e5.summary, start: new Date(new Date(e5.start).getTime() + 1800e3).toISOString(), end: new Date(new Date(e5.end).getTime() + 1800e3).toISOString(), rrule: e5.rrule, recurrenceId: e5.recurrenceId, alarms: e5.alarms }))
const m5 = expandEvents(u5, ctx, new Date('2026-03-16T00:00:00Z'), new Date('2026-03-17T00:00:00Z'))[0]
check('C2 titre de la série inchangé après déplacement de l’exception', m5.summary === 'Réunion', m5.summary)
check('C2 série non décalée (DTSTART 09:00, SEQUENCE 2)', /DTSTART;TZID=Europe\/Zurich:20260316T090000/.test(u5) && /SEQUENCE:2\r/.test(u5), u5.match(/^(DTSTART|SEQUENCE).*$/mg))
const ex5 = expandEvents(u5, ctx, new Date('2026-03-23T00:00:00Z'), new Date('2026-03-24T00:00:00Z'))
check('C2 exception déplacée à 14:30, titre conservé', ex5.length === 1 && wall(ex5[0].start, Z).endsWith('14:30') && ex5[0].summary === 'Réunion spéciale (client)' && ex5[0].isException === true, ex5.map(o => [wall(o.start, Z), o.summary]))
check('C2 occurrences ordinaires non marquées comme exceptions', !m5.isException)
// édition de l'exception dans l'éditeur : titre, catégories, rappel -> seule l'exception change
const u6 = updateEventIcs(d5, inp({ summary: 'Client X', start: e5.start, end: e5.end, rrule: e5.rrule, recurrenceId: e5.recurrenceId, alarms: [30], categories: ['Client', 'Important'] }))
const all6 = expandEvents(u6, ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-05-01T00:00:00Z'))
const others6 = all6.filter(o => !o.isException)
check('C2 éditeur : autres occurrences intactes', others6.length === 4 && others6.every(o => o.summary === 'Réunion' && JSON.stringify(o.alarms) === '[15]' && o.categories.join() === 'Travail,Projet A,Urgent' && wall(o.start, Z).endsWith('09:00')), others6.map(o => [o.summary, o.alarms, o.categories]))
const exc6 = all6.find(o => o.isException)!
check('C2 éditeur : exception modifiée', exc6.summary === 'Client X' && JSON.stringify(exc6.alarms) === '[30]' && exc6.categories.join() === 'Client,Important', exc6)
done()
