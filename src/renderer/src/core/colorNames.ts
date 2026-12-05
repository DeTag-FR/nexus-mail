import { common } from './i18n'

/** Couleurs des palettes (comptes, puis catégories), dans l'ordre de `common.colors` : noms pour les lecteurs d'écran */
const HEXES = [
  // Comptes
  '#3b6cf6', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#d6409f', '#64748b',
  // Catégories
  '#f76b15', '#ffc53d', '#ffe629', '#99d52a', '#00a2c7', '#0090ff', '#3e63dd', '#ab4aba', '#ad7f58', '#8d8d8d'
]

export function colorName(hex: string): string {
  const i = HEXES.indexOf(hex.trim().toLowerCase())
  return i >= 0 ? common.colors[i] : common.customColor
}
