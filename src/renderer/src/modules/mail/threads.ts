import type { MailAddress, MessageSummary } from '@shared/types'

const mkey = (m: { accountId: string; folder: string; uid: number }): string => `${m.accountId}|${m.folder}|${m.uid}` // identique à store.ts

/**
 * Conversations (fils de discussion).
 *
 * Conception : le store garde une liste PLATE de messages (chacun avec son compte, son dossier, son uid) ; le regroupement est
 * calculé ici, côté interface, pour les deux protocoles :
 *  - API Mail : le serveur fournit les fils (`threadId`, y compris des messages d'autres dossiers, cf. apiMail.ts `listThreads`) ;
 *  - IMAP : chaînes Message-ID / In-Reply-To / References dans la page chargée, puis sujet normalisé (sans Re:/Fwd:/TR:)
 *    en dernier recours, uniquement quand l'un des messages est une réponse/un transfert (évite de fusionner deux « Bonjour »).
 * Les jetons partagés entre deux messages les relient (union-find). Un fil n'est affiché que s'il a au moins un message dans le
 * dossier courant (un fil dont il ne reste que la copie dans Envoyés disparaît de la boîte de réception).
 */

export interface Conversation {
  /** Clé du message représentatif (le plus récent du dossier courant) : sert de sélection et de message ouvert */
  key: string
  /** Tous les messages du fil, du plus ancien au plus récent (dossiers divers) */
  messages: MessageSummary[]
  /** Messages du fil situés dans le dossier courant : seuls ceux-là subissent les actions groupées (archiver, supprimer, déplacer, suivre, lu) */
  inFolder: MessageSummary[]
  latest: MessageSummary
  unread: number
  flagged: boolean
  hasAttachments: boolean
  answered: boolean
}

/**
 * Préfixes de réponse et de transfert reconnus dans les quatre langues : Re / RE / R / RIF / Réf (réponse),
 * AW (réponse allemande), Fwd / FW / TR / WG / I (transfert). Un objet qui en porte déjà un n'en reçoit jamais un second.
 */
export const REPLY_PREFIX = /^\s*(re|r|rif|réf|ref|aw)\s*(\[\d+\])?\s*:/i
export const FORWARD_PREFIX = /^\s*(fwd?|tr|wg|i)\s*(\[\d+\])?\s*:/i
const PREFIX = /^\s*((re|r|rif|réf|ref|aw|fwd?|tr|wg|i)\s*(\[\d+\])?\s*:\s*)+/i
export const normalizeSubject = (s: string): string => s.replace(PREFIX, '').replace(/\s+/g, ' ').trim().toLowerCase()
const isReplySubject = (s: string): boolean => PREFIX.test(s)

/** Objets de remplacement d'un message sans objet (produits par le processus principal, selon la langue) */
const NO_SUBJECT = new Set(['(sans objet)', '(kein betreff)', '(ohne betreff)', '(nessun oggetto)', '(senza oggetto)', '(no subject)'])
export const isNoSubject = (s: string): boolean => NO_SUBJECT.has(s.trim().toLowerCase())

/** En-têtes de citation et de transfert dans les quatre langues (début de la partie citée d'un message en cours de rédaction) */
export const QUOTE_HEADER_ANY = /(?:^|\n)\s*(?:Le .{3,200} a écrit\s*:|On .{3,200} wrote\s*:|Am .{3,200} schrieb .{0,200}:|Il .{3,200} ha scritto\s*:|-{3,}\s*(?:Message transféré|Weitergeleitete Nachricht|Messaggio inoltrato|Forwarded message))/i

/** Au moins ce nombre de messages précédents pour les regrouper derrière une barre (une seule ligne ne gagne rien) */
export const MIN_EARLIER_FOLD = 2

/**
 * Lecteur de conversation : messages précédents regroupés derrière une seule barre « N messages précédents », placée à leur
 * place dans le fil. Ce sont des messages repliés à l'ouverture (déjà lus, sauf le dernier) qui se suivent : la plus longue
 * suite (la plus ancienne à égalité), pour qu'un non lu intercalé reste à sa place entre la barre et le reste.
 * `messages` : du plus ancien au plus récent. Renvoie leurs clés dans l'ordre, ou rien s'ils sont moins de MIN_EARLIER_FOLD.
 */
