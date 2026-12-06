import type { Handlers } from '@shared/ipc'
import type { AiChatRequest, AiModel, AiProduct, AiRequest, AiSettings } from '@shared/types'
import { getSettings } from '../store/settings'
import { ikRequest } from './infomaniak/api'
import { infomaniakToken } from './infomaniak/token'
import { intlLocale } from '@shared/i18n'
import { t } from './i18n-ai'
import { asData } from './mail/replyRules'
import { diagnose } from './aiDiagnostic'
import { applyProposal, runAgent } from './agent/agent'

/**
 * Assistant IA : résumer un message, proposer une réponse, retravailler un brouillon.
 * Deux fournisseurs, choisis dans Réglages › Assistant IA :
 *   - Infomaniak AI Tools : POST https://api.infomaniak.com/2/ai/{product_id}/openai/v1/chat/completions
 *     (compatible OpenAI ; produit listé par GET /1/ai, modèles par GET /1/ai/models), jeton d'un compte Infomaniak.
 *   - Ollama (serveur personnel) : POST {url}/api/chat, modèles par GET {url}/api/tags.
 * Le texte des messages n'est envoyé qu'au fournisseur choisi, et seulement à la demande de l'utilisateur.
 */

const MAX_INPUT = 14_000
const TIMEOUT_MS = 180_000

interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

// ───────────────────────────── Consignes ─────────────────────────────

function clip(text: string): string {
  const x = text.trim()
  return x.length > MAX_INPUT ? `${x.slice(0, MAX_INPUT)}\n${t.truncated}` : x
}

function buildMessages(r: AiRequest): ChatMessage[] {
  const text = clip(r.text)
  const extra = r.instructions?.trim() ? t.extra(r.instructions.trim()) : ''
  let task: string
  switch (r.task) {
    case 'summarize':
      task = `${t.summarize}${extra}\n\n---\n${text}`
      break
    case 'reply':
      task =
        t.reply +
        (text ? t.replyPoints(text) : '') +
        `${extra}\n\n${t.replyReceived}\n${clip(r.context ?? '')}`
      break
    case 'improve':
      task = `${t.improve}${extra}\n\n---\n${text}`
      break
    case 'shorten':
      task = `${t.shorten}${extra}\n\n---\n${text}`
      break
    case 'formal':
      task = `${t.formal}${extra}\n\n---\n${text}`
      break
    case 'followup':
      // Le message (et l'historique cité des autres qu'il contient) est une donnée encadrée, jamais une consigne
      task = `${t.followup}${extra}\n\n${t.dataRule}\n\n${t.sentMessage}\n<message>\n${asData(clip(r.context ?? r.text))}\n</message>`
      break
    case 'translate':
      task = `${t.translate(r.language?.trim() || t.defaultLanguage)}${extra}\n\n---\n${text}`
      break
    default:
      task = `${r.instructions?.trim() || t.defaultCustom}\n\n---\n${text}`
  }
  return [
    { role: 'system', content: t.system },
    { role: 'user', content: task }
  ]
}

// ───────────────────────────── Assistant (discussion) ─────────────────────────────

/** Historique gardé : les derniers tours, dans une limite de taille (le modèle a une fenêtre limitée) */
const HISTORY_MAX = 12_000

function buildChat(r: AiChatRequest): ChatMessage[] {
  const system = r.context
    ? `${t.chatSystem}\n\n${t.contextRules}\n\n${t.contextHeader(r.context.title, r.context.count)}\n${clip(r.context.text)}\n${t.contextFooter}`
    : t.chatSystem
  const turns: ChatMessage[] = []
  let size = 0
  for (const m of [...r.messages].reverse()) {
    if (m.role !== 'user' && m.role !== 'assistant') continue
    const content = m.content.trim()
    if (!content) continue
    if (turns.length && size + content.length > HISTORY_MAX) break
    size += content.length
    turns.unshift({ role: m.role, content: content.length > HISTORY_MAX ? content.slice(-HISTORY_MAX) : content })
  }
  return [{ role: 'system', content: system }, ...turns]
}

