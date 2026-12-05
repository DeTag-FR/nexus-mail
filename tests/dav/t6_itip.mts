// iTIP : REPLY d'une occurrence, REPLY série, CANCEL d'occurrence, REPLY reçu, prepareStore
import { buildReply, applyCancel, applyReply, prepareStore, readInvite, inspectStored } from '../../src/main/services/dav/itip.ts'
import { expandEvents } from '../../src/main/services/dav/ical.ts'
import { check, known, done, ctx, ics } from './h.mts'
const VTZ = ['BEGIN:VTIMEZONE', 'TZID:Europe/Zurich', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE']
const ORG = 'ORGANIZER;CN=Orga:mailto:orga@example.com'
const ME = 'ATTENDEE;CN=Moi;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;ROLE=REQ-PARTICIPANT;SCHEDULE-STATUS=1.2:mailto:moi@example.com'
const OTHER = 'ATTENDEE;CN=Autre;PARTSTAT=ACCEPTED:mailto:autre@example.com'
const master = (seq: number, extra: string[] = []) => ['BEGIN:VEVENT', 'UID:inv-1@example.com', 'DTSTAMP:20260301T000000Z', `SEQUENCE:${seq}`, 'SUMMARY:Point hebdo',
  'DTSTART;TZID=Europe/Zurich:20260302T100000', 'DTEND;TZID=Europe/Zurich:20260302T110000', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=10', ORG, ME, OTHER, ...extra, 'END:VEVENT']
const occ = (seq: number, method = 'REQUEST', extra: string[] = []) => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Org//FR', `METHOD:${method}`, ...VTZ,
  'BEGIN:VEVENT', 'UID:inv-1@example.com', 'DTSTAMP:20260310T000000Z', `SEQUENCE:${seq}`, 'RECURRENCE-ID;TZID=Europe/Zurich:20260330T100000', 'SUMMARY:Point hebdo (déplacé)',
  'DTSTART;TZID=Europe/Zurich:20260330T140000', 'DTEND;TZID=Europe/Zurich:20260330T150000', ORG, ME, OTHER, ...extra, 'END:VEVENT', 'END:VCALENDAR')
const series = (seq: number, method = 'REQUEST') => ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Org//FR', `METHOD:${method}`, ...VTZ, ...master(seq), 'END:VCALENDAR')

// 1. REPLY d'une occurrence
const r1 = buildReply(occ(3), { self: 'moi@example.com', partstat: 'ACCEPTED', now: new Date('2026-03-11T10:00:00Z') })
const L = (s: string, re: RegExp) => (s.match(re) ?? [])
check('METHOD:REPLY', /^METHOD:REPLY\r?$/m.test(r1))
check('un seul ATTENDEE (moi) PARTSTAT=ACCEPTED sans RSVP/SCHEDULE-STATUS', L(r1, /^ATTENDEE.*$/mg).length === 1 && /PARTSTAT=ACCEPTED/.test(r1) && !/RSVP|SCHEDULE-STATUS/.test(r1), L(r1, /^ATTENDEE.*$/mg))
check('ORGANIZER, UID, SEQUENCE:3, RECURRENCE-ID TZID, DTSTAMP UTC', /^ORGANIZER/m.test(r1) && /^UID:inv-1@example.com/m.test(r1) && /^SEQUENCE:3/m.test(r1) && /^RECURRENCE-ID;TZID=Europe\/Zurich:20260330T100000/m.test(r1) && /^DTSTAMP:20260311T100000Z/m.test(r1), r1)
check('VTIMEZONE joint', /BEGIN:VTIMEZONE/.test(r1))
check('readInvite lit la réponse', readInvite(r1).replier?.email === 'moi@example.com' && readInvite(r1).replier?.status === 'ACCEPTED')

// 2. Réponse à une occurrence quand la version enregistrée (série + exception) est plus récente : la réponse doit rester limitée à l'occurrence
const stored = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Srv//FR', ...VTZ, ...master(2),
  'BEGIN:VEVENT', 'UID:inv-1@example.com', 'DTSTAMP:20260310T000000Z', 'SEQUENCE:5', 'RECURRENCE-ID;TZID=Europe/Zurich:20260330T100000', 'SUMMARY:Point hebdo (déplacé)',
  'DTSTART;TZID=Europe/Zurich:20260330T160000', 'DTEND;TZID=Europe/Zurich:20260330T170000', ORG, ME, OTHER, 'END:VEVENT', 'END:VCALENDAR')
