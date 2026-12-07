import { randomUUID } from 'node:crypto'
import type { AiAgentProposal, AiAgentRequest, AiAgentResult, AiAgentStep, EventInput, MessageSummary, OutgoingMessage, TaskInput } from '@shared/types'
import { intlLocale } from '@shared/i18n'
import { getSettings } from '../../store/settings'
import { listAccounts } from '../../store/accounts'
import { calendarHandlers } from '../calendar'
import { kdriveHandlers } from '../kdrive'
import { searchKchat } from '../kchat'
import { mailHandlers } from '../mail/mail'
import { semanticAvailable, searchSemantic } from '../mail/semantic'
import { htmlToText } from '../mail/tracking'
import { tasksHandlers } from '../tasks'
import { clean, ollamaBase } from '../ai'
import { t } from '../i18n-ai'
import {
  MAX_CALLS_PER_TURN,
  MAX_STEPS,
  fallbackWords,
  mailBodyForModel,
  oneLine,
  MAX_PROPOSALS,
  PROPOSE_NAMES,
  parseProposal,
  parseToolCall,
  replySubject,
  stepArg,
  textToHtml,
  type ProposalDraft,
  type ProposeName,
  type ToolCall,
  type ToolName
} from './agentRules'

/**
 * Assistant à outils (étape 4 de la feuille de route IA). Le modèle (Ollama, appel d'outils vérifié) cherche lui-même
 * dans les mails, les fichiers kDrive, les discussions kChat, l'agenda et les tâches, puis répond en citant ses sources.
 *
 *  - Aucun outil n'écrit, n'envoie ni ne supprime quoi que ce soit. Les outils `propose_*` (tâche, événement, brouillon de
 *    réponse) ne font que DÉCRIRE une action : elle est gardée ici (`pending`), montrée à l'utilisateur, et exécutée par
 *    `applyProposal` seulement après son clic, avec exactement ce qui a été montré. Le modèle ne choisit ni le
 *    destinataire d'une réponse (l'expéditeur du mail, par son identifiant court), ni la liste ou le calendrier.
 *    Jamais d'envoi : une réponse n'est qu'un brouillon.
 *  - Chaque appel est validé par le code (agentRules.ts) avant exécution ; un appel invalide renvoie une erreur au modèle.
 *  - Les mails sont désignés au modèle par des identifiants courts (m1, m2…) qui ne valent que pour cette demande : il ne
 *    peut ni inventer ni fournir un chemin ou un uid.
 *  - Les résultats (objets, textes, noms de fichiers) sont des DONNÉES, rappelé dans la consigne ; la boucle est bornée
 *    (MAX_STEPS tours, MAX_CALLS_PER_TURN appels par tour) et chaque résultat est tronqué.
 *  - Les résultats ne vont qu'au fournisseur choisi (Ollama), à la demande de l'utilisateur.
 */

const TIMEOUT_MS = 180_000
const NUM_CTX = 12_288
const RESULTS = 8
const HISTORY_MAX = 8000

interface OllamaCall {
  function?: { name?: string; arguments?: unknown }
}
interface Msg {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: OllamaCall[]
  tool_name?: string
}

const prop = (description: string): Record<string, unknown> => ({ type: 'string', description })
const def = (name: ToolName | ProposeName, description: string, properties: Record<string, unknown>, required: string[]): object => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } }
})

