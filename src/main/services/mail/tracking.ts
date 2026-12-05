import { Notification } from 'electron'
import type { Handlers } from '@shared/ipc'
import type { MailAddress, MessageSummary, ReplyTrackAccount, ReplyTrackItem, ReplyTrackState, ReplyTrackingSettings } from '@shared/types'
import { REPLY_VIEW } from '@shared/replyTracking'
import { JsonFile } from '../../store/jsonFile'
import { getSettings } from '../../store/settings'
import { listAccounts } from '../../store/accounts'
import { emit } from '../../ipc'
import { completeChat } from '../ai'
import { t as tAi } from '../i18n-ai'
import * as api from './apiMail'
import { findSpecialFolder, imapMessageText, onMailSent, recentImapMessages } from './mail'
import { onInboxChanged } from './watcher'
import * as R from './replyRules'
import { t } from './i18n-tracking'

/**
 * Suivi des réponses (ticket #4) : vues « À répondre » et « En attente de réponse », relances et rappels.
 *
 * Balayage en arrière-plan, par compte suivi, borné :
 *  - API Mail : boîte de réception puis Envoyés en `thread=on` (les fils contiennent les messages des autres dossiers),
 *    pages de 200 fils, 3 au plus par dossier, arrêt dès que les fils sont plus anciens que N jours ;
 *    en-têtes (List-Unsubscribe, Auto-Submitted…) absents des listes : lus pour 40 candidats au plus par balayage
 *    (début du .eml, connexion coupée après les en-têtes — `rawHeaders`), puis gardés définitivement ;
 *  - IMAP : SEARCH SINCE + FETCH des 500 plus récents de la boîte de réception et d'Envoyés, en-têtes compris.
 * Aucun corps n'est téléchargé, sauf pour l'avis de l'IA (désactivé par défaut) : 10 messages au plus par balayage.
 * Les critères sont des fonctions pures (replyRules.ts) ; l'état local (`reply-tracking.json`) garde « Traité »,
 * les reports, les suivis forcés, les notifications déjà montrées et les en-têtes / avis lus.
 */

const DAY = 86_400_000
const MAX_ENTRIES = 5000
const API_PAGE = 200
const MAX_PAGES = 3
const IMAP_MAX = 500
const HEADER_BUDGET = 40
const AI_BUDGET = 10
const AI_MAX_TRIES = 2
const AI_BODY_MAX = 4000
/** Schéma imposé au modèle quand le fournisseur le permet (Ollama `format`) ; la réponse reste validée par le code */
const AI_SCHEMA = {
  type: 'object',
  properties: { expectsReply: { type: 'boolean' }, reason: { type: 'string', maxLength: R.AI_REASON_MAX } },
  required: ['expectsReply', 'reason'],
  additionalProperties: false
}
/** IMAP : au-delà, le message n'est pas téléchargé pour l'IA (source complète, pièces jointes comprises) */
const IMAP_AI_MAX_BYTES = 1024 * 1024
const SCAN_EVERY = 15 * 60_000
/** Balayage demandé par l'interface : au plus un par minute et par compte */
const MIN_MANUAL = 60_000
/** Après une arrivée de message : au plus un toutes les 5 minutes */
const MIN_ON_ARRIVAL = 5 * 60_000
/** Après un envoi : le temps que le message apparaisse dans Envoyés */
const AFTER_SEND = 20_000
const MARK_TTL = 2 * DAY

interface FileShape {
  version: 1
  entries: Record<string, R.TrackEntry>
  marks: R.SentMark[]
}
const file = new JsonFile<FileShape>('reply-tracking.json', () => ({ version: 1, entries: {}, marks: [] }))

let mem: FileShape | undefined
/**
 * État local UNIQUE en mémoire, partagé par les balayages, les handlers et les minuteries : un balayage long ne peut
 * pas réécrire une copie périmée (action « Traité » perdue, notification montrée deux fois).
 */
function store(): FileShape {
  if (!mem) {
    const v = file.read() as Partial<FileShape>
    mem = {
      version: 1,
      entries: v.entries && typeof v.entries === 'object' && !Array.isArray(v.entries) ? v.entries : {},
      marks: Array.isArray(v.marks) ? v.marks : []
    }
  }
  return mem
}

