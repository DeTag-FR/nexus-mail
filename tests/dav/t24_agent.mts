// Assistant à outils : validation pure des appels du modèle (src/main/services/agent/agentRules.ts).
// Données fictives uniquement : aucun vrai mail, aucun appel réseau.
import { check, done } from './h.mts'
import { MAX_RANGE_DAYS, fallbackWords, mailBodyForModel, multiLine, oneLine, parseDay, parseProposal, parseToolCall, replySubject, stepArg, textToHtml } from '../../src/main/services/agent/agentRules.ts'

const ok = (name: unknown, args: unknown) => {
  const r = parseToolCall(name, args)
  return r.ok ? r.call : undefined
}
const err = (name: unknown, args: unknown) => {
  const r = parseToolCall(name, args)
  return r.ok ? undefined : r.error
}

// ── Outils connus ──
check('outil inconnu refusé', !!err('delete_mail', { id: 'm1' }))
check('nom non textuel refusé', !!err(42, {}))
check('nom absent refusé', !!err(undefined, {}))
check('l’erreur nomme les outils disponibles', /search_mail/.test(err('x', {}) ?? ''))
check('aucun outil d’envoi ou de suppression', !/send|delete|move|write|create/.test(err('x', {}) ?? ''))
check('les outils de proposition sont listés', /propose_task/.test(err('x', {}) ?? ''))
check('une proposition n’est pas un outil de lecture', !!err('propose_task', { title: 'x' }))

// ── Recherches ──
check('recherche valide', JSON.stringify(ok('search_mail', { query: 'devis Pinjon' })) === '{"tool":"search_mail","query":"devis Pinjon"}', ok('search_mail', { query: 'devis Pinjon' }))
check('arguments en JSON texte acceptés', (ok('search_files', '{"query":"devis"}') as { query?: string })?.query === 'devis')
check('JSON texte cassé refusé', !!err('search_files', '{query:'))
check('recherche par le sens valide', (ok('search_mail_meaning', { query: 'problème de serveur' }) as { tool: string })?.tool === 'search_mail_meaning')
check('recherche par le sens : requête courte refusée', !!err('search_mail_meaning', { query: 'a' }))
check('stepArg : recherche par le sens', stepArg({ tool: 'search_mail_meaning', query: 'serveur' }) === 'serveur')
check('requête manquante refusée', !!err('search_chat', {}))
check('requête d’un caractère refusée', !!err('search_mail', { query: 'a' }))
check('requête non textuelle refusée', !!err('search_mail', { query: 123 }))
check('requête bornée à 200', (ok('search_mail', { query: 'x'.repeat(500) }) as { query: string }).query.length === 200)
check('contrôles retirés de la requête', (ok('search_mail', { query: 'a\nb\u0000c' }) as { query: string }).query === 'a b c')
check('argument en trop ignoré', JSON.stringify(ok('search_mail', { query: 'ab', folder: 'Trash', delete: true })) === '{"tool":"search_mail","query":"ab"}')
check('arguments tableau refusés', !!err('search_mail', ['devis']))

// ── Lecture d’un mail ──
check('identifiant m1 accepté', (ok('read_mail', { id: 'm1' }) as { id: string })?.id === 'm1')
check('identifiant libre refusé (pas de chemin ni d’uid)', !!err('read_mail', { id: 'acc|INBOX|12' }) && !!err('read_mail', { id: '../etc' }) && !!err('read_mail', { id: '12' }))
check('identifiant trop long refusé', !!err('read_mail', { id: 'm1234' }))

// ── Agenda ──
check('plage valide', JSON.stringify(ok('list_events', { from: '2026-12-07', to: '2026-12-08' })) === '{"tool":"list_events","from":"2026-12-07","to":"2026-12-08"}')
check('un seul jour accepté', !!ok('list_events', { from: '2026-12-07', to: '2026-12-07' }))
check('31 février refusé', !!err('list_events', { from: '2026-02-31', to: '2026-03-01' }))
check('format libre refusé', !!err('list_events', { from: 'demain', to: 'demain' }) && !!err('list_events', { from: '07/12/2026', to: '08/12/2026' }))
check('fin avant début refusée', !!err('list_events', { from: '2026-12-08', to: '2026-12-07' }))
check('plage trop longue refusée', !!err('list_events', { from: '2026-01-01', to: '2026-12-31' }))
check(`plage de ${MAX_RANGE_DAYS} jours acceptée`, !!ok('list_events', { from: '2026-12-01', to: '2027-02-01' }))
check('plage de 63 jours refusée', !!err('list_events', { from: '2026-12-01', to: '2027-02-02' }))
check('dates manquantes refusées', !!err('list_events', {}))
check('année bissextile', parseDay('2028-02-29') !== undefined && parseDay('2027-02-29') === undefined)

