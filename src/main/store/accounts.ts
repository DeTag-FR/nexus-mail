import { safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import type { Account, AccountInput, AccountSecrets } from '@shared/types'
import { INFOMANIAK } from '@shared/providers'
import { JsonFile } from './jsonFile'
import { t } from '../i18n-app'

interface AccountsFile {
  /** 2 : nom de l'utilisateur retiré des boîtes secondaires (voir migrateAccounts) */
  version: 1 | 2
  accounts: Omit<Account, 'hasSecrets'>[]
}

/** Secrets chiffrés avec le trousseau du système (Keychain macOS / DPAPI Windows) */
interface SecretsFile {
  [accountId: string]: { password?: string; davPassword?: string; apiToken?: string }
}

const accountsFile = new JsonFile<AccountsFile>('accounts.json', () => ({ version: 2, accounts: [] }))
const secretsFile = new JsonFile<SecretsFile>('secrets.json', () => ({}))

type SecretKey = 'password' | 'davPassword' | 'apiToken'
const SECRET_KEYS: SecretKey[] = ['password', 'davPassword', 'apiToken']

/**
 * Secrets déchiffrés, en mémoire du processus principal uniquement. Remplis une fois au démarrage par
 * `loadSecrets()` (API asynchrone de safeStorage : decryptString/encryptString synchrones sont dépréciés),
 * puis tenus à jour à chaque enregistrement : `getSecrets()` reste synchrone pour tout le reste du code.
 */
const plain = new Map<string, AccountSecrets>()
let loaded = false

async function encrypt(value: string): Promise<string> {
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + (await safeStorage.encryptStringAsync(value)).toString('base64')
  // Repli (Linux sans trousseau) : simple encodage, signalé dans les logs
  console.warn('[secrets] chiffrement système indisponible, stockage encodé seulement')
  return 'b64:' + Buffer.from(value, 'utf8').toString('base64')
}

/** Valeur déchiffrée ; `reEncrypt` : la clé du système a changé, le secret doit être rechiffré */
async function decrypt(value: string | undefined): Promise<{ value?: string; reEncrypt: boolean }> {
  if (!value) return { reEncrypt: false }
  if (value.startsWith('enc:')) {
    const r = await safeStorage.decryptStringAsync(Buffer.from(value.slice(4), 'base64'))
    return { value: r.result, reEncrypt: r.shouldReEncrypt }
  }
  if (value.startsWith('b64:')) return { value: Buffer.from(value.slice(4), 'base64').toString('utf8'), reEncrypt: false }
  return { reEncrypt: false }
}

/**
 * Déchiffre tous les secrets (au démarrage, AVANT la fenêtre et la surveillance des mails / de kChat).
 * Un secret illisible (trousseau réinitialisé…) est ignoré : le compte demandera à être reconnecté.
 */
export async function loadSecrets(): Promise<void> {
  try {
    await loadAll()
  } finally {
    // Même en cas d'échec : getSecrets() répond (comptes vus sans secret) plutôt que de bloquer toute l'app
    loaded = true
  }
}

async function loadAll(): Promise<void> {
  const all = secretsFile.read()
  const toReEncrypt: { id: string; key: SecretKey; value: string }[] = []
  for (const [id, entry] of Object.entries(all)) {
    const out: AccountSecrets = {}
    for (const key of SECRET_KEYS) {
      try {
        const r = await decrypt(entry[key])
        if (r.value !== undefined) out[key] = r.value
        if (r.value !== undefined && r.reEncrypt) toReEncrypt.push({ id, key, value: r.value })
      } catch (e) {
        console.warn(`[secrets] secret illisible (${key}) pour un compte :`, (e as Error).message)
      }
    }
    plain.set(id, out)
  }
  // Clé du système renouvelée : on rechiffre avec la nouvelle (sans bloquer le démarrage)
  if (toReEncrypt.length) {
    void (async () => {
      for (const { id, key, value } of toReEncrypt) {
        const enc = await encrypt(value)
        secretsFile.update((cur) => (cur[id] ? { ...cur, [id]: { ...cur[id], [key]: enc } } : cur))
      }
    })().catch((e: Error) => console.warn('[secrets] rechiffrement impossible :', e.message))
  }
}

function withSecretFlags(a: Omit<Account, 'hasSecrets'>): Account {
  const s = plain.get(a.id) ?? {}
  return { ...a, hasSecrets: { password: !!s.password, davPassword: !!s.davPassword, apiToken: !!s.apiToken } }
}

/**
 * Migrations du fichier des comptes, au démarrage.
 * v2 : l'assistant recopiait le nom de l'utilisateur sur toutes les boîtes ; il ne vaut que pour la boîte
 * principale (celle qui porte calendriers et contacts). On le retire des autres boîtes où il est identique.
 */
export function migrateAccounts(): void {
  const file = accountsFile.read()
  if (file.version >= 2) return
  const ik = file.accounts.filter((a) => a.provider === 'infomaniak' && a.infomaniak?.mailboxUuid && a.mail)
  const primaries = ik.filter((a) => a.dav?.caldavUrl || a.dav?.carddavUrl)
  if (primaries.length === 1) {
    const primary = primaries[0]
    const name = primary.mail!.displayName.trim()
    primary.infomaniak = { ...primary.infomaniak, isPrimary: true }
    for (const a of ik) {
      if (a !== primary && name && a.mail!.displayName.trim() === name) a.mail = { ...a.mail!, displayName: '' }
    }
  }
  accountsFile.write({ ...file, version: 2 })
}

export function listAccounts(): Account[] {
  return accountsFile.read().accounts.map(withSecretFlags)
}

export function getAccount(id: string): Account {
  const a = accountsFile.read().accounts.find((x) => x.id === id)
  if (!a) throw new Error(t.accountNotFound(id))
  return withSecretFlags(a)
}

export function getSecrets(id: string): AccountSecrets {
  if (!loaded) throw new Error(t.secretsNotLoaded)
  return { ...(plain.get(id) ?? {}) }
}

/** Mot de passe DAV effectif (mot de passe dédié, ou celui du mail si demandé) */
export function getDavPassword(account: Account): string | undefined {
  const s = getSecrets(account.id)
  return account.dav?.samePasswordAsMail ? s.password : (s.davPassword ?? s.password)
}

/**
 * Pour un compte Infomaniak, les serveurs sont imposés ici (et non par l'interface) :
 * un mot de passe enregistré ne peut jamais être envoyé à un autre hôte.
 */
export function enforceServers(input: AccountInput): AccountInput {
  const a = input.account
  if (a.provider !== 'infomaniak') return { ...input, account: { ...a, mail: undefined } }
  return {
    ...input,
    account: {
      ...a,
      mail: a.mail ? { ...a.mail, imap: INFOMANIAK.imap, smtp: INFOMANIAK.smtp } : undefined,
      dav: a.dav ? { ...a.dav, caldavUrl: INFOMANIAK.davUrl, carddavUrl: INFOMANIAK.davUrl } : undefined
    }
  }
}

export async function saveAccount(rawInput: AccountInput): Promise<Account> {
  const input = enforceServers(rawInput)
  const { id: maybeId, ...rest } = input.account
  const id = maybeId ?? randomUUID()
  accountsFile.update((file) => {
    const existing = file.accounts.find((a) => a.id === id)
    const next = { ...rest, id, createdAt: existing?.createdAt ?? Date.now() }
    return {
      ...file,
      accounts: existing ? file.accounts.map((a) => (a.id === id ? next : a)) : [...file.accounts, next]
    }
  })
  // Chiffrement d'abord (asynchrone), puis écriture d'un bloc : pas d'état intermédiaire sur le disque
  const changes: Partial<Record<SecretKey, string | null>> = {}
  for (const key of SECRET_KEYS) {
    const v = input.secrets[key]
    if (v === undefined) continue
    changes[key] = v === '' ? null : await encrypt(v)
  }
  secretsFile.update((all) => {
    const cur = { ...(all[id] ?? {}) }
    for (const [key, enc] of Object.entries(changes) as [SecretKey, string | null][]) {
      if (enc === null) delete cur[key]
      else cur[key] = enc
    }
    return { ...all, [id]: cur }
  })
  const mem = { ...(plain.get(id) ?? {}) }
  for (const key of SECRET_KEYS) {
    const v = input.secrets[key]
    if (v === undefined) continue
    if (v === '') delete mem[key]
    else mem[key] = v
  }
  plain.set(id, mem)
  return getAccount(id)
}

export function removeAccount(id: string): void {
  accountsFile.update((file) => ({ ...file, accounts: file.accounts.filter((a) => a.id !== id) }))
  secretsFile.update((all) => {
    const { [id]: _removed, ...rest } = all
    return rest
  })
  plain.delete(id)
}

/** Résout les secrets d'une saisie (nouveaux secrets ou secrets déjà enregistrés) — utilisé pour tester une connexion */
export function resolveSecrets(rawInput: AccountInput): AccountSecrets {
  const input = enforceServers(rawInput)
  const saved = input.account.id ? getSecrets(input.account.id) : {}
  return {
    password: input.secrets.password || saved.password,
    davPassword: input.secrets.davPassword || saved.davPassword,
    apiToken: input.secrets.apiToken || saved.apiToken
  }
}
