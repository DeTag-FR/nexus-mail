// Recherche par sens : parties pures (src/main/services/mail/semanticRules.ts). Données fictives uniquement.
import { check, done } from './h.mts'
import { MIN_SCORE, chunks, indexText, normalize, pruneIndex, quantize, rank, semanticKey, similarity, textHash } from '../../src/main/services/mail/semanticRules.ts'

// ── Texte indexé ──
check('texte : objet, expéditeur, aperçu', indexText({ subject: 'Devis serveur', from: 'Sophie <s@x.ch>', snippet: 'Bonjour' }) === 'Devis serveur\nSophie <s@x.ch>\nBonjour')
check('texte : sans aperçu', indexText({ subject: 'Devis', from: 'a@b.ch' }) === 'Devis\na@b.ch')
check('texte : contrôles retirés', !/[\u0000-\u0008]/.test(indexText({ subject: 'a\u0000b\nc', from: 'x' })))
check('texte : borné', indexText({ subject: 'x'.repeat(900), from: 'y'.repeat(900), snippet: 'z'.repeat(900) }).length <= 700)
check('texte : champs vides ignorés', indexText({ subject: '', from: 'a@b.ch', snippet: '' }) === 'a@b.ch')

// ── Empreinte ──
check('empreinte stable', textHash('abc') === textHash('abc') && textHash('abc') !== textHash('abd') && textHash('').length === 8)

// ── Normalisation ──
const u = normalize([3, 4]) as number[]
check('normalisé à 1', Math.abs(Math.hypot(...u) - 1) < 1e-9)
check('vecteur nul refusé', normalize([0, 0, 0]) === undefined)
check('vecteur non fini refusé', normalize([1, NaN]) === undefined && normalize([1, Infinity]) === undefined)
check('non-tableau refusé', normalize('abc') === undefined && normalize(null) === undefined)
check('texte dans le vecteur refusé', normalize([1, '2']) === undefined)
check('un seul élément refusé', normalize([1]) === undefined)
check('trop grand refusé', normalize(new Array(5000).fill(1)) === undefined)

// ── Quantification et similarité ──
const a = normalize([1, 0.2, -0.3, 0.8]) as number[]
const b = normalize([0.9, 0.3, -0.2, 0.7]) as number[]
const c = normalize([-1, 0.5, 0.9, -0.8]) as number[]
check('auto-similarité ≈ 1', Math.abs(similarity(a, quantize(a)) - 1) < 0.02, similarity(a, quantize(a)))
check('proche > éloigné', similarity(a, quantize(b)) > similarity(a, quantize(c)))
check('tailles différentes : −1', similarity(a, quantize([1, 0, 0])) === -1)
const exact = a.reduce((s, x, i) => s + x * b[i], 0)
check('quantification fidèle au cosinus', Math.abs(similarity(a, quantize(b)) - exact) < 0.02, [similarity(a, quantize(b)), exact])

// ── Classement ──
const entries = [
  { key: 'proche', v: quantize(b) },
  { key: 'loin', v: quantize(c) },
  { key: 'moyen', v: quantize(normalize([1, 0.2, -0.3, -0.5]) as number[]) }
]
const r = rank(a, entries, 5, 0.5)
check('classement : le plus proche d’abord', r[0]?.key === 'proche', r)
check('classement : seuil appliqué', !r.some((x) => x.key === 'loin'))
check('classement : k respecté', rank(a, entries, 1, -1).length === 1)
check('classement : tailles incompatibles ignorées', rank(a, [{ key: 'x', v: quantize([1, 0, 0]) }], 5, -0.5).length === 0)
check('seuil par défaut', MIN_SCORE === 0.5)

// ── Élagage ──
const many: Record<string, { d: number }> = {}
for (let i = 0; i < 10; i++) many[`k${i}`] = { d: i }
const kept = pruneIndex(many, 3)
check('élagage : garde les plus récents', Object.keys(kept).sort().join() === 'k7,k8,k9', Object.keys(kept))
check('élagage : sous le plafond, inchangé', pruneIndex(many, 20) === many)

// ── Clé ──
check('clé avec Message-ID', semanticKey('acc', { messageId: '<a@b>', folder: 'INBOX', uid: 4 }) === 'acc|<a@b>')
check('clé sans Message-ID', semanticKey('acc', { folder: 'INBOX', uid: 4 }) === 'acc|INBOX|4')

// ── Lots ──
check('lots', JSON.stringify(chunks([1, 2, 3, 4, 5], 2)) === '[[1,2],[3,4],[5]]' && chunks([], 3).length === 0)
done()
