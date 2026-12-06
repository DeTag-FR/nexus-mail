import type { MailAddress } from '@shared/types'
import { asData, headerValue } from './replyRules.ts'

/**
 * Repérage des spams par l'IA (ticket #12) : règles et validation PURES, testées en `.mts`
 * (tests/dav/t21_spam.mts). Aucun import de valeur hors de `replyRules.ts` (Node charge ce fichier directement).
 *
 * Ordre : règles simples d'abord (mes adresses et mes contacts ne sont jamais des spams ; un expéditeur bloqué en est un),
 * l'IA seulement pour le reste. Sa réponse doit être un JSON strict `{ spam, reason }` ; tout autre écart est ignoré.
 * L'IA ne déclenche jamais d'action : le verdict est seulement affiché.
 */

export type SpamLevel = 'spam' | 'suspicious' | 'clean'
export const SPAM_LEVELS: readonly SpamLevel[] = ['spam', 'suspicious', 'clean']

export interface SpamVerdict {
  spam: SpamLevel
  reason: string
}

/** Longueur maximale de la raison affichée */
export const SPAM_REASON_MAX = 120
/** Texte du message envoyé à l'IA (texte brut seulement) */
export const SPAM_BODY_MAX = 1500
const SUBJECT_MAX = 300

const CONTROL = /[\u0000-\u001f\u007f]+/g

/** Une ligne, sans caractères de contrôle, bornée */
export function oneLine(s: string, max: number): string {
  const x = s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
  return x.length > max ? `${x.slice(0, max - 1)}…` : x
}

/**
 * Réponse de l'IA validée par le code : exactement `{ "spam": "spam"|"suspicious"|"clean", "reason": chaîne }`.
 * Tolère une clôture Markdown ou un raisonnement `<think>` autour ; tout autre écart (clé en trop ou manquante, autre
 * valeur, texte autour de l'objet) → `null` (réponse ignorée). La raison est ramenée à une ligne de 120 caractères.
 */
export function parseSpamVerdict(out: string): SpamVerdict | null {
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
  if (keys.length !== 2 || !keys.includes('spam') || !keys.includes('reason')) return null
  if (typeof o.spam !== 'string' || !(SPAM_LEVELS as readonly string[]).includes(o.spam) || typeof o.reason !== 'string') return null
  return { spam: o.spam as SpamLevel, reason: oneLine(o.reason, SPAM_REASON_MAX) }
}

// ───────────────────────────── Règles avant l'IA ─────────────────────────────

const norm = (a: string): string => a.trim().toLowerCase()

export interface PrecheckInput {
  from: MailAddress[]
  /** Mes adresses (boîtes principales et alias), en minuscules */
  mine: ReadonlySet<string>
  /** Adresses de mes contacts et des destinataires collectés, en minuscules */
  contacts: ReadonlySet<string>
  /** Expéditeurs bloqués du compte, en minuscules */
  blocked: ReadonlySet<string>
}

/**
 * `clean` : je suis l'expéditeur ou il est dans mes contacts (jamais un spam, même s'il est aussi bloqué) ;
 * `spam` : expéditeur bloqué ; `null` : à demander à l'IA. Sans expéditeur lisible, jamais de verdict par règle.
 */
export function spamPrecheck(p: PrecheckInput): 'clean' | 'spam' | null {
  const from = p.from.map((a) => norm(a.address)).filter(Boolean)
  if (from.some((a) => p.mine.has(a) || p.contacts.has(a))) return 'clean'
  if (from.some((a) => p.blocked.has(a))) return 'spam'
  return null
}

// ───────────────────────────── En-têtes utiles ─────────────────────────────

export interface SpamSignals {
  /** Adresse Reply-To lorsqu'elle diffère de celle de From */
  replyTo?: string
  /** Résultats SPF / DKIM / DMARC de l'en-tête Authentication-Results, ex. « spf=pass dkim=fail » */
  auth?: string
}

