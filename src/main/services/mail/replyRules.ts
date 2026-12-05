import type { MailAddress, MessageSummary } from '@shared/types'

/**
 * Suivi des réponses (ticket #4) : critères PURS, testés en `.mts` (tests/dav/t20_reply_tracking.mts).
 * Aucun import de valeur (Node charge ce fichier directement) ; le service `tracking.ts` fournit les messages et l'état.
 *
 *  - « À répondre » : message reçu, d'un humain, qui m'est adressé, sans réponse de ma part ;
 *  - « En attente de réponse » : mon dernier message d'une conversation, sans réponse après D jours ouvrés.
 * Les règles décident seules ; l'IA (facultative) ne fait qu'affiner les candidats restants (`parseAiVerdict`).
 */

/** Message examiné : résumé + indicateurs tirés des en-têtes, s'ils ont été lus */
export interface RuleMessage extends MessageSummary {
  /** Envoi de masse / liste (List-Unsubscribe, List-Id, Precedence: bulk…) */
  bulk?: boolean
  /** Réponse automatique (Auto-Submitted, X-Autoreply, Precedence: auto_reply…) */
  autoReply?: boolean
}

const DAY = 86_400_000

// ───────────────────────────── Adresses ─────────────────────────────

export const normAddr = (a: string): string => a.trim().toLowerCase()

/** Identifiant de message sans chevrons, en minuscules */
export const normId = (s: string): string => s.trim().replace(/^<|>$/g, '').toLowerCase()

export function isMine(a: MailAddress | undefined, mine: ReadonlySet<string>): boolean {
  return !!a && mine.has(normAddr(a.address))
}

/**
 * Expéditeurs automatiques reconnus à la partie locale de l'adresse : noreply sous toutes ses formes, démons de
 * messagerie, rebonds, notifications, lettres d'information. « info@ », « contact@ »… restent humains (souvent lus).
 */
const NOREPLY = /(^|[-_.+])(no|do[-_.]?not)[-_.]?reply([-_.+]|$)|^noreply|^donotreply|^ne[-_.]?pas[-_.]?repondre/i
const ROBOT = /^(mailer[-_.]?daemon|postmaster|bounces?|notifications?|notify|newsletters?|alerts?|automated|auto[-_.]?reply|autoresponder|digest|unsubscribe|nepasrepondre)([-_.+]|$)/i
export function isAutomatedSender(a: MailAddress | undefined): boolean {
  if (!a) return false
  const local = a.address.split('@')[0] ?? ''
  return NOREPLY.test(local) || ROBOT.test(local)
}

/**
 * Objet d'une réponse automatique (absence, accusé automatique) en fr, de, it, en : repli quand les en-têtes manquent.
 * Volontairement étroit : seulement des formules qu'un humain n'écrit pas.
 */
const AUTO_SUBJECT = new RegExp(
  [
    '^\\s*(r[ée]ponse automatique|automatic reply|auto(matic)?[- ]?reply|autoreply|out of (the )?office|absent(e)? du bureau|absence du bureau|' +
      'abwesenheitsnotiz|automatische antwort|risposta automatica|fuori sede|assente dall.ufficio|' +
      'accus[ée] de r[ée]ception automatique|delivery status notification|undeliverable|non distribu|unzustellbar|mail delivery failed|' +
      'returned mail)'
  ].join(''),
  'i'
)
export function isAutoReplySubject(subject: string): boolean {
  return AUTO_SUBJECT.test(subject)
}

// ───────────────────────────── En-têtes ─────────────────────────────

/** Valeur d'un en-tête dans un bloc d'en-têtes bruts (lignes repliées dépliées), ou chaîne vide */
export function headerValue(head: string, name: string): string {
  const unfolded = head.replace(/\r?\n[ \t]+/g, ' ')
  const re = new RegExp(`^${name.replace(/[-]/g, '\\-')}[ \\t]*:[ \\t]*(.*)$`, 'im')
  return re.exec(unfolded)?.[1]?.trim() ?? ''
}