/** Élague (en place) puis écrit l'état local */
function save(): void {
  const data = store()
  data.entries = R.pruneEntries(data.entries, Date.now(), Math.max(settings().days, 30) + 30, MAX_ENTRIES)
  file.write(data)
}

const settings = (): ReplyTrackingSettings => getSettings().mail.replyTracking

function aiReady(): boolean {
  const ai = getSettings().ai
  return settings().ai && ai.provider !== 'none' && !!ai.model
}

/** Comptes suivis : comptes mail non exclus */
function trackedAccounts(): string[] {
  const s = settings()
  return listAccounts()
    .filter((a) => a.mail && !s.excludedAccounts.includes(a.id))
    .map((a) => a.id)
}

/** Clé de l'état local : `compte|Message-ID` (repli sur dossier + uid pour un message sans Message-ID) */
export function trackKey(m: Pick<MessageSummary, 'accountId' | 'messageId' | 'folder' | 'uid'>): string {
  return `${m.accountId}|${m.messageId ? R.normId(m.messageId) : `${m.folder}#${m.uid}`}`
}

// ───────────────────────────── Mes adresses ─────────────────────────────

let mineCache: { at: number; set: Set<string> } | undefined
/** Adresses de tous mes comptes (boîtes et alias des signatures), gardées 10 minutes */
async function myAddresses(): Promise<Set<string>> {
  if (mineCache && Date.now() - mineCache.at < 10 * 60_000) return mineCache.set
  const set = new Set<string>()
  for (const a of listAccounts()) {
    if (a.mail?.email) set.add(R.normAddr(a.mail.email))
    if (!api.usesMailApi(a.id)) continue
    try {
      for (const x of await api.senderAddresses(a.id)) set.add(R.normAddr(x))
    } catch {
      /* signatures illisibles : adresse principale seulement */
    }
  }
  mineCache = { at: Date.now(), set }
  return set
}

// ───────────────────────────── Balayage ─────────────────────────────

interface Scan {
  at: number
  /** Le compte passe par l'API Mail (en-têtes à lire à part) */
  api: boolean
  messages: R.RuleMessage[]
  inbox: string
  sent?: string
}
const scans = new Map<string, Scan>()
const errors = new Map<string, string>()
const lastScan = new Map<string, number>()
const aiFailures = new Map<string, number>()
/** Lectures d'en-têtes en échec (message déplacé, 404…) : abandonnées après HEAD_MAX_TRIES */
const headFailures = new Map<string, number>()
const HEAD_MAX_TRIES = 2

async function listApi(accountId: string, since: number): Promise<Scan> {
  const sent = await api.specialFolder(accountId, 'SENT')
  const ignored = new Set([await api.specialFolder(accountId, 'DRAFT'), await api.specialFolder(accountId, 'SPAM')].filter(Boolean) as string[])
  const byKey = new Map<string, R.RuleMessage>()
  for (const folder of ['INBOX', sent].filter(Boolean) as string[]) {
    let offset = 0
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await api.listMessages({ accountId, folder, offset, limit: API_PAGE, threading: true })
      const latestOfThread = new Map<string, number>()
      for (const m of res.messages) {
        byKey.set(`${m.folder}|${m.uid}`, m)
        const k = m.threadId ?? `${m.folder}|${m.uid}`
        latestOfThread.set(k, Math.max(latestOfThread.get(k) ?? 0, m.date))
      }
      // Fils triés du plus récent au plus ancien (vérifié) : le plus ancien de la page dit s'il faut continuer
      if (res.nextOffset === undefined || latestOfThread.size === 0 || Math.min(...latestOfThread.values()) < since) break
      offset = res.nextOffset
    }
  }
  const messages = [...byKey.values()].filter((m) => !ignored.has(m.folder))
  return { at: Date.now(), api: true, messages, inbox: 'INBOX', sent }
}

async function listImap(accountId: string, since: number): Promise<Scan> {
  const sent = await findSpecialFolder(accountId, 'sent')
  const messages = await recentImapMessages(accountId, 'INBOX', since, IMAP_MAX)
  if (sent && sent !== 'INBOX') messages.push(...(await recentImapMessages(accountId, sent, since, IMAP_MAX)))
  return { at: Date.now(), api: false, messages, inbox: 'INBOX', sent }
}

