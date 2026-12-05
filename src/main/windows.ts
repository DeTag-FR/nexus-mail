import { app, BrowserWindow, nativeTheme, screen, shell, type Rectangle, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Handlers, IpcEvents } from '@shared/ipc'
import type { MessageSummary, MessageWindowContext } from '@shared/types'
import { emit, handleFromWindow } from './ipc'
import { getMessageWindowBounds, saveMessageWindowBounds } from './store/windows'
import { onLanguageChange } from './i18n'
import { t } from './i18n-app'

/**
 * Fenêtres secondaires : un message (ou sa conversation) ouvert dans sa propre fenêtre.
 * Même renderer, même preload, mêmes protections que la fenêtre principale ; la fenêtre charge l'interface avec le hash
 * `#/message` (racine MessageWindow, voir renderer/src/main.tsx) et lit son contexte par `window:context`.
 * Une seule fenêtre par conversation ; une fenêtre message se ferme pour de bon (seule la principale se masque).
 */

const isMac = process.platform === 'darwin'
const DEFAULT_SIZE = { width: 960, height: 720 }
const MIN_SIZE = { width: 560, height: 420 }
/** Décalage entre deux fenêtres message ouvertes en même temps */
const CASCADE = 28

interface Entry {
  win: BrowserWindow
  ctx: MessageWindowContext
  /** Toutes les clés de la conversation : une seule fenêtre par fil, même si son message représentatif change */
  keys: Set<string>
}

const windows = new Map<number, Entry>()
let hooks: { showMain: () => void } | null = null
/** Dernière fenêtre message créée : point de départ de la cascade */
let lastCreated: BrowserWindow | null = null

const mkey = (m: { accountId: string; folder: string; uid: number }): string => `${m.accountId}|${m.folder}|${m.uid}`

/** Icône de fenêtre en développement sous Windows / Linux (l'app empaquetée utilise celle de l'exécutable) */
export function devIcon(): { icon?: string } {
  const file = join(app.getAppPath(), 'build/icon.png')
  return !isMac && !app.isPackaged && existsSync(file) ? { icon: file } : {}
}

/** Protections communes à toutes les fenêtres : liens externes dans le navigateur, jamais de navigation dans l'application */
export function hardenWebContents(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  wc.on('will-navigate', (e, url) => {
    if (url !== wc.getURL()) {
      e.preventDefault()
      if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
    }
  })
  // Un lien dans un message (iframe) ne doit jamais faire naviguer le cadre : ouverture dans le navigateur
  wc.on('will-frame-navigate', (e) => {
    if (e.isMainFrame || /^about:(srcdoc|blank)/.test(e.url)) return
    e.preventDefault()
    if (/^(https?|mailto):/i.test(e.url)) void shell.openExternal(e.url)
  })
}

/** Charge l'interface (serveur de développement ou fichiers du build) ; `hash` choisit la racine (renderer/src/main.tsx) */
export function loadRenderer(win: BrowserWindow, hash?: string): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    if (hash) url.hash = hash
    void win.loadURL(url.href)
  } else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

/** Au moins 100 × 100 px du rectangle sont sur un écran */
function visibleEnough(r: Rectangle): boolean {
  const area = screen.getDisplayMatching(r).workArea
  const w = Math.min(r.x + r.width, area.x + area.width) - Math.max(r.x, area.x)
  const h = Math.min(r.y + r.height, area.y + area.height) - Math.max(r.y, area.y)
  return w >= 100 && h >= 100
}

/**
 * Rectangle d'une nouvelle fenêtre message : le dernier mémorisé s'il est encore visible, sinon la taille mémorisée
 * centrée sur l'écran de la fenêtre active ; décalé en cascade s'il existe déjà une fenêtre message.
 */
function initialBounds(): Rectangle {
  const saved = getMessageWindowBounds()
  let size = {
    width: Math.max(MIN_SIZE.width, saved?.width ?? DEFAULT_SIZE.width),
    height: Math.max(MIN_SIZE.height, saved?.height ?? DEFAULT_SIZE.height)
  }
  let pos: { x: number; y: number } | undefined
  if (saved && visibleEnough(saved)) pos = { x: saved.x, y: saved.y }
  if (lastCreated && !lastCreated.isDestroyed()) {
    // Rectangle hors réduction / agrandissement (une fenêtre réduite sous Windows est placée hors écran)
    const b = lastCreated.getNormalBounds()
    pos = { x: b.x + CASCADE, y: b.y + CASCADE }
  }
  const anchor = pos ?? BrowserWindow.getFocusedWindow()?.getBounds()
  const area = (anchor ? screen.getDisplayMatching({ width: 1, height: 1, ...anchor }) : screen.getPrimaryDisplay()).workArea
  size = { width: Math.min(size.width, area.width), height: Math.min(size.height, area.height) }
  if (!pos) pos = { x: area.x + Math.round((area.width - size.width) / 2), y: area.y + Math.round((area.height - size.height) / 2) }
  // Replié dans la zone de travail
  return {
    ...size,
    x: Math.max(area.x, Math.min(pos.x, area.x + area.width - size.width)),
    y: Math.max(area.y, Math.min(pos.y, area.y + area.height - size.height))
  }
}

function focusWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function createMessageWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...initialBounds(),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: 'Nexus',
    // Fond opaque dans le thème courant : pas d'éclair blanc à l'ouverture (valeurs de --bg, styles/base.css)
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181c' : '#ffffff',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    // Dans la barre d'outils du lecteur (44 px ; place réservée par html.message-window.mac, styles/shell.css)
    trafficLightPosition: { x: 14, y: 15 },
    ...devIcon(),
    ...(!isMac ? { titleBarOverlay: { color: '#00000000', symbolColor: '#888888', height: 44 } } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  hardenWebContents(win.webContents)
  win.once('ready-to-show', () => win.show())
  // Fermeture pour de bon (la principale, elle, se masque) ; le rectangle sert aux prochaines fenêtres message
  win.on('close', () => saveMessageWindowBounds(win.getNormalBounds()))
  win.on('closed', () => {
    windows.delete(win.id)
    if (lastCreated === win) lastCreated = null
  })
  loadRenderer(win, '/message')
  lastCreated = win
  return win
}

/** Ouvre la conversation dans une fenêtre message, ou met au premier plan celle qui la montre déjà */
export function openMessageWindow(ctx: MessageWindowContext): void {
  const summary = (m: unknown): boolean =>
    !!m && typeof m === 'object' && typeof (m as MessageSummary).accountId === 'string' && typeof (m as MessageSummary).folder === 'string' && typeof (m as MessageSummary).uid === 'number'
  if (!ctx || typeof ctx.key !== 'string' || typeof ctx.accountId !== 'string' || typeof ctx.folder !== 'string' || !Array.isArray(ctx.messages) || !ctx.messages.every(summary))
    throw new Error(t.windowContextInvalid)
  const keys = new Set([ctx.key, ...ctx.messages.map(mkey)])
  for (const e of windows.values()) {
    if ([...keys].some((k) => e.keys.has(k))) return focusWindow(e.win)
  }
  const win = createMessageWindow()
  windows.set(win.id, { win, ctx, keys })
}

/** La fenêtre est-elle une fenêtre message ? */
export function isMessageWindow(win: BrowserWindow): boolean {
  return windows.has(win.id)
}

/**
 * Écriture confirmée par le serveur (`mail:patched`) : tient à jour le contexte de chaque fenêtre message (un rechargement,
 * ou une relecture après une erreur, repart d'un état exact) et ferme la fenêtre dont la conversation n'a plus aucun
 * message dans son dossier. La décision de fermer se prend ici, jamais sur une mise à jour optimiste de l'interface.
 */
export function patchMessageWindows({ accountId, folder, uids, flags, gone }: IpcEvents['mail:patched']): void {
  const keys = new Set(uids.map((uid) => mkey({ accountId, folder, uid })))
  for (const e of [...windows.values()]) {
    if (!e.ctx.messages.some((m) => keys.has(mkey(m)))) continue
    if (flags) e.ctx.messages = e.ctx.messages.map((m) => (keys.has(mkey(m)) ? { ...m, ...flags } : m))
    if (!gone) continue
    e.ctx.messages = e.ctx.messages.filter((m) => !keys.has(mkey(m)))
    const inFolder = e.ctx.messages.filter((m) => m.accountId === e.ctx.accountId && m.folder === e.ctx.folder)
    if (!inFolder.length) {
      e.win.close()
      continue
    }
    // Le message ouvert est parti : le plus récent du dossier le remplace
    if (keys.has(e.ctx.key)) e.ctx.key = mkey(inFolder.reduce((a, b) => (b.date >= a.date ? b : a)))
  }
}

/** Suppression d'un compte : ses fenêtres message disparaissent avec lui */
export function closeWindowsOf(accountId: string): void {
  for (const e of [...windows.values()]) if (e.ctx.accountId === accountId) e.win.close()
}

/** Fermeture réelle de la fenêtre principale (quitter, arrière-plan désactivé) : les fenêtres message partent avec elle */
export function closeAllMessageWindows(): void {
  for (const e of [...windows.values()]) e.win.close()
}

export function initWindows(h: { showMain: () => void }): void {
  hooks = h
  // Changement de langue : la principale se recharge elle-même (SettingsModule), les fenêtres message suivent
  onLanguageChange(() => {
    for (const e of windows.values()) e.win.webContents.reload()
  })
}

export const windowHandlers: Partial<Handlers> = {
  'window:openMessage': (ctx) => openMessageWindow(ctx),
  'window:navigateMain': (module, params) => {
    hooks?.showMain()
    emit('app:navigate', { module, params })
  }
}

// Handlers qui dépendent de la fenêtre appelante
handleFromWindow('window:context', (win) => (win ? (windows.get(win.id)?.ctx ?? null) : null))
handleFromWindow('window:close', (win) => {
  if (win && windows.has(win.id)) win.close()
})
