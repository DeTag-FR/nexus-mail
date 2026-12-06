import { useRef } from 'react'
import {
  ChevronRight, Download, ExternalLink, FolderInput, FolderPlus, HardDrive, Link2, Pencil, RefreshCw, Search, Trash2,
  Upload, X
} from 'lucide-react'
import type { KdriveFile } from '@shared/types'
import { Button, EmptyState, ErrorBox, IconButton, ListHead, ListHeadCell, ListNote, ListRow, Resizer, Spinner, Toolbar, useContextMenu, type MenuEntry } from '@/ui'
import { toast } from '@/core/store'
import { formatListDate, formatSize } from '@/core/format'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { FolderTree } from './FolderTree'
import { useKdrive } from './useKdrive'
import { KD_MIME, dragState, displayName, iconFor, readAsBase64 } from './utils'
import './kdrive.css'

export default function KdriveModule() {
  const k = useKdrive()
  const { drivesQ, drives, drive, trail, files: sorted, selected, selectedFiles, anchor, searching, activeQuery, query, searchOpen, upload, sortKey, asc, loading, error, hasMore, folder } = k
  const dragDepth = useRef(0)
  const menu = useContextMenu()

  // ───────── Sélection ─────────

  const onRowClick = (e: React.MouseEvent, f: KdriveFile): void => {
    if (e.shiftKey && anchor.current !== undefined) {
      const a = sorted.findIndex((x) => x.id === anchor.current)
      const b = sorted.findIndex((x) => x.id === f.id)
      const [lo, hi] = a < b ? [a, b] : [b, a]
      k.select(new Set(sorted.slice(lo, hi + 1).map((x) => x.id)))
    } else if (e.metaKey || e.ctrlKey) {
      const n = new Set(selected)
      if (n.has(f.id)) n.delete(f.id)
      else n.add(f.id)
      k.select(n)
      anchor.current = f.id
    } else {
      k.select(new Set([f.id]))
      anchor.current = f.id
    }
  }

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    dragDepth.current = 0
    k.setDragging(false)
    const list = Array.from(e.dataTransfer.files).filter((f) => f.type !== '' || f.size > 0)
    if (!list.length) return
    try {
      const files = await Promise.all(list.map(async (f) => ({ filename: f.name, contentBase64: await readAsBase64(f) })))
      await k.uploadFiles(files)
    } catch (err) {
      toast.error(err)
    }
  }

  // ───────── Menu contextuel ─────────

  const menuFor = (f: KdriveFile): MenuEntry[] => {
    const group = selected.has(f.id) && selected.size > 1 ? selectedFiles : [f]
    const multi = group.length > 1
    const entries: MenuEntry[] = []
    if (!multi) entries.push({ label: f.isDir ? t.openFolder : t.open, icon: ExternalLink, onClick: () => k.openFile(f) })
    if (group.some((x) => !x.isDir)) entries.push({ label: t.download, icon: Download, onClick: () => void k.download(group) })
    entries.push({ separator: true })
    if (!multi) {
      entries.push({ label: t.rename, icon: Pencil, onClick: () => void k.rename(f) })
    }
    entries.push({ label: t.moveEllipsis, icon: FolderInput, onClick: () => void k.move(group) })
    if (!multi) entries.push({ label: t.copyShareLink, icon: Link2, onClick: () => void k.copyLink(f) })
    entries.push({ separator: true })
    entries.push({ label: t.trashConfirm, icon: Trash2, danger: true, onClick: () => void k.trash(group) })
    return entries
  }

  const onRowContext = (e: React.MouseEvent, f: KdriveFile): void => {
    if (!selected.has(f.id)) {
      k.select(new Set([f.id]))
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
      k.select(new Set([target.id]))
      anchor.current = target.id
      ;(e.currentTarget.parentElement?.querySelector(`[data-row="${CSS.escape(String(target.id))}"]`) as HTMLElement | null)?.focus()
    }
    if (e.key === 'ArrowDown') go(index + 1)
    else if (e.key === 'ArrowUp') go(index - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(sorted.length - 1)
    else if (e.key === 'Enter') {
      e.preventDefault()
      k.openFile(f)
    } else if (e.key === ' ') {
      e.preventDefault()
      if (e.metaKey || e.ctrlKey) {
        const n = new Set(selected)
        if (n.has(f.id)) n.delete(f.id)
        else n.add(f.id)
        k.select(n)
      } else k.select(new Set([f.id]))
      anchor.current = f.id
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault()
      if (!selected.has(f.id)) {
        k.select(new Set([f.id]))
        anchor.current = f.id
      }
      const r = e.currentTarget.getBoundingClientRect()
      menu.openAt(r.left + 32, r.bottom - 4, menuFor(f))
    }
  }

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

  const usedPct = k.usedPct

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
                active={d.id === drive.id && k.trailDriveId === d.id}
                trail={trail}
                onOpen={k.openFromTree}
                onDropMove={(dId, destId) => {
                  const d2 = dragState.current
                  dragState.current = null
                  if (d2 && d2.driveId === dId) void k.moveTo(d2.files, destId)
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
          k.setDragging(true)
        }}
        onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (!dragDepth.current) k.setDragging(false)
        }}
        onDrop={(e) => void onDrop(e)}
      >
        <Toolbar>
          <div className="kd-crumbs grow">
            {searching ? (
              <span className="kd-crumb-wrap">{t.resultsFor(activeQuery)}</span>
            ) : (
              trail.map((c, i) => (
                <span key={`${c.id}-${i}`} className="kd-crumb-wrap">
                  {i > 0 && <ChevronRight size={13} />}
                  <button className="kd-crumb no-drag" disabled={i === trail.length - 1} onClick={() => k.goTo(i)}>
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
                onChange={(e) => k.setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') k.submitSearch()
                  if (e.key === 'Escape') k.closeSearch()
                }}
              />
              <IconButton icon={X} label={t.closeSearch} size="sm" onClick={k.closeSearch} />
            </div>
          ) : (
            <IconButton icon={Search} label={t.search} className="no-drag" onClick={() => k.setSearchOpen(true)} />
          )}
          <IconButton icon={RefreshCw} label={t.refresh} className="no-drag" onClick={k.refresh} />
          <Button icon={FolderPlus} className="no-drag" disabled={searching} onClick={() => void k.newFolder()}>
            {t.newFolder}
          </Button>
          <Button icon={Upload} variant="primary" className="no-drag" disabled={searching || !!upload} onClick={() => void k.pickAndUpload()}>
            {t.uploadFiles}
          </Button>
        </Toolbar>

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

        <ListHead>
          <ListHeadCell label={t.colName} className="kd-col-name" active={sortKey === 'name'} asc={asc} onClick={() => k.setSort('name')} />
          <ListHeadCell label={t.colSize} className="kd-col-size" align="end" active={sortKey === 'size'} asc={asc} onClick={() => k.setSort('size')} />
          <ListHeadCell label={t.colModified} className="kd-col-date" align="end" active={sortKey === 'modifiedAt'} asc={asc} onClick={() => k.setSort('modifiedAt')} />
        </ListHead>

        <div className="pane-scroll kd-list" role="listbox" aria-label={t.files} aria-multiselectable="true" onClick={(e) => e.target === e.currentTarget && k.select(new Set())}>
          <ErrorBox error={error} />
          {sorted.map((f, index) => {
            const Icon = iconFor(f)
            return (
              <ListRow
                key={f.id}
                data-row={f.id}
                role="option"
                aria-selected={selected.has(f.id)}
                tabIndex={(() => {
                  const focusId = sorted.find((x) => selected.has(x.id))?.id ?? sorted[0]?.id
                  return f.id === focusId ? 0 : -1
                })()}
                onKeyDown={(e) => onRowKey(e, f, index)}
                selected={selected.has(f.id)}
                onClick={(e) => onRowClick(e, f)}
                onDoubleClick={() => k.openFile(f)}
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
              </ListRow>
            )
          })}
          {loading && (
            <ListNote>
              <Spinner />
            </ListNote>
          )}
          {!loading && !error && !sorted.length && (
            <EmptyState icon={searching ? Search : HardDrive} title={searching ? t.noResult : t.emptyFolder}>
              {searching ? t.tryOther : t.dropHint}
            </EmptyState>
          )}
          {hasMore && !loading && (
            <ListNote>
              <Button onClick={() => k.loadMore()}>{t.showMore}</Button>
            </ListNote>
          )}
        </div>

        {k.dragging && !searching && (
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