export function earlierToFold(messages: Pick<MessageSummary, 'accountId' | 'folder' | 'uid' | 'seen'>[]): string[] {
  let best: string[] = []
  let run: string[] = []
  for (const m of messages.slice(0, -1)) {
    if (m.seen) run.push(mkey(m))
    else run = []
    if (run.length > best.length) best = [...run]
  }
  return best.length >= MIN_EARLIER_FOLD ? best : []
}

const idOf = (s: string): string => s.trim().replace(/^<|>$/g, '').toLowerCase()

export function groupConversations(messages: MessageSummary[], folder: string, accountId: string | undefined, threading: boolean): Conversation[] {
  const make = (msgs: MessageSummary[]): Conversation => {
    const sorted = [...msgs].sort((a, b) => a.date - b.date || a.uid - b.uid)
    const inFolder = sorted.filter((m) => m.accountId === accountId && m.folder === folder)
    const base = inFolder.length ? inFolder : sorted
    const latest = base[base.length - 1]
    return {
      key: mkey(latest),
      messages: sorted,
      inFolder: inFolder.length ? inFolder : sorted,
      latest,
      unread: sorted.filter((m) => !m.seen).length,
      flagged: sorted.some((m) => m.flagged),
      hasAttachments: sorted.some((m) => m.hasAttachments),
      answered: sorted.some((m) => m.answered)
    }
  }
  if (!threading) return messages.map((m) => make([m]))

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
  const union = (a: string, b: string): void => {
    if (!parent.has(a)) parent.set(a, a)
    if (!parent.has(b)) parent.set(b, b)
    parent.set(find(a), find(b))
  }
  const repliedSubjects = new Set<string>()
  for (const m of messages) if (isReplySubject(m.subject)) repliedSubjects.add(`${m.accountId}|${normalizeSubject(m.subject)}`)

  const tokensOf = (m: MessageSummary): string[] => {
    const t: string[] = []
    if (m.threadId) t.push(`t:${m.accountId}|${m.threadId}`)
    if (m.messageId) t.push(`m:${m.accountId}|${idOf(m.messageId)}`)
    if (m.inReplyTo) t.push(`m:${m.accountId}|${idOf(m.inReplyTo)}`)
    for (const r of m.references ?? []) t.push(`m:${m.accountId}|${idOf(r)}`)
    // Sujet : seulement sans autre repère de fil
    const norm = normalizeSubject(m.subject)
    if (!m.threadId && norm && !isNoSubject(norm) && repliedSubjects.has(`${m.accountId}|${norm}`)) t.push(`s:${m.accountId}|${norm}`)
    return t
  }
  const own = new Map<MessageSummary, string>()
  for (const m of messages) {
    const key = `k:${mkey(m)}`
    own.set(m, key)
    parent.set(key, key)
    for (const tok of tokensOf(m)) union(key, tok)
  }
  const groups = new Map<string, MessageSummary[]>()
  for (const m of messages) {
    const root = find(own.get(m)!)
    const g = groups.get(root)
    if (g) g.push(m)
    else groups.set(root, [m])
  }
  const convs = [...groups.values()].map(make)
  // Seuls les fils ayant un message dans le dossier courant (voir en-tête)
  const shown = convs.filter((c) => c.messages.some((m) => m.accountId === accountId && m.folder === folder))
  return shown.sort((a, b) => b.latest.date - a.latest.date || b.latest.uid - a.latest.uid)
}

/** Participants d'un fil : expéditeurs distincts (du plus ancien au plus récent), ou destinataires dans Envoyés/Brouillons */
export function participants(c: Conversation, showTo: boolean): MailAddress[] {
  const seen = new Set<string>()
  const out: MailAddress[] = []
  for (const m of c.messages) {
    for (const a of showTo ? m.to : m.from) {
      const k = a.address.toLowerCase()
      if (seen.has(k)) continue
      seen.add(k)
      out.push(a)
    }
  }
  return out
}