// ── Tâches ──
check('list_tasks sans argument', ok('list_tasks', {})?.tool === 'list_tasks' && ok('list_tasks', undefined)?.tool === 'list_tasks')

// ── Aides ──
check('phrase → deux mots les plus longs', fallbackWords('Sophie Rolland PC portable reconditionné').join() === 'reconditionné,portable', fallbackWords('Sophie Rolland PC portable reconditionné'))
check('un seul mot : pas de repli', fallbackWords('Dolibarr').length === 0)
check('mots courts : pas de repli', fallbackWords('le PC est là').length === 0)
check('une phrase d’un mot long et de mots courts', fallbackWords('devis Dolibarr').join() === 'Dolibarr,devis')
check('oneLine borne et nettoie', oneLine('a\n\tb', 10) === 'a b' && oneLine('x'.repeat(50), 10).length === 10)
check('corps sans citations', mailBodyForModel('Bonjour\n> ancien\n> message\nMerci', 100) === 'Bonjour\nMerci')
check('corps borné', mailBodyForModel('x'.repeat(5000), 100).length <= 106 && mailBodyForModel('x'.repeat(5000), 100).endsWith('[…]'))
check('stepArg : requête', stepArg({ tool: 'search_mail', query: 'devis' }) === 'devis')
check('stepArg : plage', stepArg({ tool: 'list_events', from: '2026-12-07', to: '2026-12-09' }) === '2026-12-07 → 2026-12-09' && stepArg({ tool: 'list_events', from: '2026-12-07', to: '2026-12-07' }) === '2026-12-07')
check('stepArg : tâches sans argument', stepArg({ tool: 'list_tasks' }) === undefined)

