/**
 * Assistant à outils : validation PURE des appels d'outils du modèle, testée en `.mts` (tests/dav/t24_agent.mts).
 * Aucun import : Node charge ce fichier directement.
 *
 * Le modèle propose, le code décide : chaque appel est validé ici (type, longueur, dates réelles, plage bornée) avant
 * d'être exécuté. Les outils de recherche sont en lecture seule ; les outils `propose_*` n'écrivent RIEN : ils ne font
 * que décrire une action (tâche, événement, brouillon de réponse) que l'utilisateur doit confirmer. Un appel invalide
 * n'est pas exécuté : le modèle reçoit un message d'erreur et peut se corriger.
 */

export const TOOL_NAMES = ['search_mail', 'search_mail_meaning', 'read_mail', 'search_files', 'search_chat', 'list_events', 'list_tasks'] as const
export type ToolName = (typeof TOOL_NAMES)[number]

/** Outils de proposition : ils décrivent une action, l'utilisateur la confirme (rien n'est écrit avant) */
export const PROPOSE_NAMES = ['propose_task', 'propose_event', 'propose_reply'] as const
export type ProposeName = (typeof PROPOSE_NAMES)[number]
/** Propositions faites au plus par demande */
export const MAX_PROPOSALS = 4

/** Tours de questions au modèle et appels d'outils par tour : l'assistant ne tourne jamais sans fin */
export const MAX_STEPS = 6
export const MAX_CALLS_PER_TURN = 3
/** Plage maximale de `list_events` (jours) */
export const MAX_RANGE_DAYS = 62

export type ToolCall =
  | { tool: 'search_mail' | 'search_mail_meaning' | 'search_files' | 'search_chat'; query: string }
  | { tool: 'read_mail'; id: string }
  | { tool: 'list_events'; from: string; to: string }
  | { tool: 'list_tasks' }

export type Parsed = { ok: true; call: ToolCall } | { ok: false; error: string }

const CONTROL = /[\u0000-\u001f\u007f]+/g

/** Une ligne, sans caractères de contrôle, bornée */
export function oneLine(s: string, max: number): string {
  const x = s.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
  return x.length > max ? `${x.slice(0, max - 1)}…` : x
}

/** Date réelle `AAAA-MM-JJ` (31 février refusé) ; renvoie son jour en ms UTC */
export function parseDay(s: unknown): number | undefined {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined
  const t = Date.parse(`${s}T00:00:00Z`)
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s ? undefined : t
}

function asObject(args: unknown): Record<string, unknown> | undefined {
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args)
    } catch {
      return undefined
    }
  }
  return args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : undefined
}

/** Valide un appel d'outil du modèle. Les arguments en trop sont ignorés ; un argument manquant ou hors limite est refusé. */
export function parseToolCall(name: unknown, args: unknown): Parsed {
  if (typeof name !== 'string' || !(TOOL_NAMES as readonly string[]).includes(name)) return { ok: false, error: `Unknown tool "${String(name).slice(0, 40)}". Available: ${[...TOOL_NAMES, ...PROPOSE_NAMES].join(', ')}.` }
  const a = asObject(args) ?? {}
  switch (name as ToolName) {
    case 'search_mail':
    case 'search_mail_meaning':
    case 'search_files':
    case 'search_chat': {
      const query = typeof a.query === 'string' ? oneLine(a.query, 200) : ''
      if (query.length < 2) return { ok: false, error: 'Argument "query" is required (2 to 200 characters).' }
      return { ok: true, call: { tool: name as 'search_mail', query } }
    }
    case 'read_mail': {
      const id = typeof a.id === 'string' ? a.id.trim() : ''
      if (!/^m\d{1,3}$/.test(id)) return { ok: false, error: 'Argument "id" must be an id returned by search_mail, like "m1".' }
      return { ok: true, call: { tool: 'read_mail', id } }
    }
    case 'list_events': {
      const from = parseDay(a.from)
      const to = parseDay(a.to)
      if (from === undefined || to === undefined) return { ok: false, error: 'Arguments "from" and "to" must be real dates formatted YYYY-MM-DD.' }
      if (to < from) return { ok: false, error: '"to" must not be before "from".' }
      if ((to - from) / 86_400_000 > MAX_RANGE_DAYS) return { ok: false, error: `The range must not exceed ${MAX_RANGE_DAYS} days.` }
      return { ok: true, call: { tool: 'list_events', from: a.from as string, to: a.to as string } }
    }
    case 'list_tasks':
      return { ok: true, call: { tool: 'list_tasks' } }
  }
}

const SHORT_WORD = /[\p{L}\p{N}]{5,}/gu

/**
 * Mots à réessayer quand une recherche de phrase ne donne rien : les 2 plus longs mots (5 caractères et plus), sans la
 * phrase d'origine. Vide si la requête est déjà un seul mot.
 */
export function fallbackWords(query: string): string[] {
  const words: string[] = []
  for (const m of query.matchAll(SHORT_WORD)) if (!words.some((w) => w.toLowerCase() === m[0].toLowerCase())) words.push(m[0])
  if (words.length <= 1 && words[0]?.toLowerCase() === query.trim().toLowerCase()) return []
  return words.sort((a, b) => b.length - a.length).slice(0, 2)
}

/** Corps de mail pour le modèle : sans lignes citées (« > »), sans fin de signature en trop, borné */
export function mailBodyForModel(text: string, max: number): string {
  const body = text
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, ' ')
    .trim()
  return body.length > max ? `${body.slice(0, max)}\n[…]` : body
}

