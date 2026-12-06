import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AddressBook, Contact, ContactInput } from '@shared/types'
import { confirmDialog, openDialog } from '@/ui'
import { invoke } from '@/core/ipc'
import { useApp, useAccounts, toast } from '@/core/store'
import { useAsync, useHotkey, useIpcEvent } from '@/core/hooks'
import { common } from '@/core/i18n'
import { t } from './i18n'
import type { ContactActions } from './ContactList'
import { BookPicker } from './BookPicker'
import { displayName, emptyInput, matchesQuery } from './utils'

export interface EditorState {
  key: number
  isNew: boolean
  initial: ContactInput
  bookId: string
}

export interface Contacts {
  accounts: ReturnType<typeof useAccounts>
  nav: ReturnType<typeof useApp.getState>['nav']
  navigate: ReturnType<typeof useApp.getState>['navigate']
  books: AddressBook[]
  all: Contact[]
  booksQ: { loading: boolean; error?: Error; data?: AddressBook[] }
  contactsQ: { loading: boolean; data?: Contact[] }
  bookFilter: string
  setBookFilter: (id: string) => void
  query: string
  setQuery: (q: string) => void
  selectedId?: string
  selected?: Contact
  editor: EditorState | null
  setEditor: (e: EditorState | null) => void
  saving: boolean
  refreshing: boolean
  busy: boolean
  counts: Map<string, number>
  visible: Contact[]
  bookOf: (id: string) => AddressBook | undefined
  accountName: (id: string) => string
  canRemoveFrom: (b: AddressBook | undefined) => boolean
  openNew: (prefill?: Partial<ContactInput>) => void
  select: (id: string) => void
  actions: ContactActions
  save: (bookId: string, input: ContactInput) => Promise<void>
  refresh: () => Promise<void>
  /** Le module Contacts est celui affiché */
  active: boolean
}

