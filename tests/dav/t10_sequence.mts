// SEQUENCE incrémentée par les modifications locales d'un participant -> mise à jour suivante de l'organisateur jugée « périmée »
import { updateEventIcs, expandEvents } from '../../src/main/services/dav/ical.ts'
import { prepareStore, inspectStored } from '../../src/main/services/dav/itip.ts'
import { check, done, ctx, ics } from './h.mts'
const ev = (seq: number, start: string, method?: string) => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Org//FR', ...(method ? [`METHOD:${method}`] : []),
  'BEGIN:VEVENT', 'UID:seq-1@example.com', 'DTSTAMP:20260301T000000Z', `SEQUENCE:${seq}`, 'SUMMARY:Comité', `DTSTART:${start}`, 'DTEND:20260410T100000Z',
  'ORGANIZER:mailto:orga@example.com', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:moi@example.com', 'END:VEVENT', 'END:VCALENDAR')
// Copie du participant (déjà acceptée), SEQUENCE:0 ; il ajoute une catégorie puis un rappel dans Nexus
let stored = ev(0, '20260410T090000Z')
for (const change of [{ categories: ['Projet'] }, { alarms: [10] }]) {
  const e = expandEvents(stored, ctx, new Date('2026-04-01T00:00:00Z'), new Date('2026-05-01T00:00:00Z'))[0]
  stored = updateEventIcs(stored, { calendarId: 'c', url: ctx.url, summary: e.summary, start: e.start, end: e.end, allDay: false, alarms: e.alarms, attendees: e.attendees, categories: e.categories, ...change } as never, ['moi@example.com'])
}
console.log('  info : SEQUENCE de la copie du participant après 2 modifications locales :', stored.match(/SEQUENCE:\d+/)![0])
check('C1 participant : SEQUENCE inchangée (RFC 5546 §2.1.4)', /SEQUENCE:0\r/.test(stored), stored.match(/SEQUENCE:\d+/)![0])
// L'organisateur déplace la réunion : REQUEST SEQUENCE:1
const upd = ev(1, '20260410T080000Z', 'REQUEST')
const st = inspectStored(stored, upd, 'moi@example.com')
check('mise à jour de l’organisateur non jugée périmée', !st.outdated, st)
const r = prepareStore(upd, { self: 'moi@example.com', partstat: 'ACCEPTED', existing: stored })
check('nouvel horaire enregistré', !r.outdated && /DTSTART:20260410T080000Z/.test(r.ics), [r.outdated, r.ics.match(/DTSTART.*/g)])
check('C1 DTSTAMP mis à jour par la modification locale', !/DTSTAMP:20260301T000000Z/.test(stored))
// Participant qui déplace sa copie : toujours pas d'incrément (seul l'organisateur versionne)
const e0 = expandEvents(stored, ctx, new Date('2026-04-01T00:00:00Z'), new Date('2026-05-01T00:00:00Z'))[0]
const moved = updateEventIcs(stored, { calendarId: 'c', url: ctx.url, summary: e0.summary, start: '2026-04-10T10:00:00.000Z', end: '2026-04-10T11:00:00.000Z', allDay: false, alarms: e0.alarms, attendees: e0.attendees } as never, ['moi@example.com'])
check('C1 participant qui change l’horaire : SEQUENCE inchangée', /SEQUENCE:0\r/.test(moved), moved.match(/SEQUENCE:\d+/)?.[0])
// Organisateur : +1 seulement pour un changement significatif
const mine = (seq: number) => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR', 'BEGIN:VEVENT', 'UID:own@example.com', 'DTSTAMP:20260301T000000Z', `SEQUENCE:${seq}`,
  'SUMMARY:Réunion', 'DTSTART:20260410T090000Z', 'DTEND:20260410T100000Z', 'ORGANIZER:mailto:Moi@Example.com', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:autre@example.com', 'END:VEVENT', 'END:VCALENDAR')
const base = { calendarId: 'c', url: ctx.url, summary: 'Réunion', start: '2026-04-10T09:00:00.000Z', end: '2026-04-10T10:00:00.000Z', allDay: false, alarms: [], attendees: [{ email: 'autre@example.com', status: 'NEEDS-ACTION' }] }
const a1 = updateEventIcs(mine(3), { ...base, alarms: [15], summary: 'Réunion (salle 2)' } as never, ['moi@example.com'])
check('C1 organisateur, titre + rappel : SEQUENCE inchangée', /SEQUENCE:3\r/.test(a1), a1.match(/SEQUENCE:\d+/)?.[0])
const a2 = updateEventIcs(mine(3), { ...base, start: '2026-04-10T10:00:00.000Z', end: '2026-04-10T11:00:00.000Z' } as never, ['moi@example.com'])
check('C1 organisateur, horaire changé : SEQUENCE 4', /SEQUENCE:4\r/.test(a2), a2.match(/SEQUENCE:\d+/)?.[0])
const a3 = updateEventIcs(mine(3), { ...base, rrule: 'FREQ=DAILY;COUNT=3' } as never, ['moi@example.com'])
check('C1 organisateur, récurrence ajoutée : SEQUENCE 4', /SEQUENCE:4\r/.test(a3), a3.match(/SEQUENCE:\d+/)?.[0])
const a4 = updateEventIcs(mine(3), { ...base, start: '2026-04-10T10:00:00.000Z', end: '2026-04-10T11:00:00.000Z' } as never)
check('C1 adresses inconnues + ORGANIZER : SEQUENCE inchangée', /SEQUENCE:3\r/.test(a4), a4.match(/SEQUENCE:\d+/)?.[0])
// Sans ORGANIZER (événement personnel) : changement d'horaire -> +1
const perso = mine(0).replace(/ORGANIZER[^\r]*\r\n|ATTENDEE[^\r]*\r\n/g, '')
const a5 = updateEventIcs(perso, { ...base, attendees: [], start: '2026-04-10T10:00:00.000Z', end: '2026-04-10T11:00:00.000Z' } as never)
check('C1 sans organisateur, horaire changé : SEQUENCE 1', /SEQUENCE:1\r/.test(a5), a5.match(/SEQUENCE:\d+/)?.[0])
done()
