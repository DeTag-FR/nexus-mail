import type { Handlers } from '@shared/ipc'
import type { MessageSummary } from '@shared/types'
import { spamKey } from '@shared/spam'
import { listAccounts } from '../../store/accounts'
import { getSettings } from '../../store/settings'
import { JsonFile } from '../../store/jsonFile'
import { emit } from '../../ipc'
import { completeChat } from '../ai'
import { t as tAi } from '../i18n-ai'
import * as api from './apiMail'
import { imapMessageText, mailHandlers } from './mail'
import { htmlToText, myAddresses } from './tracking'
import { describeAiOutput } from './replyRules'
import { spamPromptData, spamSignals } from './spamRules'
import { onFreshMessages } from './watcher'
import {
  TRIAGE_CATEGORIES,
  TRIAGE_PRIORITIES,
  TRIAGE_SUMMARY_MAX,
  parseTriageVerdict,
  pruneTriageEntries,
  triageHints,
  triagePrecheck,
  visibleTriage,
  type TriageEntry
} from './triageRules'

/**
 * Tri des mails par l'IA. Désactivé par défaut (`ai.triage.enabled`). Même principe que le repérage des spams :
 *
 *  - Seuls les NOUVEAUX messages non lus (watcher) entrent dans une file traitée un par un, avec recul en cas d'erreur
 *    ou de limite de débit ; « Trier maintenant » (Réglages) y met aussi les derniers messages de la Réception.
 *  - Mes propres messages sont ignorés (triageRules.ts) ; le reste passe par l'IA, avec des indices tirés des en-têtes.
 *  - Sinon l'IA reçoit expéditeur, objet et ≤ 1 500 caractères de texte, encadrés comme une DONNÉE. Sa réponse est un
 *    JSON strict `{ category, priority, summary }` validé par `parseTriageVerdict`, sinon elle est ignorée.
 *  - L'IA ne déclenche aucune action : le verdict est mis en cache (triage-verdicts.json, par compte + Message-ID +
 *    empreinte) et affiché en badge. Le résumé d'une ligne est conservé sur disque, en local, avec la clé.
 */

const MAX_QUEUE = 80
const MAX_ENTRIES = 3000
const MAX_AGE = 60 * 86_400_000
const MAX_ATTEMPTS = 3
const BACKOFF_MIN = 30_000
const BACKOFF_MAX = 30 * 60_000
/** IMAP : au-delà, le message n'est pas téléchargé (source complète, pièces jointes comprises) */
const IMAP_MAX_BYTES = 1024 * 1024
/** Seuls les messages arrivés depuis peu sont triés automatiquement */
const MAX_AGE_NEW = 2 * 3600_000
/** « Trier maintenant » : nombre de messages de la Réception examinés */
const RUN_COUNT = 30

const TRIAGE_SCHEMA = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: [...TRIAGE_CATEGORIES] },
    priority: { type: 'string', enum: [...TRIAGE_PRIORITIES] },
    summary: { type: 'string', maxLength: TRIAGE_SUMMARY_MAX }
  },
  required: ['category', 'priority', 'summary'],
  additionalProperties: false
}

interface FileShape {
  version: 1
  entries: Record<string, TriageEntry>
}
const file = new JsonFile<FileShape>('triage-verdicts.json', () => ({ version: 1, entries: {} }))

let mem: FileShape | undefined
function store(): FileShape {
  if (!mem) {
    const v = file.read() as Partial<FileShape>
    const raw = v.entries && typeof v.entries === 'object' && !Array.isArray(v.entries) ? v.entries : {}
    // Les verdicts posés par d'anciennes règles (newsletter, no-reply) sont écartés : l'IA les juge de nouveau
    mem = { version: 1, entries: Object.fromEntries(Object.entries(raw).filter(([, e]) => e?.source !== 'rule')) }
  }
  return mem
}

function save(): void {
  const data = store()
  data.entries = pruneTriageEntries(data.entries, Date.now(), MAX_AGE, MAX_ENTRIES)
  file.write(data)
}

const settings = () => getSettings().ai.triage

function aiReady(): boolean {
  const ai = getSettings().ai
  if (ai.provider === 'none' || !ai.model) return false
  return ai.provider !== 'infomaniak' || (!!ai.infomaniakProductId && !!listAccounts().some((a) => a.id === (ai.infomaniakAccountId ?? a.id)))
}

function enabledFor(accountId: string): boolean {
  const s = settings()
  return s.enabled && !s.excludedAccounts.includes(accountId) && aiReady() && !!listAccounts().find((a) => a.id === accountId)?.mail
}

/** Verdicts montrés : seulement ceux des comptes encore triés (fonction coupée ou compte exclu : aucun badge) */
function visible(): ReturnType<typeof visibleTriage> {
  const all = visibleTriage(store().entries)
  const out: typeof all = {}
  for (const [k, v] of Object.entries(all)) if (enabledFor(k.slice(0, k.indexOf('|')))) out[k] = v
  return out
}

function publish(): void {
  emit('triage:changed', visible())
}

// ───────────────────────────── File de traitement ─────────────────────────────

interface Job {
  m: MessageSummary
  attempts: number
  /** Texte envoyé à l'IA, construit une seule fois (un nouvel essai ne retélécharge pas le message) */
  prompt?: string
}
const queue: Job[] = []
let running = false
let backoffMs = 0
let resumeAt = 0
let wake: NodeJS.Timeout | undefined

