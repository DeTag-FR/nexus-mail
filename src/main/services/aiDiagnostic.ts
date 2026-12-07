import type { AiDiagCheck, AiDiagnostic } from '@shared/types'
import { getSettings } from '../store/settings'
import { ikRequest } from './infomaniak/api'
import { infomaniakToken } from './infomaniak/token'
import { probeContentSearch } from './kdrive'
import { t } from './i18n-ai'

/**
 * Diagnostic des capacités d'Infomaniak AI Tools (Réglages › Assistant IA), en lecture seule : quels modèles servent
 * le chat, les embeddings et le rerank, et ce que le modèle choisi accepte (appel d'outils, JSON imposé).
 * Les essais n'envoient qu'un texte fixe (aucune donnée de l'utilisateur) et coûtent quelques jetons.
 */

const BASE = 'https://api.infomaniak.com'
const TIMEOUT_MS = 60_000
/** Un modèle Ollama local peut mettre du temps à se charger en mémoire */
const OLLAMA_TIMEOUT_MS = 180_000

const ENDPOINTS = {
  chat: 'post/2/ai/{product_id}/openai/v1/chat/completions',
  embeddings: 'post/2/ai/{product_id}/openai/v1/embeddings',
  rerank: 'post/2/ai/{product_id}/cohere/v2/rerank'
} as const

type Json = Record<string, unknown>

/** Modèles proposés par un endpoint (GET /1/ai/models?has_endpoint=…) */
async function modelsOf(token: string, endpoint: string): Promise<string[]> {
  const list = await ikRequest<{ name: string }[]>(token, 'GET', `/1/ai/models?has_endpoint=${encodeURIComponent(endpoint)}`)
  return (list ?? []).map((m) => m.name).sort()
}

