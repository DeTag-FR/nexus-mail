import type { Handlers } from '@shared/ipc'
import type { MessageSummary, SpamCheckRef, SpamCheckResult } from '@shared/types'
import { spamKey } from '@shared/spam'
import { listAccounts } from '../../store/accounts'
import { getSettings } from '../../store/settings'
import { JsonFile } from '../../store/jsonFile'
import { emit } from '../../ipc'
import { completeChat } from '../ai'
import { knownAddresses } from '../contacts'
import { blockedSendersOf } from '../infomaniak/api'
import { t as tAi } from '../i18n-ai'
import * as api from './apiMail'
import { imapMessageText, junkFolder, moveMessages } from './mail'
import { htmlToText, myAddresses } from './tracking'
import { describeAiOutput } from './replyRules'
import { onFreshMessages } from './watcher'
import {
  SPAM_REASON_MAX,
  parseSpamVerdict,
  pruneSpamEntries,
  spamPrecheck,
  spamPromptData,
  spamSignals,
  visibleVerdicts,
  type SpamEntry
} from './spamRules'
import { t } from './i18n-spam'

/**
 * Repérage des spams par l'IA (ticket #12). Désactivé par défaut (`ai.spam.enabled`).
 *
 *  - Seuls les NOUVEAUX messages non lus (watcher) entrent dans une file traitée un par un, avec recul en cas d'erreur
 *    ou de limite de débit (429) ; la file est bornée et vidée si la fonction est coupée.
 *  - Règles d'abord (spamRules.ts) : mes adresses et mes contacts ne sont jamais des spams, un expéditeur bloqué en est un.
 *  - Sinon l'IA reçoit expéditeur, objet, signaux d'en-têtes (API Mail seulement) et 1 500 caractères de texte brut,
 *    encadrés comme une DONNÉE. Sa réponse est un JSON strict validé par `parseSpamVerdict`, sinon elle est ignorée.
 *  - L'IA ne déclenche rien : le verdict est mis en cache (spam-verdicts.json, par compte + Message-ID, sans le contenu
 *    du mail) et affiché. Le déplacement automatique est un réglage à part, réservé au verdict « spam ».
 */

const MAX_QUEUE = 50
const MAX_ENTRIES = 3000
const MAX_AGE = 60 * 86_400_000
const MAX_ATTEMPTS = 3
const BACKOFF_MIN = 30_000
const BACKOFF_MAX = 30 * 60_000
/** IMAP : au-delà, le message n'est pas téléchargé (source complète, pièces jointes comprises) */
const IMAP_MAX_BYTES = 1024 * 1024

const SPAM_SCHEMA = {
  type: 'object',
  properties: { spam: { type: 'string', enum: ['spam', 'suspicious', 'clean'] }, reason: { type: 'string', maxLength: SPAM_REASON_MAX } },
  required: ['spam', 'reason'],
  additionalProperties: false
}

interface FileShape {
  version: 1
  entries: Record<string, SpamEntry>
}
const file = new JsonFile<FileShape>('spam-verdicts.json', () => ({ version: 1, entries: {} }))

let mem: FileShape | undefined
function store(): FileShape {
  if (!mem) {
    const v = file.read() as Partial<FileShape>
    mem = { version: 1, entries: v.entries && typeof v.entries === 'object' && !Array.isArray(v.entries) ? v.entries : {} }
  }
  return mem
}

function save(): void {
  const data = store()
  data.entries = pruneSpamEntries(data.entries, Date.now(), MAX_AGE, MAX_ENTRIES)
  file.write(data)
}

const settings = () => getSettings().ai.spam

function aiReady(): boolean {
  const ai = getSettings().ai
  if (ai.provider === 'none' || !ai.model) return false
  return ai.provider !== 'infomaniak' || (!!ai.infomaniakProductId && !!listAccounts().some((a) => a.id === (ai.infomaniakAccountId ?? a.id)))
}

function enabledFor(accountId: string): boolean {
  const s = settings()
  return s.enabled && !s.excludedAccounts.includes(accountId) && aiReady() && !!listAccounts().find((a) => a.id === accountId)?.mail
}

/** Verdicts montrés : seulement ceux des comptes encore examinés (fonction coupée ou compte exclu : aucun badge) */
function visible(): ReturnType<typeof visibleVerdicts> {
  const all = visibleVerdicts(store().entries)
  const out: typeof all = {}
  for (const [k, v] of Object.entries(all)) if (enabledFor(k.slice(0, k.indexOf('|')))) out[k] = v
  return out
}

function publish(): void {
  emit('spam:changed', visible())
}

// ───────────────────────────── File de traitement ─────────────────────────────