/** Indicateurs d'envoi automatique lus dans les en-têtes bruts (seulement le bloc d'en-têtes) */
export function headerFlags(head: string): { bulk: boolean; autoReply: boolean } {
  const h = (n: string): string => headerValue(head, n)
  const auto = h('auto-submitted').toLowerCase()
  const precedence = h('precedence').toLowerCase()
  const xAuto = h('x-autoreply') || h('x-autorespond')
  const autoReply = (!!auto && !auto.startsWith('no')) || /^auto[_-]?reply/.test(precedence) || (!!xAuto && !/^(no|false|0)$/i.test(xAuto))
  const bulk = !!h('list-unsubscribe') || !!h('list-id') || /^(bulk|list|junk)\b/.test(precedence)
  return { bulk, autoReply }
}

/** References / In-Reply-To d'un bloc d'en-têtes (repli IMAP) */
export function idsIn(value: string): string[] {
  return value.match(/<[^<>\s]+>/g) ?? []
}

// ───────────────────────────── Conversations ─────────────────────────────

/**
 * Regroupe des messages en conversations : identifiant de fil du serveur (`threadId`, API Mail) puis chaînes
 * Message-ID / In-Reply-To / References (IMAP), comme `modules/mail/threads.ts` (sans le repli sur l'objet).
 * Chaque conversation est triée du plus ancien au plus récent.
 */
export function conversations(messages: RuleMessage[]): RuleMessage[][] {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    while (parent.get(x) !== r) {
      const n = parent.get(x)!
      parent.set(x, r)
      x = n
    }
    return r
  }
  const add = (x: string): void => {
    if (!parent.has(x)) parent.set(x, x)
  }
  const union = (a: string, b: string): void => {
    add(a)
    add(b)
    parent.set(find(a), find(b))
  }
  const own = (m: RuleMessage, i: number): string => `k:${i}`
  messages.forEach((m, i) => {
    const k = own(m, i)
    add(k)
    if (m.threadId) union(k, `t:${m.accountId}|${m.threadId}`)
    for (const id of messageIds(m)) union(k, `m:${m.accountId}|${id}`)
  })
  const groups = new Map<string, RuleMessage[]>()
  messages.forEach((m, i) => {
    const r = find(own(m, i))
    const g = groups.get(r)
    if (g) g.push(m)
    else groups.set(r, [m])
  })
  return [...groups.values()].map((g) => g.sort((a, b) => a.date - b.date || a.uid - b.uid))
}

/** Identifiants qui relient un message à sa conversation (le sien, In-Reply-To, References) */
export function messageIds(m: Pick<MessageSummary, 'messageId' | 'inReplyTo' | 'references'>): string[] {
  const out: string[] = []
  if (m.messageId) out.push(normId(m.messageId))
  if (m.inReplyTo) out.push(normId(m.inReplyTo))
  for (const r of m.references ?? []) out.push(normId(r))
  return out.filter(Boolean)
}

/**
 * Le message `m` vient-il d'un tiers et compte-t-il comme une vraie réponse ? Non pour : mes adresses,
 * les expéditeurs automatiques (rebonds, noreply), les réponses automatiques (en-têtes ou objet d'absence).
 */
export function isHumanReply(m: RuleMessage, mine: ReadonlySet<string>): boolean {
  if (!m.from.length || m.from.some((a) => isMine(a, mine))) return false
  if (m.autoReply || isAutomatedSender(m.from[0]) || isAutoReplySubject(m.subject)) return false
  return true
}

/** Une vraie réponse d'un tiers est-elle arrivée dans la conversation après `after` ? */
export function hasReplyAfter(conv: RuleMessage[], after: number, mine: ReadonlySet<string>): boolean {
  return conv.some((m) => m.date > after && isHumanReply(m, mine))
}

// ───────────────────────────── Jours ouvrés ─────────────────────────────

const isWeekend = (d: Date): boolean => d.getDay() === 0 || d.getDay() === 6

