/**
 * Recherche par sens dans les mails : parties PURES (texte indexé, vecteurs compacts, classement, élagage), testées en
 * `.mts` (tests/dav/t25_semantic.mts). Aucun import : Node charge ce fichier directement.
 *
 * Un message est représenté par un vecteur d'embeddings (Ollama, ex. bge-m3) calculé sur « objet + expéditeur + aperçu »,
 * jamais sur le corps entier. Le vecteur est normalisé puis quantifié en entiers 8 bits (1 octet par dimension, base64) :
 * 1 000 mails ≈ 1,4 Mo sur disque au lieu de ≈ 12 Mo, pour une perte de classement négligeable.
 */

/** Similarité minimale d'un résultat (bge-m3 sur objets de mails : pertinent 0,56–0,66, hors sujet jusqu'à 0,48) */
export const MIN_SCORE = 0.5
/** Messages gardés dans l'index, du plus récent au plus ancien */
export const MAX_ENTRIES = 5000
/** Longueur maximale du texte indexé (caractères) */
export const TEXT_MAX = 700
const CONTROL = /[\u0000-\u001f\u007f]+/g

export interface IndexSource {
  subject: string
  from: string
  snippet?: string
}

/** Texte envoyé au modèle d'embeddings : une ligne par champ, sans caractères de contrôle, borné */
export function indexText(m: IndexSource): string {
  const one = (s: string, max: number): string => s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  const parts = [`${one(m.subject, 200)}`, one(m.from, 100), one(m.snippet ?? '', 500)].filter(Boolean)
  return parts.join('\n').slice(0, TEXT_MAX)
}

/** Empreinte FNV-1a 32 bits (hexadécimal) : détecte qu'un texte indexé a changé */
export function textHash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** Vecteur de norme 1 ; `undefined` s'il est vide, nul ou contient autre chose que des nombres finis */
export function normalize(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length < 2 || v.length > 4096) return undefined
  let sum = 0
  for (const x of v) {
    if (typeof x !== 'number' || !Number.isFinite(x)) return undefined
    sum += x * x
  }
  if (sum === 0) return undefined
  const n = Math.sqrt(sum)
  return v.map((x) => x / n)
}

/** Vecteur normalisé → entiers 8 bits en base64 */
export function quantize(unit: number[]): string {
  const bytes = new Int8Array(unit.length)
  for (let i = 0; i < unit.length; i++) bytes[i] = Math.max(-127, Math.min(127, Math.round(unit[i] * 127)))
  return Buffer.from(bytes.buffer).toString('base64')
}

/** Produit scalaire d'un vecteur normalisé et d'un vecteur quantifié (≈ similarité cosinus) ; −1 si les tailles diffèrent */
export function similarity(unit: number[], packed: string): number {
  const bytes = new Int8Array(Buffer.from(packed, 'base64'))
  if (bytes.length !== unit.length) return -1
  let dot = 0
  for (let i = 0; i < unit.length; i++) dot += unit[i] * bytes[i]
  return dot / 127
}

export interface Ranked {
  key: string
  score: number
}

/** Les `k` meilleurs au-dessus du seuil, du plus proche au moins proche */
export function rank(unit: number[], entries: { key: string; v: string }[], k: number, min = MIN_SCORE): Ranked[] {
  const out: Ranked[] = []
  for (const e of entries) {
    const score = similarity(unit, e.v)
    if (score >= min) out.push({ key: e.key, score })
  }
  return out.sort((a, b) => b.score - a.score).slice(0, k)
}

/** Garde les `max` messages les plus récents (champ `d`, ms) */
export function pruneIndex<T extends { d: number }>(entries: Record<string, T>, max = MAX_ENTRIES): Record<string, T> {
  const keys = Object.keys(entries)
  if (keys.length <= max) return entries
  keys.sort((a, b) => entries[b].d - entries[a].d)
  return Object.fromEntries(keys.slice(0, max).map((k) => [k, entries[k]]))
}

/** Clé d'un message : compte + Message-ID quand il existe (stable d'un dossier à l'autre), sinon dossier + uid */
export function semanticKey(accountId: string, m: { messageId?: string; folder: string; uid: number }): string {
  return m.messageId ? `${accountId}|${m.messageId}` : `${accountId}|${m.folder}|${m.uid}`
}

/** Lots d'au plus `size` éléments */
export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
