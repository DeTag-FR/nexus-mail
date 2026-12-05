import { useEffect } from 'react'
import { create } from 'zustand'
import { Ban, Copy, Eye, PenSquare, UserPen, UserPlus } from 'lucide-react'
import type { Contact, ContactInput, MailAddress } from '@shared/types'
import { invoke } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { toast, useApp } from '@/core/store'
import { confirmDialog, type MenuEntry } from '@/ui'
import { parseKey, useMail } from './store'
import { t } from './i18n'

/**
 * Contacts connus vus depuis le mail : index adresse → contact (chargé une fois, rafraîchi sur
 * `contacts:changed`), ajout en un clic d'un expéditeur et menu commun des adresses.
 */
interface ContactIndex {
  byEmail: Map<string, Contact>
  loaded: boolean
  loading: boolean
  load: () => Promise<void>
}

export const useContactIndex = create<ContactIndex>((set, get) => ({
  byEmail: new Map(),
  loaded: false,
  loading: false,
  load: async () => {
    if (get().loading) return
    set({ loading: true })
    try {
      const list = await invoke('contacts:list')
      const byEmail = new Map<string, Contact>()
      for (const c of list) for (const e of c.emails) byEmail.set(e.value.trim().toLowerCase(), c)
      set({ byEmail, loaded: true })
    } catch {
      set({ loaded: true })
    } finally {
      set({ loading: false })
    }
  }
}))

/** À appeler une fois par écran (liste, lecture) : charge l'index puis le tient à jour */
export function useContactIndexLoader(): void {
  const loaded = useContactIndex((s) => s.loaded)
  useEffect(() => {
    if (!loaded) void useContactIndex.getState().load()
  }, [loaded])
  useIpcEvent('contacts:changed', () => void useContactIndex.getState().load())
}

/** Contact correspondant à une adresse (undefined si inconnu ou index pas encore chargé) */
export function useKnownContact(address?: string): Contact | undefined {
  const key = address?.trim().toLowerCase()
  return useContactIndex((s) => (key ? s.byEmail.get(key) : undefined))
}

/** Lecture ponctuelle (hors rendu), pour construire un menu */
export function knownContact(address?: string): Contact | undefined {
  return address ? useContactIndex.getState().byEmail.get(address.trim().toLowerCase()) : undefined
}

/** Découpe « Prénom Nom » ; un nom vide devient la partie locale de l'adresse */
function nameParts(a: MailAddress): { fullName: string; firstName?: string; lastName?: string } {
  const raw = (a.name ?? '').replace(/^["']|["']$/g, '').trim()
  if (!raw || raw.includes('@')) return { fullName: a.address.split('@')[0] }
  // « Nom, Prénom » (format courant des annuaires)
  const comma = raw.match(/^([^,]+),\s*(.+)$/)
  if (comma) return { fullName: `${comma[2]} ${comma[1]}`, firstName: comma[2], lastName: comma[1] }
  const parts = raw.split(/\s+/)
  return parts.length > 1 ? { fullName: raw, firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] } : { fullName: raw, firstName: raw }
}

/** Ajoute l'adresse aux contacts sans ouvrir de formulaire (carnet du compte courant de préférence) */
export async function quickAddContact(a: MailAddress): Promise<void> {
  const books = (await invoke('contacts:listBooks')).filter((b) => !b.readOnly)
  if (!books.length) {
    toast.error(t.noAddressBook)
    return
  }
  const accountId = useMail.getState().accountId
  const book = books.find((b) => b.accountId === accountId) ?? books[0]
  const input: ContactInput = {
    ...nameParts(a),
    addressBookId: book.id,
    emails: [{ type: 'work', value: a.address }],
    phones: [],
    addresses: [],
    urls: [],
    categories: []
  }
  try {
    const saved = await invoke('contacts:save', book.id, input)
    await useContactIndex.getState().load()
    toast.success(t.contactAdded(saved.fullName), {
      label: t.complete,
      run: () => useApp.getState().navigate('contacts', { email: a.address })
    })
  } catch (e) {
    toast.error(e)
  }
}

/** Le compte courant peut gérer ses listes d'expéditeurs via l'API Infomaniak */
export function canBlockSenders(senderOf?: string[]): boolean {
  const accountId = senderOf?.length ? parseKey(senderOf[0]).accountId : useMail.getState().accountId
  const account = useApp.getState().accounts.find((a) => a.id === accountId)
  return !!account && account.provider === 'infomaniak' && !!account.hasSecrets?.apiToken && !!account.infomaniak?.mailboxName && !!account.infomaniak.mailHostingId
}

/**
 * Bloque l'expéditeur chez Infomaniak (liste « Expéditeurs bloqués » : ses prochains messages vont en spam)
 * et, si `uids` est fourni, déplace ces messages dans Indésirables.
 */
export async function blockSender(a: MailAddress, uids?: string[]): Promise<void> {
  const accountId = uids?.length ? parseKey(uids[0]).accountId : useMail.getState().accountId
  if (!accountId) return
  const ok = await confirmDialog({
    title: t.blockTitle(a.address),
    message: t.blockMessage(!!uids?.length),
    confirmLabel: t.block,
    danger: true
  })
  if (!ok) return
  try {
    await invoke('infomaniak:blockSender', accountId, a.address)
    if (uids?.length) await useMail.getState().moveToSpecial(uids, 'junk')
    toast.success(t.senderBlocked(a.address))
  } catch (e) {
    toast.error(e)
  }
}

/** Entrées du menu d'une adresse (expéditeur ou destinataire) ; `senderOf` = messages dont c'est l'expéditeur */
export function addressMenu(a: MailAddress, known: Contact | undefined, label: string, senderOf?: string[]): MenuEntry[] {
  const open = () => useApp.getState().navigate('contacts', { email: a.address, ...(a.name ? { name: a.name } : {}) })
  return [
    { heading: known ? known.fullName : label },
    ...(known
      ? [{ label: t.viewContactCard, icon: Eye, onClick: open }]
      : [
          { label: t.addToContactsShort, icon: UserPlus, onClick: () => void quickAddContact(a) },
          { label: t.addAndComplete, icon: UserPen, onClick: open }
        ]),
    { separator: true as const },
    { label: t.writeTo(label), icon: PenSquare, onClick: () => useMail.getState().openComposer({ to: [a] }) },
    { label: t.copyAddress, icon: Copy, onClick: () => void navigator.clipboard.writeText(a.address) },
    ...(senderOf && canBlockSenders(senderOf)
      ? [{ separator: true as const }, { label: t.blockSender, icon: Ban, danger: true, onClick: () => void blockSender(a, senderOf) }]
      : [])
  ]
}