/** Outils offerts : seulement ceux dont la source existe (compte mail, calendrier, kChat configuré, compte Infomaniak) */
function availableTools(): object[] {
  const accounts = listAccounts()
  const s = getSettings()
  const out: object[] = []
  if (accounts.some((a) => a.mail)) {
    out.push(
      def('search_mail', 'Search the user\'s mailbox (all folders). Returns an id, subject, sender and date for each match.', { query: prop('Words to look for: a person, company, topic or order number') }, ['query']),
      ...(semanticAvailable()
        ? [def('search_mail_meaning', 'Search the user\'s mailbox BY MEANING, when keywords fail or the question is about a topic ("the mail about the server problem"). Results are ranked by relevance, not by date. Returns an id, subject, sender and date.', { query: prop('A short description of what the mail is about, in a few words') }, ['query'])]
        : []),
      def('read_mail', 'Read the content of one mail found with search_mail.', { id: prop('An id returned by search_mail, like "m1"') }, ['id'])
    )
  }
  if (accounts.some((a) => a.provider === 'infomaniak')) out.push(def('search_files', 'Search the user\'s kDrive files by name. Returns name, path and date.', { query: prop('Words in the file name (3 characters at least)') }, ['query']))
  if (s.kchat.team && s.modules.find((m) => m.id === 'kchat')?.enabled) out.push(def('search_chat', 'Search the user\'s kChat messages.', { query: prop('Words to look for') }, ['query']))
  if (accounts.some((a) => a.dav?.caldavUrl)) {
    out.push(
      def('list_events', 'List the calendar events between two dates (inclusive), at most 62 days.', { from: prop('First day, YYYY-MM-DD'), to: prop('Last day, YYYY-MM-DD') }, ['from', 'to']),
      def('list_tasks', 'List the open tasks, those due first.', {}, [])
    )
  }
  if (accounts.some((a) => a.dav?.caldavUrl)) {
    out.push(
      def('propose_task', 'Propose a new task. NOTHING is created until the user confirms with a button.', { title: prop('Short title of the task'), due: prop('Optional due date, YYYY-MM-DD'), notes: prop('Optional notes') }, ['title']),
      def(
        'propose_event',
        'Propose a new calendar event. NOTHING is created until the user confirms with a button. Without "time" the event lasts the whole day.',
        { title: prop('Title'), date: prop('Day, YYYY-MM-DD'), time: prop('Optional start time, local HH:MM'), duration_minutes: { type: 'number', description: 'Duration in minutes (default 60)' }, location: prop('Optional place'), notes: prop('Optional notes') },
        ['title', 'date']
      )
    )
  }
  if (accounts.some((a) => a.mail)) {
    out.push(def('propose_reply', 'Propose a DRAFT reply to a mail found with search_mail. It is saved as a draft, never sent, and only after the user confirms with a button. The recipient is the original sender.', { id: prop('An id returned by search_mail, like "m1"'), body: prop('Text of the reply, without quoting the original') }, ['id', 'body']))
  }
  return out
}

// ───────────────────────────── Exécution des outils ─────────────────────────────

