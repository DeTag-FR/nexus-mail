import { app, ipcMain } from 'electron'
import { getLang, resolveLang, setLang } from '@shared/i18n'
import { getSettings } from './store/settings'

/**
 * Langue du processus principal (menus, notifications, messages d'erreur, consignes de l'IA) et de l'interface.
 * L'interface la lit de façon synchrone au chargement (canal « nexus:lang » du preload).
 */

const listeners = new Set<() => void>()

/** Recalcule la langue (réglage ou système) ; prévient les abonnés si elle change */
export function applyLanguage(): void {
  let preferred: string[] = []
  try {
    preferred = app.getPreferredSystemLanguages()
  } catch {
    /* avant « ready » sur certains systèmes */
  }
  if (!preferred.length) preferred = [app.getLocale()]
  const next = resolveLang(getSettings().language, preferred)
  if (next === getLang()) return
  setLang(next)
  listeners.forEach((f) => f())
}

/** Menus natifs, icône de la barre des menus… : reconstruits quand la langue change */
export function onLanguageChange(listener: () => void): void {
  listeners.add(listener)
}

ipcMain.on('nexus:lang', (e) => {
  e.returnValue = getLang()
})
