
import { getSecrets, listAccounts } from '../../store/accounts'
import { t } from './i18n'

/**
 * Jeton API d'un compte Infomaniak, pour les services liés à l'utilisateur et non à une boîte
 * (assistant IA, liens courts, SwissTransfer, kChat). Le compte préféré d'abord, sinon le premier qui a un jeton.
 */
export function infomaniakToken(preferredAccountId?: string): string {
  const accounts = listAccounts().filter((a) => a.provider === 'infomaniak')
  const preferred = accounts.find((a) => a.id === preferredAccountId)
  for (const a of preferred ? [preferred, ...accounts] : accounts) {
    const token = getSecrets(a.id).apiToken
    if (token) return token
  }
  throw new Error(t.noAccountWithToken)
}
