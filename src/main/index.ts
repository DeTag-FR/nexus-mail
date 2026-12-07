import { app, BrowserWindow, Menu } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { registerHandlers, emit } from './ipc'
import { appHandlers, applyTheme } from './services/app'
import { accountsHandlers } from './services/accounts'
import { mailHandlers } from './services/mail/mail'
import { contactsHandlers } from './services/contacts'
import { calendarHandlers } from './services/calendar'
import { tasksHandlers } from './services/tasks'
import { infomaniakHandlers } from './services/infomaniak/api'
import { infomaniakSetupHandlers } from './services/infomaniak/setup'
import { aiHandlers } from './services/ai'
import { kchatHandlers, startKchatWatcher } from './services/kchat'
import { swissTransferHandlers } from './services/swisstransfer'
import { shortenerHandlers } from './services/infomaniak/shortener'
import { kdriveHandlers } from './services/kdrive'
import { inviteHandlers } from './services/invites'
import { startUpdates, updateHandlers } from './services/updates'
import { startMailWatcher, stopMailWatcher } from './services/mail/watcher'
import { startReplyTracking, stopReplyTracking, trackingHandlers } from './services/mail/tracking'
import { spamHandlers, startSpamDetection, stopSpamDetection } from './services/mail/spam'
import { startTriage, stopTriage, triageHandlers } from './services/mail/triage'
import { semanticHandlers, startSemantic } from './services/mail/semantic'
import { closeAllImap } from './services/mail/imapPool'
import { buildMenu } from './menu'
import { getSettings } from './store/settings'
import { loadSecrets, migrateAccounts } from './store/accounts'
import { applyLanguage, onLanguageChange } from './i18n'
import { canHideWindow, hasTray, hintRunningInBackground, initBackground, isQuitting, markQuitting, startedHidden } from './background'
import { closeAllMessageWindows, devIcon, hardenWebContents, initWindows, loadRenderer, windowHandlers } from './windows'

/**
 * Point d'entrée du processus principal.
 * Pour ajouter un service : créez `services/<nom>.ts` exportant un `Partial<Handlers>` et ajoutez-le ci-dessous.
 */
registerHandlers(appHandlers, accountsHandlers, mailHandlers, contactsHandlers, calendarHandlers, tasksHandlers, infomaniakHandlers, infomaniakSetupHandlers, aiHandlers, kchatHandlers, swissTransferHandlers, shortenerHandlers, kdriveHandlers, inviteHandlers, updateHandlers, windowHandlers, trackingHandlers, spamHandlers, triageHandlers, semanticHandlers)

let mainWindow: BrowserWindow | null = null

/** Affiche la fenêtre (la recrée si besoin) : notifications, icône de la barre des menus, seconde instance, Dock */
function showWindow(): void {
  if (!mainWindow) createWindow(true)
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createWindow(visible = true): void {
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    show: false,
    title: 'Nexus',
    backgroundColor: '#00000000',
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    // Dans la barre des modules (84 px sur macOS, voir .rail.mac de shell.css)
    trafficLightPosition: { x: 14, y: 18 },
    ...devIcon(),
    ...(isMac ? { vibrancy: 'sidebar' as const, visualEffectState: 'active' as const } : {}),
    ...(!isMac ? { titleBarOverlay: { color: '#00000000', symbolColor: '#888888', height: 44 } } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true
    }
  })

  mainWindow.once('ready-to-show', () => {
    if (visible) mainWindow?.show()
  })

  // Fermer la fenêtre la masque : Nexus continue de vérifier mails et kChat et de notifier.
  // Quitter vraiment : ⌘Q / menu Quitter / icône de la barre des menus ou de la zone de notification.
  mainWindow.on('close', (e) => {
    if (isQuitting() || !canHideWindow()) {
      // Fermeture réelle : les fenêtres message partent avec la principale
      closeAllMessageWindows()
      return
    }
    e.preventDefault()
    // macOS : sortir d'abord du plein écran, sinon il reste un espace noir
    if (mainWindow?.isFullScreen()) {
      mainWindow.once('leave-full-screen', () => mainWindow?.hide())
      mainWindow.setFullScreen(false)
    } else mainWindow?.hide()
    hintRunningInBackground()
  })
  // Windows : fermeture de session / arrêt du PC → laisser la fenêtre se fermer
  mainWindow.on('session-end', () => markQuitting())

  // Liens externes dans le navigateur, jamais de navigation dans l'application (commun à toutes les fenêtres, windows.ts)
  hardenWebContents(mainWindow.webContents)
  loadRenderer(mainWindow)

  mainWindow.on('closed', () => (mainWindow = null))
}