interface Job {
  m: MessageSummary
  attempts: number
  /** Arrivée dans la file : le déplacement automatique n'a lieu que peu après (le message a pu être lu ou classé entre-temps) */
  queuedAt: number
  /** Texte envoyé à l'IA, construit une seule fois (un nouvel essai ne retélécharge pas le message) */
  prompt?: string
}
/** Seuls les messages arrivés depuis peu sont examinés (réveil de veille, message remis dans la Réception) */
const MAX_AGE_NEW = 2 * 3600_000
/** Au-delà de ce délai depuis l'arrivée, le verdict est affiché mais le message n'est plus déplacé tout seul */
const MAX_AUTOMOVE_DELAY = 10 * 60_000
const queue: Job[] = []
let running = false
let backoffMs = 0
let resumeAt = 0
let wake: NodeJS.Timeout | undefined

function enqueue(accountId: string, fresh: MessageSummary[]): void {
  if (!enabledFor(accountId)) return
  const entries = store().entries
  for (const m of fresh) {
    if (Date.now() - m.date > MAX_AGE_NEW) continue
    const key = spamKey(m)
    if (entries[key] || queue.some((j) => spamKey(j.m) === key)) continue
    queue.push({ m, attempts: 0, queuedAt: Date.now() })
  }
  // File bornée : les plus anciens arrivés sont abandonnés (ils restent simplement sans avis)
  if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE)
  void pump()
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
          console.warn('[spam] message ignoré :', e.message)
          continue
        }
        // Erreur du fournisseur (429, réseau, délai) : recul exponentiel puis nouvel essai du même message
        backoffMs = Math.min(Math.max(backoffMs * 2, BACKOFF_MIN), BACKOFF_MAX)
        resumeAt = Date.now() + backoffMs
        console.warn('[spam]', (e as Error).message)
        if (++job.attempts < MAX_ATTEMPTS) queue.unshift(job)
      }
    }
    backoffMs = 0
  } finally {
    running = false
  }
}

// ───────────────────────────── Traitement d'un message ─────────────────────────────

const blockedCache = new Map<string, { at: number; set: Set<string> }>()
async function blockedOf(accountId: string): Promise<Set<string>> {
  const c = blockedCache.get(accountId)
  if (c && Date.now() - c.at < 10 * 60_000) return c.set
  let set = new Set<string>()
  // Seuls les comptes Infomaniak liés à une boîte ont cette liste ; ailleurs, aucune règle « bloqué »
  if (api.usesMailApi(accountId)) {
    try {
      set = new Set(await blockedSendersOf(accountId))
    } catch {
      /* liste illisible : pas de règle */
    }
  }
  blockedCache.set(accountId, { at: Date.now(), set })
  return set
}

/** Échec de lecture du message (hors fournisseur d'IA) : sans nouvel essai ni recul */
class MessageError extends Error {}

function remember(m: MessageSummary, v: { spam: SpamEntry['spam']; reason: string }, source: SpamEntry['source']): void {
  // Pas de raison conservée pour « clean » : jamais affichée, et elle pourrait reformuler le contenu du mail
  store().entries[spamKey(m)] = { spam: v.spam, reason: v.spam === 'clean' ? '' : v.reason, at: Date.now(), source }
  save()
  publish()
}

/**
 * Règles puis texte à soumettre à l'IA : `rule` si une règle décide seule (contact, mes adresses → clean ; expéditeur
 * bloqué → spam), sinon `prompt` (le message encadré comme une donnée) ; `undefined` si le message est trop gros ou vide.
 */
async function prepare(m: MessageSummary): Promise<{ rule: 'clean' | 'spam' } | { prompt: string } | undefined> {
  const rule = spamPrecheck({ from: m.from, mine: await myAddresses(), contacts: await knownAddresses(), blocked: await blockedOf(m.accountId) })
  if (rule) return { rule }
  // Texte seul : ni images intégrées, ni pièces jointes, ni cache du lecteur
  const viaApi = api.usesMailApi(m.accountId)
  try {
    const d = viaApi ? await api.messageBody(m.accountId, m.folder, m.uid) : await imapMessageText(m.accountId, m.folder, m.uid, IMAP_MAX_BYTES)
    if (!d) return undefined
    let signals
    if (viaApi) {
      try {
        signals = spamSignals(await api.rawHeaders(m.accountId, m.folder, m.uid), d.from.length ? d.from : m.from)
      } catch {
        /* en-têtes illisibles : l'avis se fait sans ces indices */
      }
    }
    const body = d.html ? htmlToText(d.body) : d.body
    return { prompt: `<message>\n${spamPromptData({ from: d.from.length ? d.from : m.from, subject: d.subject || m.subject, body, signals })}\n</message>` }
  } catch (e) {
    throw new MessageError((e as Error).message)
  }
}

