import { useEffect, useMemo, useRef, type KeyboardEvent, type RefObject } from 'react'
import { Copy, CopyPlus, FolderInput, Pencil, Plus, RefreshCw, Search, Send, Trash2, X } from 'lucide-react'
import type { Contact } from '@shared/types'
import { Avatar, IconButton, useContextMenu } from '@/ui'
import { intlLocale } from '@/core/i18n'
import { t } from './i18n'
import { common } from '@/core/i18n'
import { displayName, letterOf, sortKey } from './utils'

export interface ContactActions {
  compose: (c: Contact) => void
  composeTo: (email: string) => void
  copyEmail: (c: Contact) => void
  edit: (c: Contact) => void
  remove: (c: Contact) => void
  /** Déplacer / copier vers un autre carnet du même compte (choix du carnet dans une fenêtre) */
  move: (c: Contact) => void
  copy: (c: Contact) => void
  /** Un autre carnet modifiable du même compte existe (copie possible) */
  canCopy: (c: Contact) => boolean
  /** Copie possible et carnet d'origine modifiable */
  canMove: (c: Contact) => boolean
  /** Ouvre une adresse web dans le navigateur */
  openUrl: (url: string) => void
}

interface Props {
  title: string
  contacts: Contact[]
  selectedId?: string
  query: string
  onQuery: (q: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  onSelect: (id: string) => void
  onNew: () => void
  onRefresh: () => void
  refreshing: boolean
  loading: boolean
  actions: ContactActions
}

type Row = { kind: 'letter'; letter: string } | { kind: 'contact'; contact: Contact }

export function ContactList({ title, contacts, selectedId, query, onQuery, searchRef, onSelect, onNew, onRefresh, refreshing, loading, actions }: Props) {
  const menu = useContextMenu()
  const listRef = useRef<HTMLDivElement>(null)

  const sorted = useMemo(() => [...contacts].sort((a, b) => sortKey(a).localeCompare(sortKey(b), intlLocale())), [contacts])
  // « # » en dernier
  const rows = useMemo(() => {
    const letters = sorted.filter((c) => letterOf(c) !== '#')
    const others = sorted.filter((c) => letterOf(c) === '#')
    const out: Row[] = []
    let last = ''
    for (const c of [...letters, ...others]) {
      const l = letterOf(c)
      if (l !== last) {
        out.push({ kind: 'letter', letter: l })
        last = l
      }
      out.push({ kind: 'contact', contact: c })
    }
    return out
  }, [sorted])
  const ordered = useMemo(() => rows.flatMap((r) => (r.kind === 'contact' ? [r.contact] : [])), [rows])

  useEffect(() => {
    if (!selectedId) return
    listRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  const move = (delta: number): void => {
    if (!ordered.length) return
    const i = ordered.findIndex((c) => c.id === selectedId)
    const next = i < 0 ? (delta > 0 ? 0 : ordered.length - 1) : Math.max(0, Math.min(ordered.length - 1, i + delta))
    onSelect(ordered[next].id)
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      move(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      move(-1)
    }
  }

  const menuItems = (c: Contact) => [
    { label: t.write, icon: Send, onClick: () => actions.compose(c) },
    { label: t.copyEmail, icon: Copy, onClick: () => actions.copyEmail(c) },
    { separator: true as const },
    { label: common.edit, icon: Pencil, onClick: () => actions.edit(c) },
    ...(actions.canMove(c) ? [{ label: t.moveTo, icon: FolderInput, shortcut: 'V', onClick: () => actions.move(c) }] : []),
    ...(actions.canCopy(c) ? [{ label: t.copyTo, icon: CopyPlus, onClick: () => actions.copy(c) }] : []),
    { label: common.delete, icon: Trash2, danger: true, onClick: () => actions.remove(c) }
  ]

  return (
    <section className="ct-list">
      <div className="pane-header drag">
        <h1 className="grow ct-ellipsis">{title}</h1>
        <IconButton className={`no-drag ${refreshing ? 'ct-spin' : ''}`} icon={RefreshCw} label={t.refresh} onClick={onRefresh} disabled={refreshing} />
        <IconButton className="no-drag" icon={Plus} label={t.newContactN} onClick={onNew} />
      </div>
      <div className="ct-search no-drag">
        <Search size={14} />
        <input
          ref={searchRef}
          className="input-bare"
          placeholder={t.search}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              onQuery('')
              e.currentTarget.blur()
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') onKeyDown(e)
          }}
        />
        {query && (
          <button className="ct-clear" aria-label={t.clear} onClick={() => onQuery('')}>
            <X size={13} />
          </button>
        )}
      </div>
      <div className="pane-scroll ct-scroll" ref={listRef} tabIndex={0} onKeyDown={onKeyDown}>
        {rows.map((r) =>
          r.kind === 'letter' ? (
            <div key={'l' + r.letter} className="ct-letter">
              {r.letter}
            </div>
          ) : (
            <button
              key={r.contact.id}
              data-id={r.contact.id}
              className={`ct-row ${r.contact.id === selectedId ? 'active' : ''}`}
              onClick={() => onSelect(r.contact.id)}
              onContextMenu={(e) => {
                onSelect(r.contact.id)
                menu.open(menuItems(r.contact))(e)
              }}
            >
              <Avatar name={displayName(r.contact)} src={r.contact.photo} size={34} />
              <span className="ct-row-text">
                <span className="ct-row-name ct-ellipsis">{displayName(r.contact)}</span>
                <span className="ct-row-sub ct-ellipsis">{r.contact.organization || r.contact.emails[0]?.value || ''}</span>
              </span>
            </button>
          )
        )}
        {!rows.length && (
          <div className="ct-none muted">{loading ? common.loading : query ? t.noResult : t.noContact}</div>
        )}
      </div>
      <div className="ct-footer muted">{t.count(contacts.length)}</div>
      {menu.element}
    </section>
  )
}
