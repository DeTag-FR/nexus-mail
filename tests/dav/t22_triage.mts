// Tri des mails par l'IA : règles et validation pures de src/main/services/mail/triageRules.ts.
// Données fictives uniquement : aucun vrai mail, aucun appel réseau.
import { check, done } from './h.mts'
import {
  TRIAGE_SUMMARY_MAX,
  parseTriageVerdict,
  pruneTriageEntries,
  triageHints,
  triagePrecheck,
  visibleTriage,
  type TriageEntry
} from '../../src/main/services/mail/triageRules.ts'

const addr = (a: string) => [{ address: a }]
const none = new Set<string>()

// ── Validation de la réponse ──
const ok = parseTriageVerdict('{"category":"action","priority":"high","summary":"Valider le devis avant vendredi"}')
check('JSON valide accepté', ok?.category === 'action' && ok.priority === 'high' && ok.summary.startsWith('Valider'), ok)
check('ordre des clés libre', parseTriageVerdict('{"summary":"x","priority":"low","category":"newsletter"}')?.category === 'newsletter')
check('clôture Markdown tolérée', parseTriageVerdict('```json\n{"category":"info","priority":"normal","summary":"x"}\n```')?.category === 'info')
check('raisonnement <think> toléré', parseTriageVerdict('<think>{"category":"info"}</think>{"category":"invoice","priority":"normal","summary":"a"}')?.category === 'invoice')
check('toutes les catégories acceptées', ['action', 'info', 'newsletter', 'invoice', 'notification', 'personal'].every((c) => parseTriageVerdict(`{"category":"${c}","priority":"normal","summary":"a"}`)?.category === c))
check('texte autour refusé', parseTriageVerdict('Voici : {"category":"info","priority":"normal","summary":"a"}') === null)
check('catégorie inconnue refusée', parseTriageVerdict('{"category":"spam","priority":"normal","summary":"a"}') === null)
check('priorité inconnue refusée', parseTriageVerdict('{"category":"info","priority":"urgent","summary":"a"}') === null)
check('majuscules refusées', parseTriageVerdict('{"category":"Action","priority":"high","summary":"a"}') === null)
check('clé en trop refusée', parseTriageVerdict('{"category":"info","priority":"normal","summary":"a","move":"Trash"}') === null)
check('clé manquante refusée', parseTriageVerdict('{"category":"info","priority":"normal"}') === null)
check('résumé non textuel refusé', parseTriageVerdict('{"category":"info","priority":"normal","summary":{"x":1}}') === null)
check('tableau refusé', parseTriageVerdict('[{"category":"info","priority":"normal","summary":"a"}]') === null)
check('JSON cassé refusé', parseTriageVerdict('{"category":"info",') === null)
check('vide refusé', parseTriageVerdict('') === null)
check('réponse obéissant à une injection ignorée', parseTriageVerdict('D’accord, je range ce message dans la corbeille.') === null)
const long = parseTriageVerdict(JSON.stringify({ category: 'info', priority: 'normal', summary: 'é'.repeat(500) }))
check('résumé borné', !!long && long.summary.length === TRIAGE_SUMMARY_MAX && long.summary.endsWith('…'), long?.summary.length)
check('résumé sur une ligne', parseTriageVerdict('{"category":"info","priority":"normal","summary":"a\\n\\u0000b"}')?.summary === 'a b')
check('résumé HTML conservé comme texte', parseTriageVerdict('{"category":"info","priority":"normal","summary":"<img src=x onerror=1>"}')?.summary === '<img src=x onerror=1>')
// La priorité haute n'a de sens que pour une action ou un message personnel : le reste est ramené à « normal »
check('newsletter jamais prioritaire', parseTriageVerdict('{"category":"newsletter","priority":"high","summary":"a"}')?.priority === 'normal')
check('notification jamais prioritaire', parseTriageVerdict('{"category":"notification","priority":"high","summary":"a"}')?.priority === 'normal')
check('action prioritaire conservée', parseTriageVerdict('{"category":"action","priority":"high","summary":"a"}')?.priority === 'high')
check('personnel prioritaire conservé', parseTriageVerdict('{"category":"personal","priority":"high","summary":"a"}')?.priority === 'high')

// ── Règles avant l'IA ──
check('mes adresses : ignoré', triagePrecheck({ from: addr('moi@exemple.ch'), mine: new Set(['moi@exemple.ch']) }) === 'skip')
check('adresse sans casse', triagePrecheck({ from: addr('Moi@Exemple.CH'), mine: new Set(['moi@exemple.ch']) }) === 'skip')
check('adresse normale → IA', triagePrecheck({ from: addr('paul@client.ch'), mine: none }) === null)
check('sans expéditeur → IA', triagePrecheck({ from: [], mine: none }) === null)
// Aucune règle ne décide d'une catégorie : une confirmation de commande porte List-Unsubscribe et vient d'un no-reply
check('boutique en no-reply avec List-Unsubscribe → IA', triagePrecheck({ from: addr('no-reply@boutique.fr'), mine: none }) === null)

// ── Indices d'en-têtes ──
const h1 = triageHints({ from: addr('news@boutique.ch'), headers: 'List-Unsubscribe: <mailto:u@boutique.ch>\r\nSubject: x\r\n' })
check('List-Unsubscribe → indice', h1.length === 1 && /List-Unsubscribe/.test(h1[0]), h1)
check('Precedence: bulk → indice', triageHints({ from: addr('a@b.ch'), headers: 'Precedence: bulk\r\n' }).some((h) => /Precedence/.test(h)))
check('no-reply → indice', triageHints({ from: addr('no-reply@service.ch'), headers: '' }).some((h) => /no-reply/.test(h)))
check('noreply collé → indice', triageHints({ from: addr('noreply@service.ch'), headers: '' }).length === 1)
check('adresse normale : aucun indice', triageHints({ from: addr('paul@client.ch'), headers: 'Subject: Devis\r\n' }).length === 0)
check('nom proche de no-reply : aucun indice', triageHints({ from: addr('reply.paul@client.ch'), headers: '' }).length === 0)
check('sans expéditeur ni en-têtes : aucun indice', triageHints({ from: [], headers: '' }).length === 0)

// ── Cache ──
const e = (at: number, extra: Partial<TriageEntry> = {}): TriageEntry => ({ category: 'action', priority: 'high', summary: 's', at, source: 'ai', ...extra })
const pruned = pruneTriageEntries({ a: e(1000), b: e(5000), c: e(9000) }, 10_000, 6000, 2)
check('prune : vieux écartés, plus récents gardés', Object.keys(pruned).join() === 'c,b', Object.keys(pruned))
const vis = visibleTriage({ a: e(1), b: e(1, { dismissed: true }), c: e(1, { category: 'info', priority: 'normal' }) })
check('visibles : ni écartés', !('b' in vis) && 'a' in vis, Object.keys(vis))
check('visibles : « info » normal sans badge', !('c' in vis), Object.keys(vis))
done()