/**
 * `days` jours ouvrés (lundi → vendredi, fuseau du système, sans jours fériés) après `ts`, à la même heure murale.
 * Un envoi du vendredi + 1 jour ouvré → lundi ; du samedi + 1 → lundi.
 */
export function addWorkingDays(ts: number, days: number): number {
  const d = new Date(ts)
  let added = 0
  while (added < days) {
    d.setDate(d.getDate() + 1)
    if (!isWeekend(d)) added++
  }
  return d.getTime()
}

/** Nombre de jours ouvrés entiers écoulés entre `from` et `to` (0 si `to` ≤ `from`), plafonné à 999 */
export function workingDaysBetween(from: number, to: number): number {
  if (to <= from) return 0
  let n = 0
  while (n < 999 && addWorkingDays(from, n + 1) <= to) n++
  return n
}

// ───────────────────────────── « À répondre » ─────────────────────────────

export type ToReplyVerdict =
  | { candidate: true; /** Je ne suis qu'en copie : seul l'avis de l'IA peut le retenir */ ccOnly: boolean }
  | { candidate: false; reason: 'old' | 'mine' | 'automated' | 'notAddressed' | 'answered' | 'repliedLater' }

/**
 * Critères d'un message REÇU (dossier de réception) : récent (N jours), d'un humain, adressé à moi en À
 * (en Cc : candidat « ccOnly »), sans drapeau « répondu » ni message plus récent de moi dans la conversation.
 */
export function toReplyVerdict(m: RuleMessage, conv: RuleMessage[], mine: ReadonlySet<string>, now: number, days: number): ToReplyVerdict {
  if (m.date < now - days * DAY) return { candidate: false, reason: 'old' }
  if (!m.from.length || m.from.some((a) => isMine(a, mine))) return { candidate: false, reason: 'mine' }
  if (m.bulk || m.autoReply || isAutomatedSender(m.from[0]) || isAutoReplySubject(m.subject)) return { candidate: false, reason: 'automated' }
  const inTo = m.to.some((a) => isMine(a, mine))
  const inCc = !inTo && m.cc.some((a) => isMine(a, mine))
  if (!inTo && !inCc) return { candidate: false, reason: 'notAddressed' }
  if (m.answered) return { candidate: false, reason: 'answered' }
  if (conv.some((x) => x !== m && x.date > m.date && x.from.some((a) => isMine(a, mine)))) return { candidate: false, reason: 'repliedLater' }
  return { candidate: true, ccOnly: inCc }
}

/**
 * Candidat « À répondre » d'une conversation : le plus récent message reçu qui satisfait `toReplyVerdict`
 * (une seule ligne par conversation). `inInbox` : le message est-il dans la boîte de réception ?
 */
export function pickToReply(
  conv: RuleMessage[],
  inInbox: (m: RuleMessage) => boolean,
  mine: ReadonlySet<string>,
  now: number,
  days: number
): { message: RuleMessage; ccOnly: boolean } | undefined {
  for (let i = conv.length - 1; i >= 0; i--) {
    const m = conv[i]
    if (!inInbox(m)) continue
    // Un message reçu plus récent, même exclu (automatique…), n'efface pas une demande humaine antérieure
    const v = toReplyVerdict(m, conv, mine, now, days)
    if (v.candidate) return { message: m, ccOnly: v.ccOnly }
    if (v.reason === 'answered' || v.reason === 'repliedLater' || v.reason === 'old') return undefined
  }
  return undefined
}

// ───────────────────────────── « En attente de réponse » ─────────────────────────────

export type AwaitingVerdict =
  | { awaiting: true; dueAt: number; due: boolean }
  | { awaiting: false; reason: 'old' | 'onlyMe' | 'replied' | 'none' }

/** Destinataires autres que moi (À et Cc) */
export function othersIn(m: Pick<MessageSummary, 'to' | 'cc'>, mine: ReadonlySet<string>): MailAddress[] {
  return [...m.to, ...m.cc].filter((a) => !isMine(a, mine))
}

