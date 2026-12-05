import { ImapFlow } from 'imapflow'
import type { Account, AccountSecrets, MailSettings } from '@shared/types'
import { getAccount, getSecrets } from '../../store/accounts'
import { t } from './i18n'

/**
 * Une connexion IMAP persistante par compte, ouverte à la demande et recréée si elle tombe.
 * ImapFlow sérialise les commandes ; on utilise `withMailbox` pour verrouiller un dossier.
 */
const clients = new Map<string, Promise<ImapFlow>>()

export function createImapClient(mail: MailSettings, secrets: AccountSecrets): ImapFlow {
  return new ImapFlow({
    host: mail.imap.host,
    port: mail.imap.port,
    secure: mail.imap.secure,
    auth: { user: mail.username, pass: secrets.password ?? '' },
    logger: false,
    emitLogs: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 5 * 60_000
  })
}

export async function getImap(accountId: string): Promise<ImapFlow> {
  const existing = clients.get(accountId)
  if (existing) {
    const client = await existing.catch(() => undefined)
    if (client?.usable) return client
    clients.delete(accountId)
  }
  const account: Account = getAccount(accountId)
  if (!account.mail) throw new Error(t.noMailConfig)
  const client = createImapClient(account.mail, getSecrets(accountId))
  const ready = client.connect().then(() => client)
  clients.set(accountId, ready)
  client.on('close', () => {
    if (clients.get(accountId) === ready) clients.delete(accountId)
  })
  client.on('error', (err) => {
    console.warn(`[imap] ${account.name}:`, err.message)
    if (clients.get(accountId) === ready) clients.delete(accountId)
  })
  try {
    return await ready
  } catch (err) {
    if (clients.get(accountId) === ready) clients.delete(accountId)
    throw err
  }
}

/** Exécute `fn` avec le dossier `path` sélectionné et verrouillé */
export async function withMailbox<T>(accountId: string, path: string, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = await getImap(accountId)
  const lock = await client.getMailboxLock(path)
  try {
    return await fn(client)
  } finally {
    lock.release()
  }
}

export async function closeImap(accountId: string): Promise<void> {
  const p = clients.get(accountId)
  clients.delete(accountId)
  if (p) {
    const c = await p.catch(() => undefined)
    await c?.logout().catch(() => c?.close())
  }
}

export async function closeAllImap(): Promise<void> {
  await Promise.all([...clients.keys()].map(closeImap))
}