app.setName('Nexus')

// Windows : identifiant requis pour que les notifications système s'affichent. L'installateur NSIS crée
// le raccourci du menu Démarrer avec cet identifiant (appId) ; en développement, on utilise l'exécutable.
if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'app.nexus.mail' : process.execPath)

// Une seule instance : relancer Nexus (ou cliquer son raccourci) réaffiche la fenêtre existante
if (!app.requestSingleInstanceLock()) {
  console.log('Nexus est déjà ouvert : la fenêtre existante est réaffichée (fermez-le complètement pour lancer une autre version).')
  app.exit(0)
}
app.on('second-instance', () => {
  if (app.isReady()) showWindow()
})

app.whenReady().then(async () => {
  // En développement, l'icône du Dock serait celle d'Electron (l'app empaquetée utilise build/icon.icns)
  const dockIcon = join(app.getAppPath(), 'build/icon.png')
  if (!app.isPackaged && process.platform === 'darwin' && existsSync(dockIcon)) app.dock?.setIcon(dockIcon)
  applyTheme()
  applyLanguage()
  try {
    migrateAccounts()
  } catch (e) {
    console.warn('Migration des comptes impossible :', e)
  }
  // Secrets déchiffrés une fois (API asynchrone du trousseau) avant toute connexion aux serveurs
  try {
    await loadSecrets()
  } catch (e) {
    console.warn('Lecture des secrets impossible :', e)
  }
  Menu.setApplicationMenu(buildMenu(() => mainWindow))
  onLanguageChange(() => Menu.setApplicationMenu(buildMenu(() => mainWindow)))
  // L'icône doit exister avant de décider de démarrer masqué : sans elle, la fenêtre serait introuvable
  initBackground({ show: showWindow, getWindow: () => mainWindow })
  initWindows({ showMain: showWindow })
  createWindow(!(startedHidden() && getSettings().background.runInBackground && (process.platform === 'darwin' || hasTray())))
  startKchatWatcher((channelId) => {
    showWindow()
    emit('app:navigate', { module: 'kchat', params: { channel: channelId } })
  })
  startUpdates(showWindow)
  startMailWatcher((message) => {
    showWindow()
    emit('app:navigate', { module: 'mail', params: { accountId: message.accountId, folder: message.folder, uid: message.uid } })
  })
  // Suivi des réponses : clic sur une notification → la vue « En attente de réponse » (ou « À répondre ») du compte
  startReplyTracking((accountId, folder) => {
    showWindow()
    emit('app:navigate', { module: 'mail', params: { accountId, folder } })
  })
  // Repérage des spams par l'IA (désactivé par défaut : rien ne part tant que le réglage n'est pas activé)
  startSpamDetection()
  // Tri des mails par l'IA (désactivé par défaut, comme le repérage des spams)
  startTriage()
  // Recherche par sens dans les mails (désactivée par défaut : aucun texte n'est envoyé tant que le réglage n'est pas activé)
  startSemantic()
  // macOS : clic sur l'icône du Dock → réafficher la fenêtre masquée
  // (l'événement arrive aussi au lancement : on l'ignore quand Nexus démarre masqué à l'ouverture de session)
  const launchedAt = Date.now()
  const hiddenStart = startedHidden()
  app.on('activate', () => {
    if (hiddenStart && Date.now() - launchedAt < 3000) return
    showWindow()
  })
})

app.on('window-all-closed', () => {
  // Arrière-plan : la fenêtre n'est que masquée ; sinon, comportement habituel (Windows quitte, macOS reste dans le Dock)
  if (process.platform !== 'darwin' && !getSettings().background.runInBackground) app.quit()
})

app.on('before-quit', () => {
  markQuitting()
  stopMailWatcher()
  stopReplyTracking()
  stopSpamDetection()
  stopTriage()
  void closeAllImap()
})
