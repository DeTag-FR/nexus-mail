import { create } from 'zustand'
import type { KdriveFile } from '@shared/types'
import { invoke } from '@/core/ipc'
import { t } from './i18n'

/** Sous-dossiers déjà connus d'un dossier (clé `${driveId}:${folderId}`) */
export interface TreeEntry {
  items: KdriveFile[]
  cursor?: string
  hasMore: boolean
  loading: boolean
  /** Message de la dernière erreur (affiché en infobulle) */
  error?: string
  /** Dossier introuvable (supprimé ailleurs) : à retirer des dossiers dépliés */
  gone?: boolean
}

export const treeKey = (driveId: number, folderId: number): string => `${driveId}:${folderId}`

/** Jeton par dossier : une réponse périmée (rechargement entre-temps) est ignorée */
const tokens = new Map<string, number>()

interface TreeState {
  entries: Record<string, TreeEntry>
  /** `first` : première lecture ; `more` : page suivante ; `refresh` : relecture en gardant l'affichage */
  load: (driveId: number, folderId: number, mode?: 'first' | 'more' | 'refresh') => Promise<void>
  /** Relit un dossier seulement s'il est déjà chargé */
  invalidate: (driveId: number, folderId: number) => void
  rename: (driveId: number, fileId: number, name: string) => void
  remove: (driveId: number, ids: number[]) => void
  /** Oublie tout le cache (ouverture du module, changement de comptes) */
  reset: () => void
}

export const useTree = create<TreeState>((set, get) => ({
  entries: {},

  load: async (driveId, folderId, mode = 'first') => {
    const key = treeKey(driveId, folderId)
    const prev = get().entries[key]
    if (mode === 'first' && prev) return
    if (mode === 'more' && (!prev || prev.loading || !prev.hasMore)) return
    const token = (tokens.get(key) ?? 0) + 1
    tokens.set(key, token)
    const cursor = mode === 'more' ? prev?.cursor : undefined
    set((s) => ({
      entries: {
        ...s.entries,
        [key]: { items: mode === 'first' ? [] : (prev?.items ?? []), cursor: prev?.cursor, hasMore: prev?.hasMore ?? false, loading: true, error: mode === 'first' ? undefined : prev?.error }
      }
    }))
    try {
      const p = await invoke('kdrive:list', driveId, folderId, cursor, true)
      if (tokens.get(key) !== token) return
      const dirs = p.items.filter((f) => f.isDir)
      set((s) => ({
        entries: {
          ...s.entries,
          [key]: { items: mode === 'more' ? [...(s.entries[key]?.items ?? []), ...dirs] : dirs, cursor: p.cursor, hasMore: p.hasMore, loading: false }
        }
      }))
    } catch (e) {
      if (tokens.get(key) !== token) return
      set((s) => {
        const cur = s.entries[key]
        return { entries: { ...s.entries, [key]: { items: cur?.items ?? [], cursor: cur?.cursor, hasMore: cur?.hasMore ?? false, loading: false, error: (e as Error).message || t.treeLoadFailed, gone: /, 404\)/.test((e as Error).message) } } }
      })
    }
  },

  invalidate: (driveId, folderId) => {
    if (get().entries[treeKey(driveId, folderId)]) void get().load(driveId, folderId, 'refresh')
  },

  rename: (driveId, fileId, name) =>
    set((s) => {
      const entries = { ...s.entries }
      for (const [k, e] of Object.entries(entries))
        if (k.startsWith(`${driveId}:`) && e.items.some((f) => f.id === fileId))
          entries[k] = { ...e, items: e.items.map((f) => (f.id === fileId ? { ...f, name } : f)) }
      return { entries }
    }),

  reset: () => {
    tokens.clear()
    set({ entries: {} })
  },

  remove: (driveId, ids) => {
    // Dossiers supprimés : on les retire aussi des dossiers dépliés mémorisés
    try {
      const all = JSON.parse(localStorage.getItem('kdrive.tree') ?? '{}') as Record<string, unknown>
      const cur = all[driveId]
      if (Array.isArray(cur)) {
        all[driveId] = cur.filter((i) => !ids.includes(i as number))
        localStorage.setItem('kdrive.tree', JSON.stringify(all))
      }
    } catch {
      /* stockage illisible : ignoré */
    }
    set((s) => {
      const gone = new Set(ids)
      const entries = { ...s.entries }
      for (const [k, e] of Object.entries(entries)) {
        if (!k.startsWith(`${driveId}:`)) continue
        if (gone.has(Number(k.split(':')[1]))) delete entries[k]
        else if (e.items.some((f) => gone.has(f.id))) entries[k] = { ...e, items: e.items.filter((f) => !gone.has(f.id)) }
      }
      return { entries }
    })
  }
}))