/**
 * Mon DERNIER message d'une conversation (`isSent` : message de mon dossier Envoyés) : récent (N jours), adressé à
 * au moins une autre personne, sans vraie réponse d'un tiers depuis. `due` : le délai de D jours ouvrés est écoulé.
 * `force` (suivi manuel ou demandé au compositeur) : même envoyé à moi seul.
 */
export function awaitingVerdict(
  conv: RuleMessage[],
  isSent: (m: RuleMessage) => boolean,
  mine: ReadonlySet<string>,
  now: number,
  days: number,
  workDays: number,
  force: (m: RuleMessage) => boolean = () => false
): { message?: RuleMessage; verdict: AwaitingVerdict } {
  let last: RuleMessage | undefined
  for (const m of conv) if (isSent(m)) last = m
  if (!last) return { verdict: { awaiting: false, reason: 'none' } }
  if (last.date < now - days * DAY) return { message: last, verdict: { awaiting: false, reason: 'old' } }
  if (!force(last) && othersIn(last, mine).length === 0) return { message: last, verdict: { awaiting: false, reason: 'onlyMe' } }
  if (hasReplyAfter(conv, last.date, mine)) return { message: last, verdict: { awaiting: false, reason: 'replied' } }
  const dueAt = addWorkingDays(last.date, workDays)
  return { message: last, verdict: { awaiting: true, dueAt, due: now >= dueAt } }
}

// ───────────────────────────── Marques du compositeur ─────────────────────────────

/** Objets de remplacement d'un message sans objet (processus principal, 4 langues) : comparés comme un objet vide */
const NO_SUBJECT = new Set(['(sans objet)', '(kein betreff)', '(ohne betreff)', '(nessun oggetto)', '(senza oggetto)', '(no subject)'])

/** Envoi signalé par le compositeur (« Me le rappeler… ») en attendant de retrouver le message dans Envoyés */
export interface SentMark {
  accountId: string
  subject: string
  /** Adresses À et Cc */
  recipients: string[]
  sentAt: number
  track: boolean
}

const cleanSubject = (s: string): string => {
  const x = s.replace(/\s+/g, ' ').trim().toLowerCase()
  return NO_SUBJECT.has(x) ? '' : x
}

/**
 * Le message de mon dossier Envoyés correspond-il à l'envoi signalé ? Même compte, même objet, mêmes destinataires
 * (À + Cc), daté de 2 heures avant (brouillon daté à sa création) à 30 minutes après l'envoi. Un message sans objet
 * (objet de remplacement « (sans objet) ») correspond à l'objet vide du compositeur.
 */
export function matchesSentMark(mark: SentMark, m: Pick<MessageSummary, 'accountId' | 'subject' | 'to' | 'cc' | 'date'>): boolean {
  if (m.accountId !== mark.accountId) return false
  if (m.date < mark.sentAt - 2 * 3600_000 || m.date > mark.sentAt + 30 * 60_000) return false
  if (cleanSubject(m.subject) !== cleanSubject(mark.subject)) return false
  const a = new Set([...m.to, ...m.cc].map((x) => normAddr(x.address)))
  const b = new Set(mark.recipients.map(normAddr))
  return a.size === b.size && [...a].every((x) => b.has(x))
}

// ───────────────────────────── Avis de l'IA ─────────────────────────────

export interface AiVerdict {
  expectsReply: boolean
  reason: string
}

export const AI_REASON_MAX = 100

/**
 * Texte de mail à placer entre <message> et </message> dans une consigne : toute balise `message` imitée dans le texte
 * (casse et espaces quelconques, attributs compris) est neutralisée, pour qu'il ne puisse pas sortir de son cadre.
 */
export function asData(text: string): string {
  return text.replace(/<\s*\/?\s*message\b[^>]*>/gi, '[message]')
}

