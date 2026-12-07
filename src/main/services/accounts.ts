import type { Handlers } from '@shared/ipc'
import type { Account, ConnectionTestResult } from '@shared/types'
import { PROVIDER_PRESETS } from '@shared/providers'
import { enforceServers, listAccounts, removeAccount, resolveSecrets, saveAccount } from '../store/accounts'
import { emit } from '../ipc'
import { closeWindowsOf } from '../windows'
import { closeImap } from './mail/imapPool'
import { createImapClient } from './mail/imapPool'
import { forgetAccount } from './mail/watcher'
import { connectDav, resetDav } from './dav/client'
import { resetCalendarCache } from './calendar'
import { resetTasksCache } from './tasks'
import { forgetContactsOf } from './contacts'
import { forgetSpamOf } from './mail/spam'
import { forgetTriageOf } from './mail/triage'
import { forgetSemanticOf } from './mail/semantic'
import { resetKchatSession } from './kchat'
import { ikRequest } from './infomaniak/api'
import { IK_MAIL_API } from './infomaniak/endpoints'
import { infomaniakHandlers } from './infomaniak/api'
import nodemailer from 'nodemailer'
import { t } from '../i18n-app'

const errMsg = (e: unknown): string => {
  const err = e as Error & { responseText?: string; authenticationFailed?: boolean }
  if (err.authenticationFailed) return t.credentialsRefused
  return err.responseText || err.message || String(e)
}

async function invalidate(id: string): Promise<void> {
  await closeImap(id)
  resetDav(id)
  resetCalendarCache()
  resetTasksCache()
  forgetAccount(id)
  resetKchatSession()
}

export const accountsHandlers: Partial<Handlers> = {
  'accounts:list': () => listAccounts(),
  'accounts:presets': () => PROVIDER_PRESETS,

  'accounts:save': async (input) => {
    const account = await saveAccount(input)
    await invalidate(account.id)
    emit('accounts:changed', {})
    emit('calendar:changed', {})
    emit('contacts:changed', {})
    return account
  },

  'accounts:remove': async (id) => {
    closeWindowsOf(id)
    await invalidate(id)
    removeAccount(id)
    forgetContactsOf(id)
    forgetSpamOf(id)
    forgetTriageOf(id)
    forgetSemanticOf(id)
    emit('accounts:changed', {})
    emit('calendar:changed', {})
    emit('contacts:changed', {})
  },

  /** Teste chaque protocole configuré, en parallèle, sans rien enregistrer */
  'accounts:test': async (input) => {
    const secrets = resolveSecrets(input)
    const safe = enforceServers(input)
    const a = { ...safe.account, id: safe.account.id ?? 'test', createdAt: 0 } as Account
    const davPassword = a.dav?.samePasswordAsMail ? secrets.password : (secrets.davPassword ?? secrets.password)
    const result: ConnectionTestResult = {}
    const tasks: Promise<void>[] = []

    // Compte API Mail (boîte + jeton, sans mot de passe mail) : on teste l'API, pas IMAP/SMTP
    const viaApi = !!a.infomaniak?.mailboxUuid && !!secrets.apiToken && !secrets.password
    if (viaApi) {
      tasks.push(
        ikRequest(secrets.apiToken!, 'GET', `${IK_MAIL_API}/mail/${encodeURIComponent(a.infomaniak!.mailboxUuid!)}/folder`)
          .then(() => void (result.api = { ...result.api, ok: result.api?.ok ?? true }))
          .catch((e) => void (result.api = { ok: false, error: errMsg(e) }))
      )
    }
    if (!viaApi && a.mail?.imap.host) {
      tasks.push(
        (async () => {
          const client = createImapClient(a.mail!, secrets)
          try {
            await client.connect()
            result.imap = { ok: true }
          } catch (e) {
            result.imap = { ok: false, error: errMsg(e) }
          } finally {
            await client.logout().catch(() => client.close())
          }
        })()
      )
    }
    if (!viaApi && a.mail?.smtp.host) {
      tasks.push(
        (async () => {
          const t = nodemailer.createTransport({
            host: a.mail!.smtp.host,
            port: a.mail!.smtp.port,
            secure: a.mail!.smtp.secure,
            requireTLS: !a.mail!.smtp.secure,
            auth: { user: a.mail!.username, pass: secrets.password ?? '' },
            connectionTimeout: 15_000
          })
          try {
            await t.verify()
            result.smtp = { ok: true }
          } catch (e) {
            result.smtp = { ok: false, error: errMsg(e) }
          } finally {
            t.close()
          }
        })()
      )
    }
    if (a.dav?.caldavUrl) {
      tasks.push(
        connectDav(a, davPassword, 'caldav')
          .then((c) => c.fetchCalendars())
          .then((cals) => void (result.caldav = { ok: true, calendars: cals.length }))
          .catch((e) => void (result.caldav = { ok: false, error: errMsg(e) }))
      )
    }
    if (a.dav?.carddavUrl) {
      tasks.push(
        connectDav(a, davPassword, 'carddav')
          .then((c) => c.fetchAddressBooks())
          .then((books) => void (result.carddav = { ok: true, addressBooks: books.length }))
          .catch((e) => void (result.carddav = { ok: false, error: errMsg(e) }))
      )
    }
    if (secrets.apiToken) {
      tasks.push(
        Promise.resolve(infomaniakHandlers['infomaniak:listMailboxes']!({ token: secrets.apiToken }))
          .then((list) => void (result.api = result.api?.ok === false ? { ...result.api, mailboxes: list.length } : { ok: true, mailboxes: list.length }))
          .catch((e) => void (result.api = result.api?.ok === false ? result.api : { ok: false, error: errMsg(e) }))
      )
    }
    await Promise.all(tasks)
    return result
  }
}
