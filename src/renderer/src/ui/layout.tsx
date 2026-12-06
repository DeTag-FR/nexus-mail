/**
 * Composants de mise en page de liste partagés (barre d'outils, en-tête triable, ligne, note de pied de liste).
 * Styles : section « Listes » de styles/base.css.
 */
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'

// ───────────────────────────── Barre d'outils ─────────────────────────────

/** En-tête de colonne déplaçable, avec espacement de barre d'outils. */
export function Toolbar({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`pane-header drag window-edge ui-toolbar ${className}`.trim()}>{children}</div>
}

// ───────────────────────────── En-tête de liste ─────────────────────────────

/** Conteneur de la ligne d'en-têtes de colonnes. */
export function ListHead({ children }: { children: ReactNode }) {
  return <div className="ui-listhead">{children}</div>
}

interface ListHeadCellProps {
  label: string
  /** Colonne actuellement triée : affiche la flèche. */
  active?: boolean
  /** Tri croissant (flèche vers le haut). */
  asc?: boolean
  align?: 'start' | 'end'
  className?: string
  onClick: () => void
}

/** Cellule d'en-tête cliquable (tri). */
export function ListHeadCell({ label, active, asc, align = 'start', className = '', onClick }: ListHeadCellProps) {
  return (
    <button
      className={`ui-head ${className}`.trim()}
      style={align === 'end' ? { justifyContent: 'flex-end' } : undefined}
      onClick={onClick}
    >
      {label}
      {active && (asc ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </button>
  )
}

// ───────────────────────────── Ligne ─────────────────────────────

interface ListRowProps extends HTMLAttributes<HTMLDivElement> {
  selected?: boolean
}

/** Ligne de liste : survol, focus clavier et état sélectionné. Tous les attributs sont transmis. */
export const ListRow = forwardRef<HTMLDivElement, ListRowProps>(function ListRow({ selected, className = '', ...rest }, ref) {
  return <div ref={ref} className={`ui-row${selected ? ' selected' : ''} ${className}`.trimEnd()} {...rest} />
})

// ───────────────────────────── Note ─────────────────────────────

/** Note centrée en pied de liste (chargement, « aucun résultat », « Afficher plus »). */
export function ListNote({ children }: { children: ReactNode }) {
  return <div className="ui-note">{children}</div>
}