/**
 * Réponse de l'IA validée par le code : un objet JSON `{ "expectsReply": booléen, "reason": chaîne }` et rien d'autre.
 * Tolère une clôture Markdown ou un raisonnement `<think>` autour ; tout autre écart → `null` (avis ignoré).
 * La raison est ramenée à une ligne de 100 caractères au plus, sans caractères de contrôle.
 */
export function parseAiVerdict(out: string): AiVerdict | null {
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
  if (keys.length !== 2 || !keys.includes('expectsReply') || !keys.includes('reason')) return null
  if (typeof o.expectsReply !== 'boolean' || typeof o.reason !== 'string') return null
  const reason = o.reason.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return { expectsReply: o.expectsReply, reason: reason.length > AI_REASON_MAX ? `${reason.slice(0, AI_REASON_MAX - 1)}…` : reason }
}

/** Forme d'une réponse de l'IA, sans son contenu (diagnostic) : longueur, bornes, clés et types si c'est du JSON */
export function describeAiOutput(out: string): string {
  const x = out.trim()
  let shape = 'non-JSON'
  try {
    const v = JSON.parse(x) as unknown
    shape =
      v && typeof v === 'object' && !Array.isArray(v)
        ? `{${Object.entries(v as Record<string, unknown>).map(([k, val]) => `${k.slice(0, 30)}:${typeof val}`).join(',')}}`
        : `JSON ${Array.isArray(v) ? 'array' : typeof v}`
  } catch {
    /* pas du JSON pur */
  }
  return `${x.length} car., début ${JSON.stringify(x.slice(0, 1))}, fin ${JSON.stringify(x.slice(-1))}, ${shape}`
}

// ───────────────────────────── État local ─────────────────────────────

/** Entrée de l'état local (`reply-tracking.json`), clé `compte|Message-ID` */
export interface TrackEntry {
  /** done : n'est plus suivi ; snoozed : masqué jusqu'à `until` */
  state?: 'done' | 'snoozed'
  until?: number
  /** Suivi forcé (menu « Suivre ce message » ou compositeur) : indépendant de `state` (un report ne l'interrompt pas) */
  tracked?: boolean
  /** Suivi forcé : début du suivi et identifiants de la conversation */
  trackedAt?: number
  ids?: string[]
  /** Suivi manuel : résumé du message (pour l'afficher s'il sort de la fenêtre balayée) */
  snapshot?: MessageSummary
  /** Notification de relance déjà montrée (une seule fois par message) */
  notifiedAt?: number
  /** Report écoulé : rappel à notifier au prochain calcul */
  remind?: boolean
  /** En-têtes lus (API Mail) : gardés, ils ne changent jamais */
  head?: { bulk: boolean; autoReply: boolean }
  ai?: AiVerdict & { at: number }
  updatedAt: number
}

/**
 * Taille bornée : les entrées sans état (cache d'en-têtes ou d'IA) et terminées de plus de `keepDays` jours partent ;
 * un suivi forcé dure `keepDays` jours ; au-delà de `max` entrées, les plus anciennes (`updatedAt`) partent d'abord.
 */
export function pruneEntries(entries: Record<string, TrackEntry>, now: number, keepDays: number, max: number): Record<string, TrackEntry> {
  const limit = now - keepDays * DAY
  const kept = Object.entries(entries).filter(([, e]) => {
    if (e.state === 'snoozed' && (e.until ?? 0) > now) return true
    if (e.tracked && e.state !== 'done') return (e.trackedAt ?? e.updatedAt) >= limit
    return e.updatedAt >= limit
  })
  kept.sort((a, b) => b[1].updatedAt - a[1].updatedAt)
  return Object.fromEntries(kept.slice(0, max))
}

/** Report écoulé : l'entrée redevient active (un suivi forcé continue) et demande un rappel ; vrai si elle a changé */
export function wakeSnoozed(e: TrackEntry, now: number): boolean {
  if (e.state !== 'snoozed' || (e.until ?? 0) > now) return false
  e.state = undefined
  e.until = undefined
  e.remind = true
  e.updatedAt = now
  return true
}
