import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown, ArrowUp, ChevronRight, Download, ExternalLink, FolderInput, FolderPlus, HardDrive, Link2, Pencil, RefreshCw, Search, Trash2,
  Upload, X
} from 'lucide-react'
import type { KdriveDrive, KdriveFile, KdriveUploadFile } from '@shared/types'
import { Button, EmptyState, ErrorBox, IconButton, Resizer, Spinner, confirmDialog, openDialog, promptDialog, useContextMenu, type MenuEntry } from '@/ui'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'
import { useAsync, useIpcEvent } from '@/core/hooks'
import { formatListDate, formatSize } from '@/core/format'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { FolderTree } from './FolderTree'
import { MovePicker } from './MovePicker'
import { useTree } from './treeStore'
import { KD_MIME, dragState, displayName, iconFor, readAsBase64, sortFiles, type Crumb, type SortKey } from './utils'
import './kdrive.css'

interface UploadState {
  id: string
  sent: number
  total: number
  filename: string
  index: number
  count: number
}

const DRIVE_KEY = 'kdrive.drive'

export default function KdriveModule() {
  const drivesQ = useAsync(() => invoke('kdrive:drives'), [])
  const drives: KdriveDrive[] = drivesQ.data ?? []
  const [driveId, setDriveId] = useState<number | undefined>(() => Number(localStorage.getItem(DRIVE_KEY)) || undefined)
  const drive = drives.find((d) => d.id === driveId) ?? drives[0]

  // Fil d'Ariane et drive auquel il appartient (les ids de dossiers se répètent d'un drive à l'autre)
  const [trailState, setTrailState] = useState<{ driveId: number; crumbs: Crumb[] }>({ driveId: 0, crumbs: [] })
  const trail = trailState.crumbs
  const setTrail = (u: Crumb[] | ((tr: Crumb[]) => Crumb[])): void =>
    setTrailState((s) => ({ driveId: s.driveId, crumbs: typeof u === 'function' ? u(s.crumbs) : u }))
  const [items, setItems] = useState<KdriveFile[]>([])
  const [cursor, setCursor] = useState<string>()
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Error>()
  const [sortKey, setSortKey] = useState<SortKey>('name')
  const [asc, setAsc] = useState(true)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const anchor = useRef<number | undefined>(undefined)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeQuery, setActiveQuery] = useState('')
  const [upload, setUpload] = useState<UploadState | null>(null)
  const uploadId = useRef('')
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const seq = useRef(0)
  const menu = useContextMenu()

  // L'arbre est un cache global : on le repart de zéro à l'ouverture du module et au changement de comptes
  useEffect(() => useTree.getState().reset(), [])
  useIpcEvent('accounts:changed', () => useTree.getState().reset())

  // Pas de dossier courant tant que le fil n'appartient pas au drive affiché (changement de drive en cours)
  const folder = trailState.driveId === drive?.id ? trail[trail.length - 1] : undefined
  const searching = activeQuery !== ''

  // Drive actif : mémorisé, la racine est le premier maillon du fil d'Ariane
  useEffect(() => {
    if (!drive) return
    localStorage.setItem(DRIVE_KEY, String(drive.id))
    // Le fil posé par l'arbre pour ce drive est conservé ; sinon retour à la racine
    setTrailState((s) => (s.driveId === drive.id && s.crumbs.length ? s : { driveId: drive.id, crumbs: [{ id: 1, name: drive.name }] }))
    setActiveQuery('')
    setQuery('')
    setSearchOpen(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drive?.id])

  const load = useCallback(
    async (next?: string) => {
      if (!drive || !folder) return
      const id = ++seq.current
      setLoading(true)
      setError(undefined)
      try {
        const page = activeQuery
          ? await invoke('kdrive:search', drive.id, activeQuery, next)
          : await invoke('kdrive:list', drive.id, folder.id, next)
        if (id !== seq.current) return
        setItems((prev) => (next ? [...prev, ...page.items] : page.items))
        setCursor(page.cursor)
        setHasMore(page.hasMore)
      } catch (e) {
        if (id === seq.current) setError(e as Error)
      } finally {
        if (id === seq.current) setLoading(false)
      }
    },
    [drive, folder, activeQuery]
  )

  useEffect(() => {
    setItems([])
    setSelected(new Set())
    anchor.current = undefined
    void load()
  }, [load])

  const sorted = useMemo(() => sortFiles(items, sortKey, asc), [items, sortKey, asc])
  const selectedFiles = sorted.filter((f) => selected.has(f.id))

  // ───────── Navigation ─────────

  const enter = (f: KdriveFile): void => {
    setActiveQuery('')
    setQuery('')
    setSearchOpen(false)
    // Depuis une recherche, le fil d'Ariane repart de la racine (le chemin exact des parents n'est pas connu)
    setTrail((tr) => (searching ? [tr[0], { id: f.id, name: displayName(f) }] : [...tr, { id: f.id, name: displayName(f) }]))
  }

  // Ouverture d'un dossier depuis l'arbre (fil d'Ariane complet ; changement de drive si besoin)
  const openFromTree = (dId: number, tr: Crumb[]): void => {
    if (!drive) return
    if (dId !== drive.id) {
      setTrailState({ driveId: dId, crumbs: tr })
      setDriveId(dId)
      return
    }
    // Même dossier : rien à faire (évite de recharger la liste et de perdre la sélection)
    if (!activeQuery && tr.length === trail.length && tr.every((c, i) => c.id === trail[i].id)) return
    setActiveQuery('')
    setQuery('')
    setSearchOpen(false)
    setTrail(tr)
  }

  const openFile = (f: KdriveFile): void => {
    if (f.isDir) return enter(f)
    if (!drive) return
    toast.info(t.opening(f.name))
    invoke('kdrive:open', drive.id, f.id, f.name).catch(toast.error)
  }

  const submitSearch = (): void => {
    const q = query.trim()
    if (q.length < 3) return toast.error(new Error(t.searchMin))
    setActiveQuery(q)
  }
  const closeSearch = (): void => {
    setActiveQuery('')
    setQuery('')
    setSearchOpen(false)
  }

  // ───────── Sélection ─────────

  const onRowClick = (e: React.MouseEvent, f: KdriveFile): void => {
    if (e.shiftKey && anchor.current !== undefined) {
      const a = sorted.findIndex((x) => x.id === anchor.current)
      const b = sorted.findIndex((x) => x.id === f.id)
      const [lo, hi] = a < b ? [a, b] : [b, a]
      setSelected(new Set(sorted.slice(lo, hi + 1).map((x) => x.id)))
    } else if (e.metaKey || e.ctrlKey) {
      setSelected((s) => {
        const n = new Set(s)
        if (n.has(f.id)) n.delete(f.id)
        else n.add(f.id)
        return n
      })
      anchor.current = f.id
    } else {
      setSelected(new Set([f.id]))
      anchor.current = f.id
    }
  }

  // ───────── Actions ─────────

  const refresh = (): void => {
    void load()
    if (drive && folder && !searching) useTree.getState().invalidate(drive.id, folder.id)
  }

  const newFolder = async (): Promise<void> => {
    if (!drive || !folder || searching) return
    const name = await promptDialog({ title: t.newFolder, label: t.folderName, confirmLabel: t.create })
    if (!name) return
    try {
      const created = await invoke('kdrive:mkdir', drive.id, folder.id, name)
      setItems((prev) => [...prev, created])
      useTree.getState().invalidate(drive.id, folder.id)
      setSelected(new Set([created.id]))
    } catch (e) {
      toast.error(e)
    }
  }

  const rename = async (f: KdriveFile): Promise<void> => {
    if (!drive) return
    const name = await promptDialog({ title: t.rename, label: t.newName, value: f.name, confirmLabel: t.rename })
    if (!name || name === f.name) return
    try {
      await invoke('kdrive:rename', drive.id, f.id, name)
      setItems((prev) => prev.map((x) => (x.id === f.id ? { ...x, name } : x)))
      if (f.isDir) {
        useTree.getState().rename(drive.id, f.id, name)
        setTrail((tr) => tr.map((c, i) => (i > 0 && c.id === f.id ? { ...c, name } : c)))
      }
    } catch (e) {
      toast.error(e)
    }
  }

  const move = async (files: KdriveFile[]): Promise<void> => {
    if (!drive || !files.length) return
    const dest = await openDialog<number | null>((done) => (
      <MovePicker driveId={drive.id} driveName={drive.name} moving={files} currentFolderId={searching ? -1 : (folder?.id ?? 1)} done={done} />
    ))
    if (dest === null) return
    await moveTo(files, dest)
  }

  /** Déplace `files` vers le dossier `destId` (sélecteur de destination ou glisser-déposer sur l'arbre) */
  const moveTo = async (files: KdriveFile[], destId: number): Promise<void> => {
    if (!drive || !files.length) return
    const ok = new Set<number>()
    for (const f of files) {
      try {
        await invoke('kdrive:move', drive.id, f.id, destId)
        ok.add(f.id)
      } catch (e) {
        toast.error(e)
        break
      }
    }
    if (ok.size) {
      setItems((prev) => prev.filter((x) => !ok.has(x.id)))
      setSelected(new Set())
      toast.success(ok.size === 1 ? t.movedOne : t.movedMany(ok.size))
      // Arbre : dossiers d'origine et de destination (seulement s'ils sont déjà chargés)
      const moved = files.filter((f) => ok.has(f.id))
      if (moved.some((f) => f.isDir)) {
        const tree = useTree.getState()
        tree.invalidate(drive.id, destId)
        for (const src of new Set(moved.map((f) => (searching ? f.parentId : folder?.id) ?? -1))) tree.invalidate(drive.id, src)
      }
    }
  }

  const trash = async (files: KdriveFile[]): Promise<void> => {
    if (!drive || !files.length) return
    const ok = await confirmDialog({
      title: files.length === 1 ? t.trashOne(files[0].name) : t.trashMany(files.length),
      message: t.trashMessage,
      confirmLabel: t.trashConfirm,
      danger: true
    })
    if (!ok) return
    const gone = new Set<number>()
    for (const f of files) {
      try {
        await invoke('kdrive:trash', drive.id, f.id)
        gone.add(f.id)
      } catch (e) {
        toast.error(e)
        break
      }
    }
    setItems((prev) => prev.filter((x) => !gone.has(x.id)))
    setSelected(new Set())
    const goneDirs = files.filter((f) => f.isDir && gone.has(f.id)).map((f) => f.id)
    if (goneDirs.length) useTree.getState().remove(drive.id, goneDirs)
    void drivesQ.reload()
  }

  const download = async (files: KdriveFile[]): Promise<void> => {
    if (!drive) return
    for (const f of files.filter((x) => !x.isDir)) {
      try {
        const path = await invoke('kdrive:download', drive.id, f.id, f.name)
        if (path) toast.success(t.downloaded(f.name))
        else break
      } catch (e) {
        toast.error(e)
        break
      }
    }
  }

  const copyLink = async (f: KdriveFile): Promise<void> => {
    if (!drive) return
    try {
      const url = await invoke('kdrive:shareLink', drive.id, f.id)
      await navigator.clipboard.writeText(url)
      toast.success(t.linkCopied)
    } catch (e) {
      toast.error(e)
    }
  }

  // ───────── Envoi ─────────

  useIpcEvent('kdrive:progress', (p) => {
    if (p.uploadId !== uploadId.current) return
    if (p.done) setUpload(null)
    else setUpload({ id: p.uploadId, sent: p.sent, total: p.total, filename: p.filename, index: p.index, count: p.count })
  })

  const runUpload = async (files: KdriveUploadFile[]): Promise<void> => {
    if (!drive || !folder || !files.length) return
    if (searching) return toast.error(new Error(t.openFolderFirst))
    if (uploadId.current && upload) return toast.error(new Error(t.uploadBusy))
    uploadId.current = `kd-${Date.now()}`
    setUpload({ id: uploadId.current, sent: 0, total: 0, filename: files[0].filename, index: 1, count: files.length })
    try {
      const created = await invoke('kdrive:upload', drive.id, folder.id, files, uploadId.current)
      toast.success(created.length === 1 ? t.uploadedOne(created[0].name) : t.uploadedMany(created.length))
      void load()
      void drivesQ.reload()
    } catch (e) {
      toast.error(e)
    } finally {
      setUpload(null)
    }
  }

  const pickAndUpload = async (): Promise<void> => {
    try {
      const picked = await invoke('kdrive:pickFiles')
      await runUpload(picked.map((p) => ({ filename: p.filename, path: p.path })))
    } catch (e) {
      toast.error(e)
    }
  }

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    const list = Array.from(e.dataTransfer.files).filter((f) => f.type !== '' || f.size > 0)
    if (!list.length) return
    try {
      const files = await Promise.all(list.map(async (f) => ({ filename: f.name, contentBase64: await readAsBase64(f) })))
      await runUpload(files)
    } catch (err) {
      toast.error(err)
    }
  }

  // ───────── Menu contextuel ─────────

  const menuFor = (f: KdriveFile): MenuEntry[] => {
    const group = selected.has(f.id) && selected.size > 1 ? selectedFiles : [f]
    const multi = group.length > 1
    const entries: MenuEntry[] = []
    if (!multi) entries.push({ label: f.isDir ? t.openFolder : t.open, icon: ExternalLink, onClick: () => openFile(f) })
    if (group.some((x) => !x.isDir)) entries.push({ label: t.download, icon: Download, onClick: () => void download(group) })
    entries.push({ separator: true })
    if (!multi) {
      entries.push({ label: t.rename, icon: Pencil, onClick: () => void rename(f) })
    }
    entries.push({ label: t.moveEllipsis, icon: FolderInput, onClick: () => void move(group) })
    if (!multi) entries.push({ label: t.copyShareLink, icon: Link2, onClick: () => void copyLink(f) })
    entries.push({ separator: true })
    entries.push({ label: t.trashConfirm, icon: Trash2, danger: true, onClick: () => void trash(group) })
    return entries
  }

  const onRowContext = (e: React.MouseEvent, f: KdriveFile): void => {
    if (!selected.has(f.id)) {
      setSelected(new Set([f.id]))
      anchor.current = f.id
    }
    menu.open(menuFor(f))(e)
  }

  const onRowKey = (e: React.KeyboardEvent<HTMLDivElement>, f: KdriveFile, index: number): void => {
    if (e.target !== e.currentTarget) return
    const go = (to: number): void => {
      const target = sorted[Math.max(0, Math.min(sorted.length - 1, to))]
      if (!target) return
      e.preventDefault()
      setSelected(new Set([target.id]))
      anchor.current = target.id
      ;(e.currentTarget.parentElement?.querySelector(`[data-row="${CSS.escape(String(target.id))}"]`) as HTMLElement | null)?.focus()
    }
    if (e.key === 'ArrowDown') go(index + 1)
    else if (e.key === 'ArrowUp') go(index - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(sorted.length - 1)
    else if (e.key === 'Enter') {
      e.preventDefault()
      openFile(f)
    } else if (e.key === ' ') {
      e.preventDefault()
      if (e.metaKey || e.ctrlKey) {
        setSelected((cur) => {
          const n = new Set(cur)
          if (n.has(f.id)) n.delete(f.id)
          else n.add(f.id)
          return n
        })
      } else setSelected(new Set([f.id]))
      anchor.current = f.id
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault()
      if (!selected.has(f.id)) {
        setSelected(new Set([f.id]))
        anchor.current = f.id
      }
      const r = e.currentTarget.getBoundingClientRect()
      menu.openAt(r.left + 32, r.bottom - 4, menuFor(f))
    }
  }

  const setSort = (k: SortKey): void => {
    if (k === sortKey) setAsc(!asc)
    else {
      setSortKey(k)
      setAsc(k === 'name')
    }
  }
  const SortHead = ({ k, label, className }: { k: SortKey; label: string; className: string }) => (
    <button className={`kd-head ${className}`} onClick={() => setSort(k)}>
      {label}
      {sortKey === k && (asc ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </button>
  )

  // ───────── Rendu ─────────

  if (drivesQ.loading && !drives.length)
    return (
      <div className="kd-center">
        <Spinner size={22} />
      </div>
    )
  if (drivesQ.error || !drive)
    return (
      <div className="kd-center">
        <EmptyState icon={HardDrive} title={drivesQ.error ? t.unavailable : t.noDrive} action={<Button onClick={() => void drivesQ.reload()}>{common.retry}</Button>}>
          {drivesQ.error ? <ErrorBox error={drivesQ.error} /> : t.noDriveHint}
        </EmptyState>
      </div>
    )

  const usedPct = drive.size > 0 ? Math.min(100, Math.round((drive.usedSize / drive.size) * 100)) : 0

  return (
    <div className="pane-layout kd-layout">
      <aside className="pane-side kd-side">
        <div className="pane-header drag">
          <h1>kDrive</h1>
        </div>
        <div className="pane-scroll">
          <div className="side-section">
            <div className="side-title">{drives.length > 1 ? t.drives : t.drive}</div>
            {drives.map((d) => (
              <FolderTree
                key={d.id}
                drive={d}
                active={d.id === drive.id && trailState.driveId === d.id}
                trail={trail}
                onOpen={openFromTree}
                onDropMove={(dId, destId) => {
                  const d2 = dragState.current
                  dragState.current = null
                  if (d2 && d2.driveId === dId) void moveTo(d2.files, destId)
                }}
              />
            ))}
          </div>
        </div>
        <div className="kd-quota">
          <div
            className="kd-quota-bar"
            role="progressbar"
            aria-label={t.quota(formatSize(drive.usedSize), formatSize(drive.size))}
            aria-valuenow={usedPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className={`kd-quota-fill ${usedPct >= 90 ? 'full' : ''}`} style={{ width: `${usedPct}%` }} />
          </div>
          <div className="kd-quota-text">
            {t.quota(formatSize(drive.usedSize), formatSize(drive.size))}
          </div>
        </div>
      </aside>
      <Resizer cssVar="--pane-side-w" storageKey="kdrive.side" min={180} max={460} />

      <section
        className="kd-main"
        onDragEnter={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          dragDepth.current++
          setDragging(true)
        }}
        onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (!dragDepth.current) setDragging(false)
        }}
        onDrop={(e) => void onDrop(e)}
      >
        <div className="pane-header drag window-edge kd-toolbar">
          <div className="kd-crumbs grow">
            {searching ? (
              <span className="kd-crumb-wrap">{t.resultsFor(activeQuery)}</span>
            ) : (
              trail.map((c, i) => (
                <span key={`${c.id}-${i}`} className="kd-crumb-wrap">
                  {i > 0 && <ChevronRight size={13} />}
                  <button className="kd-crumb no-drag" disabled={i === trail.length - 1} onClick={() => setTrail(trail.slice(0, i + 1))}>
                    {c.name}
                  </button>
                </span>
              ))
            )}
          </div>
          {searchOpen ? (
            <div className="kd-search no-drag">
              <Search size={14} />
              <input
                className="input-bare"
                autoFocus
                value={query}
                placeholder={t.searchPlaceholder}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitSearch()
                  if (e.key === 'Escape') closeSearch()
                }}
              />
              <IconButton icon={X} label={t.closeSearch} size="sm" onClick={closeSearch} />
            </div>
          ) : (
            <IconButton icon={Search} label={t.search} className="no-drag" onClick={() => setSearchOpen(true)} />
          )}
          <IconButton icon={RefreshCw} label={t.refresh} className="no-drag" onClick={refresh} />
          <Button icon={FolderPlus} className="no-drag" disabled={searching} onClick={() => void newFolder()}>
            {t.newFolder}
          </Button>
          <Button icon={Upload} variant="primary" className="no-drag" disabled={searching || !!upload} onClick={() => void pickAndUpload()}>
            {t.uploadFiles}
          </Button>
        </div>

        {upload && (
          <div className="kd-upload">
            <div className="kd-upload-text">
              {t.uploading(upload.filename)}{upload.count > 1 ? ` (${upload.index}/${upload.count})` : ''}
              {upload.total > 0 && ` — ${t.uploadProgress(formatSize(upload.sent), formatSize(upload.total))}`}
            </div>
            <div className="kd-quota-bar">
              <div className="kd-quota-fill" style={{ width: upload.total ? `${Math.round((upload.sent / upload.total) * 100)}%` : '4%' }} />
            </div>
          </div>
        )}

        <div className="kd-listhead">
          <SortHead k="name" label={t.colName} className="kd-col-name" />
          <SortHead k="size" label={t.colSize} className="kd-col-size" />
          <SortHead k="modifiedAt" label={t.colModified} className="kd-col-date" />
        </div>

        <div className="pane-scroll kd-list" role="listbox" aria-label={t.files} aria-multiselectable="true" onClick={(e) => e.target === e.currentTarget && setSelected(new Set())}>
          <ErrorBox error={error} />
          {sorted.map((f, index) => {
            const Icon = iconFor(f)
            return (
              <div
                key={f.id}
                data-row={f.id}
                role="option"
                aria-selected={selected.has(f.id)}
                tabIndex={(() => {
                  const focusId = sorted.find((x) => selected.has(x.id))?.id ?? sorted[0]?.id
                  return f.id === focusId ? 0 : -1
                })()}
                onKeyDown={(e) => onRowKey(e, f, index)}
                className={`kd-row ${selected.has(f.id) ? 'selected' : ''}`}
                onClick={(e) => onRowClick(e, f)}
                onDoubleClick={() => openFile(f)}
                onContextMenu={(e) => onRowContext(e, f)}
                draggable
                onDragStart={(e) => {
                  const group = selected.has(f.id) ? selectedFiles : [f]
                  dragState.current = { driveId: drive.id, files: group, fromFolder: searching ? undefined : folder?.id }
                  e.dataTransfer.setData(KD_MIME, String(group.length))
                  e.dataTransfer.effectAllowed = 'move'
                  // Sélection multiple : une pastille « nom +n » plutôt que la seule ligne saisie
                  if (group.length > 1) {
                    const ghost = document.createElement('div')
                    ghost.className = 'kd-drag-image'
                    ghost.textContent = `${displayName(f)} +${group.length - 1}`
                    document.body.appendChild(ghost)
                    e.dataTransfer.setDragImage(ghost, 12, 12)
                    setTimeout(() => ghost.remove(), 0)
                  }
                }}
                onDragEnd={() => {
                  dragState.current = null
                }}
              >
                <div className="kd-col-name">
                  <Icon size={18} className={f.isDir ? 'kd-icon-dir' : 'kd-icon'} />
                  <div className="kd-name">
                    <span className="kd-ellipsis">{displayName(f)}</span>
                    {searching && f.path && <span className="kd-path kd-ellipsis">{f.path}</span>}
                  </div>
                  {f.hasShareLink && <Link2 size={12} className="kd-icon" />}
                </div>
                <div className="kd-col-size">{f.isDir || f.size === undefined ? '—' : formatSize(f.size)}</div>
                <div className="kd-col-date">{f.modifiedAt ? formatListDate(f.modifiedAt) : '—'}</div>
              </div>
            )
          })}
          {loading && (
            <div className="kd-picker-note">
              <Spinner />
            </div>
          )}
          {!loading && !error && !sorted.length && (
            <EmptyState icon={searching ? Search : HardDrive} title={searching ? t.noResult : t.emptyFolder}>
              {searching ? t.tryOther : t.dropHint}
            </EmptyState>
          )}
          {hasMore && !loading && (
            <div className="kd-picker-note">
              <Button onClick={() => void load(cursor)}>{t.showMore}</Button>
            </div>
          )}
        </div>

        {dragging && !searching && (
          <div className="kd-drop">
            <Upload size={28} />
            <div>{t.dropTo(folder?.name ?? '')}</div>
          </div>
        )}
        {menu.element}
      </section>
    </div>
  )
}
