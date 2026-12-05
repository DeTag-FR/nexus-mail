// Catégories des exceptions ; REPLY reçu avec plusieurs ATTENDEE
import { updateEventIcs, expandEvents } from '../../src/main/services/dav/ical.ts'
import { applyReply } from '../../src/main/services/dav/itip.ts'
import { known, done, ctx, ics } from './h.mts'
// 1. Série + exception déplacée, toutes deux CATEGORIES:Travail ; la série passe en « Perso »
const d = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR',
  'BEGIN:VEVENT', 'UID:c@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:Sport', 'CATEGORIES:Travail', 'DTSTART:20260302T170000Z', 'DTEND:20260302T180000Z', 'RRULE:FREQ=WEEKLY;COUNT=4', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:c@example.com', 'DTSTAMP:20260101T000000Z', 'SUMMARY:Sport', 'CATEGORIES:Travail', 'RECURRENCE-ID:20260309T170000Z', 'DTSTART:20260310T170000Z', 'DTEND:20260310T180000Z', 'END:VEVENT', 'END:VCALENDAR')
const m = expandEvents(d, ctx, new Date('2026-03-02T00:00:00Z'), new Date('2026-03-03T00:00:00Z'))[0]
const u = updateEventIcs(d, { calendarId: 'c', url: ctx.url, summary: 'Sport', start: m.start, end: m.end, allDay: false, rrule: m.rrule, alarms: [], attendees: [], categories: ['Perso'], recurrenceId: m.recurrenceId } as never)
const cats = expandEvents(u, ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-04-01T00:00:00Z')).map(o => `${o.start.slice(5, 10)}:${o.categories.join('|')}`)
known('toutes les occurrences en « Perso » (exception non personnalisée)', cats.every(c => c.endsWith(':Perso')), cats)
// 2. REPLY reçu de bob contenant aussi alice (non conforme RFC 5546 §3.2.3 : un seul ATTENDEE)
const stored = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//T//FR', 'BEGIN:VEVENT', 'UID:r@example.com', 'DTSTAMP:20260101T000000Z', 'SEQUENCE:0', 'DTSTART:20260302T170000Z',
  'ORGANIZER:mailto:moi@example.com', 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:bob@example.com', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:alice@example.com', 'END:VEVENT', 'END:VCALENDAR')
const reply = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//X//FR', 'METHOD:REPLY', 'BEGIN:VEVENT', 'UID:r@example.com', 'DTSTAMP:20260102T000000Z', 'ORGANIZER:mailto:moi@example.com',
  'ATTENDEE;PARTSTAT=ACCEPTED:mailto:bob@example.com', 'ATTENDEE;PARTSTAT=DECLINED:mailto:alice@example.com', 'END:VEVENT', 'END:VCALENDAR')
const r = applyReply(stored, reply)
known('seul le participant qui répond (bob) est mis à jour', /PARTSTAT=ACCEPTED:mailto:alice/.test(r.ics), r.ics.match(/^ATTENDEE.*$/mg))
done()
