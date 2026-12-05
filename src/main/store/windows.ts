import type { Rectangle } from 'electron'
import { JsonFile } from './jsonFile'

/** Position et taille mémorisées des fenêtres secondaires (processus principal seulement : hors AppSettings, qui traverse l'IPC) */
interface WindowsState {
  /** Fenêtres « message » : un seul rectangle partagé, celui de la dernière fenêtre fermée */
  message?: Rectangle
}

const file = new JsonFile<WindowsState>('windows.json', () => ({}))

export function getMessageWindowBounds(): Rectangle | undefined {
  return file.read().message
}

export function saveMessageWindowBounds(bounds: Rectangle): void {
  file.update((s) => ({ ...s, message: bounds }))
}
