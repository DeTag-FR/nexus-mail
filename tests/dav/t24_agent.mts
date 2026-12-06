// Assistant à outils : validation pure des appels du modèle (src/main/services/agent/agentRules.ts).
// Données fictives uniquement : aucun vrai mail, aucun appel réseau.
import { check, done } from './h.mts'
import { MAX_RANGE_DAYS, fallbackWords, mailBodyForModel, oneLine, parseDay, parseToolCall, stepArg } from '../../src/main/services/agent/agentRules.ts'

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
check('outil d’écriture jamais proposé', !/send|delete|move|write|create/.test(err('x', {}) ?? ''))

// ── Recherches ──
check('recherche valide', JSON.stringify(ok('search_mail', { query: 'devis Pinjon' })) === '{"tool":"search_mail","query":"devis Pinjon"}', ok('search_mail', { query: 'devis Pinjon' }))
check('arguments en JSON texte acceptés', (ok('search_files', '{"query":"devis"}') as { query?: string })?.query === 'devis')
check('JSON texte cassé refusé', !!err('search_files', '{query:'))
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
done()
