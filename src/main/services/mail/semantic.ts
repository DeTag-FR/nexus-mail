import type { Handlers } from '@shared/ipc'
import type { MessageSummary, SemanticState } from '@shared/types'
import { listAccounts } from '../../store/accounts'
import { getSettings } from '../../store/settings'
import { JsonFile } from '../../store/jsonFile'
import { emit } from '../../ipc'
import { ollamaBase } from '../ai'
import { t as tAi } from '../i18n-ai'
import { mailHandlers } from './mail'
import { onFreshMessages } from './watcher'
import { MAX_ENTRIES, chunks, indexText, normalize, pruneIndex, quantize, rank, semanticKey, textHash } from './semanticRules'

/**
 * Recherche par sens dans les mails (étape 6 de la feuille de route IA). Désactivée par défaut (`ai.semantic.enabled`),
 * Ollama seulement.
 *
 *  - Chaque message est représenté par un vecteur d'embeddings calculé sur « objet + expéditeur + aperçu » (jamais le
 *    corps entier ; l'aperçu n'existe qu'avec l'API Mail). Le texte part vers le serveur Ollama choisi, nulle part ailleurs.
 *  - L'index est un fichier local (`mail-index.json`) : vecteurs quantifiés + de quoi retrouver le message (compte, dossier,
 *    uid) et l'afficher (objet, expéditeur, date). Il ne contient pas le corps ni l'aperçu. Plafonné à 5 000 messages.
 *  - Alimenté par les nouveaux messages (watcher) et par « Indexer maintenant » (1 000 derniers de la Réception de chaque
 *    compte, on s'arrête dès qu'une page est déjà connue). Une seule indexation à la fois, par lots de 16.
 *  - Lecture seule : la recherche ne renvoie que des références ; la lecture du message passe par l'outil existant.
 */

const BATCH = 16
const PAGE = 100
const BACKFILL_MAX = 1000
const TIMEOUT_MS = 60_000
const EMBEDDING_NAME = /embed|bge|nomic|minilm|e5-|gte|arctic|snowflake/i

interface Entry {
  /** Compte, dossier, uid : retrouver le message */
  a: string
  f: string
  u: number
  /** Objet, expéditeur, date (ms) : affichage seulement */
  s: string
  fr: string
  d: number
  /** Adresse de l'expéditeur et Message-ID (affichage dans la liste et regroupement ; absents des anciennes entrées) */
  fa?: string
  mid?: string
  /** Empreinte du texte indexé */
  h: string
  /** Vecteur quantifié (base64) */
  v: string
}
interface FileShape {
  version: 1
  model?: string
  entries: Record<string, Entry>
}
const file = new JsonFile<FileShape>('mail-index.json', () => ({ version: 1, entries: {} }))

let mem: FileShape | undefined
function store(): FileShape {
  if (!mem) {
    const v = file.read() as Partial<FileShape>
    const entries = v.entries && typeof v.entries === 'object' && !Array.isArray(v.entries) ? v.entries : {}
    mem = { version: 1, model: typeof v.model === 'string' ? v.model : undefined, entries }
  }
  return mem
}
const save = (): void => file.write(store())

let indexing = false
let lastError: string | undefined
let chain: Promise<void> = Promise.resolve()

const cfg = () => getSettings().ai
const enabledFor = (accountId: string): boolean => {
  const s = cfg()
  return s.provider === 'ollama' && s.semantic.enabled && !s.semantic.excludedAccounts.includes(accountId)
}

export function semanticState(): SemanticState {
  return { count: Object.keys(store().entries).length, indexing, ...(store().model ? { model: store().model } : {}), ...(lastError ? { error: lastError } : {}) }
}
const notify = (): void => emit('semantic:changed', semanticState())

/** Recherche par sens utilisable : activée, Ollama, et au moins un message indexé */
export function semanticAvailable(): boolean {
  const s = cfg()
  return s.provider === 'ollama' && s.semantic.enabled && Object.keys(store().entries).length > 0
}

// ───────────────────────────── Ollama : embeddings ─────────────────────────────

async function pickModel(base: string): Promise<string> {
  const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`Ollama : HTTP ${res.status}`)
  const names = ((await res.json()) as { models?: { name?: string }[] }).models?.map((m) => m.name ?? '').filter(Boolean) ?? []
  // Le modèle déjà utilisé pour l'index reste prioritaire (changer de modèle rendrait les vecteurs incomparables)
  const known = store().model
  const model = known && names.includes(known) ? known : names.find((n) => EMBEDDING_NAME.test(n))
  if (!model) throw new Error(tAi.semanticNoModel)
  return model
}

