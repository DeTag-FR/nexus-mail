import type { MailAddress } from '@shared/types'
import { headerValue } from './replyRules.ts'
import { oneLine } from './spamRules.ts'

/**
 * Tri des mails par l'IA : règles et validation PURES, testées en `.mts` (tests/dav/t22_triage.mts). Aucun import de
 * valeur hors de `replyRules.ts` et `spamRules.ts` (Node charge ce fichier directement).
 *
 * Mes propres messages sont ignorés ; tout le reste passe par l'IA, avec des indices d'en-têtes. Sa réponse doit être un JSON strict
 * `{ category, priority, summary }` ; tout autre écart est ignoré. L'IA ne déclenche jamais d'action : le verdict est
 * seulement affiché.
 */

export const TRIAGE_CATEGORIES = ['action', 'info', 'newsletter', 'invoice', 'notification', 'personal'] as const
export type TriageCategory = (typeof TRIAGE_CATEGORIES)[number]
export const TRIAGE_PRIORITIES = ['high', 'normal', 'low'] as const
export type TriagePriority = (typeof TRIAGE_PRIORITIES)[number]

export interface TriageVerdict {
  category: TriageCategory
  priority: TriagePriority
  summary: string
}

/** Longueur maximale du résumé affiché */
export const TRIAGE_SUMMARY_MAX = 120

/** « Haute » n'a de sens que pour une action à faire ou un message personnel : ailleurs, ramenée à « normal » */
const canBeHigh = (c: TriageCategory): boolean => c === 'action' || c === 'personal'

/**
 * Réponse de l'IA validée par le code : exactement `{ "category", "priority", "summary" }` aux valeurs prévues.
 * Tolère une clôture Markdown ou un raisonnement `<think>` autour ; tout autre écart → `null` (réponse ignorée).
 */
export function parseTriageVerdict(out: string): TriageVerdict | null {
  const text = out
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```[a-z]*\s*/gi, '')
    .replace(/```/g, '')
    .trim()
  if (!text.startsWith('{') || !text.endsWith('}')) return null
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const keys = Object.keys(o)
  if (keys.length !== 3 || !['category', 'priority', 'summary'].every((k) => keys.includes(k))) return null
  if (typeof o.category !== 'string' || !(TRIAGE_CATEGORIES as readonly string[]).includes(o.category)) return null
  if (typeof o.priority !== 'string' || !(TRIAGE_PRIORITIES as readonly string[]).includes(o.priority)) return null
  if (typeof o.summary !== 'string') return null
  const category = o.category as TriageCategory
  const priority = o.priority === 'high' && !canBeHigh(category) ? 'normal' : (o.priority as TriagePriority)
  return { category, priority, summary: oneLine(o.summary, TRIAGE_SUMMARY_MAX) }
}

// ───────────────────────────── Règles avant l'IA ─────────────────────────────

const norm = (a: string): string => a.trim().toLowerCase()

export interface TriagePrecheckInput {
  from: MailAddress[]
  /** Mes adresses (boîtes principales et alias), en minuscules */
  mine: ReadonlySet<string>
}

/**
 * `skip` : je suis l'expéditeur (rien à trier) ; `null` : à demander à l'IA. Aucune catégorie n'est décidée par une
 * règle : les newsletters et les confirmations de commande passent par les mêmes plateformes d'envoi (mêmes en-têtes),
 * seule l'IA peut les distinguer. Les en-têtes servent d'indices (`triageHints`).
 */
export function triagePrecheck(p: TriagePrecheckInput): 'skip' | null {
  return p.from.map((a) => norm(a.address)).filter(Boolean).some((a) => p.mine.has(a)) ? 'skip' : null
}

const NO_REPLY = /^(no-?reply|do-?not-?reply|donotreply|notifications?|mailer-daemon|alerts?)(\+.*)?$/i

/**
 * Indices tirés des en-têtes du serveur et de l'adresse (texte fixe, jamais du contenu du mail), à joindre au message.
 * Ils ne décident de rien : une confirmation de commande porte souvent List-Unsubscribe et vient d'un no-reply.
 */
export function triageHints(p: { from: MailAddress[]; headers: string }): string[] {
  const hints: string[] = []
  if (headerValue(p.headers, 'list-unsubscribe')) hints.push('List-Unsubscribe header present (sent through a mailing platform)')
  if (/\b(bulk|list|junk)\b/i.test(headerValue(p.headers, 'precedence'))) hints.push('Precedence header: bulk')
  if (p.from.some((a) => NO_REPLY.test(norm(a.address).split('@')[0] ?? ''))) hints.push('Sender address is a no-reply address (automatic message)')
  return hints
}

// ───────────────────────────── Cache ─────────────────────────────

export interface TriageEntry extends TriageVerdict {
  /** Date du verdict (ms) */
  at: number
  /** « rule » : règle simple ; « ai » : avis du modèle */
  source: 'rule' | 'ai'
  /** L'utilisateur a écarté le badge */
  dismissed?: boolean
}

/** Élague le cache : verdicts trop vieux, puis les plus anciens au-delà de `max` */
export function pruneTriageEntries(entries: Record<string, TriageEntry>, now: number, maxAgeMs: number, max: number): Record<string, TriageEntry> {
  const kept = Object.entries(entries).filter(([, e]) => e && typeof e.at === 'number' && now - e.at <= maxAgeMs)
  kept.sort((a, b) => b[1].at - a[1].at)
  return Object.fromEntries(kept.slice(0, max))
}

/** Verdicts à montrer : ni écartés, ni « info » ordinaire (rien à signaler) */
export function visibleTriage(entries: Record<string, TriageEntry>): Record<string, TriageVerdict> {
  const out: Record<string, TriageVerdict> = {}
  for (const [k, e] of Object.entries(entries)) {
    if (e.dismissed || (e.category === 'info' && e.priority === 'normal')) continue
    out[k] = { category: e.category, priority: e.priority, summary: e.summary }
  }
  return out
}