export interface Step {
  tool: ToolName
  /** Argument affiché (requête, identifiant ou plage) */
  arg?: string
  /** Nombre de résultats */
  count: number
  error?: boolean
}

/** Argument affiché pour une étape : la requête, l'identifiant ou la plage de dates */
export function stepArg(c: ToolCall): string | undefined {
  switch (c.tool) {
    case 'search_mail':
    case 'search_mail_meaning':
    case 'search_files':
    case 'search_chat':
      return c.query
    case 'read_mail':
      return c.id
    case 'list_events':
      return c.from === c.to ? c.from : `${c.from} → ${c.to}`
    case 'list_tasks':
      return undefined
  }
}

// ───────────────────────────── Propositions d'écriture (à confirmer) ─────────────────────────────

/** Action décrite par le modèle, déjà validée et normalisée ; exécutée seulement après confirmation */
export type ProposalDraft =
  | { kind: 'task'; title: string; due?: string; notes?: string }
  /** `start`/`end` : jours `AAAA-MM-JJ` (fin exclusive) si `allDay`, sinon instants ISO UTC (heure locale du système) */
  | { kind: 'event'; title: string; allDay: boolean; start: string; end: string; location?: string; notes?: string }
  | { kind: 'reply'; mailId: string; body: string }

export type ParsedProposal = { ok: true; draft: ProposalDraft } | { ok: false; error: string }

const text = (v: unknown, max: number): string => (typeof v === 'string' ? oneLine(v, max) : '')

/** Texte libre sur plusieurs lignes : sans caractères de contrôle (sauf retours à la ligne), borné */
export function multiLine(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  const x = v.replace(/\r/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  return x.length > max ? `${x.slice(0, max - 1)}…` : x
}

const dayPlus = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

/** Jour réel entre 2000 et 2100 */
function validDay(v: unknown): string | undefined {
  const t = parseDay(v)
  if (t === undefined) return undefined
  const y = new Date(t).getUTCFullYear()
  return y >= 2000 && y <= 2100 ? (v as string) : undefined
}

/** Heure locale `HH:MM` d'un jour → instant ; refusée si elle n'existe pas (saut d'heure) */
function localInstant(day: string, time: string): Date | undefined {
  const m = /^(\d{2}):(\d{2})$/.exec(time)
  if (!m) return undefined
  const [y, mo, d] = day.split('-').map(Number)
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (hh > 23 || mm > 59) return undefined
  const dt = new Date(y, mo - 1, d, hh, mm)
  return dt.getHours() === hh && dt.getMinutes() === mm ? dt : undefined
}

/** Valide un appel `propose_*`. Les arguments en trop sont ignorés ; un argument manquant ou invalide est refusé. */
export function parseProposal(name: unknown, args: unknown): ParsedProposal {
  const a = asObject(args) ?? {}
  switch (name) {
    case 'propose_task': {
      const title = text(a.title, 120)
      if (title.length < 2) return { ok: false, error: 'Argument "title" is required (2 to 120 characters).' }
      let due: string | undefined
      if (a.due !== undefined && a.due !== null && a.due !== '') {
        due = validDay(a.due)
        if (!due) return { ok: false, error: 'Argument "due" must be a real date formatted YYYY-MM-DD.' }
      }
      const notes = multiLine(a.notes, 1000)
      return { ok: true, draft: { kind: 'task', title, ...(due ? { due } : {}), ...(notes ? { notes } : {}) } }
    }
    case 'propose_event': {
      const title = text(a.title, 120)
      if (title.length < 2) return { ok: false, error: 'Argument "title" is required (2 to 120 characters).' }
      const date = validDay(a.date)
      if (!date) return { ok: false, error: 'Argument "date" must be a real date formatted YYYY-MM-DD.' }
      const location = text(a.location, 120)
      const notes = multiLine(a.notes, 1000)
      const extra = { ...(location ? { location } : {}), ...(notes ? { notes } : {}) }
      const time = typeof a.time === 'string' ? a.time.trim() : ''
      if (!time) return { ok: true, draft: { kind: 'event', title, allDay: true, start: date, end: dayPlus(date, 1), ...extra } }
      const start = localInstant(date, time)
      if (!start) return { ok: false, error: 'Argument "time" must be a valid local time formatted HH:MM.' }
      const minutes = a.duration_minutes === undefined || a.duration_minutes === null ? 60 : Number(a.duration_minutes)
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) return { ok: false, error: 'Argument "duration_minutes" must be a whole number from 5 to 1440.' }
      return { ok: true, draft: { kind: 'event', title, allDay: false, start: start.toISOString(), end: new Date(start.getTime() + minutes * 60_000).toISOString(), ...extra } }
    }
    case 'propose_reply': {
      const mailId = typeof a.id === 'string' ? a.id.trim() : ''
      if (!/^m\d{1,3}$/.test(mailId)) return { ok: false, error: 'Argument "id" must be an id returned by search_mail, like "m1".' }
      const body = multiLine(a.body, 4000)
      if (body.length < 2) return { ok: false, error: 'Argument "body" is required: the text of the reply.' }
      return { ok: true, draft: { kind: 'reply', mailId, body } }
    }
    default:
      return { ok: false, error: `Unknown tool "${String(name).slice(0, 40)}".` }
  }
}

/** « Re: » une seule fois */
export const replySubject = (subject: string): string => (/^\s*(re|ré)\s*:/i.test(subject) ? subject.trim() : `Re: ${subject.trim()}`.trim())

/** Texte brut → HTML : échappé, un paragraphe par bloc, retours à la ligne conservés */
export function textToHtml(body: string): string {
  const esc = (x: string): string => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  return body
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('')
}