export function useContacts(): Contacts {
  const accounts = useAccounts()
  const nav = useApp((s) => s.nav)
  const navigate = useApp((s) => s.navigate)

  const booksQ = useAsync(() => invoke('contacts:listBooks'), [])
  const contactsQ = useAsync(() => invoke('contacts:list'), [])
  const books: AddressBook[] = booksQ.data ?? []
  const all: Contact[] = contactsQ.data ?? []

  const [bookFilter, setBookFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string>()
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const editorKey = useRef(0)

  const reloadAll = useCallback(async () => {
    await Promise.all([booksQ.reload(), contactsQ.reload()])
  }, [booksQ.reload, contactsQ.reload]) // eslint-disable-line react-hooks/exhaustive-deps
  useIpcEvent('contacts:changed', () => void reloadAll())

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of all) m.set(c.addressBookId, (m.get(c.addressBookId) ?? 0) + 1)
    return m
  }, [all])

  const visible = useMemo(
    () => all.filter((c) => (bookFilter === 'all' || c.addressBookId === bookFilter) && matchesQuery(c, query)),
    [all, bookFilter, query]
  )
  const selected = all.find((c) => c.id === selectedId)
  const bookOf = (id: string): AddressBook | undefined => books.find((b) => b.id === id)
  const accountName = (id: string): string => accounts.find((a) => a.id === id)?.name ?? t.account

  /** On peut ajouter un contact à ce carnet / en retirer un */
  const canAddTo = (b: AddressBook | undefined): boolean => !!b && !b.readOnly && b.canAdd !== false
  const canRemoveFrom = (b: AddressBook | undefined): boolean => !b?.readOnly && b?.canRemove !== false

  const defaultBookId = (): string => {
    const cur = bookFilter !== 'all' ? bookOf(bookFilter) : undefined
    if (cur && canAddTo(cur)) return cur.id
    return books.find(canAddTo)?.id ?? ''
  }

  const openNew = useCallback(
    (prefill?: Partial<ContactInput>) => {
      if (!books.some(canAddTo)) return toast.error(new Error(t.noWritableBook))
      setEditor({ key: ++editorKey.current, isNew: true, initial: { ...emptyInput(), ...prefill }, bookId: defaultBookId() })
    },
    [books, bookFilter] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const openEdit = useCallback(
    (c: Contact) => {
      if (bookOf(c.addressBookId)?.readOnly) return toast.error(new Error(t.readOnlyBook))
      setSelectedId(c.id)
      setEditor({ key: ++editorKey.current, isNew: false, initial: { ...c }, bookId: c.addressBookId })
    },
    [books] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const select = (id: string): void => {
    setSelectedId(id)
    setEditor(null)
  }

  const remove = useCallback(
    async (c: Contact) => {
      if (!canRemoveFrom(bookOf(c.addressBookId))) return toast.error(new Error(t.readOnlyBook))
      const ok = await confirmDialog({
        title: t.deleteQuestion,
        message: t.deleteMessage(displayName(c)),
        confirmLabel: common.delete,
        danger: true
      })
      if (!ok) return
      try {
        await invoke('contacts:remove', { id: c.id, etag: c.etag, addressBookId: c.addressBookId })
        const idx = visible.findIndex((x) => x.id === c.id)
        const next = visible[idx + 1] ?? visible[idx - 1]
        setSelectedId((cur) => (cur === c.id ? next?.id : cur))
        setEditor(null)
        await reloadAll()
        toast.success(t.deleted)
      } catch (e) {
        toast.error(e)
      }
    },
    [books, visible, reloadAll] // eslint-disable-line react-hooks/exhaustive-deps
  )

  /** Carnets proposables pour déplacer / copier `c` : même compte, modifiables, autres que le sien */
  const targetsFor = useCallback(
    (c: Contact): AddressBook[] =>
      books.filter((b) => b.accountId === c.accountId && b.id !== c.addressBookId && canAddTo(b)),
    [books]
  )

  // Un seul choix de carnet / transfert à la fois (raccourci V répété, double-clic) ; les raccourcis sont coupés pendant ce temps
  const transferring = useRef(false)
  const [busy, setBusy] = useState(false)
  /** Le contact peut quitter son carnet (droit de suppression) */
  const canLeave = (c: Contact): boolean => canRemoveFrom(bookOf(c.addressBookId))
  const transfer = useCallback(
    async (c: Contact, mode: 'move' | 'copy') => {
      if (transferring.current) return
      if (mode === 'move' && !canLeave(c)) return toast.error(new Error(t.cannotLeaveBook))
      const targets = targetsFor(c)
      if (!targets.length) return toast.error(new Error(t.noTargetBook))
      const name = displayName(c)
      transferring.current = true
      setBusy(true)
      try {
        const dest = await openDialog<AddressBook | null>((done) =>
          createElement(BookPicker, { title: mode === 'move' ? t.moveContact(name) : t.copyContact(name), books: targets, done })
        )
        if (!dest) return
        const result = await invoke(mode === 'move' ? 'contacts:move' : 'contacts:copy', c.id, dest.id)
        if (mode === 'move') {
          // Suit le contact s'il reste visible avec le filtre courant, sinon passe au voisin
          const stillVisible = bookFilter === 'all' || bookFilter === dest.id
          const idx = visible.findIndex((x) => x.id === c.id)
          const next = stillVisible ? result : (visible[idx + 1] ?? visible[idx - 1])
          setSelectedId((cur) => (cur === c.id ? next?.id : cur))
          setEditor(null)
        }
        await reloadAll()
        toast.success(mode === 'move' ? t.movedTo(dest.name) : t.copiedTo(dest.name))
      } catch (e) {
        toast.error(e)
      } finally {
        transferring.current = false
        setBusy(false)
      }
    },
    [books, bookFilter, visible, reloadAll, targetsFor] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const composeTo = useCallback((email: string) => navigate('mail', { action: 'compose', to: email }), [navigate])

  const actions: ContactActions = useMemo(
    () => ({
      compose: (c) => (c.emails[0] ? composeTo(c.emails[0].value) : toast.error(new Error(t.noEmail))),
      composeTo,
      copyEmail: (c) => {
        const e = c.emails[0]?.value
        if (!e) return toast.error(new Error(t.noEmail))
        navigator.clipboard.writeText(e).then(() => toast.success(t.emailCopied), toast.error)
      },
      edit: openEdit,
      remove: (c) => void remove(c),
      move: (c) => void transfer(c, 'move'),
      copy: (c) => void transfer(c, 'copy'),
      canCopy: (c) => targetsFor(c).length > 0,
      canMove: (c) => targetsFor(c).length > 0 && canLeave(c),
      openUrl: (url) => void invoke('app:openExternal', url).catch(toast.error)
    }),
    [composeTo, openEdit, remove, transfer, targetsFor] // eslint-disable-line react-hooks/exhaustive-deps
  )

  const save = async (bookId: string, input: ContactInput): Promise<void> => {
    setSaving(true)
    try {
      const saved = await invoke('contacts:save', bookId, input)
      await reloadAll()
      setSelectedId(saved.id)
      setEditor(null)
      toast.success(t.saved)
    } catch (e) {
      toast.error(e)
    } finally {
      setSaving(false)
    }
  }

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    try {
      const [b, c] = await Promise.all([invoke('contacts:listBooks'), invoke('contacts:list', true)])
      booksQ.setData(b)
      contactsQ.setData(c)
    } catch (e) {
      toast.error(e)
    } finally {
      setRefreshing(false)
    }
  }

  // Navigation entrante (nouveau contact, fiche d'un e-mail)
  const handledSeq = useRef(-1)
  useEffect(() => {
    if (nav.module !== 'contacts' || handledSeq.current === nav.seq) return
    const p = nav.params
    if (!p || (!p.action && !p.email)) {
      handledSeq.current = nav.seq
      return
    }
    if (booksQ.loading || contactsQ.loading || !booksQ.data || !contactsQ.data) return
    handledSeq.current = nav.seq
    if (p.email) {
      const email = String(p.email).toLowerCase()
      const found = all.find((c) => c.emails.some((e) => e.value.toLowerCase() === email))
      if (found) {
        setBookFilter('all')
        setQuery('')
        select(found.id)
      } else {
        const name = p.name ? String(p.name) : ''
        openNew({ fullName: name, emails: [{ type: 'work', value: String(p.email) }] })
      }
    } else if (p.action === 'new') openNew()
  }, [nav.seq, nav.module, booksQ.loading, contactsQ.loading]) // eslint-disable-line react-hooks/exhaustive-deps

  // Sélection par défaut
  useEffect(() => {
    if (!editor && !selected && visible.length && !selectedId) setSelectedId(visible[0].id)
  }, [visible, selected, selectedId, editor])

  const active = nav.module === 'contacts'
  const idle = active && !editor && !busy
  useHotkey('n', () => openNew(), { enabled: idle })
  useHotkey('e', () => selected && openEdit(selected), { enabled: idle })
  useHotkey('backspace', () => selected && void remove(selected), { enabled: idle })
  useHotkey('delete', () => selected && void remove(selected), { enabled: idle })
  useHotkey('v', () => selected && actions.canMove(selected) && actions.move(selected), { enabled: idle })

  return {
    accounts, nav, navigate, books, all, booksQ, contactsQ,
    bookFilter, setBookFilter, query, setQuery, selectedId, selected, editor, setEditor, saving, refreshing, busy,
    counts, visible, bookOf, accountName, canRemoveFrom, openNew, select, actions, save, refresh, active
  }
}
