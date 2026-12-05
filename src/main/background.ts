import { app, Menu, nativeImage, Notification, shell, Tray, type BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getSettings, updateSettings } from './store/settings'
import { onLanguageChange } from './i18n'
import { t } from './i18n-app'

/**
 * Fonctionnement en arrière-plan : icône dans la barre des menus (macOS) / zone de notification (Windows),
 * fermeture de la fenêtre = masquage, lancement à l'ouverture de session, notification d'accueil
 * (sur macOS, la première notification déclenche la demande d'autorisation du système).
 */

const isMac = process.platform === 'darwin'
const isWin = process.platform === 'win32'

/** Argument passé par l'élément de connexion Windows : démarrer sans afficher la fenêtre */
export const HIDDEN_ARG = '--hidden'

let tray: Tray | null = null
let unread = 0
let quitting = false
let hooks: { show: () => void; getWindow: () => BrowserWindow | null } | null = null

/** L'icône de la barre des menus / zone de notification existe-t-elle ? Sans elle, une fenêtre masquée serait inaccessible. */
export function hasTray(): boolean {
  return tray !== null
}

/** Peut-on masquer la fenêtre sans que l'utilisateur la perde ? (macOS : Dock ; ailleurs : icône requise) */
export function canHideWindow(): boolean {
  return getSettings().background.runInBackground && (isMac || hasTray())
}

export function isQuitting(): boolean {
  return quitting
}

export function markQuitting(): void {
  quitting = true
}

/** Nexus a-t-il été lancé à l'ouverture de session (on garde alors la fenêtre masquée) ? */
export function startedHidden(): boolean {
  if (process.argv.includes(HIDDEN_ARG)) return true
  if (isMac && app.isPackaged) {
    try {
      return app.getLoginItemSettings().wasOpenedAtLogin
    } catch {
      return false
    }
  }
  return false
}

function trayDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'tray') : join(app.getAppPath(), 'build/tray')
}

function trayImage(): Electron.NativeImage | null {
  // macOS : image « template » (noir + transparence) que le système adapte au thème ; @2x chargé automatiquement
  const file = join(trayDir(), isMac ? 'trayTemplate.png' : 'tray.png')
  if (!existsSync(file)) return null
  const img = nativeImage.createFromPath(file)
  if (isMac) img.setTemplateImage(true)
  return img
}

function tooltip(): string {
  return unread > 0 ? t.trayUnread(unread) : 'Nexus'
}

function buildTrayMenu(): Menu {
  const { background } = getSettings()
  return Menu.buildFromTemplate([
    { label: t.trayOpen, click: () => hooks?.show() },
    { type: 'separator' },
    {
      label: t.trayLaunchAtLogin,
      type: 'checkbox',
      checked: background.launchAtLogin,
      enabled: app.isPackaged,
      click: (item) => {
        updateSettings({ background: { launchAtLogin: item.checked } })
        applyBackgroundSettings()
      }
    },
    { type: 'separator' },
    {
      label: t.trayQuit,
      click: () => {
        quitting = true
        app.quit()
      }
    }
  ])
}

function ensureTray(): void {
  if (tray) {
    tray.setContextMenu(buildTrayMenu())
    return
  }
  const img = trayImage()
  if (!img) return
  tray = new Tray(img)
  tray.setToolTip(tooltip())
  tray.setContextMenu(buildTrayMenu())
  // Windows : clic gauche = ouvrir la fenêtre (clic droit = menu). macOS : le clic ouvre le menu.
  if (!isMac) tray.on('click', () => hooks?.show())
}

function destroyTray(): void {
  tray?.destroy()
  tray = null
}

/** Applique les réglages d'arrière-plan (icône, élément de connexion). Appelé au démarrage et à chaque changement. */
export function applyBackgroundSettings(): void {
  const { background } = getSettings()
  if (background.runInBackground) ensureTray()
  else destroyTray()

  // En développement, on n'inscrit pas le binaire Electron générique comme élément de connexion
  if (app.isPackaged && (isMac || isWin)) {
    try {
      app.setLoginItemSettings({
        openAtLogin: background.launchAtLogin,
        ...(isWin && background.runInBackground ? { args: [HIDDEN_ARG] } : {})
      })
    } catch (e) {
      console.warn("Élément de connexion non modifié :", e)
    }
  }
}

/** Nombre de non-lus (info-bulle de l'icône ; la pastille du Dock est gérée par app:setBadge) */
export function setTrayUnread(count: number): void {
  unread = count
  tray?.setToolTip(tooltip())
}

/** Première fermeture de la fenêtre : on explique que Nexus continue en arrière-plan (une seule fois) */
export function hintRunningInBackground(): void {
  const { background } = getSettings()
  if (background.backgroundHintShown) return
  updateSettings({ background: { backgroundHintShown: true } })
  if (!Notification.isSupported()) return
  new Notification({
    title: t.bgTitle,
    body: isMac ? t.bgBodyMac : t.bgBodyOther,
    silent: true
  }).show()
}

/**
 * Affiche une notification et attend qu'elle soit présentée ou refusée.
 * Sur macOS, la toute première provoque la demande d'autorisation du système.
 */
export function showTestNotification(title: string, body: string): Promise<{ ok: boolean; error?: string }> {
  if (!Notification.isSupported()) return Promise.resolve({ ok: false, error: t.notifUnsupported })
  return new Promise((resolve) => {
    const n = new Notification({ title, body })
    let done = false
    const finish = (r: { ok: boolean; error?: string }): void => {
      if (done) return
      done = true
      resolve(r)
    }
    n.on('show', () => finish({ ok: true }))
    n.on('failed', (_e, error) => finish({ ok: false, error }))
    n.on('click', () => hooks?.show())
    n.show()
    // Pas de retour (autorisation en attente, système silencieux) : on ne bloque pas l'interface
    setTimeout(() => finish({ ok: true }), 4000)
  })
}

/** Notification d'accueil au premier lancement de l'app installée : déclenche la demande d'autorisation macOS */
function introNotification(): void {
  const { background } = getSettings()
  if (background.notificationsIntroShown || !app.isPackaged) return
  updateSettings({ background: { notificationsIntroShown: true } })
  void showTestNotification('Nexus', t.notifIntro)
}

/** Ouvre les réglages de notifications du système */
export async function openNotificationSettings(): Promise<void> {
  if (isMac) {
    // macOS 13+ (Réglages Système), puis ancien panneau des Préférences Système
    try {
      await shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension')
    } catch {
      await shell.openExternal('x-apple.systempreferences:com.apple.preference.notifications')
    }
  } else if (isWin) {
    await shell.openExternal('ms-settings:notifications')
  } else {
    throw new Error(t.notifOpenSettingsLinux)
  }
}

export function initBackground(h: { show: () => void; getWindow: () => BrowserWindow | null }): void {
  hooks = h
  onLanguageChange(() => {
    tray?.setContextMenu(buildTrayMenu())
    tray?.setToolTip(tooltip())
  })
  applyBackgroundSettings()
  introNotification()
}