async function analyse(job: Job): Promise<void> {
  const m = job.m
  if (!job.prompt) {
    const p = await prepare(m)
    if (!p) return
    if ('rule' in p) {
      if (p.rule === 'clean') return
      remember(m, { spam: 'spam', reason: t.blockedSender }, 'rule')
      await autoMove(job)
      return
    }
    job.prompt = p.prompt
  }
  const out = await completeChat(tAi.spamSystem, job.prompt, SPAM_SCHEMA)
  const verdict = parseSpamVerdict(out)
  if (!verdict) {
    // Réponse hors format : ignorée, sans réessayer. Diagnostic sans contenu (forme seulement)
    console.warn('[spam] réponse de l’IA non conforme :', describeAiOutput(out))
    return
  }
  remember(m, verdict, 'ai')
  if (verdict.spam === 'spam') await autoMove(job)
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')

/** Référence reçue de l'interface, ramenée à des champs typés et bornés */
function cleanRef(r: SpamCheckRef): MessageSummary {
  if (!r || typeof r !== 'object' || typeof r.accountId !== 'string' || typeof r.folder !== 'string' || !Number.isInteger(r.uid) || typeof r.date !== 'number') {
    throw new Error(t.invalidRequest)
  }
  if (!listAccounts().some((a) => a.id === r.accountId && a.mail)) throw new Error(t.invalidRequest)
  return {
    accountId: r.accountId,
    folder: str(r.folder, 500),
    uid: r.uid,
    messageId: typeof r.messageId === 'string' ? str(r.messageId, 1000) : undefined,
    subject: str(r.subject, 1000),
    from: (Array.isArray(r.from) ? r.from : [])
      .slice(0, 20)
      .filter((a) => !!a && typeof a.address === 'string')
      .map((a) => ({ address: str(a.address, 320), ...(typeof a.name === 'string' ? { name: str(a.name, 200) } : {}) })),
    to: [],
    cc: [],
    date: r.date,
    seen: true,
    flagged: false,
    answered: false,
    hasAttachments: false,
    size: 0
  }
}

/**
 * « Est-ce un spam ? » demandé par l'utilisateur pour UN message : mêmes règles que le repérage automatique, même
 * validation stricte de la réponse, mais sans dépendre du réglage ni de la file. Rien n'est déplacé. Les spams et suspects
 * sont mis en cache (le bouton « Ce n'est pas un spam » les écarte) ; une règle « clean » ou un « clean » de l'IA ne
 * laisse aucune raison sur disque.
 */
async function checkOne(ref: SpamCheckRef): Promise<SpamCheckResult> {
  const m = cleanRef(ref)
  const key = spamKey(m)
  const p = await prepare(m)
  if (!p) throw new Error(t.cannotRead)
  if ('rule' in p) {
    if (p.rule === 'clean') return { spam: 'clean', reason: t.knownSender, key }
    remember(m, { spam: 'spam', reason: t.blockedSender }, 'rule')
    return { spam: 'spam', reason: t.blockedSender, key }
  }
  const out = await completeChat(tAi.spamSystem, p.prompt, SPAM_SCHEMA)
  const verdict = parseSpamVerdict(out)
  if (!verdict) {
    console.warn('[spam] réponse de l’IA non conforme :', describeAiOutput(out))
    throw new Error(t.badAnswer)
  }
  remember(m, verdict, 'ai')
  return { ...verdict, key }
}

/** Déplacement automatique (réglage à part, désactivé par défaut) : seulement un verdict « spam » ; l'interface propose « Annuler » */
async function autoMove(job: Job): Promise<void> {
  const m = job.m
  if (!settings().autoMove || !enabledFor(m.accountId) || Date.now() - job.queuedAt > MAX_AUTOMOVE_DELAY) return
  const entry = store().entries[spamKey(m)]
  if (!entry || entry.dismissed || entry.spam !== 'spam') return
  try {
    const to = await junkFolder(m.accountId)
    if (!to || to === m.folder) return
    await moveMessages(m.accountId, m.folder, [m.uid], to)
    emit('spam:moved', { accountId: m.accountId, from: m.folder, to, messageId: m.messageId, date: m.date, subject: m.subject, key: spamKey(m) })
  } catch (e) {
    console.warn('[spam] déplacement impossible :', (e as Error).message)
  }
}

export function startSpamDetection(): void {
  onFreshMessages(enqueue)
}

export function stopSpamDetection(): void {
  if (wake) clearTimeout(wake)
  queue.length = 0
}

/** Efface les verdicts d'un compte supprimé */
export function forgetSpamOf(accountId: string): void {
  const data = store()
  for (const k of Object.keys(data.entries)) if (k.startsWith(`${accountId}|`)) delete data.entries[k]
  blockedCache.delete(accountId)
  save()
}

// ───────────────────────────── Handlers ─────────────────────────────

export const spamHandlers: Partial<Handlers> = {
  'spam:check': (ref) => checkOne(ref),

  'spam:state': () => visible(),

  'spam:dismiss': (key) => {
    if (typeof key !== 'string' || key.length > 800) throw new Error(t.invalidRequest)
    const e = Object.hasOwn(store().entries, key) ? store().entries[key] : undefined
    if (e) {
      e.dismissed = true
      save()
    }
    const out = visible()
    emit('spam:changed', out)
    return out
  }
}