/** Met en file les messages pas encore triés ; renvoie le nombre ajouté */
function enqueue(accountId: string, messages: MessageSummary[], opts: { all?: boolean } = {}): number {
  if (!enabledFor(accountId)) return 0
  const entries = store().entries
  let added = 0
  for (const m of messages) {
    if (!opts.all && Date.now() - m.date > MAX_AGE_NEW) continue
    const key = spamKey(m)
    if (entries[key] || queue.some((j) => spamKey(j.m) === key)) continue
    queue.push({ m, attempts: 0 })
    added++
  }
  // File bornée : les plus anciens arrivés sont abandonnés (ils restent simplement sans badge)
  if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE)
  void pump()
  return added
}

async function pump(): Promise<void> {
  if (running) return
  running = true
  try {
    while (queue.length) {
      const wait = resumeAt - Date.now()
      if (wait > 0) {
        if (wake) clearTimeout(wake)
        wake = setTimeout(() => void pump(), wait)
        wake.unref?.()
        return
      }
      const job = queue.shift()!
      if (!enabledFor(job.m.accountId)) {
        // Fonction coupée ou compte exclu : on abandonne ce message et les suivants du même compte
        for (let i = queue.length - 1; i >= 0; i--) if (!enabledFor(queue[i].m.accountId)) queue.splice(i, 1)
        continue
      }
      try {
        await analyse(job)
        backoffMs = 0
      } catch (e) {
        if (e instanceof MessageError) {
          // Erreur du message lui-même (supprimé, déplacé…) : on l'abandonne sans ralentir les suivants
          console.warn('[triage] message ignoré :', e.message)
          continue
        }
        // Erreur du fournisseur (429, réseau, délai) : recul exponentiel puis nouvel essai du même message
        backoffMs = Math.min(Math.max(backoffMs * 2, BACKOFF_MIN), BACKOFF_MAX)
        resumeAt = Date.now() + backoffMs
        console.warn('[triage]', (e as Error).message)
        if (++job.attempts < MAX_ATTEMPTS) queue.unshift(job)
      }
    }
    backoffMs = 0
  } finally {
    running = false
  }
}

// ───────────────────────────── Traitement d'un message ─────────────────────────────

/** Échec de lecture du message (hors fournisseur d'IA) : sans nouvel essai ni recul */
class MessageError extends Error {}

function remember(m: MessageSummary, v: Pick<TriageEntry, 'category' | 'priority' | 'summary'>, source: TriageEntry['source']): void {
  store().entries[spamKey(m)] = { ...v, at: Date.now(), source }
  save()
  publish()
}

async function analyse(job: Job): Promise<void> {
  const m = job.m
  if (!job.prompt) {
    const viaApi = api.usesMailApi(m.accountId)
    try {
      // En-têtes bruts (API Mail seulement) : List-Unsubscribe, Precedence, Reply-To, authentification
      let headers = ''
      if (viaApi) headers = await api.rawHeaders(m.accountId, m.folder, m.uid).catch(() => '')
      if (triagePrecheck({ from: m.from, mine: await myAddresses() }) === 'skip') return
      // Texte seul : ni images intégrées, ni pièces jointes, ni cache du lecteur
      const d = viaApi ? await api.messageBody(m.accountId, m.folder, m.uid) : await imapMessageText(m.accountId, m.folder, m.uid, IMAP_MAX_BYTES)
      if (!d) return
      const from = d.from.length ? d.from : m.from
      const body = d.html ? htmlToText(d.body) : d.body
      const signals = headers ? spamSignals(headers, from) : undefined
      const hints = triageHints({ from, headers })
      job.prompt = `<message>\n${hints.length ? `Server hints: ${hints.join('; ')}\n` : ''}${spamPromptData({ from, subject: d.subject || m.subject, body, signals })}\n</message>`
    } catch (e) {
      throw new MessageError((e as Error).message)
    }
  }
  const out = await completeChat(tAi.triageSystem, job.prompt, TRIAGE_SCHEMA)
  const verdict = parseTriageVerdict(out)
  if (!verdict) {
    // Réponse hors format : ignorée, sans réessayer. Diagnostic sans contenu (forme seulement)
    console.warn('[triage] réponse de l’IA non conforme :', describeAiOutput(out))
    return
  }
  remember(m, verdict, 'ai')
}

export function startTriage(): void {
  onFreshMessages((accountId, fresh) => void enqueue(accountId, fresh))
}

export function stopTriage(): void {
  if (wake) clearTimeout(wake)
  queue.length = 0
}

/** Efface les verdicts d'un compte supprimé */
export function forgetTriageOf(accountId: string): void {
  const data = store()
  for (const k of Object.keys(data.entries)) if (k.startsWith(`${accountId}|`)) delete data.entries[k]
  save()
}

// ───────────────────────────── Handlers ─────────────────────────────

export const triageHandlers: Partial<Handlers> = {
  'triage:state': () => visible(),

  'triage:dismiss': (key) => {
    if (typeof key !== 'string' || key.length > 800) throw new Error(tAi.triageInvalid)
    const e = Object.hasOwn(store().entries, key) ? store().entries[key] : undefined
    if (e) {
      e.dismissed = true
      save()
    }
    const out = visible()
    emit('triage:changed', out)
    return out
  },

  'triage:run': async (accountId) => {
    if (typeof accountId !== 'string' || !enabledFor(accountId)) throw new Error(tAi.triageNotEnabled)
    const page = await mailHandlers['mail:listMessages']!({ accountId, folder: 'INBOX', offset: 0, limit: RUN_COUNT })
    return enqueue(accountId, page.messages, { all: true })
  }
}