interface Run {
  handles: Map<string, { accountId: string; folder: string; uid: number }>
  next: number
}

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
const localStamp = (iso: string, allDay: boolean): string => {
  if (allDay) return iso
  const d = new Date(iso)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function searchMail(run: Run, query: string): Promise<{ count: number; data: unknown }> {
  const accounts = listAccounts().filter((a) => a.mail)
  const find = async (q: string): Promise<MessageSummary[]> => {
    const settled = await Promise.allSettled(accounts.map((a) => mailHandlers['mail:search']!({ accountId: a.id, folder: 'INBOX', query: q, scope: 'mailbox' })))
    const ok = settled.filter((r): r is PromiseFulfilledResult<MessageSummary[]> => r.status === 'fulfilled')
    if (!ok.length && settled.length) throw (settled[0] as PromiseRejectedResult).reason
    return ok.flatMap((r) => r.value)
  }
  let found = await find(query)
  // Une phrase entière correspond rarement : on réessaie avec ses mots les plus marquants
  if (!found.length) for (const w of fallbackWords(query)) found.push(...(await find(w)))
  const seen = new Set<string>()
  found = found
    .filter((m) => (seen.has(`${m.accountId}|${m.folder}|${m.uid}`) ? false : (seen.add(`${m.accountId}|${m.folder}|${m.uid}`), true)))
    .sort((a, b) => b.date - a.date)
    .slice(0, RESULTS)
  const results = found.map((m) => {
    const id = `m${++run.next}`
    run.handles.set(id, { accountId: m.accountId, folder: m.folder, uid: m.uid })
    return { id, subject: oneLine(m.subject, 160), from: oneLine(m.from[0]?.name || m.from[0]?.address || '', 80), date: isoDay(m.date) }
  })
  return { count: results.length, data: results.length ? { sortedBy: 'date, newest first', results } : { results, hint: 'No match. Try other keywords (a name, a number, a rare word).' } }
}

async function searchMailMeaning(run: Run, query: string): Promise<{ count: number; data: unknown }> {
  const hits = await searchSemantic(query, RESULTS)
  const results = hits.map((h) => {
    const id = `m${++run.next}`
    run.handles.set(id, { accountId: h.accountId, folder: h.folder, uid: h.uid })
    return { id, subject: oneLine(h.subject, 160), from: oneLine(h.from, 80), date: isoDay(h.date) }
  })
  return { count: results.length, data: results.length ? { sortedBy: 'relevance, best match first', results } : { results, hint: 'Nothing close in meaning. Try the keyword search or other words.' } }
}

async function readMail(run: Run, id: string): Promise<{ count: number; data: unknown }> {
  const ref = run.handles.get(id)
  if (!ref) throw new Error(`Unknown id "${id}": use an id returned by search_mail in this conversation.`)
  const d = await mailHandlers['mail:getMessage']!(ref.accountId, ref.folder, ref.uid)
  const text = d.text?.trim() || (d.html ? htmlToText(d.html) : '')
  return {
    count: 1,
    data: {
      subject: oneLine(d.subject, 200),
      from: d.from.map((a) => a.name || a.address).slice(0, 3),
      to: d.to.map((a) => a.name || a.address).slice(0, 6),
      date: isoDay(d.date),
      attachments: d.attachments.map((a) => oneLine(a.filename, 100)).slice(0, 10),
      body: mailBodyForModel(text, 3500)
    }
  }
}

// ───────────────────────────── Propositions (à confirmer par l'utilisateur) ─────────────────────────────

/** Actions en attente de confirmation, retrouvées par identifiant aléatoire ; périmées après 30 min, 50 au plus */
const pending = new Map<string, { created: number; apply: () => Promise<void> }>()
const PENDING_TTL = 30 * 60_000
const PENDING_MAX = 50

function remember(apply: () => Promise<void>): string {
  const now = Date.now()
  for (const [k, v] of pending) if (now - v.created > PENDING_TTL) pending.delete(k)
  while (pending.size >= PENDING_MAX) pending.delete(pending.keys().next().value as string)
  const id = randomUUID()
  pending.set(id, { created: now, apply })
  return id
}

/** Adresse montrée EN ENTIER (jamais tronquée : la carte doit montrer le vrai destinataire) ; le nom ne peut pas simuler une adresse */
const addressLabel = (a: { name?: string; address: string }): string => {
  const name = a.name ? oneLine(a.name.replace(/[<>@]/g, ' '), 60) : ''
  return name ? `${name} <${a.address}>` : a.address
}
const SAFE_ADDRESS = /^[^\s<>(),;:"\\]{1,64}@[^\s<>(),;:"\\]{1,255}$/

/** Prépare l'action : tout est résolu ici (liste, calendrier, destinataire) pour que le clic exécute exactement ce qui est montré */
async function prepare(run: Run, draft: ProposalDraft): Promise<AiAgentProposal> {
  switch (draft.kind) {
    case 'task': {
      const list = (await tasksHandlers['tasks:listLists']!()).find((l) => !l.readOnly)
      if (!list) throw new Error('No task list is writable.')
      const input: TaskInput = { listId: list.id, summary: draft.title, description: draft.notes, due: draft.due, completed: false, priority: 0, categories: [] }
      const id = remember(async () => void (await tasksHandlers['tasks:save']!(input)))
      return { id, kind: 'task', title: draft.title, when: draft.due, body: draft.notes, target: list.name }
    }
    case 'event': {
      const cal = (await calendarHandlers['calendar:listCalendars']!()).find((c) => !c.readOnly)
      if (!cal) throw new Error('No calendar is writable.')
      const input: EventInput = { calendarId: cal.id, summary: draft.title, description: draft.notes, location: draft.location, start: draft.start, end: draft.end, allDay: draft.allDay, alarms: [], attendees: [] }
      const id = remember(async () => void (await calendarHandlers['calendar:saveEvent']!(input)))
      return { id, kind: 'event', title: draft.title, when: draft.start, until: draft.end, allDay: draft.allDay, location: draft.location, body: draft.notes, target: cal.name }
    }
    case 'reply': {
      const ref = run.handles.get(draft.mailId)
      if (!ref) throw new Error(`Unknown id "${draft.mailId}": use an id returned by search_mail in this conversation.`)
      const d = await mailHandlers['mail:getMessage']!(ref.accountId, ref.folder, ref.uid)
      // Destinataire fixé par le code : « Répondre à » du mail, sinon son expéditeur — jamais choisi par le modèle
      const to = d.replyTo[0] ?? d.from[0]
      if (!to?.address || !SAFE_ADDRESS.test(to.address)) throw new Error('This mail has no usable address to reply to.')
      const sender = d.from[0]
      // Réponse vers une autre adresse que l'expéditeur : signalé sur la carte
      const redirected = sender?.address && sender.address.toLowerCase() !== to.address.toLowerCase() ? sender.address.slice(0, 320) : undefined
      const subject = replySubject(oneLine(d.subject, 200))
      const msg: OutgoingMessage = {
        accountId: ref.accountId,
        to: [to],
        cc: [],
        bcc: [],
        subject,
        html: textToHtml(draft.body),
        text: draft.body,
        attachments: [],
        ...(d.messageId ? { inReplyTo: d.messageId, references: [...d.references, d.messageId] } : {}),
        replyTo: { folder: ref.folder, uid: ref.uid }
      }
      const id = remember(async () => void (await mailHandlers['mail:saveDraft']!(msg)))
      return { id, kind: 'reply', title: subject, to: addressLabel(to), ...(redirected ? { replyToFrom: redirected } : {}), body: draft.body, target: listAccounts().find((a) => a.id === ref.accountId)?.name }
    }
  }
}

/** Exécute une proposition confirmée, une seule fois (l'identifiant est consommé) */
export async function applyProposal(id: string): Promise<void> {
  const p = pending.get(id)
  if (!p || Date.now() - p.created > PENDING_TTL) {
    pending.delete(id)
    throw new Error(t.agentProposalExpired)
  }
  pending.delete(id)
  await p.apply()
}

async function searchFiles(query: string): Promise<{ count: number; data: unknown }> {
  const drives = (await kdriveHandlers['kdrive:drives']!()).filter((d) => !d.inMaintenance).slice(0, 3)
  const pages = await Promise.all(drives.map(async (d) => ({ d, page: await kdriveHandlers['kdrive:search']!(d.id, query) })))
  const files = pages.flatMap(({ d, page }) => page.items.filter((f) => !f.isDir).map((f) => ({ drive: d.name, name: f.name, path: f.path, modifiedAt: f.modifiedAt ?? 0, size: f.size })))
  // Les plus récents d'abord (« la dernière facture » = la plus récente par date) ; un même fichier copié dans plusieurs
  // dossiers n'occupe qu'une ligne, avec le nombre de copies
  files.sort((a, b) => b.modifiedAt - a.modifiedAt)
  const byCopy = new Map<string, { first: (typeof files)[number]; copies: number }>()
  for (const f of files) {
    const k = `${f.name}|${f.modifiedAt}`
    const prev = byCopy.get(k)
    if (prev) prev.copies++
    else byCopy.set(k, { first: f, copies: 1 })
  }
  const results = [...byCopy.values()].slice(0, RESULTS).map(({ first: f, copies }) => ({
    name: oneLine(f.name, 120),
    path: oneLine(f.path ?? f.name, 260),
    drive: f.drive,
    sizeBytes: f.size,
    date: f.modifiedAt ? isoDay(f.modifiedAt) : undefined,
    copies: copies > 1 ? copies : undefined
  }))
  return { count: results.length, data: results.length ? { sortedBy: 'date, newest first', note: 'File metadata only: the content of files cannot be read.', results } : { results, hint: 'No match. Try other keywords.' } }
}

async function searchChat(query: string): Promise<{ count: number; data: unknown }> {
  let hits = await searchKchat(query)
  if (!hits.length) for (const w of fallbackWords(query)) hits.push(...(await searchKchat(w)))
  hits = hits.sort((a, b) => b.createAt - a.createAt).slice(0, RESULTS)
  const results = hits.map((h) => ({ channel: oneLine(h.channelName, 60), text: oneLine(h.message, 240), date: isoDay(h.createAt) }))
  return { count: results.length, data: results.length ? { sortedBy: 'date, newest first', results } : { results, hint: 'No match. Try other keywords.' } }
}

async function listEvents(from: string, to: string): Promise<{ count: number; data: unknown }> {
  const hidden = new Set(getSettings().calendar.hiddenCalendars)
  const events = await calendarHandlers['calendar:listEvents']!({ from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${to}T23:59:59.999`).toISOString() })
  const results = events
    .filter((e) => e.status !== 'CANCELLED' && !hidden.has(e.calendarId))
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, 30)
    .map((e) => ({ title: oneLine(e.summary, 120), start: localStamp(e.start, e.allDay), end: localStamp(e.end, e.allDay), allDay: e.allDay || undefined, location: e.location ? oneLine(e.location, 80) : undefined }))
  return { count: results.length, data: { results } }
}

async function listTasks(): Promise<{ count: number; data: unknown }> {
  const tasks = (await tasksHandlers['tasks:list']!(undefined)).filter((x) => !x.completed)
  const results = tasks
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
    .slice(0, 30)
    .map((x) => ({ title: oneLine(x.summary, 120), due: x.due?.slice(0, 10), priority: x.priority || undefined }))
  return { count: results.length, data: { results } }
}

async function execute(run: Run, c: ToolCall): Promise<{ count: number; data: unknown }> {
  switch (c.tool) {
    case 'search_mail':
      return searchMail(run, c.query)
    case 'search_mail_meaning':
      return searchMailMeaning(run, c.query)
    case 'read_mail':
      return readMail(run, c.id)
    case 'search_files':
      return searchFiles(c.query)
    case 'search_chat':
      return searchChat(c.query)
    case 'list_events':
      return listEvents(c.from, c.to)
    case 'list_tasks':
      return listTasks()
  }
}

// ───────────────────────────── Dialogue avec Ollama ─────────────────────────────

/** Un tour de dialogue ; `think: false` (un modèle qui refuse ce champ est rappelé sans lui) */
async function turn(base: string, model: string, messages: Msg[], tools?: object[]): Promise<{ content?: string; tool_calls?: OllamaCall[] }> {
  const call = async (think: boolean): Promise<{ content?: string; tool_calls?: OllamaCall[] }> => {
    let res: Response
    try {
      res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false, ...(tools?.length ? { tools } : {}), ...(think ? { think: false } : {}), options: { temperature: 0.2, num_ctx: NUM_CTX } }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
    } catch (e) {
      throw new Error(t.unreachable('Ollama', (e as Error).message))
    }
    const json = (await res.json().catch(() => ({}))) as { message?: { content?: string; tool_calls?: OllamaCall[] }; error?: string }
    if (!res.ok) throw new Error(json.error ?? res.statusText)
    return json.message ?? {}
  }
  try {
    return await call(true)
  } catch (e) {
    if (!/think/i.test((e as Error).message)) throw e
    return call(false)
  }
}

/** Derniers tours de la conversation, dans une limite de taille */
function history(request: AiAgentRequest): Msg[] {
  const turns: Msg[] = []
  let size = 0
  for (const m of [...request.messages].reverse()) {
    const content = m.content.trim()
    if ((m.role !== 'user' && m.role !== 'assistant') || !content) continue
    if (turns.length && size + content.length > HISTORY_MAX) break
    size += content.length
    turns.unshift({ role: m.role, content: content.slice(-HISTORY_MAX) })
  }
  return turns
}

/** Appel d'un outil `propose_*` : validé, préparé, jamais exécuté ; renvoie au modèle ce qu'il doit dire */
async function propose(run: Run, steps: AiAgentStep[], proposals: AiAgentProposal[], tools: object[], name: string, args: unknown): Promise<string> {
  const offered = tools.some((x) => (x as { function?: { name?: string } }).function?.name === name)
  const fail = (error: string): string => {
    steps.push({ tool: name as AiAgentStep['tool'], count: 0, error: true })
    return JSON.stringify({ error })
  }
  if (!offered) return fail(t.agentToolUnavailable)
  if (proposals.length >= MAX_PROPOSALS) return fail(`At most ${MAX_PROPOSALS} proposals per request.`)
  const parsed = parseProposal(name, args)
  if (!parsed.ok) return fail(parsed.error)
  try {
    const p = await prepare(run, parsed.draft)
    proposals.push(p)
    steps.push({ tool: name as AiAgentStep['tool'], arg: p.title, count: 1 })
    return JSON.stringify({ status: 'proposed', note: 'Nothing has been done yet: the user must confirm with a button shown under your answer. Say what you propose, briefly, and never claim it is done.' })
  } catch (e) {
    console.warn(`[agent] ${name} :`, (e as Error).message)
    return fail((e as Error).message)
  }
}

export async function runAgent(request: AiAgentRequest): Promise<AiAgentResult> {
  const s = getSettings().ai
  if (s.provider !== 'ollama' || !s.model) throw new Error(t.agentNeedsOllama)
  const turns = history(request)
  if (!turns.length || turns[turns.length - 1].role !== 'user') throw new Error(t.askFirst)
  const tools = availableTools()
  if (!tools.length) throw new Error(t.agentNoTool)
  const base = ollamaBase(s)

  const now = new Date()
  const today = `${new Intl.DateTimeFormat(intlLocale(), { dateStyle: 'full' }).format(now)} (${now.toISOString().slice(0, 10)})`
  const messages: Msg[] = [{ role: 'system', content: t.agentSystem(today) }, ...turns]
  const run: Run = { handles: new Map(), next: 0 }
  const steps: AiAgentStep[] = []
  const proposals: AiAgentProposal[] = []
  let text = ''

  for (let i = 0; i < MAX_STEPS && !text; i++) {
    const msg = await turn(base, s.model, messages, tools)
    const calls = msg.tool_calls ?? []
    if (!calls.length) {
      text = clean(msg.content ?? '')
      break
    }
    messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: calls })
    for (const c of calls.slice(0, MAX_CALLS_PER_TURN)) {
      const name = c.function?.name
      if ((PROPOSE_NAMES as readonly string[]).includes(String(name))) {
        messages.push({ role: 'tool', tool_name: String(name), content: await propose(run, steps, proposals, tools, String(name), c.function?.arguments) })
        continue
      }
      const parsed = parseToolCall(name, c.function?.arguments)
      let content: string
      if (!parsed.ok) {
        content = JSON.stringify({ error: parsed.error })
        if (name) steps.push({ tool: name as ToolName, count: 0, error: true })
      } else {
        const arg = stepArg(parsed.call)
        try {
          const r = await execute(run, parsed.call)
          steps.push({ tool: parsed.call.tool, arg, count: r.count })
          content = JSON.stringify(r.data)
        } catch (e) {
          console.warn(`[agent] ${parsed.call.tool} :`, (e as Error).message)
          steps.push({ tool: parsed.call.tool, arg, count: 0, error: true })
          content = JSON.stringify({ error: (e as Error).message })
        }
      }
      messages.push({ role: 'tool', tool_name: typeof name === 'string' ? name : undefined, content })
    }
  }

  // Trop de tours sans réponse : une dernière question sans outils pour conclure avec ce qui a été trouvé
  if (!text) {
    messages.push({ role: 'user', content: t.agentConclude })
    text = clean((await turn(base, s.model, messages)).content ?? '')
  }
  if (!text) throw new Error(t.emptyOutput)
  return { text, steps, ...(proposals.length ? { proposals } : {}) }
}
