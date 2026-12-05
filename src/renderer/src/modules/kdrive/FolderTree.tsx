import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, HardDrive } from 'lucide-react'
import type { KdriveDrive, KdriveFile } from '@shared/types'
import { Spinner } from '@/ui'
import { common, intlLocale } from '@/core/i18n'
import { t } from './i18n'
import { treeKey, useTree } from './treeStore'
import { KD_MIME, dragState, displayName, iconFor, rootRank, type Crumb } from './utils'

/** Dossiers dépliés, mémorisés par drive (comme les sous-dossiers de FolderPane côté mail) */
const TREE_KEY = 'kdrive.tree'

function readOpen(): Record<string, number[]> {
  try {
    const v = JSON.parse(localStorage.getItem(TREE_KEY) ?? '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, number[]>) : {}
  } catch {
    return {}
  }
}

function writeOpen(driveId: number, ids: Set<number>): void {
  const all = readOpen()
  all[driveId] = [...ids]
  localStorage.setItem(TREE_KEY, JSON.stringify(all))
}

/** Ligne affichée : dossier, bouton « suite » ou erreur de chargement */
interface Row {
  key: string
  kind: 'node' | 'more' | 'error'
  /** Dossier concerné (pour `more`/`error` : le dossier parent) */
  id: number
  level: number
  /** Chemin complet (racine du drive comprise), noms déjà traduits */
  ancestry: Crumb[]
  file?: KdriveFile
  name: string
  expandable: boolean
  open: boolean
  busy: boolean
  /** Déplié mais pas encore chargé */
  needsLoad?: boolean
  pos: number
  size: number
  kids: Row[]
  parent?: Row
  errorText?: string
}

export function FolderTree({
  drive,
  active,
  trail,
  onOpen,
  onDropMove
}: {
  drive: KdriveDrive
  /** Ce drive est-il celui affiché ? */
  active: boolean
  /** Fil d'Ariane courant (significatif si `active`) */
  trail: Crumb[]
  onOpen: (driveId: number, trail: Crumb[]) => void
  onDropMove: (driveId: number, destId: number) => void
}) {
  const entries = useTree((s) => s.entries)
  const load = useTree((s) => s.load)
  const [open, setOpen] = useState<Set<number>>(() => {
    const saved = readOpen()[drive.id]
    // Première fois (ou valeur illisible) : la racine du drive est dépliée
    return new Set(Array.isArray(saved) ? saved.filter((i) => Number.isInteger(i)) : [1])
  })
  // Dossiers dépliés par la navigation (non mémorisés : le choix de l'utilisateur n'est pas écrasé)
  const [forced, setForced] = useState<Set<number>>(new Set())
  const [focusKey, setFocusKey] = useState<string>()
  const [over, setOver] = useState<string>()
  const ref = useRef<HTMLDivElement>(null)

  const currentId = active ? trail[trail.length - 1]?.id : undefined
  const trailIds = active ? trail.map((c) => c.id).join(',') : ''

  // Navigation depuis la liste ou le fil d'Ariane : déplier les ancêtres
  useEffect(() => {
    if (!active) return
    const ids = trail.slice(0, -1).map((c) => c.id)
    // Seuls les ancêtres du dossier courant sont forcés (les choix de l'utilisateur vivent dans `open`)
    setForced(new Set(ids))
    setFocusKey(undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, trailIds])

  const root: Row = useMemo(() => {
    const build = (
      id: number,
      level: number,
      ancestry: Crumb[],
      file: KdriveFile | undefined,
      name: string,
      pos: number,
      size: number,
      parent?: Row
    ): Row => {
      const entry = entries[treeKey(drive.id, id)]
      const opened = open.has(id) || forced.has(id)
      const known = !!entry && !entry.loading && !entry.error
      const row: Row = {
        key: `n:${id}`, kind: 'node', id, level, ancestry, file, name,
        expandable: !(known && entry.items.length === 0 && !entry.hasMore),
        open: opened, busy: !!entry?.loading, pos, size, kids: [], parent
      }
      if (opened && !entry) row.needsLoad = true
      if (opened && entry) {
        let items = entry.items
        if (id === 1) items = [...items].sort((a, b) => rootRank(a) - rootRank(b) || displayName(a).localeCompare(displayName(b), intlLocale(), { numeric: true, sensitivity: 'base' }))
        const extraKind = entry.error ? 'error' : entry.hasMore ? 'more' : undefined
        const total = items.length + (extraKind ? 1 : 0)
        row.kids = items.map((f, i) => build(f.id, level + 1, [...ancestry, { id: f.id, name: displayName(f) }], f, displayName(f), i + 1, total, row))
        // La ligne « suite » / « erreur » reste affichée pendant le chargement (le focus ne se perd pas)
        if (extraKind)
          row.kids.push({
            key: `${extraKind}:${id}`, kind: extraKind, id, level: level + 1, ancestry, name: '', expandable: false, open: false, busy: entry.loading,
            pos: total, size: total, kids: [], parent: row, errorText: entry.error
          })
      }
      return row
    }
    return build(1, 1, [{ id: 1, name: drive.name }], undefined, drive.name, 1, 1)
  }, [entries, open, forced, drive.id, drive.name])

  // Lignes focalisables, dans l'ordre d'affichage
  const flat = useMemo(() => {
    const out: Row[] = []
    const walk = (r: Row): void => {
      out.push(r)
      if (r.open) r.kids.forEach(walk)
    }
    walk(root)
    return out
  }, [root])

  // Chargement paresseux : seulement les dossiers dépliés ET visibles ; un dossier introuvable est retiré des dépliés
  useEffect(() => {
    for (const r of flat) {
      if (r.kind !== 'node') continue
      if (r.needsLoad) void load(drive.id, r.id)
      else if (r.open && r.id !== 1 && entries[treeKey(drive.id, r.id)]?.gone) setNodeOpen(r.id, false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat])

  // Après « Afficher la suite » / « Réessayer » : le focus passe au premier élément ajouté
  const pendingFocus = useRef<{ parentId: number; before: number } | null>(null)
  useEffect(() => {
    const p = pendingFocus.current
    if (!p) return
    const parent = flat.find((r) => r.kind === 'node' && r.id === p.parentId)
    if (!parent || parent.busy) return
    pendingFocus.current = null
    const active = document.activeElement
    if (active && active !== document.body && !ref.current?.contains(active)) return
    const nodes = parent.kids.filter((k) => k.kind === 'node')
    const target = nodes[p.before] ?? parent.kids.find((k) => k.kind !== 'node') ?? parent
    focusRow(target.key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat])

  const selectedKey = currentId !== undefined ? `n:${currentId}` : undefined
  const tabbable =
    (focusKey && flat.some((r) => r.key === focusKey) && focusKey) ||
    (selectedKey && flat.some((r) => r.key === selectedKey) && selectedKey) ||
    flat[0].key

  const focusRow = (key: string): void => {
    setFocusKey(key)
    ref.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
  }

  const setNodeOpen = (id: number, value: boolean): void => {
    setOpen((cur) => {
      const n = new Set(cur)
      if (value) n.add(id)
      else n.delete(id)
      writeOpen(drive.id, n)
      return n
    })
    if (!value)
      setForced((cur) => {
        if (!cur.has(id)) return cur
        const n = new Set(cur)
        n.delete(id)
        return n
      })
  }

  const activate = (r: Row): void => {
    if (r.kind === 'node') onOpen(drive.id, r.ancestry)
    else {
      if (r.busy) return
      pendingFocus.current = { parentId: r.id, before: r.parent?.kids.filter((k) => k.kind === 'node').length ?? 0 }
      void load(drive.id, r.id, r.kind === 'more' ? 'more' : 'refresh')
    }
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-key]')
    const idx = flat.findIndex((r) => r.key === el?.dataset.key)
    if (idx < 0) return
    const r = flat[idx]
    const go = (to: number): void => {
      e.preventDefault()
      const target = flat[Math.max(0, Math.min(flat.length - 1, to))]
      if (target) focusRow(target.key)
    }
    switch (e.key) {
      case 'ArrowDown': return go(idx + 1)
      case 'ArrowUp': return go(idx - 1)
      case 'Home': return go(0)
      case 'End': return go(flat.length - 1)
      case 'ArrowRight':
        e.preventDefault()
        if (r.kind !== 'node' || !r.expandable) return
        if (!r.open) setNodeOpen(r.id, true)
        else if (r.kids[0]) focusRow(r.kids[0].key)
        return
      case 'ArrowLeft':
        e.preventDefault()
        if (r.kind === 'node' && r.open && r.expandable) setNodeOpen(r.id, false)
        else if (r.parent) focusRow(r.parent.key)
        return
      case 'Enter':
      case ' ':
        e.preventDefault()
        return activate(r)
    }
    // Saisie d'une lettre : saute au prochain dossier dont le nom commence par elle
    if (e.key.length === 1 && /\S/.test(e.key)) {
      const ch = e.key.toLocaleLowerCase(intlLocale())
      for (let k = 1; k <= flat.length; k++) {
        const c = flat[(idx + k) % flat.length]
        if (c.kind === 'node' && c.name.toLocaleLowerCase(intlLocale()).startsWith(ch)) {
          e.preventDefault()
          return focusRow(c.key)
        }
      }
    }
  }

  // ───────── Glisser-déposer interne ─────────

  const canDrop = (r: Row): boolean => {
    const d = dragState.current
    if (!d || d.driveId !== drive.id || r.kind !== 'node') return false
    const moved = new Set(d.files.map((f) => f.id))
    if (r.ancestry.some((c) => moved.has(c.id))) return false
    // Refusé si tout vient déjà de ce dossier (le dossier d'origine n'est pas celui du fil pendant une recherche)
    return !d.files.every((f) => (f.parentId ?? d.fromFolder) === r.id)
  }

  const renderRow = (r: Row): React.ReactNode => {
    const pad = 8 + (r.level - 1) * 14
    // Le treeitem est l'élément focalisable ; la ligne visible et le groupe d'enfants en sont les fils (structure ARIA standard).
    // Les gestionnaires de focus testent `target === currentTarget` : les treeitems imbriqués remontent leurs événements.
    const item = {
      'data-key': r.key,
      role: 'treeitem',
      'aria-level': r.level,
      tabIndex: r.key === tabbable ? 0 : -1,
      onFocus: (e: React.FocusEvent) => {
        if (e.target === e.currentTarget) setFocusKey(r.key)
      }
    } as const
    if (r.kind !== 'node') {
      const label = r.kind === 'more' ? t.showMore : `${t.treeLoadFailed} ${common.retry}`
      return (
        <div key={r.key} {...item} aria-label={label} aria-busy={r.busy} aria-setsize={r.size} aria-posinset={r.pos} className="kd-tree-item">
          <div className="side-item kd-tree-row kd-tree-extra" style={{ paddingLeft: pad + 18 }} title={r.errorText} onClick={() => activate(r)}>
            {r.busy ? (
              <Spinner size={12} />
            ) : r.kind === 'more' ? (
              <span className="kd-ellipsis">{t.showMore}</span>
            ) : (
              <>
                <span className="kd-ellipsis">{t.treeLoadFailed}</span>
                <span className="kd-tree-retry">{common.retry}</span>
              </>
            )}
          </div>
        </div>
      )
    }
    const Icon = r.file ? iconFor(r.file) : HardDrive
    const selected = r.id === currentId
    const labelId = `kd-tree-${drive.id}-${r.id}-label`
    const Chevron = r.open ? ChevronDown : ChevronRight
    const hasGroup = r.open && r.kids.length > 0
    return (
      <div
        key={r.key}
        {...item}
        aria-labelledby={labelId}
        aria-selected={selected}
        aria-expanded={r.expandable ? r.open : undefined}
        aria-setsize={r.size}
        aria-posinset={r.pos}
        className="kd-tree-item"
      >
        <div
          className={`side-item kd-tree-row ${selected ? 'active' : ''} ${over === r.key ? 'drop-target' : ''}`}
          style={{ paddingLeft: pad }}
          onClick={() => {
            setFocusKey(r.key)
            activate(r)
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(KD_MIME) || !canDrop(r)) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            if (over !== r.key) setOver(r.key)
          }}
          onDragLeave={() => setOver((k) => (k === r.key ? undefined : k))}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes(KD_MIME) || !canDrop(r)) return
            e.preventDefault()
            setOver(undefined)
            onDropMove(drive.id, r.id)
          }}
        >
          {/* Pas un arrêt de tabulation : le clavier déplie avec ← / → */}
          <span
            className="kd-tree-chev"
            aria-hidden="true"
            title={r.expandable ? (r.open ? t.collapseFolder : t.expandFolder) : undefined}
            onClick={(e) => {
              e.stopPropagation()
              if (!r.expandable) return
              setFocusKey(r.key)
              setNodeOpen(r.id, !r.open)
            }}
          >
            {r.expandable && <Chevron size={13} />}
          </span>
          <Icon size={15} className={r.file ? undefined : 'kd-tree-drive'} />
          <span id={labelId} className="kd-ellipsis" title={r.name}>{r.name}</span>
          {r.busy && r.open && !r.kids.length && <Spinner size={12} />}
        </div>
        {hasGroup && <div role="group">{r.kids.map(renderRow)}</div>}
      </div>
    )
  }

  return (
    <div ref={ref} role="tree" aria-label={drive.name} className="kd-tree" onKeyDown={onKeyDown}>
      {renderRow(root)}
    </div>
  )
}
