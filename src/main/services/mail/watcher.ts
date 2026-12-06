import { Notification } from 'electron'
import type { MessageSummary } from '@shared/types'
import { listAccounts } from '../../store/accounts'
import { getSettings } from '../../store/settings'
import { emit } from '../../ipc'
import { getImap, withMailbox } from './imapPool'
import { forgetMailApiAccount, pollInbox, usesMailApi } from './apiMail'
import { t } from './i18n'

/**
 * Surveille la boîte de réception de chaque compte (UIDNEXT) et notifie les nouveaux messages.
 * Simple et robuste : une requête STATUS par compte à intervalle régulier.
 */
const lastUidNext = new Map<string, number>()
/** Comptes API Mail : curseur « uidnext:modseq:uidvalidity » de la boîte de réception */
const lastSignature = new Map<string, string>()
let timer: NodeJS.Timeout | undefined
let stopped = false
/** Après un refus d'identifiants : pas de nouvel essai avant cette date (évite un blocage du compte) */
const backoff = new Map<string, { until: number; delayMs: number }>()
let onOpenMessage: ((m: MessageSummary) => void) | undefined

async function checkAccount(accountId: string): Promise<void> {
  const client = await getImap(accountId)
  const status = await client.status('INBOX', { uidNext: true, unseen: true, messages: true })
  if (!status || !status.uidNext) return
  const previous = lastUidNext.get(accountId)
  lastUidNext.set(accountId, status.uidNext)
  if (previous === undefined || status.uidNext <= previous) return

  const fresh: MessageSummary[] = []
  const added: number[] = []
  await withMailbox(accountId, 'INBOX', async (c) => {
    for await (const m of c.fetch(`${previous}:*`, { uid: true, envelope: true, flags: true }, { uid: true })) {
      if (m.uid < previous) continue
      added.push(m.uid)
      if (m.flags?.has('\\Seen')) continue
      fresh.push({
        accountId,
        folder: 'INBOX',
        uid: m.uid,
        messageId: m.envelope?.messageId || undefined,
        subject: m.envelope?.subject || t.noSubject,
        from: (m.envelope?.from ?? []).map((a) => ({ name: a.name, address: a.address ?? '' })),
        to: [],
        cc: [],
        date: m.envelope?.date ? new Date(m.envelope.date).getTime() : Date.now(),
        seen: false,
        flagged: false,
        answered: false,
        hasAttachments: false,
        size: 0
      })
    }
  })
  emit('mail:changed', { accountId, folder: 'INBOX', added })
  inboxChanged(accountId)
  notifyFresh(accountId, fresh)
}

/** Comptes API : sondage de `mobile/activities` ; même événements que le chemin IMAP */
async function checkApiAccount(accountId: string): Promise<void> {
  const previous = lastSignature.get(accountId)
  const poll = await pollInbox(accountId, previous)
  lastSignature.set(accountId, poll.signature)
  if (previous === undefined) return
  if (poll.changed) {
    emit('mail:changed', { accountId, folder: 'INBOX', added: poll.added })
    if (poll.added.length) inboxChanged(accountId)
  }
  notifyFresh(accountId, poll.fresh)
}

/** Abonnés aux arrivées dans la boîte de réception (suivi des réponses), sans import circulaire */
const inboxListeners: ((accountId: string) => void)[] = []
export function onInboxChanged(fn: (accountId: string) => void): void {
  inboxListeners.push(fn)
}
function inboxChanged(accountId: string): void {
  for (const fn of inboxListeners) fn(accountId)
}

/** Abonnés aux nouveaux messages non lus (repérage des spams), sans import circulaire */
const freshListeners: ((accountId: string, fresh: MessageSummary[]) => void)[] = []
export function onFreshMessages(fn: (accountId: string, fresh: MessageSummary[]) => void): void {
  freshListeners.push(fn)
}

function notifyFresh(accountId: string, fresh: MessageSummary[]): void {
  if (fresh.length === 0) return
  for (const fn of freshListeners) {
    try {
      fn(accountId, fresh)
    } catch (e) {
      console.warn('[watcher]', (e as Error).message)
    }
  }
  const latest = [...fresh].sort((a, b) => b.date - a.date)[0]
  emit('mail:newMessages', { accountId, count: fresh.length, latest })

  if (getSettings().mail.notifications && Notification.isSupported()) {
    const who = latest.from[0]?.name || latest.from[0]?.address || t.newMessage
    const n = new Notification({
      title: fresh.length > 1 ? t.newMessages(fresh.length) : who,
      body: fresh.length > 1 ? t.latest(who, latest.subject) : latest.subject,
      silent: false
    })
    n.on('click', () => onOpenMessage?.(latest))
    n.show()
  }
}

async function tick(): Promise<void> {
  for (const account of listAccounts()) {
    if (stopped) return
    if (!account.mail) continue
    const b = backoff.get(account.id)
    if (b && Date.now() < b.until) continue
    try {
      if (usesMailApi(account.id)) await checkApiAccount(account.id)
      else await checkAccount(account.id)
      backoff.delete(account.id)
    } catch (err) {
      const e = err as Error & { authenticationFailed?: boolean; status?: number }
      console.warn(`[watcher] ${account.name}:`, e.message)
      // Refus d'identifiants (IMAP), jeton API expiré / révoqué / sans accès, ou limite de débit (429) : recul exponentiel
      const throttled = e.status === 429
      if (e.authenticationFailed || e.status === 401 || e.status === 403 || throttled) {
        const delayMs = Math.min((b?.delayMs ?? (throttled ? 60_000 : 5 * 60_000)) * 2, throttled ? 30 * 60_000 : 6 * 3600_000)
        backoff.set(account.id, { until: Date.now() + delayMs, delayMs })
      }
    }
  }
}

export function startMailWatcher(openMessage: (m: MessageSummary) => void): void {
  onOpenMessage = openMessage
  stopped = false
  const schedule = (): void => {
    if (stopped) return
    const sec = Math.max(30, getSettings().mail.pollIntervalSec)
    timer = setTimeout(async () => {
      await tick()
      schedule()
    }, sec * 1000)
  }
  // Premier passage rapide pour initialiser UIDNEXT
  setTimeout(() => tick().finally(schedule), 4000)
}

export function stopMailWatcher(): void {
  stopped = true
  if (timer) clearTimeout(timer)
}

export function forgetAccount(accountId: string): void {
  lastUidNext.delete(accountId)
  lastSignature.delete(accountId)
  forgetMailApiAccount(accountId)
  backoff.delete(accountId)
}