/** Envois signalés par le compositeur : retrouvés dans Envoyés, ils deviennent des entrées suivies ou terminées */
function applyMarks(data: FileShape, accountId: string, scan: Scan): boolean {
  const now = Date.now()
  let changed = false
  data.marks = data.marks.filter((mark) => {
    if (now - mark.sentAt > MARK_TTL) return (changed = true), false
    if (mark.accountId !== accountId || !scan.sent) return true
    const m = scan.messages.find((x) => x.folder === scan.sent && R.matchesSentMark(mark, x))
    if (!m) return true
    const k = trackKey(m)
    const e = data.entries[k] ?? { updatedAt: now }
    data.entries[k] = mark.track ? { ...e, tracked: true, trackedAt: m.date, updatedAt: now } : { ...e, state: 'done', tracked: false, updatedAt: now }
    changed = true
    return false
  })
  return changed
}

interface Computed {
  account: ReplyTrackAccount
  /** Messages dont les en-têtes restent à lire (API Mail), du plus récent au plus ancien */
  needHead: R.RuleMessage[]
  /** Candidats « À répondre » à soumettre à l'IA */
  needAi: { m: R.RuleMessage; ccOnly: boolean }[]
}

/** Calcul local (sans réseau) des deux listes d'un compte à partir du dernier balayage et de l'état local */
function compute(accountId: string, scan: Scan, data: FileShape, mine: Set<string>, now: number): Computed {
  const s = settings()
  const useAi = aiReady()
  const entries = data.entries
  const msgs = scan.messages.map((m) => {
    const head = entries[trackKey(m)]?.head
    return head ? { ...m, ...head } : m
  })
  const convs = R.conversations(msgs)
  const hidden = (k: string): boolean => {
    const e = entries[k]
    return e?.state === 'done' || (e?.state === 'snoozed' && (e.until ?? 0) > now)
  }
  const needHead: R.RuleMessage[] = []
  const wanted = new Set<string>()
  const wantHead = (m: R.RuleMessage): void => {
    const k = trackKey(m)
    if (!scan.api || entries[k]?.head || m.bulk !== undefined || wanted.has(k) || (headFailures.get(k) ?? 0) >= HEAD_MAX_TRIES) return
    wanted.add(k)
    needHead.push(m)
  }
  const needAi: Computed['needAi'] = []
  const toReply: ReplyTrackItem[] = []
  const awaiting: ReplyTrackItem[] = []
  const usedConv = new Set<R.RuleMessage[]>()

  // Suivis manuels (menu « Suivre ce message ») : début du suivi = date de la demande
  for (const [k, e] of Object.entries(entries)) {
    if (!e.tracked || e.state === 'done' || !e.snapshot || e.snapshot.accountId !== accountId || !e.trackedAt) continue
    const ids = new Set(e.ids ?? [])
    const conv = convs.find((c) => c.some((m) => trackKey(m) === k || R.messageIds(m).some((id) => ids.has(id))))
    if (conv) {
      for (const m of conv) if (m.date > e.trackedAt && R.isHumanReply(m, mine)) wantHead(m)
      // Réponse reçue : le suivi manuel s'arrête et les règles reprennent la conversation
      if (R.hasReplyAfter(conv, e.trackedAt, mine)) continue
      usedConv.add(conv)
    }
    if (hidden(k)) continue
    const dueAt = R.addWorkingDays(e.trackedAt, s.workDays)
    if (now < dueAt) continue
    const message = conv?.find((m) => trackKey(m) === k) ?? e.snapshot
    awaiting.push({ key: k, kind: 'awaiting', message, since: e.trackedAt, dueAt, workDays: R.workingDaysBetween(e.trackedAt, now), manual: true })
  }

  for (const conv of convs) {
    // « À répondre »
    const pick = R.pickToReply(conv, (m) => m.folder === scan.inbox, mine, now, s.days)
    if (pick) {
      const k = trackKey(pick.message)
      wantHead(pick.message)
      const e = entries[k]
      if (!hidden(k)) {
        const ai = useAi ? e?.ai : undefined
        const tries = aiFailures.get(k) ?? 0
        if (useAi && !ai && tries < AI_MAX_TRIES) needAi.push({ m: pick.message, ccOnly: pick.ccOnly })
        // En copie seulement : retenu uniquement sur l'avis favorable de l'IA ; en À : retenu sauf avis contraire
        const keep = pick.ccOnly ? !!ai?.expectsReply : !ai || ai.expectsReply
        if (keep) {
          toReply.push({
            key: k,
            kind: 'toReply',
            message: pick.message,
            since: pick.message.date,
            workDays: R.workingDaysBetween(pick.message.date, now),
            aiReason: ai?.reason || undefined
          })
        }
      }
    }
    // « En attente de réponse »
    if (usedConv.has(conv)) continue
    const forced = (m: R.RuleMessage): boolean => entries[trackKey(m)]?.tracked === true
    const { message, verdict } = R.awaitingVerdict(conv, (m) => !!scan.sent && m.folder === scan.sent, mine, now, s.days, s.workDays, forced)
    if (!message) continue
    // Une réponse apparente pourrait être automatique : ses en-têtes le diront
    for (const m of conv) if (m.date > message.date && R.isHumanReply(m, mine)) wantHead(m)
    if (!verdict.awaiting || !verdict.due) continue
    const k = trackKey(message)
    if (hidden(k)) continue
    awaiting.push({ key: k, kind: 'awaiting', message, since: message.date, dueAt: verdict.dueAt, workDays: R.workingDaysBetween(message.date, now), manual: entries[k]?.tracked || undefined })
  }

  const byDate = (a: ReplyTrackItem, b: ReplyTrackItem): number => b.message.date - a.message.date
  needHead.sort((a, b) => b.date - a.date)
  return {
    account: { toReply: toReply.sort(byDate), awaiting: awaiting.sort(byDate), scannedAt: scan.at, error: errors.get(accountId) },
    needHead,
    needAi
  }
}

