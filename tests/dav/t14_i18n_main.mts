// Textes du processus principal côté DAV : describeRrule d'itip.ts et messages dans les quatre langues
import { describeRrule, applyCancel, staleCancel } from '../../src/main/services/dav/itip.ts'
import { check, done } from './h.mts'
import { setLang } from '../../src/shared/i18n.ts'

const two = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=10'
const first = 'FREQ=MONTHLY;BYDAY=1MO'
const last = 'FREQ=MONTHLY;BYDAY=-1FR'
const yearly = 'FREQ=YEARLY;BYMONTH=3,9;BYMONTHDAY=1,-1'
const ouv = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'
const until = 'FREQ=DAILY;UNTIL=20260408'

try {
  // Français (langue des tests) : comportement historique inchangé
  check('fr: 2 semaines', describeRrule(two) === 'Toutes les 2 semaines le lundi et le jeudi, 10 fois', describeRrule(two))
  check('fr: premier lundi', describeRrule(first) === 'Tous les mois le premier lundi', describeRrule(first))
  check('fr: ouvrés', describeRrule(ouv) === 'Tous les jours ouvrés (lundi au vendredi)', describeRrule(ouv))
  check('fr: mois', describeRrule(yearly) === 'Tous les ans le 1er, dernier jour en mars, septembre', describeRrule(yearly))
  check('fr: règle illisible', describeRrule('pas une règle').length > 0)

  setLang('de')
  check('de: 2 Wochen', describeRrule(two) === 'Alle 2 Wochen am Montag und Donnerstag, 10 Mal', describeRrule(two))
  check('de: erster Montag', describeRrule(first) === 'Jeden Monat am ersten Montag', describeRrule(first))
  check('de: letzter Freitag', describeRrule(last) === 'Jeden Monat am letzten Freitag', describeRrule(last))
  check('de: Werktage', describeRrule(ouv) === 'Jeden Werktag (Montag bis Freitag)', describeRrule(ouv))
  check('de: Monatstage', describeRrule(yearly) === 'Jedes Jahr am 1., letzten Tag im März, September', describeRrule(yearly))
  check('de: bis', describeRrule(until) === 'Jeden Tag, bis zum 8. April 2026', describeRrule(until))
  check('de: Meldung', staleCancel().startsWith('Diese Absage'), staleCancel())
  check('de: kein ß', !/ß/.test(staleCancel()))

  setLang('it')
  check('it: 2 settimane', describeRrule(two) === 'Ogni 2 settimane, il lunedì e il giovedì, 10 volte', describeRrule(two))
  check('it: primo lunedì', describeRrule(first) === 'Ogni mese, il primo lunedì', describeRrule(first))
  check('it: ultimo venerdì', describeRrule(last) === 'Ogni mese, l’ultimo venerdì', describeRrule(last))
  check('it: feriali', describeRrule(ouv) === 'Tutti i giorni feriali (dal lunedì al venerdì)', describeRrule(ouv))
  check('it: fino all’8', describeRrule(until) === 'Ogni giorno, fino all’8 aprile 2026', describeRrule(until))
  check('it: fino al 15', describeRrule('FREQ=DAILY;UNTIL=20260415') === 'Ogni giorno, fino al 15 aprile 2026', describeRrule('FREQ=DAILY;UNTIL=20260415'))

  setLang('en')
  check('en: 2 weeks', describeRrule(two) === 'Every 2 weeks on Monday and Thursday, 10 times', describeRrule(two))
  check('en: first Monday', describeRrule(first) === 'Every month on the first Monday', describeRrule(first))
  check('en: weekday', describeRrule(ouv) === 'Every weekday (Monday to Friday)', describeRrule(ouv))
  check('en: month days', describeRrule(yearly) === 'Every year on the 1st, last day in March, September', describeRrule(yearly))
  check('en: until', describeRrule(until) === 'Every day, until 8 April 2026', describeRrule(until))
  check('en: annulation obsolète', staleCancel().startsWith('This cancellation'), staleCancel())
} finally {
  setLang('fr')
}
check('retour au français', describeRrule(two).startsWith('Toutes les 2 semaines') && staleCancel().startsWith('Cette annulation'))
void applyCancel
done()
