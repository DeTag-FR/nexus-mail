import {
  Building2, File as FileIcon, FileArchive, FileAudio, FileCode, FileImage, FileSpreadsheet, FileText, FileVideo, Folder, FolderHeart,
  FolderSymlink, Presentation,
  type LucideIcon
} from 'lucide-react'
import type { KdriveFile } from '@shared/types'
import { intlLocale } from '@/core/i18n'
import { t } from './i18n'

/** Maillon du fil d'Ariane / de l'ascendance d'un dossier (nom déjà traduit pour les racines spéciales) */
export interface Crumb {
  id: number
  name: string
}

export type SpecialRoot = 'private' | 'common' | 'shared'

/** Racine particulière du drive, reconnue par `visibility` (jamais par le nom) */
export function specialRoot(f: { visibility?: string }): SpecialRoot | undefined {
  switch (f.visibility) {
    case 'is_private_space': return 'private'
    case 'is_team_space': return 'common'
    case 'is_shared_space': return 'shared'
    default: return undefined
  }
}

/** Ordre des racines spéciales à la racine du drive */
export function rootRank(f: { visibility?: string }): number {
  const r = specialRoot(f)
  return r === 'private' ? 0 : r === 'common' ? 1 : r === 'shared' ? 2 : 3
}

/** Nom affiché : libellé traduit pour les racines spéciales, nom de l'API sinon */
export function displayName(f: { name: string; visibility?: string }): string {
  switch (specialRoot(f)) {
    case 'private': return t.rootPrivate
    case 'common': return t.rootCommon
    case 'shared': return t.rootShared
    default: return f.name
  }
}

/** Éléments en cours de glisser-déposer interne (le contenu d'un drag n'est lisible qu'au dépôt) */
export const KD_MIME = 'application/x-nexus-kdrive'
/** `fromFolder` : dossier affiché au départ du glisser (absent pendant une recherche) */
export const dragState: { current: { driveId: number; files: KdriveFile[]; fromFolder?: number } | null } = { current: null }

/** Icône selon le type de fichier (`extension_type` de l'API) ; icônes distinctes pour les racines spéciales */
export function iconFor(f: KdriveFile): LucideIcon {
  switch (specialRoot(f)) {
    case 'private': return FolderHeart
    case 'common': return Building2
    case 'shared': return FolderSymlink
  }
  switch (f.kind) {
    case 'dir': return Folder
    case 'image': return FileImage
    case 'video': return FileVideo
    case 'audio': return FileAudio
    case 'archive': return FileArchive
    case 'code': return FileCode
    case 'spreadsheet': return FileSpreadsheet
    case 'presentation': return Presentation
    case 'pdf':
    case 'text':
    case 'ebook': return FileText
    default: return FileIcon
  }
}

export type SortKey = 'name' | 'size' | 'modifiedAt'

/** Dossiers d'abord, puis le critère choisi */
export function sortFiles(list: KdriveFile[], key: SortKey, asc: boolean): KdriveFile[] {
  const dir = asc ? 1 : -1
  return [...list].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    let r = 0
    if (key === 'name') r = a.name.localeCompare(b.name, intlLocale(), { numeric: true, sensitivity: 'base' })
    else r = (a[key] ?? 0) - (b[key] ?? 0)
    return r * dir || a.name.localeCompare(b.name, intlLocale())
  })
}

/** Lit un fichier déposé et renvoie son contenu en base64 */
export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onerror = () => reject(new Error(t.readFailed(file.name)))
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.readAsDataURL(file)
  })
}