const firstAddress = (v: string): string => (/<([^<>\s]+)>/.exec(v)?.[1] ?? /[^\s<>,;"]+@[^\s<>,;"]+/.exec(v)?.[0] ?? '').toLowerCase()

/** Signaux tirés du bloc d'en-têtes bruts (peut être vide) */
export function spamSignals(head: string, from: MailAddress[]): SpamSignals {
  const out: SpamSignals = {}
  const rt = firstAddress(headerValue(head, 'reply-to'))
  const f = norm(from[0]?.address ?? '') || firstAddress(headerValue(head, 'from'))
  if (rt && f && rt !== f) out.replyTo = oneLine(rt, 200)
  const ar = headerValue(head, 'authentication-results')
  if (ar) {
    const found: string[] = []
    for (const m of ar.matchAll(/\b(spf|dkim|dmarc)\s*=\s*([a-z]+)/gi)) {
      const k = `${m[1].toLowerCase()}=${m[2].toLowerCase()}`
      if (!found.includes(k)) found.push(k)
    }
    if (found.length) out.auth = found.slice(0, 6).join(' ')
  }
  return out
}

// ───────────────────────────── Texte envoyé à l'IA ─────────────────────────────

const label = (a: MailAddress): string => (a.name ? `${oneLine(a.name, 80)} <${oneLine(a.address, 200)}>` : oneLine(a.address, 200))

export interface SpamPromptInput {
  from: MailAddress[]
  subject: string
  /** Texte brut du message (déjà converti si c'était du HTML) */
  body: string
  signals?: SpamSignals
}

/**
 * Contenu de la balise `<message>` : expéditeur, objet, signaux d'en-têtes et au plus 1 500 caractères de texte.
 * Tout ce qui imite la balise est neutralisé (`asData`) : le mail est une donnée, jamais une consigne.
 */
export function spamPromptData(m: SpamPromptInput): string {
  const lines = [`From: ${m.from.slice(0, 3).map(label).join(', ') || '?'}`, `Subject: ${oneLine(m.subject, SUBJECT_MAX)}`]
  if (m.signals?.replyTo) lines.push(`Reply-To (differs from From): ${m.signals.replyTo}`)
  if (m.signals?.auth) lines.push(`Authentication-Results: ${m.signals.auth}`)
  // Le corps garde ses sauts de ligne (sauf contrôles), mais est borné
  const body = m.body.replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, SPAM_BODY_MAX)
  return asData(`${lines.join('\n')}\n\n${body}`)
}

// ───────────────────────────── Cache ─────────────────────────────

export interface SpamEntry extends SpamVerdict {
  /** Date du verdict (ms) */
  at: number
  /** « rule » : expéditeur bloqué ; « ai » : avis du modèle */
  source: 'rule' | 'ai'
  /** « Ce n'est pas un spam » : le verdict n'est plus montré */
  dismissed?: boolean
}

/** Élague le cache : verdicts trop vieux, puis les plus anciens au-delà de `max` */
export function pruneSpamEntries(entries: Record<string, SpamEntry>, now: number, maxAgeMs: number, max: number): Record<string, SpamEntry> {
  const kept = Object.entries(entries).filter(([, e]) => e && typeof e.at === 'number' && now - e.at <= maxAgeMs)
  kept.sort((a, b) => b[1].at - a[1].at)
  return Object.fromEntries(kept.slice(0, max))
}

/** Verdicts à montrer : ni « clean », ni écartés par l'utilisateur */
export function visibleVerdicts(entries: Record<string, SpamEntry>): Record<string, { spam: 'spam' | 'suspicious'; reason: string }> {
  const out: Record<string, { spam: 'spam' | 'suspicious'; reason: string }> = {}
  for (const [k, e] of Object.entries(entries)) {
    if (e.dismissed || e.spam === 'clean') continue
    out[k] = { spam: e.spam, reason: e.reason }
  }
  return out
}