/** Texte brut d'un HTML (sans DOM dans le processus principal) : balises retirées, quelques entités décodées */
function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
}

const label = (a: MailAddress): string => (a.name ? `${a.name} <${a.address}>` : a.address)

/**
 * Avis de l'IA sur un candidat : le message est une DONNÉE placée entre balises (toute balise imitée dans le texte est
 * neutralisée), la réponse doit être un JSON strict validé par `parseAiVerdict` ; sinon l'avis est ignoré.
 */
async function askAi(m: R.RuleMessage, ccOnly: boolean): Promise<R.AiVerdict | null> {
  // Texte seul : ni images intégrées, ni pièces jointes, ni cache du lecteur
  const d = api.usesMailApi(m.accountId) ? await api.messageBody(m.accountId, m.folder, m.uid) : await imapMessageText(m.accountId, m.folder, m.uid, IMAP_AI_MAX_BYTES)
  if (!d) return null
  const body = (d.html ? htmlToText(d.body) : d.body.trim()).slice(0, AI_BODY_MAX)
  const neutral = (x: string): string => x.replace(/<\s*\/?\s*message\s*>/gi, '[message]')
  const user =
    `${tAi.expectsRole(ccOnly)}\n<message>\n` +
    neutral(`From: ${d.from.map(label).join(', ')}\nSubject: ${d.subject}\n\n${body}`) +
    `\n</message>`
  const out = await completeChat(tAi.expectsSystem, user, AI_SCHEMA)
  const verdict = R.parseAiVerdict(out)
  // Diagnostic sans contenu : seulement la forme de la réponse rejetée
  if (!verdict) console.warn('[suivi] réponse de l’IA non conforme :', R.describeAiOutput(out))
  return verdict
}

let state: ReplyTrackState = { scanning: false, accounts: {} }
let running: Promise<void> | undefined
const queued = new Set<string>()