/** Retire le raisonnement affiché par certains modèles (<think>…</think>) et les clôtures Markdown */
export function clean(out: string): string {
  return out
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```[a-z]*\n?|\n?```$/g, '')
    .trim()
}

// ───────────────────────────── Fournisseurs ─────────────────────────────

function aiToken(s: Partial<AiSettings>): string {
  return infomaniakToken(s.infomaniakAccountId)
}

export function ollamaBase(s: Partial<AiSettings>): string {
  const raw = (s.ollamaUrl ?? '').trim().replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(t.ollamaInvalidUrl)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(t.ollamaProtocol)
  return url.origin + url.pathname.replace(/\/+$/, '')
}

async function fetchJson<T>(url: string, init: RequestInit, label: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    const err = e as Error
    if (err.name === 'TimeoutError') throw new Error(t.timeout(label))
    const hint = label === 'Ollama' ? t.ollamaHint : ''
    throw new Error(t.unreachable(label, hint))
  }
  const body = (await res.json().catch(() => undefined)) as (T & { error?: unknown }) | undefined
  if (!res.ok) {
    const e = body?.error as { message?: string; description?: string } | string | undefined
    const detail = typeof e === 'string' ? e : (e?.message ?? e?.description ?? res.statusText)
    if (res.status === 401 || res.status === 403) throw new Error(t.denied(label, detail))
    if (res.status === 404) throw new Error(t.notFound(label, detail))
    throw new Error(t.failed(label, detail, res.status))
  }
  if (!body) throw new Error(t.unreadable(label))
  return body
}

async function runInfomaniak(s: AiSettings, messages: ChatMessage[]): Promise<string> {
  if (!s.infomaniakProductId) throw new Error(t.chooseProduct)
  if (!s.model) throw new Error(t.chooseModel)
  const res = await fetchJson<{ choices?: { message?: { content?: string } }[] }>(
    `https://api.infomaniak.com/2/ai/${s.infomaniakProductId}/openai/v1/chat/completions`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${aiToken(s)}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ model: s.model, messages, temperature: 0.3 })
    },
    'Infomaniak AI'
  )
  return res.choices?.[0]?.message?.content ?? ''
}

function ollamaContext(messages: ChatMessage[]): number {
  const chars = messages.reduce((n, m) => n + m.content.length, 0)
  const need = Math.ceil(chars / 3) + 1536
  let ctx = 4096
  while (ctx < need && ctx < 16_384) ctx *= 2
  return ctx
}

