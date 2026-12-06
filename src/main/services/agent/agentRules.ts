/**
 * Assistant à outils : validation PURE des appels d'outils du modèle, testée en `.mts` (tests/dav/t24_agent.mts).
 * Aucun import : Node charge ce fichier directement.
 *
 * Le modèle propose, le code décide : chaque appel est validé ici (type, longueur, dates réelles, plage bornée) avant
 * d'être exécuté, et tous les outils sont en lecture seule. Un appel invalide n'est pas exécuté : le modèle reçoit un
 * message d'erreur et peut se corriger.
 */

export const TOOL_NAMES = ['search_mail', 'read_mail', 'search_files', 'search_chat', 'list_events', 'list_tasks'] as const
export type ToolName = (typeof TOOL_NAMES)[number]

/** Tours de questions au modèle et appels d'outils par tour : l'assistant ne tourne jamais sans fin */
export const MAX_STEPS = 6
export const MAX_CALLS_PER_TURN = 3
/** Plage maximale de `list_events` (jours) */
export const MAX_RANGE_DAYS = 62

export type ToolCall =
  | { tool: 'search_mail' | 'search_files' | 'search_chat'; query: string }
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
  if (typeof name !== 'string' || !(TOOL_NAMES as readonly string[]).includes(name)) return { ok: false, error: `Unknown tool "${String(name).slice(0, 40)}". Available: ${TOOL_NAMES.join(', ')}.` }
  const a = asObject(args) ?? {}
  switch (name as ToolName) {
    case 'search_mail':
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
