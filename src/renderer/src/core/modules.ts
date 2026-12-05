import type { ComponentType, LazyExoticComponent } from 'react'
import type { LucideIcon } from 'lucide-react'

/**
 * Contrat d'un module de l'application (Mail, Calendrier, Contacts, Réglages…).
 *
 * Pour ajouter un module :
 *   1. créer `src/renderer/src/modules/<id>/index.ts` qui exporte un `ModuleDefinition`
 *   2. l'ajouter à la liste `MODULES` de `src/renderer/src/modules/registry.ts`
 * L'utilisateur peut ensuite l'activer/désactiver et le réordonner dans Réglages › Modules.
 */
export interface ModuleDefinition {
  id: string
  label: string
  icon: LucideIcon
  /** Composant principal, de préférence chargé paresseusement (React.lazy) */
  component: LazyExoticComponent<ComponentType> | ComponentType
  /** Raccourci affiché (la navigation est gérée par le menu natif) */
  shortcut?: string
  /** Badge numérique dans la barre latérale (hook React) */
  useBadge?: () => number | undefined
  /** Commandes exposées dans la palette (⌘K) */
  commands?: PaletteCommand[]
  /** Le module ne peut pas être désactivé (ex. Réglages) */
  required?: boolean
  /** Placé en bas de la barre latérale */
  bottom?: boolean
}

export interface PaletteCommand {
  id: string
  label: string
  icon?: LucideIcon
  keywords?: string
  shortcut?: string
  run: () => void
}
