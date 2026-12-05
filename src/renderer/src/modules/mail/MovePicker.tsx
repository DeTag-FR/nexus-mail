import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { Folder, FolderInput, Search } from 'lucide-react'
import type { MailFolder } from '@shared/types'
import { Modal } from '@/ui'
import { toast } from '@/core/store'
import { parseKey, useMail } from './store'
import { t } from './i18n'

/**
 * Fenêtre « Déplacer vers… » : recherche, navigation clavier (↑ ↓ Entrée), arborescence indentée.
 * Remplace la longue liste de dossiers du menu contextuel. Ouverte par `openMovePicker(keys)` (clés composites, cf. `mkey` dans store.ts) ; un déplacement ne peut viser que les dossiers du compte des messages.
 */
interface PickerState {
  uids?: string[]
  open: (keys: string[]) => void
  close: () => void
}

export const useMovePicker = create<PickerState>((set) => ({
  uids: undefined,
  open: (keys) => {
    if (!keys.length) return
    if (new Set(keys.map((k) => parseKey(k).accountId)).size > 1) {
      toast.error(new Error(t.moveAcrossAccountsImpossible))
      return
    }
    set({ uids: keys })
  },
  close: () => set({ uids: undefined })
}))

export const openMovePicker = (keys: string[]): void => useMovePicker.getState().open(keys)

interface Entry {
  folder: MailFolder
  depth: number
  trail: string
}

function flatten(list: MailFolder[], depth = 0, parents: string[] = [], out: Entry[] = []): Entry[] {
  for (const f of list) {
    out.push({ folder: f, depth, trail: parents.join(' › ') })
    flatten(f.children, depth + 1, [...parents, f.name], out)
  }
  return out
}

const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

export function MovePicker() {
  const { uids, close } = useMovePicker()
  const { folders } = useMail()
  const accountId = uids?.length ? parseKey(uids[0]).accountId : undefined
  const sourceFolders = useMemo(() => new Set((uids ?? []).map((k) => parseKey(k).folder)), [uids])
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setQ('')
    setActive(0)
  }, [uids])

  const entries = useMemo(() => {
    const all = flatten(folders[accountId ?? ''] ?? []).filter((e) => !e.folder.noselect && !(sourceFolders.size === 1 && sourceFolders.has(e.folder.path)))
    const n = normalize(q.trim())
    if (!n) return all
    // Recherche : le dossier lui-même ou son chemin ; l'arborescence est aplatie
    return all
      .filter((e) => normalize(`${e.trail} ${e.folder.name}`).includes(n))
      .sort((a, b) => Number(!normalize(b.folder.name).startsWith(n)) - Number(!normalize(a.folder.name).startsWith(n)))
  }, [folders, accountId, sourceFolders, q])

  useEffect(() => setActive(0), [q])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  if (!uids) return null

  const choose = (e?: Entry): void => {
    if (!e) return
    close()
    void useMail.getState().moveTo(uids, e.folder.path)
  }
  const searching = q.trim().length > 0

  return (
    <Modal title={uids.length > 1 ? t.moveManyTitle(uids.length) : t.moveTo} onClose={close} width={440}>
      <div className="col" style={{ gap: 10 }}>
        <div className="move-search">
          <Search size={14} className="faint" />
          <input
            className="input-bare grow"
            autoFocus
            placeholder={t.searchFolder}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') (e.preventDefault(), setActive((i) => Math.min(i + 1, entries.length - 1)))
              else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((i) => Math.max(i - 1, 0)))
              else if (e.key === 'Enter') (e.preventDefault(), choose(entries[active]))
            }}
          />
        </div>
        <div className="move-list" ref={listRef} role="listbox" aria-label={t.folders}>
          {entries.length === 0 && <div className="faint" style={{ padding: 12 }}>{t.noFolderMatch}</div>}
          {entries.map((e, i) => (
            <button
              key={e.folder.path}
              data-idx={i}
              role="option"
              aria-selected={i === active}
              className={`move-item ${i === active ? 'active' : ''}`}
              style={{ paddingLeft: 10 + (searching ? 0 : e.depth * 16) }}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(e)}
            >
              {e.folder.specialUse ? <FolderInput size={14} /> : <Folder size={14} />}
              <span className="grow truncate">{e.folder.name}</span>
              {searching && e.trail && <span className="faint truncate" style={{ fontSize: 11.5, maxWidth: '45%' }}>{e.trail}</span>}
            </button>
          ))}
        </div>
        <div className="faint" style={{ fontSize: 11.5 }}>
          <span className="kbd">↑</span> <span className="kbd">↓</span> {t.pickTo} <span className="kbd">{t.enterKey}</span> {t.pickMove}
        </div>
      </div>
    </Modal>
  )
}
