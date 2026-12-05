import { useEffect, useState } from 'react'
import { ChevronRight, HardDrive } from 'lucide-react'
import type { KdriveFile } from '@shared/types'
import { Button, ErrorBox, Modal, Spinner } from '@/ui'
import { invoke } from '@/core/ipc'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { displayName, iconFor, rootRank, type Crumb } from './utils'

/** Choix du dossier de destination d'un déplacement */
export function MovePicker({
  driveId,
  driveName,
  moving,
  currentFolderId,
  done
}: {
  driveId: number
  driveName: string
  /** Éléments déplacés (on ne peut pas se déplacer dans soi-même) */
  moving: KdriveFile[]
  currentFolderId: number
  done: (destinationId: number | null) => void
}) {
  const [trail, setTrail] = useState<Crumb[]>([{ id: 1, name: driveName }])
  const [folders, setFolders] = useState<KdriveFile[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [cursor, setCursor] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<Error>()
  const here = trail[trail.length - 1]
  const movingIds = new Set(moving.map((m) => m.id))

  const load = async (id: number, next?: string): Promise<void> => {
    setLoading(true)
    setError(undefined)
    try {
      const p = await invoke('kdrive:list', driveId, id, next, true)
      const dirs = p.items.filter((f) => f.isDir)
      // À la racine, les espaces spéciaux d'abord (tri stable : le reste garde l'ordre du serveur)
      if (id === 1) dirs.sort((a, b) => rootRank(a) - rootRank(b))
      setFolders((prev) => (next ? [...prev, ...dirs] : dirs))
      setCursor(p.cursor)
      setHasMore(p.hasMore)
    } catch (e) {
      setError(e as Error)
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    setFolders([])
    void load(here.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here.id])

  const blocked = here.id === currentFolderId || movingIds.has(here.id) || trail.some((c) => movingIds.has(c.id))

  return (
    <Modal
      title={moving.length === 1 ? t.moveOne(moving[0].name) : t.moveMany(moving.length)}
      onClose={() => done(null)}
      width={480}
      footer={
        <>
          <Button onClick={() => done(null)}>{common.cancel}</Button>
          <Button variant="primary" disabled={blocked} onClick={() => done(here.id)}>
            {t.moveHere}
          </Button>
        </>
      }
    >
      <div className="kd-crumbs kd-picker-crumbs">
        {trail.map((c, i) => (
          <span key={c.id} className="kd-crumb-wrap">
            {i > 0 && <ChevronRight size={13} />}
            <button className="kd-crumb" disabled={i === trail.length - 1} onClick={() => setTrail(trail.slice(0, i + 1))}>
              {i === 0 && <HardDrive size={13} />} {c.name}
            </button>
          </span>
        ))}
      </div>
      <div className="kd-picker-list">
        <ErrorBox error={error} />
        {folders.map((f) => (
          <button
            key={f.id}
            className="side-item"
            disabled={movingIds.has(f.id)}
            onClick={() => setTrail([...trail, { id: f.id, name: displayName(f) }])}
          >
            {(() => {
              const Icon = iconFor(f)
              return <Icon size={15} />
            })()}
            <span className="kd-ellipsis">{displayName(f)}</span>
          </button>
        ))}
        {loading && <div className="kd-picker-note"><Spinner /></div>}
        {!loading && !error && !folders.length && <div className="kd-picker-note">{t.noSubfolder}</div>}
        {hasMore && !loading && <Button size="sm" onClick={() => void load(here.id, cursor)}>{t.showMore}</Button>}
      </div>
    </Modal>
  )
}
