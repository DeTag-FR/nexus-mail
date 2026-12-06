import type { MessageSummary } from './types'

/** Empreinte courte (FNV-1a 32 bits) : pas une protection, seulement une clé stable et bornée */
function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/**
 * Clé d'un verdict de spam : `compte|Message-ID|empreinte`, commune au processus principal (cache disque) et à
 * l'interface. L'empreinte (expéditeur, date, objet) est la même avant et après un déplacement, contrairement à
 * l'uid, et empêche qu'un Message-ID repris par un autre message lui prête le verdict d'un premier. Le Message-ID
 * (sans chevrons, en minuscules, haché s'il est très long) peut manquer.
 */
export function spamKey(m: Pick<MessageSummary, 'accountId' | 'messageId' | 'from' | 'date' | 'subject'>): string {
  const id = m.messageId?.trim().replace(/^<|>$/g, '').toLowerCase() ?? ''
  const fp = hash(`${m.from[0]?.address?.toLowerCase() ?? ''}|${m.date}|${m.subject}`)
  return `${m.accountId}|${id.length > 200 ? hash(id) : id}|${fp}`
}