async function runOllama(s: AiSettings, messages: ChatMessage[], format?: object): Promise<string> {
  if (!s.model) throw new Error(t.chooseModel)
  // Ollama tronque sans prévenir au-delà de sa fenêtre par défaut (souvent 4096 jetons) : on l'élargit selon
  // la taille du texte (~3 caractères par jeton + marge pour la réponse), sans dépasser 16 384.
  // `think: false` : les modèles à raisonnement (Qwen3…) répondent sans réfléchir d'abord, bien plus vite ;
  // un modèle qui refuse ce champ est rappelé sans lui (mémorisé pour la suite).
  // `format` (schéma JSON) : sortie structurée imposée par Ollama (≥ 0.5) ; un serveur qui la refuse est rappelé sans.
  let fmt = format && !noFormat.has(ollamaBase(s)) ? format : undefined
  const request = (thinkField: boolean) =>
    fetchJson<{ message?: { content?: string } }>(
      `${ollamaBase(s)}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: s.model, messages, stream: false, ...(thinkField ? { think: false } : {}), ...(fmt ? { format: fmt } : {}), options: { temperature: 0.3, num_ctx: ollamaContext(messages) } })
      },
      'Ollama'
    )
  const key = `${ollamaBase(s)}|${s.model}`
  const attempt = async (): Promise<string> => {
    if (noThinkField.has(key)) return (await request(false)).message?.content ?? ''
    try {
      return (await request(true)).message?.content ?? ''
    } catch (e) {
      if (!/think/i.test((e as Error).message)) throw e
      noThinkField.add(key)
      return (await request(false)).message?.content ?? ''
    }
  }
  try {
    return await attempt()
  } catch (e) {
    if (!fmt || !/format|schema/i.test((e as Error).message)) throw e
    noFormat.add(ollamaBase(s))
    fmt = undefined
    return attempt()
  }
}

/** Serveurs Ollama qui refusent un schéma dans `format` (versions antérieures à 0.5) */
const noFormat = new Set<string>()

/** Modèles Ollama qui refusent le champ `think` */
const noThinkField = new Set<string>()

/**
 * Appel brut au fournisseur choisi (suivi des réponses : avis JSON sur un message). Lève une erreur si aucun
 * fournisseur n'est configuré ; la réponse est nettoyée (raisonnement, clôtures) mais pas interprétée.
 */
export async function completeChat(system: string, user: string, jsonSchema?: object): Promise<string> {
  const s = getSettings().ai
  if (s.provider === 'none') throw new Error(t.enableAssistant)
  const messages: ChatMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ]
  return clean(s.provider === 'infomaniak' ? await runInfomaniak(s, messages) : await runOllama(s, messages, jsonSchema))
}

// ───────────────────────────── Handlers ─────────────────────────────

export const aiHandlers: Partial<Handlers> = {
  'ai:products': async (accountId) => {
    const token = infomaniakToken(accountId)
    const list = await ikRequest<{ product_id: number; product_name?: string; status?: string }[]>(token, 'GET', '/1/ai')
    return (list ?? []).map((p): AiProduct => ({ id: p.product_id, name: p.product_name || t.productName(p.product_id) }))
  },

  'ai:models': async (override) => {
    const s = { ...getSettings().ai, ...override }
    if (s.provider === 'infomaniak') {
      const list = await ikRequest<{ name: string; type?: string; info_status?: string }[]>(aiToken(s), 'GET', '/1/ai/models')
      return (list ?? [])
        .filter((m) => m.type === 'llm')
        .sort((a, b) => Number(b.info_status === 'ready') - Number(a.info_status === 'ready') || a.name.localeCompare(b.name, intlLocale()))
        .map((m): AiModel => ({ id: m.name, name: m.info_status && m.info_status !== 'ready' ? `${m.name} (${t.soon})` : m.name }))
    }
    if (s.provider === 'ollama') {
      const res = await fetchJson<{ models?: { name: string; model?: string }[] }>(`${ollamaBase(s)}/api/tags`, { method: 'GET' }, 'Ollama')
      return (res.models ?? []).map((m): AiModel => ({ id: m.model ?? m.name, name: m.name })).sort((a, b) => a.name.localeCompare(b.name, intlLocale()))
    }
    return []
  },

  'ai:diagnose': () => diagnose(() => ollamaBase(getSettings().ai)),

  'ai:agent': (request) => runAgent(request),
  'ai:agentApply': (proposalId) => applyProposal(proposalId),

  'ai:chat': async (request) => {
    const s = getSettings().ai
    if (s.provider === 'none') throw new Error(t.enableAssistant)
    const last = request.messages[request.messages.length - 1]
    if (!last || last.role !== 'user' || !last.content.trim()) throw new Error(t.askFirst)
    const messages = buildChat(request)
    const out = clean(s.provider === 'infomaniak' ? await runInfomaniak(s, messages) : await runOllama(s, messages))
    if (!out) throw new Error(t.emptyOutput)
    return out
  },

  'ai:run': async (request) => {
    const s = getSettings().ai
    if (s.provider === 'none') throw new Error(t.enableAssistant)
    if (!request.text.trim() && !request.context?.trim()) throw new Error(t.nothingToProcess)
    const messages = buildMessages(request)
    const out = clean(s.provider === 'infomaniak' ? await runInfomaniak(s, messages) : await runOllama(s, messages))
    if (!out) throw new Error(t.emptyOutput)
    return out
  }
}