const ps = prepareStore(occ(3), { self: 'moi@example.com', partstat: 'DECLINED', existing: stored })
check('prepareStore : outdated', ps.outdated)
// invites.ts : replySource = found.data, avec scope = l'invitation (C5)
const r2 = buildReply(stored, { self: 'moi@example.com', partstat: 'DECLINED', scope: occ(3) })
check('C5 REPLY limitée à l’occurrence (RECURRENCE-ID, version enregistrée SEQUENCE 5)', /^RECURRENCE-ID;TZID=Europe\/Zurich:20260330T100000/m.test(r2) && /^SEQUENCE:5/m.test(r2) && L(r2, /^BEGIN:VEVENT/mg).length === 1 && /DTSTART;TZID=Europe\/Zurich:20260330T160000/.test(r2), L(r2, /^(RECURRENCE-ID|DTSTART|SEQUENCE).*$/mg))
check('C5 VTIMEZONE joint une seule fois', L(r2, /^BEGIN:VTIMEZONE/mg).length === 1)
// copie enregistrée sans exception pour cette occurrence : la composante de l'invitation est reprise
const r2b = buildReply(ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Srv//FR', ...VTZ, ...master(5), 'END:VCALENDAR'), { self: 'moi@example.com', partstat: 'ACCEPTED', scope: occ(3) })
check('C5 sans exception enregistrée : RECURRENCE-ID de l’invitation', /^RECURRENCE-ID;TZID=Europe\/Zurich:20260330T100000/m.test(r2b) && L(r2b, /^BEGIN:VEVENT/mg).length === 1 && /BEGIN:VTIMEZONE/.test(r2b), L(r2b, /^(RECURRENCE-ID|SEQUENCE).*$/mg))
// invitation à la série : réponse à la série
const r2c = buildReply(ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Srv//FR', ...VTZ, ...master(5), 'END:VCALENDAR'), { self: 'moi@example.com', partstat: 'ACCEPTED', scope: series(3) })
check('C5 invitation à la série : pas de RECURRENCE-ID', !/^RECURRENCE-ID/m.test(r2c) && /^SEQUENCE:5/m.test(r2c))

// 3. CANCEL d'une occurrence sur objet enregistré (série) -> EXDATE
const cancel = occ(4, 'CANCEL', ['STATUS:CANCELLED'])
const c3 = applyCancel(ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//S//FR', ...VTZ, ...master(3), 'END:VCALENDAR'), cancel)!
check('CANCEL occurrence -> EXDATE TZID', /EXDATE;TZID=Europe\/Zurich:20260330T100000/.test(c3), L(c3, /^EXDATE.*$/mg))
check('9 occurrences restantes', expandEvents(c3, ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z')).length === 9)
// CANCEL d'occurrence avec RANGE=THISANDFUTURE (RFC 5546 §3.2.5)
const cancelF = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Org//FR', 'METHOD:CANCEL', ...VTZ, 'BEGIN:VEVENT', 'UID:inv-1@example.com', 'DTSTAMP:20260310T000000Z', 'SEQUENCE:4',
  'RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Europe/Zurich:20260330T100000', ORG, ME, 'STATUS:CANCELLED', 'END:VEVENT', 'END:VCALENDAR')
const c4 = applyCancel(ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//S//FR', ...VTZ, ...master(3), 'END:VCALENDAR'), cancelF)!
const n4 = expandEvents(c4, ctx, new Date('2026-03-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z')).length
known('CANCEL THISANDFUTURE : 4 occurrences restantes (02,09,16,23/03) [RANGE non géré]', n4 === 4, n4)
// CANCEL série plus ancien que la version enregistrée (C6)
const stored7 = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//S//FR', ...VTZ, ...master(7), 'END:VCALENDAR')
let err6 = ''
try { applyCancel(stored7, series(3, 'CANCEL')) } catch (e) { err6 = (e as Error).message }
check('C6 CANCEL série SEQUENCE 3 < enregistrée 7 : erreur, rien retiré', /antérieure à la version enregistrée/.test(err6), err6 || 'objet supprimé')
check('C6 inspectStored : CANCEL périmé signalé', inspectStored(stored7, series(3, 'CANCEL'), 'moi@example.com').outdated)
check('C6 CANCEL série SEQUENCE égale : supprimé', applyCancel(stored7, series(7, 'CANCEL')) === null)
check('C6 CANCEL périmé forcé (confirmé par l’utilisateur) : supprimé', applyCancel(stored7, series(3, 'CANCEL'), true) === null)
// CANCEL d'occurrence plus ancien que l'exception enregistrée
let err6b = ''
try { applyCancel(stored, occ(4, 'CANCEL', ['STATUS:CANCELLED'])) } catch (e) { err6b = (e as Error).message }
check('C6 CANCEL d’occurrence SEQUENCE 4 < exception 5 : erreur', /antérieure/.test(err6b), err6b || 'exception retirée')
const ok6 = applyCancel(stored, occ(6, 'CANCEL', ['STATUS:CANCELLED']))!
check('C6 CANCEL d’occurrence SEQUENCE 6 : EXDATE posée', /EXDATE;TZID=Europe\/Zurich:20260330T100000/.test(ok6) && !/RECURRENCE-ID/.test(ok6), L(ok6, /^(EXDATE|RECURRENCE-ID).*$/mg))

// 4. REPLY reçu par l'organisateur
const orgStored = ics('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//S//FR', ...VTZ, ...master(1), 'END:VCALENDAR')
const rep = buildReply(series(1), { self: 'moi@example.com', partstat: 'TENTATIVE' })
const ar = applyReply(orgStored, rep)
check('REPLY reçu : PARTSTAT=TENTATIVE', ar.changed && /PARTSTAT=TENTATIVE[^\r\n]*mailto:moi@example.com|mailto:moi@example.com/.test(ar.ics) && /CN=Moi;PARTSTAT=TENTATIVE/.test(ar.ics), ar.ics.match(/^ATTENDEE.*moi.*$/mg))
// REPLY d'un tiers usurpant un autre participant : non vérifié ici (invites.ts compare l'expéditeur)
const st = inspectStored(orgStored, rep, undefined, 'moi@example.com')
check('inspectStored replierStatus', st.replierStatus === 'NEEDS-ACTION', st)
done()