// ── Propositions d'écriture ──
const prop = (name: string, args: unknown) => {
  const r = parseProposal(name, args)
  return r.ok ? r.draft : undefined
}
const perr = (name: string, args: unknown) => {
  const r = parseProposal(name, args)
  return r.ok ? undefined : r.error
}
check('tâche valide', JSON.stringify(prop('propose_task', { title: 'Relancer Poiron', due: '2026-12-11' })) === '{"kind":"task","title":"Relancer Poiron","due":"2026-12-11"}', prop('propose_task', { title: 'Relancer Poiron', due: '2026-12-11' }))
check('tâche sans échéance', !('due' in (prop('propose_task', { title: 'Appeler Sophie' }) as object)))
check('tâche : échéance vide acceptée', !!prop('propose_task', { title: 'Appeler Sophie', due: '' }))
check('tâche sans titre refusée', !!perr('propose_task', {}))
check('tâche : titre d’un caractère refusé', !!perr('propose_task', { title: 'a' }))
check('tâche : échéance 31 février refusée', !!perr('propose_task', { title: 'Test', due: '2026-02-31' }))
check('tâche : échéance en texte libre refusée', !!perr('propose_task', { title: 'Test', due: 'demain' }))
check('tâche : année hors plage refusée', !!perr('propose_task', { title: 'Test', due: '1999-01-01' }))
check('tâche : titre borné et sur une ligne', (prop('propose_task', { title: 'a\nb'.repeat(100) }) as { title: string }).title.length === 120 && !/\n/.test((prop('propose_task', { title: 'a\nb' }) as { title: string }).title))
check('tâche : notes bornées', ((prop('propose_task', { title: 'Test', notes: 'x'.repeat(5000) }) as { notes: string }).notes.length) === 1000)
check('événement sans heure = journée entière, fin exclusive', JSON.stringify(prop('propose_event', { title: 'Congé', date: '2026-12-24' })) === '{"kind":"event","title":"Congé","allDay":true,"start":"2026-12-24","end":"2026-12-25"}', prop('propose_event', { title: 'Congé', date: '2026-12-24' }))
check('journée entière : fin exclusive en fin de mois et d’année', (prop('propose_event', { title: 'Fin', date: '2026-12-31' }) as { end: string }).end === '2027-01-01')
const ev = prop('propose_event', { title: 'Réunion', date: '2026-12-10', time: '14:30', duration_minutes: 90 }) as { allDay: boolean; start: string; end: string }
check('événement horaire : heure locale du système', !ev.allDay && new Date(ev.start).getHours() === 14 && new Date(ev.start).getMinutes() === 30 && new Date(ev.start).getDate() === 10, ev)
check('événement : durée 90 minutes', new Date(ev.end).getTime() - new Date(ev.start).getTime() === 90 * 60_000)
check('événement : durée par défaut 60 minutes', (() => { const e = prop('propose_event', { title: 'Réunion', date: '2026-12-10', time: '09:00' }) as { start: string; end: string }; return new Date(e.end).getTime() - new Date(e.start).getTime() === 3_600_000 })())
check('événement : heure 25:00 refusée', !!perr('propose_event', { title: 'Test', date: '2026-12-10', time: '25:00' }))
check('événement : heure 9h30 refusée (format)', !!perr('propose_event', { title: 'Test', date: '2026-12-10', time: '9h30' }))
check('événement : durée 0 refusée', !!perr('propose_event', { title: 'Test', date: '2026-12-10', time: '09:00', duration_minutes: 0 }))
check('événement : durée de plus d’un jour refusée', !!perr('propose_event', { title: 'Test', date: '2026-12-10', time: '09:00', duration_minutes: 5000 }))
check('événement : durée décimale refusée', !!perr('propose_event', { title: 'Test', date: '2026-12-10', time: '09:00', duration_minutes: 30.5 }))
check('événement : date absente refusée', !!perr('propose_event', { title: 'Test' }))
check('événement : lieu gardé', (prop('propose_event', { title: 'Test', date: '2026-12-10', location: 'Salle 2' }) as { location: string }).location === 'Salle 2')
check('réponse valide', JSON.stringify(prop('propose_reply', { id: 'm2', body: 'Bonjour,\n\nMerci.' })) === '{"kind":"reply","mailId":"m2","body":"Bonjour,\\n\\nMerci."}', prop('propose_reply', { id: 'm2', body: 'Bonjour,\n\nMerci.' }))
check('réponse : identifiant de chemin refusé', !!perr('propose_reply', { id: '../../etc/passwd', body: 'x ok' }))
check('réponse : identifiant libre refusé', !!perr('propose_reply', { id: 'jean@exemple.ch', body: 'Bonjour' }))
check('réponse : le modèle ne peut pas choisir le destinataire', !('to' in (prop('propose_reply', { id: 'm1', body: 'Bonjour', to: 'x@evil.test' }) as object)))
check('réponse sans texte refusée', !!perr('propose_reply', { id: 'm1' }))
check('réponse : texte borné à 4000', (prop('propose_reply', { id: 'm1', body: 'x'.repeat(9000) }) as { body: string }).body.length === 4000)
check('proposition : arguments en JSON texte acceptés', !!prop('propose_task', '{"title":"Test ok"}'))
check('proposition : outil inconnu refusé', !!perr('propose_delete', { id: 'm1' }))
check('proposition : outil de lecture refusé', !!perr('search_mail', { query: 'abc' }))
check('multiLine garde les retours à la ligne', multiLine('a\n\n\n\nb\u0000c', 50) === 'a\n\nb c')
check('Re: ajouté une fois', replySubject('Devis') === 'Re: Devis' && replySubject('Re: Devis') === 'Re: Devis' && replySubject('RE : Devis') === 'RE : Devis' && replySubject('Ré: Devis') === 'Ré: Devis')
check('HTML échappé, paragraphes et retours', textToHtml('Bonjour <b>&\nSalut\n\nMerci') === '<p>Bonjour &lt;b&gt;&amp;<br>Salut</p><p>Merci</p>', textToHtml('Bonjour <b>&\nSalut\n\nMerci'))
check('HTML : pas de balise injectée', !/<script|<img/.test(textToHtml('<script>alert(1)</script><img src=x onerror=1>')))
done()
