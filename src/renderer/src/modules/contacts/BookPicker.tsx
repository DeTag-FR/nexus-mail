import { useId, useRef, type KeyboardEvent } from 'react'
import { BookUser } from 'lucide-react'
import type { AddressBook } from '@shared/types'
import { Modal } from '@/ui'
import { t } from './i18n'

/**
 * Choix du carnet de destination de « Déplacer vers… » / « Copier vers… » (ouvert par `openDialog`).
 * `books` ne contient que les carnets proposables : même compte, accessibles en écriture, autre que celui du contact.
 */
export function BookPicker({ title, books, done }: { title: string; books: AddressBook[]; done: (book: AddressBook | null) => void }) {
  const listRef = useRef<HTMLDivElement>(null)
  const labelId = useId()

  // ↑ ↓ passent d'un carnet à l'autre (Entrée / Espace : bouton natif)
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('.ct-pick-item') ?? [])
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? Math.min(i + 1, items.length - 1) : Math.max(i - 1, 0)
    items[next]?.focus()
  }

  return (
    <Modal title={title} onClose={() => done(null)} width={420}>
      <div className="ct-pick-label muted" id={labelId}>
        {t.pickBook}
      </div>
      <div className="ct-pick-list" ref={listRef} role="group" aria-labelledby={labelId} onKeyDown={onKeyDown}>
        {books.map((b) => (
          <button key={b.id} className="ct-pick-item" onClick={() => done(b)}>
            <BookUser size={15} />
            <span className="ct-ellipsis">{b.name}</span>
          </button>
        ))}
      </div>
    </Modal>
  )
}