/** Recalcule l'état exposé (sans réseau), envoie les notifications dues et prévient l'interface */
function publish(data: FileShape, mineSet: Set<string> | undefined, notify: boolean): void {
  const now = Date.now()
  const s = settings()
  const accounts: Record<string, ReplyTrackAccount> = {}
  let dirty = false
  for (const e of Object.values(data.entries)) if (R.wakeSnoozed(e, now)) dirty = true
  const fresh: { item: ReplyTrackItem; reminder: boolean }[] = []
  if (s.enabled && mineSet) {
    for (const id of trackedAccounts()) {
      const scan = scans.get(id)
      if (!scan) {
        accounts[id] = { toReply: [], awaiting: [], error: errors.get(id) }
        continue
      }
      const { account } = compute(id, scan, data, mineSet, now)
      accounts[id] = account
      // Notifications : seulement après un balayage ou à une échéance, jamais en réponse à une action de l'utilisateur
      if (!notify) continue
      for (const item of [...account.toReply, ...account.awaiting]) {
        const e = data.entries[item.key]
        if (e?.remind) {
          fresh.push({ item, reminder: true })
          e.remind = false
          e.notifiedAt = now
          dirty = true
        } else if (item.kind === 'awaiting' && !e?.notifiedAt) {
          fresh.push({ item, reminder: false })
          data.entries[item.key] = { ...(e ?? {}), notifiedAt: now, updatedAt: now }
          dirty = true
        }
      }
    }
  }
  if (dirty) save()
  state = { scanning: !!running, accounts }
  emit('tracking:changed', state)
  if (notify) showNotification(fresh)
  scheduleWake(data)
}

let openView: ((accountId: string, folder: string) => void) | undefined

function showNotification(list: { item: ReplyTrackItem; reminder: boolean }[]): void {
  if (!list.length || !settings().notifications || !Notification.isSupported()) return
  const first = list[0].item
  const folder = first.kind === 'awaiting' ? REPLY_VIEW.awaiting : REPLY_VIEW.toReply
  let title: string
  let body: string
  if (list.length === 1) {
    const m = first.message
    const subject = m.subject || t.noSubject
    title = list[0].reminder ? t.reminderTitle : t.awaitingTitle
    body =
      first.kind === 'awaiting'
        ? t.awaitingBody(subject, m.to.map((a) => a.name || a.address).join(', ') || t.nobody)
        : t.fromBody(subject, m.from.map((a) => a.name || a.address).join(', ') || t.nobody)
  } else {
    const due = list.filter((x) => !x.reminder).length
    title = due ? t.awaitingMany(due) : t.reminderMany(list.length)
    body = t.openHint
  }
  const n = new Notification({ title, body })
  n.on('click', () => openView?.(first.message.accountId, folder))
  n.show()
}

/** Balayage d'un compte : listes, marques du compositeur, en-têtes manquants puis avis de l'IA (budgets bornés) */
async function scanAccount(accountId: string, data: FileShape, mine: Set<string>): Promise<void> {
  const s = settings()
  const since = Date.now() - s.days * DAY
  const scan = api.usesMailApi(accountId) ? await listApi(accountId, since) : await listImap(accountId, since)
  scans.set(accountId, scan)
  lastScan.set(accountId, scan.at)
  errors.delete(accountId)
  if (applyMarks(data, accountId, scan)) save()

  let { needHead, needAi } = compute(accountId, scan, data, mine, Date.now())
  if (needHead.length) {
    for (const m of needHead.slice(0, HEADER_BUDGET)) {
      const k = trackKey(m)
      try {
        const head = R.headerFlags(await api.rawHeaders(accountId, m.folder, m.uid))
        data.entries[k] = { ...(data.entries[k] ?? {}), head, updatedAt: Date.now() }
      } catch (e) {
        headFailures.set(k, (headFailures.get(k) ?? 0) + 1)
        console.warn('[suivi] en-têtes illisibles :', (e as Error).message)
      }
    }
    save()
    // Encore des en-têtes à lire (budget atteint) : nouveau balayage bientôt ; les échecs répétés ne comptent plus
    ;({ needHead, needAi } = compute(accountId, scan, data, mine, Date.now()))
    if (needHead.length) schedule(accountId, 2 * 60_000)
  }
  for (const { m, ccOnly } of needAi.slice(0, AI_BUDGET)) {
    const k = trackKey(m)
    try {
      const v = await askAi(m, ccOnly)
      if (!v) throw new Error('JSON')
      data.entries[k] = { ...(data.entries[k] ?? {}), ai: { ...v, at: Date.now() }, updatedAt: Date.now() }
      save()
    } catch (e) {
      aiFailures.set(k, (aiFailures.get(k) ?? 0) + 1)
      console.warn('[suivi] avis de l’IA ignoré :', (e as Error).message)
    }
  }
}