/** Vecteurs normalisés, dans l'ordre des textes ; lève une erreur si le serveur répond autre chose */
async function embed(texts: string[]): Promise<{ model: string; vectors: number[][] }> {
  const s = cfg()
  if (s.provider !== 'ollama') throw new Error(tAi.semanticNeedsOllama)
  const base = ollamaBase(s)
  const model = await pickModel(base)
  const res = await fetch(`${base}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts }),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  if (!res.ok) throw new Error(`Ollama : HTTP ${res.status}`)
  const raw = ((await res.json()) as { embeddings?: unknown }).embeddings
  if (!Array.isArray(raw) || raw.length !== texts.length) throw new Error('Ollama : réponse d’embeddings inattendue.')
  const vectors = raw.map((v) => normalize(v))
  if (vectors.some((v) => !v)) throw new Error('Ollama : vecteur d’embeddings invalide.')
  return { model, vectors: vectors as number[][] }
}

// ───────────────────────────── Index ─────────────────────────────

/** Indexe les messages pas encore connus (ou dont le texte a changé) ; renvoie combien ont été ajoutés */
async function indexMessages(messages: MessageSummary[]): Promise<number> {
  const data = store()
  const todo = messages
    .filter((m) => enabledFor(m.accountId))
    .map((m) => {
      const text = indexText({ subject: m.subject, from: m.from[0]?.name || m.from[0]?.address || '', snippet: m.snippet })
      return { m, key: semanticKey(m.accountId, m), text, h: textHash(text) }
    })
    .filter((x) => x.text.length >= 2 && data.entries[x.key]?.h !== x.h)
  let added = 0
  for (const batch of chunks(todo, BATCH)) {
    const { model, vectors } = await embed(batch.map((x) => x.text))
    // Autre modèle que celui de l'index : les anciens vecteurs ne sont plus comparables
    if (data.model && data.model !== model) data.entries = {}
    data.model = model
    batch.forEach((x, i) => {
      data.entries[x.key] = { a: x.m.accountId, f: x.m.folder, u: x.m.uid, s: x.m.subject.slice(0, 200), fr: (x.m.from[0]?.name || x.m.from[0]?.address || '').slice(0, 100), d: x.m.date, fa: (x.m.from[0]?.address ?? '').slice(0, 320), ...(x.m.messageId ? { mid: x.m.messageId.slice(0, 500) } : {}), h: x.h, v: quantize(vectors[i]) }
    })
    added += batch.length
  }
  if (added) {
    data.entries = pruneIndex(data.entries, MAX_ENTRIES)
    save()
    notify()
  }
  return added
}

/** Une seule opération d'indexation à la fois */
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job)
  chain = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

/** Dernières pages de la Réception de chaque compte indexé ; s'arrête à la première page déjà connue */
async function backfill(): Promise<void> {
  for (const a of listAccounts().filter((x) => x.mail && enabledFor(x.id))) {
    let offset = 0
    while (offset < BACKFILL_MAX) {
      const page = await mailHandlers['mail:listMessages']!({ accountId: a.id, folder: 'INBOX', offset, limit: PAGE })
      const added = await indexMessages(page.messages)
      if (added === 0 || page.nextOffset === undefined) break
      offset = page.nextOffset
    }
  }
}

export function startSemantic(): void {
  onFreshMessages((accountId, fresh) => {
    if (!enabledFor(accountId)) return
    void serial(() => indexMessages(fresh)).catch((e) => console.warn('[semantic]', (e as Error).message))
  })
}

/** Efface les vecteurs d'un compte supprimé */
export function forgetSemanticOf(accountId: string): void {
  const data = store()
  for (const [k, e] of Object.entries(data.entries)) if (e.a === accountId) delete data.entries[k]
  save()
}

// ───────────────────────────── Recherche ─────────────────────────────

export interface SemanticHit {
  accountId: string
  folder: string
  uid: number
  subject: string
  from: string
  fromAddress: string
  messageId?: string
  date: number
  score: number
}

/** Messages les plus proches du sens de la question, du plus pertinent au moins pertinent */
export async function searchSemantic(query: string, limit = 8): Promise<SemanticHit[]> {
  if (!cfg().semantic.enabled) throw new Error(tAi.semanticNotEnabled)
  const data = store()
  const { model, vectors } = await embed([query.slice(0, 500)])
  if (data.model && data.model !== model) return []
  const excluded = new Set(cfg().semantic.excludedAccounts)
  const pool = Object.entries(data.entries).filter(([, e]) => !excluded.has(e.a)).map(([key, e]) => ({ key, v: e.v }))
  return rank(vectors[0], pool, limit).map(({ key, score }) => {
    const e = data.entries[key]
    return { accountId: e.a, folder: e.f, uid: e.u, subject: e.s, from: e.fr, fromAddress: e.fa ?? '', messageId: e.mid, date: e.d, score }
  })
}

// ───────────────────────────── Handlers ─────────────────────────────

/**
 * Résumés pour la liste du module Mail, tirés de l'index seul (aucun accès au serveur) : les drapeaux (lu, suivi,
 * répondu, pièces jointes) n'y sont pas connus et sont affichés neutres ; ils sont à jour à l'ouverture du message.
 */
function toSummary(h: SemanticHit): MessageSummary {
  return {
    accountId: h.accountId,
    folder: h.folder,
    uid: h.uid,
    ...(h.messageId ? { messageId: h.messageId } : {}),
    subject: h.subject,
    from: [{ name: h.from !== h.fromAddress ? h.from : undefined, address: h.fromAddress || h.from }],
    to: [],
    cc: [],
    date: h.date,
    seen: true,
    flagged: false,
    answered: false,
    hasAttachments: false,
    size: 0
  }
}

export const semanticHandlers: Partial<Handlers> = {
  'semantic:state': () => semanticState(),

  'semantic:run': () => {
    const s = cfg()
    if (s.provider !== 'ollama') throw new Error(tAi.semanticNeedsOllama)
    if (!s.semantic.enabled) throw new Error(tAi.semanticNotEnabled)
    if (indexing) return
    indexing = true
    lastError = undefined
    notify()
    // Lancée en arrière-plan : l'interface suit l'avancement par `semantic:changed`
    void serial(backfill)
      .catch((e) => {
        console.warn('[semantic]', (e as Error).message)
        lastError = (e as Error).message
      })
      .finally(() => {
        indexing = false
        notify()
      })
  },

  'mail:searchMeaning': async (query) => {
    if (typeof query !== 'string' || !query.trim()) return []
    return (await searchSemantic(query.trim().slice(0, 500), 50)).map(toSummary)
  },

  'semantic:clear': () => {
    mem = { version: 1, entries: {} }
    save()
    notify()
    return semanticState()
  }
}
