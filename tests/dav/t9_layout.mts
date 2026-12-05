// Helpers purs de modules/calendar/layout.ts (alias @/core/format résolu par register.mjs)
import { weeklyDays, withWeeklyDays, describeRrule } from '../../src/renderer/src/modules/calendar/layout.ts'
import { describeRrule as describeItip } from '../../src/main/services/dav/itip.ts'
import { check, done } from './h.mts'
import { setLang } from '../../src/shared/i18n.ts'
import { formatEventTime, alarmLabel, WEEKDAYS, RECURRENCE_OPTIONS } from '../../src/renderer/src/modules/calendar/layout.ts'
const fri = new Date(2026, 2, 20)
check('weeklyDays sans BYDAY = jour du début', JSON.stringify(weeklyDays('FREQ=WEEKLY;INTERVAL=2', fri)) === '["FR"]')
check('weeklyDays BYDAY', JSON.stringify(weeklyDays('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU', fri)) === '["MO","TU","WE","TH","SA","SU"]')
check('weeklyDays BYMONTH -> null', weeklyDays('FREQ=WEEKLY;BYMONTH=3;BYDAY=MO', fri) === null)
check('weeklyDays rang -> null', weeklyDays('FREQ=WEEKLY;BYDAY=2MO', fri) === null)
const w = withWeeklyDays('FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231T225959Z;WKST=MO;BYDAY=FR', ['SU', 'MO', 'TU', 'WE', 'TH', 'SA'])
check('withWeeklyDays garde INTERVAL/UNTIL/WKST, ordre lundi→dimanche', w === 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU;INTERVAL=2;UNTIL=20261231T225959Z;WKST=MO', w)
check('withWeeklyDays garde COUNT', withWeeklyDays('FREQ=WEEKLY;COUNT=10', ['MO']) === 'FREQ=WEEKLY;BYDAY=MO;COUNT=10')
check('C7 withWeeklyDays depuis DAILY : COUNT conservé', withWeeklyDays('FREQ=DAILY;COUNT=10', ['MO']) === 'FREQ=WEEKLY;BYDAY=MO;COUNT=10', withWeeklyDays('FREQ=DAILY;COUNT=10', ['MO']))
check('C7 withWeeklyDays depuis MONTHLY : UNTIL conservé, INTERVAL (en mois) abandonné', withWeeklyDays('FREQ=MONTHLY;INTERVAL=3;UNTIL=20261231T225959Z', ['MO', 'FR']) === 'FREQ=WEEKLY;BYDAY=MO,FR;UNTIL=20261231T225959Z', withWeeklyDays('FREQ=MONTHLY;INTERVAL=3;UNTIL=20261231T225959Z', ['MO', 'FR']))
check('describe sauf vendredi', describeRrule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU') === 'Tous les jours sauf le vendredi', describeRrule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU'))
check('describe ouvrés', describeRrule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR') === 'Tous les jours ouvrés')
// UNTIL UTC écrit par fixUntil pour « fin du 15 avril » en heure locale (23:59:59 locale -> UTC)
const endLocal = new Date(2026, 3, 15, 23, 59, 59)
const until = endLocal.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
const d = describeRrule(`FREQ=WEEKLY;BYDAY=MO;UNTIL=${until}`)
check(`C13 describe UNTIL=${until} -> « 15 avril »`, d.includes('15 avril 2026'), d)
check('C13 describe UNTIL date seule', describeRrule('FREQ=DAILY;UNTIL=20260415').endsWith('jusqu’au 15 avril 2026'), describeRrule('FREQ=DAILY;UNTIL=20260415'))
const di = describeItip(`FREQ=WEEKLY;BYDAY=MO;UNTIL=${until}`)
check(`itip.describeRrule UNTIL=${until} -> « 15 avril »`, di.includes('15 avril 2026'), di)

// ── Autres langues : grammaire propre à chacune (setLang avant, retour au français après) ──
const sat = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,SA,SU'
const ouv = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'
const two = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH'
const evAll = { id: 'a', allDay: true, start: '2026-04-15', end: '2026-04-16', summary: 'x' } as never
try {
  setLang('de')
  check('de: sauf vendredi', describeRrule(sat) === 'Jeden Tag ausser Freitag', describeRrule(sat))
  check('de: ouvrés', describeRrule(ouv) === 'Jeden Werktag', describeRrule(ouv))
  check('de: 2 semaines', describeRrule(two) === 'Alle 2 Wochen am Montag und Donnerstag', describeRrule(two))
  check('de: UNTIL', describeRrule('FREQ=DAILY;UNTIL=20260415') === 'Jeden Tag, bis zum 15. April 2026', describeRrule('FREQ=DAILY;UNTIL=20260415'))
  check('de: COUNT', describeRrule('FREQ=DAILY;COUNT=3') === 'Jeden Tag, 3 Mal', describeRrule('FREQ=DAILY;COUNT=3'))
  check('de: jour entier', formatEventTime(evAll) === 'Mittwoch, 15. April 2026 · Ganztägig', formatEventTime(evAll))
  check('de: rappel', alarmLabel(1440) === '1 Tag vorher' && alarmLabel(120) === '2 Std. vorher', alarmLabel(1440))
  check('de: jours', WEEKDAYS[0].name === 'Montag' && WEEKDAYS[6].short === 'S')
  check('de: options', RECURRENCE_OPTIONS[2].label === 'Werktage', RECURRENCE_OPTIONS[2].label)
  setLang('it')
  check('it: sauf venerdì', describeRrule(sat) === 'Tutti i giorni tranne il venerdì', describeRrule(sat))
  check('it: sauf dimanche (article)', describeRrule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA') === 'Tutti i giorni tranne la domenica', describeRrule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA'))
  check('it: ouvrés', describeRrule(ouv) === 'Tutti i giorni feriali', describeRrule(ouv))
  check('it: 2 semaines', describeRrule(two) === 'Ogni 2 settimane, il lunedì e il giovedì', describeRrule(two))
  check('it: UNTIL', describeRrule('FREQ=DAILY;UNTIL=20260415') === 'Ogni giorno, fino al 15 aprile 2026', describeRrule('FREQ=DAILY;UNTIL=20260415'))
  check('it: UNTIL le 8', describeRrule('FREQ=DAILY;UNTIL=20260408') === 'Ogni giorno, fino all’8 aprile 2026', describeRrule('FREQ=DAILY;UNTIL=20260408'))
  check('it: jour entier', formatEventTime(evAll) === 'mercoledì 15 aprile 2026 · Tutto il giorno', formatEventTime(evAll))
  setLang('en')
  check('en: sauf vendredi', describeRrule(sat) === 'Every day except Friday', describeRrule(sat))
  check('en: ouvrés', describeRrule(ouv) === 'Every weekday', describeRrule(ouv))
  check('en: 2 semaines', describeRrule(two) === 'Every 2 weeks on Monday and Thursday', describeRrule(two))
  check('en: UNTIL', describeRrule('FREQ=DAILY;UNTIL=20260415') === 'Every day, until 15 April 2026', describeRrule('FREQ=DAILY;UNTIL=20260415'))
  check('en: COUNT 1', describeRrule('FREQ=DAILY;COUNT=1') === 'Every day, 1 time', describeRrule('FREQ=DAILY;COUNT=1'))
  check('en: jour entier', formatEventTime(evAll) === 'Wednesday 15 April 2026 · All day', formatEventTime(evAll))
  check('en: rappel', alarmLabel(0) === 'At the time of the event' && alarmLabel(1440 * 2) === '2 days before', alarmLabel(2880))
} finally {
  setLang('fr')
}
check('retour au français', describeRrule(sat) === 'Tous les jours sauf le vendredi' && alarmLabel(1440) === '1 jour avant', describeRrule(sat))
done()
