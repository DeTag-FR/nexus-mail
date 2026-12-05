import type { Account, IkSignatures } from '@shared/types'
import { invoke } from '@/core/ipc'

export function canUseInfomaniak(account?: { provider: string; hasSecrets?: { apiToken: boolean }; infomaniak?: { mailboxName?: string } }): boolean {
  return !!account && account.provider === 'infomaniak' && !!account.hasSecrets?.apiToken && !!account.infomaniak?.mailboxName
}

/** Signatures (= identités d'envoi) par compte, gardées quelques minutes pour ne pas les relire à chaque message */
const SIG_TTL = 5 * 60_000
const sigCache = new Map<string, { at: number; data: Promise<IkSignatures> }>()
export function loadSignatures(accountId: string): Promise<IkSignatures> {
  const hit = sigCache.get(accountId)
  if (hit && Date.now() - hit.at < SIG_TTL) return hit.data
  const data = invoke('infomaniak:signatures', accountId)
  sigCache.set(accountId, { at: Date.now(), data })
  data.catch(() => sigCache.delete(accountId))
  return data
}

/** Toutes nos adresses d'envoi : adresse principale de chaque compte et alias (expéditeurs des signatures) */
export async function myAddresses(accounts: Account[]): Promise<string[]> {
  const out = new Set<string>()
  for (const a of accounts) if (a.mail?.email) out.add(a.mail.email.toLowerCase())
  // Hors ligne ou API lente : ne pas bloquer « Répondre » plus d'un instant (repli sur les adresses principales)
  const timeout = (): Promise<never> => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500))
  const results = await Promise.allSettled(accounts.filter(canUseInfomaniak).map((a) => Promise.race([loadSignatures(a.id), timeout()])))
  for (const r of results) {
    if (r.status !== 'fulfilled') continue
    for (const s of r.value.signatures) if (s.sender) out.add(s.sender.toLowerCase())
  }
  return [...out]
}
