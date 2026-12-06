import { createElement, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { KdriveDrive, KdriveFile, KdriveUploadFile } from '@shared/types'
import { confirmDialog, openDialog, promptDialog } from '@/ui'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'
import { useAsync, useIpcEvent } from '@/core/hooks'
import { t } from './i18n'
import { MovePicker } from './MovePicker'
import { useTree } from './treeStore'
import { displayName, sortFiles, type Crumb, type SortKey } from './utils'

export interface UploadState {
  id: string
  sent: number
  total: number
  filename: string
  index: number
  count: number
}

const DRIVE_KEY = 'kdrive.drive'

export interface Kdrive {
  drivesQ: { loading: boolean; error?: Error; reload: () => Promise<unknown> | void }
  drives: KdriveDrive[]
  drive?: KdriveDrive
  trail: Crumb[]
  trailDriveId: number
  folder?: Crumb
  files: KdriveFile[]
  selected: Set<number>
  selectedFiles: KdriveFile[]
  /** Ancre de sélection (⇧) : gérée par la vue, réinitialisée par le hook à chaque rechargement */
  anchor: MutableRefObject<number | undefined>
  searching: boolean
  activeQuery: string
  /** Saisie de la barre de recherche et son ouverture : le hook les remet à zéro avec la recherche */
  query: string
  setQuery: (q: string) => void
  searchOpen: boolean
  setSearchOpen: (open: boolean) => void
  loading: boolean
  error?: Error
  hasMore: boolean
  cursor?: string
  sortKey: SortKey
  asc: boolean
  upload: UploadState | null
  dragging: boolean
  usedPct: number
  chooseDrive: (driveId: number) => void
  openFromTree: (driveId: number, crumbs: Crumb[]) => void
  enter: (f: KdriveFile) => void
  openFile: (f: KdriveFile) => void
  goTo: (crumbIndex: number) => void
  setSort: (k: SortKey) => void
  select: (next: Set<number>) => void
  submitSearch: () => void
  closeSearch: () => void
  refresh: () => void
  loadMore: () => void
  newFolder: () => Promise<void>
  rename: (f: KdriveFile) => Promise<void>
  move: (files: KdriveFile[]) => Promise<void>
  moveTo: (files: KdriveFile[], destId: number) => Promise<void>
  trash: (files: KdriveFile[]) => Promise<void>
  download: (files: KdriveFile[]) => Promise<void>
  copyLink: (f: KdriveFile) => Promise<void>
  pickAndUpload: () => Promise<void>
  uploadFiles: (files: KdriveUploadFile[]) => Promise<void>
  setDragging: (d: boolean) => void
}

export function useKdrive(): Kdrive {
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
  const seq = useRef(0)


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
    const dest = await openDialog<number | null>((done) =>
      createElement(MovePicker, { driveId: drive.id, driveName: drive.name, moving: files, currentFolderId: searching ? -1 : (folder?.id ?? 1), done })
    )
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

  const setSort = (k: SortKey): void => {
    if (k === sortKey) setAsc(!asc)
    else {
      setSortKey(k)
      setAsc(k === 'name')
    }
  }

  const usedPct = drive && drive.size > 0 ? Math.min(100, Math.round((drive.usedSize / drive.size) * 100)) : 0

  return {
    drivesQ,
    drives,
    drive,
    trail,
    trailDriveId: trailState.driveId,
    folder,
    files: sorted,
    selected,
    selectedFiles,
    anchor,
    searching,
    activeQuery,
    query,
    setQuery,
    searchOpen,
    setSearchOpen,
    loading,
    error,
    hasMore,
    cursor,
    sortKey,
    asc,
    upload,
    dragging,
    usedPct,
    chooseDrive: setDriveId,
    openFromTree,
    enter,
    openFile,
    goTo: (i) => setTrail(trail.slice(0, i + 1)),
    setSort,
    select: setSelected,
    submitSearch,
    closeSearch,
    refresh,
    loadMore: () => void load(cursor),
    newFolder,
    rename,
    move,
    moveTo,
    trash,
    download,
    copyLink,
    pickAndUpload,
    uploadFiles: runUpload,
    setDragging
  }
}
