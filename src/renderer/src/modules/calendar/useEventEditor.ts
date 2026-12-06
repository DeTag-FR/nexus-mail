import type { EventInput } from '@shared/types'
import { invoke } from '@/core/ipc'

/** Enregistre (création ou modification) un événement */
export function saveEvent(input: EventInput): Promise<unknown> {
  return invoke('calendar:saveEvent', input)
}

/** Suggestions d'adresses (contacts + adresses collectées) pour les participants */
export function autocompleteContacts(q: string): Promise<{ name?: string; address: string }[]> {
  return invoke('contacts:autocomplete', q)
}
