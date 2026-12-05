import { invoke } from './ipc'

/**
 * Rôle de la fenêtre courante, fixé au chargement : principale (`<App/>`) ou fenêtre « message »
 * (hash `#/message`, racine shell/MessageWindow.tsx, ouverte par main/windows.ts).
 */
export const isMessageWindow = window.location.hash.startsWith('#/message')

/** Ferme la fenêtre message courante (sans effet dans la principale) */
export function closeSelf(): void {
  void invoke('window:close').catch(() => undefined)
}

/** Montre la fenêtre principale et y navigue : compositeur, contacts, calendrier et assistant n'existent que là */
export function navigateMain(module: string, params?: Record<string, string | number>): Promise<void> {
  return invoke('window:navigateMain', module, params)
}