/** Appel d'essai : renvoie le corps JSON, ou lève l'erreur renvoyée par le serveur */
async function post(token: string, productId: number, path: string, body: Json): Promise<Json> {
  const res = await fetch(`${BASE}/2/ai/${productId}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  const json = (await res.json().catch(() => ({}))) as Json & { error?: { message?: string; description?: string } | string }
  if (!res.ok) {
    const e = json.error
    throw new Error((typeof e === 'string' ? e : (e?.message ?? e?.description)) || `${res.status} ${res.statusText}`)
  }
  return json
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Exécute un contrôle : une erreur du serveur devient « refusé » avec son message */
async function check(id: AiDiagCheck['id'], run: () => Promise<Pick<AiDiagCheck, 'status' | 'detail'>>): Promise<AiDiagCheck> {
  try {
    return { id, ...(await run()) }
  } catch (e) {
    return { id, status: 'ko', detail: message(e) }
  }
}

/** Appel d'essai Ollama : renvoie le corps JSON, ou lève l'erreur du serveur */
async function ollamaPost(base: string, path: string, body: Json): Promise<Json> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS)
  })
  const json = (await res.json().catch(() => ({}))) as Json & { error?: string }
  if (!res.ok) throw new Error(json.error || `${res.status} ${res.statusText}`)
  return json
}

/** Chat Ollama sans raisonnement (`think: false`) ; un modèle qui refuse ce champ est rappelé sans lui */
async function ollamaChat(base: string, body: Json): Promise<{ tool_calls?: unknown[]; content?: string }> {
  const call = async (think: boolean): Promise<Json> =>
    ollamaPost(base, '/api/chat', { stream: false, ...(think ? { think: false } : {}), options: { temperature: 0 }, ...body })
  let res: Json
  try {
    res = await call(true)
  } catch (e) {
    if (!/think/i.test(message(e))) throw e
    res = await call(false)
  }
  return (res.message as { tool_calls?: unknown[]; content?: string } | undefined) ?? {}
}

const EMBEDDING_NAME = /embed|bge|nomic|minilm|e5-|gte|arctic|snowflake/i
const JSON_SCHEMA = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }
const parseJson = (content: string): { ok?: unknown } | undefined => {
  try {
    return JSON.parse(content.replace(/^```[a-z]*\n?|\n?```$/g, '')) as { ok?: unknown }
  } catch {
    return undefined
  }
}

async function diagnoseOllama(base: string, chosen: string | undefined): Promise<Pick<AiDiagnostic, 'model' | 'models'> & { checks: Promise<AiDiagCheck>[] }> {
  const tags = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(20_000) })
    .then((r) => r.json() as Promise<{ models?: { name: string; model?: string }[] }>)
    .catch((e) => {
      throw new Error(message(e))
    })
  const names = (tags.models ?? []).map((m) => m.model ?? m.name).sort()
  const embeddings = names.filter((n) => EMBEDDING_NAME.test(n))
  const chat = names.filter((n) => !embeddings.includes(n))
  const model = chosen && chat.includes(chosen) ? chosen : chat[0]
  if (!model) throw new Error(t.diagNoChatModel)
  return {
    model,
    models: { chat, embeddings, rerank: [] },
    checks: [
      check('tools', async () => {
        const msg = await ollamaChat(base, {
          model,
          messages: [{ role: 'user', content: 'What is the weather in Geneva? Use the tool.' }],
          tools: [
            {
              type: 'function',
              function: {
                name: 'get_weather',
                description: 'Get the current weather of a city',
                parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] }
              }
            }
          ]
        })
        return { status: msg.tool_calls?.length ? 'ok' : 'warn', detail: model }
      }),
      check('jsonSchema', async () => {
        const msg = await ollamaChat(base, { model, messages: [{ role: 'user', content: 'Reply with ok = true.' }], format: JSON_SCHEMA })
        return { status: typeof parseJson(msg.content ?? '')?.ok === 'boolean' ? 'ok' : 'warn', detail: model }
      }),
      check('embeddings', async () => {
        if (!embeddings.length) return { status: 'skip' }
        const res = await ollamaPost(base, '/api/embed', { model: embeddings[0], input: 'test' })
        const dim = (res.embeddings as number[][] | undefined)?.[0]?.length
        return { status: dim ? 'ok' : 'warn', detail: `${embeddings[0]} · ${dim ?? 0}` }
      }),
      Promise.resolve<AiDiagCheck>({ id: 'rerank', status: 'skip' })
    ]
  }
}

async function diagnoseInfomaniak(token: string, productId: number, chosen: string | undefined): Promise<Pick<AiDiagnostic, 'model' | 'models'> & { checks: Promise<AiDiagCheck>[] }> {
  const [chat, embeddings, rerank] = await Promise.all(
    [ENDPOINTS.chat, ENDPOINTS.embeddings, ENDPOINTS.rerank].map((e) => modelsOf(token, e).catch((): string[] => []))
  )
  const model = chosen && chat.includes(chosen) ? chosen : chat[0]
  if (!model) throw new Error(t.diagNoChatModel)
  return {
    model,
    models: { chat, embeddings, rerank },
    checks: [
      check('tools', async () => {
        const res = await post(token, productId, 'openai/v1/chat/completions', {
          model,
          temperature: 0,
          max_completion_tokens: 200,
          messages: [{ role: 'user', content: 'What is the weather in Geneva? Use the tool.' }],
          tools: [
            {
              type: 'function',
              function: {
                name: 'get_weather',
                description: 'Get the current weather of a city',
                parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] }
              }
            }
          ],
          tool_choice: 'auto'
        })
        const calls = (res.choices as { message?: { tool_calls?: unknown[] } }[] | undefined)?.[0]?.message?.tool_calls
        return { status: calls?.length ? 'ok' : 'warn', detail: model }
      }),
      check('jsonSchema', async () => {
        const res = await post(token, productId, 'openai/v1/chat/completions', {
          model,
          temperature: 0,
          max_completion_tokens: 100,
          messages: [{ role: 'user', content: 'Reply with ok = true.' }],
          response_format: { type: 'json_schema', json_schema: { name: 'diag', strict: true, schema: JSON_SCHEMA } }
        })
        const content = (res.choices as { message?: { content?: string } }[] | undefined)?.[0]?.message?.content ?? ''
        return { status: typeof parseJson(content)?.ok === 'boolean' ? 'ok' : 'warn', detail: model }
      }),
      check('embeddings', async () => {
        if (!embeddings.length) return { status: 'skip' }
        const res = await post(token, productId, 'openai/v1/embeddings', { model: embeddings[0], input: 'test' })
        const dim = (res.data as { embedding?: unknown[] }[] | undefined)?.[0]?.embedding?.length
        return { status: dim ? 'ok' : 'warn', detail: `${embeddings[0]} · ${dim ?? 0}` }
      }),
      check('rerank', async () => {
        if (!rerank.length) return { status: 'skip' }
        const res = await post(token, productId, 'cohere/v2/rerank', {
          model: rerank[0],
          query: 'invoice',
          documents: ['Your invoice is attached.', 'Lunch menu for Friday.'],
          top_n: 1
        })
        return { status: (res.results as unknown[] | undefined)?.length ? 'ok' : 'warn', detail: rerank[0] }
      })
    ]
  }
}

/**
 * Diagnostic du fournisseur actif : Ollama (serveur personnel) ou Infomaniak AI Tools. Sans fournisseur choisi,
 * Infomaniak est testé si un compte a un jeton. La recherche kDrive dans le contenu dépend du jeton seul : toujours essayée.
 */
export async function diagnose(ollamaBase: () => string): Promise<AiDiagnostic> {
  const s = getSettings().ai
  let part: Awaited<ReturnType<typeof diagnoseInfomaniak>>
  let provider: AiDiagnostic['provider']
  if (s.provider === 'ollama') {
    provider = 'ollama'
    part = await diagnoseOllama(ollamaBase(), s.model)
  } else {
    provider = 'infomaniak'
    const token = infomaniakToken(s.infomaniakAccountId)
    const productId = s.infomaniakProductId ?? (await ikRequest<{ product_id: number }[]>(token, 'GET', '/1/ai'))?.[0]?.product_id
    if (!productId) throw new Error(t.diagNoProduct)
    part = await diagnoseInfomaniak(token, productId, s.provider === 'infomaniak' ? s.model : undefined)
  }
  const contentSearch = check('contentSearch', async () => ({ status: 'ok', detail: (await probeContentSearch(infomaniakToken(s.infomaniakAccountId))).drive }))
  const checks = await Promise.all([...part.checks, contentSearch])
  return { provider, model: part.model, models: part.models, checks }
}