async function runScan(accountIds: string[]): Promise<void> {
  if (!settings().enabled) return publish(store(), undefined, false)
  const data = store()
  const mine = await myAddresses()
  for (const id of accountIds) {
    try {
      await scanAccount(id, data, mine)
    } catch (e) {
      errors.set(id, (e as Error).message)
      console.warn('[suivi]', (e as Error).message)
    }
  }
  publish(data, mine, true)
}

/** Lance un balayage (un seul à la fois ; les demandes arrivées entre-temps sont regroupées) */
function scan(accountIds: string[]): Promise<void> {
  for (const id of accountIds) queued.add(id)
  if (running) return running
  const loop = async (): Promise<void> => {
    while (queued.size) {
      const ids = [...queued].filter((id) => trackedAccounts().includes(id))
      queued.clear()
      state = { ...state, scanning: true }
      emit('tracking:changed', state)
      await runScan(ids)
    }
  }
  running = loop().finally(() => {
    running = undefined
    state = { ...state, scanning: false }
    emit('tracking:changed', state)
  })
  return running
}

// ───────────────────────────── Minuteries ─────────────────────────────

const timers = new Map<string, { at: number; h: NodeJS.Timeout }>()
let periodic: NodeJS.Timeout | undefined
let wake: NodeJS.Timeout | undefined

/** Balayage d'un compte dans `ms` : une demande plus lointaine ne repousse jamais une demande déjà prévue plus tôt */
function schedule(accountId: string, ms: number): void {
  const at = Date.now() + ms
  const existing = timers.get(accountId)
  if (existing && existing.at <= at) return
  if (existing) clearTimeout(existing.h)
  const h = setTimeout(() => {
    timers.delete(accountId)
    void scan([accountId])
  }, ms)
  h.unref?.()
  timers.set(accountId, { at, h })
}

/** Prochaine échéance connue (délai qui expire, report qui se termine) : recalcul local à ce moment-là */
function scheduleWake(data: FileShape): void {
  if (wake) clearTimeout(wake)
  wake = undefined
  if (!settings().enabled) return
  const now = Date.now()
  let next = Infinity
  for (const e of Object.values(data.entries)) if (e.state === 'snoozed' && e.until && e.until > now) next = Math.min(next, e.until)
  const s = settings()
  for (const sc of scans.values()) {
    for (const m of sc.messages) {
      if (m.folder !== sc.sent) continue
      const due = R.addWorkingDays(m.date, s.workDays)
      if (due > now) next = Math.min(next, due)
    }
  }
  if (!Number.isFinite(next) || next - now > SCAN_EVERY) return
  wake = setTimeout(() => void myAddresses().then((mine) => publish(store(), mine, true)), Math.max(1000, next - now + 1000))
  wake.unref?.()
}

export function startReplyTracking(open: (accountId: string, folder: string) => void): void {
  openView = open
  const all = (): void => void scan(trackedAccounts())
  setTimeout(all, 60_000).unref?.()
  periodic = setInterval(all, SCAN_EVERY)
  periodic.unref?.()
  onMailSent((accountId) => {
    if (settings().enabled && trackedAccounts().includes(accountId)) schedule(accountId, AFTER_SEND)
  })
  onInboxChanged((accountId) => {
    if (!settings().enabled || !trackedAccounts().includes(accountId)) return
    const since = Date.now() - (lastScan.get(accountId) ?? 0)
    schedule(accountId, Math.max(5000, MIN_ON_ARRIVAL - since))
  })
}

export function stopReplyTracking(): void {
  if (periodic) clearInterval(periodic)
  if (wake) clearTimeout(wake)
  for (const x of timers.values()) clearTimeout(x.h)
  timers.clear()
}

// ───────────────────────────── Handlers ─────────────────────────────

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const addrs = (v: unknown): MailAddress[] =>
  (Array.isArray(v) ? v : [])
    .slice(0, 100)
    .filter((a): a is MailAddress => !!a && typeof a === 'object' && typeof (a as MailAddress).address === 'string')
    .map((a) => ({ address: str(a.address, 320), ...(typeof a.name === 'string' ? { name: str(a.name, 200) } : {}) }))

/** Résumé reçu de l'interface, ramené à des champs typés et bornés (il est enregistré dans l'état local) */
function cleanSummary(m: MessageSummary): MessageSummary | null {
  if (!m || typeof m !== 'object' || typeof m.accountId !== 'string' || typeof m.folder !== 'string' || !Number.isInteger(m.uid)) return null
  const ids = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 100).map((x) => str(x, 500)) : undefined)
  return {
    accountId: str(m.accountId, 200),
    folder: str(m.folder, 500),
    uid: m.uid,
    messageId: typeof m.messageId === 'string' ? str(m.messageId, 500) : undefined,
    subject: str(m.subject, 500),
    from: addrs(m.from),
    to: addrs(m.to),
    cc: addrs(m.cc),
    date: Number.isFinite(m.date) ? m.date : 0,
    seen: !!m.seen,
    flagged: !!m.flagged,
    answered: !!m.answered,
    hasAttachments: !!m.hasAttachments,
    size: Number.isFinite(m.size) ? m.size : 0,
    threadId: typeof m.threadId === 'string' ? str(m.threadId, 200) : undefined,
    inReplyTo: typeof m.inReplyTo === 'string' ? str(m.inReplyTo, 500) : undefined,
    references: ids(m.references)
  }
}

export const trackingHandlers: Partial<Handlers> = {
  'tracking:state': () => state,

  'tracking:refresh': async (accountId, mode = 'auto') => {
    if (!settings().enabled) {
      publish(store(), undefined, false)
      return state
    }
    if (mode === 'local') {
      // Réglage sans effet sur les listes du serveur (notifications, IA, délai D) : recalcul sans réseau
      publish(store(), await myAddresses(), false)
      return state
    }
    const ids = trackedAccounts().filter((id) => !accountId || id === accountId)
    const due = ids.filter((id) => mode === 'force' || Date.now() - (lastScan.get(id) ?? 0) >= MIN_MANUAL)
    if (due.length) await scan(due)
    else publish(store(), await myAddresses(), false)
    return state
  },

  'tracking:action': async (accountId, key, action) => {
    if (typeof accountId !== 'string' || typeof key !== 'string' || key.length > 1200 || !key.startsWith(`${accountId}|`)) throw new Error(t.invalidRequest)
    const data = store()
    const now = Date.now()
    const e = data.entries[key] ?? { updatedAt: now }
    // « Traité » arrête aussi un suivi manuel ; un report le suspend seulement
    if (action?.type === 'done') data.entries[key] = { ...e, state: 'done', tracked: false, until: undefined, remind: false, updatedAt: now }
    else if (action?.type === 'snooze') {
      const days = Math.min(30, Math.max(1, Math.round(Number(action.days) || 1)))
      data.entries[key] = { ...e, state: 'snoozed', until: now + days * DAY, remind: false, updatedAt: now }
    } else throw new Error(t.invalidRequest)
    save()
    publish(data, await myAddresses(), false)
    return state
  },

  'tracking:track': async (message, conversationIds) => {
    const snapshot = cleanSummary(message)
    if (!snapshot || !trackedAccounts().includes(snapshot.accountId)) throw new Error(t.invalidRequest)
    const data = store()
    const now = Date.now()
    const k = trackKey(snapshot)
    const ids = (Array.isArray(conversationIds) ? conversationIds : [])
      .filter((x): x is string => typeof x === 'string')
      .slice(0, 100)
      .map((x) => R.normId(str(x, 500)))
      .filter(Boolean)
    data.entries[k] = { ...(data.entries[k] ?? {}), state: undefined, until: undefined, tracked: true, trackedAt: now, ids, snapshot, notifiedAt: undefined, remind: false, updatedAt: now }
    save()
    publish(data, await myAddresses(), false)
    return state
  },

  'tracking:markSent': (mark) => {
    if (!mark || typeof mark.accountId !== 'string') return
    const data = store()
    data.marks = [
      ...data.marks.filter((m) => Date.now() - m.sentAt < MARK_TTL).slice(-49),
      {
        accountId: str(mark.accountId, 200),
        subject: str(mark.subject, 1000),
        recipients: (Array.isArray(mark.recipients) ? mark.recipients : []).slice(0, 200).map((r) => str(r, 320)),
        sentAt: Date.now(),
        track: !!mark.track
      }
    ]
    save()
  }
}
