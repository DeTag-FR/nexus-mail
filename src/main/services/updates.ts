import { app, Notification, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { Handlers } from '@shared/ipc'
import type { UpdateStatus } from '@shared/types'
import { emit } from '../ipc'
import { getSettings } from '../store/settings'
import { markQuitting } from '../background'
import { t } from '../i18n-app'

/**
 * Mises à jour depuis les GitHub Releases du dépôt public (publiées par .github/workflows/release.yml).
 * - Windows : electron-updater télécharge la nouvelle version puis l'installe au redémarrage (latest.yml).
 * - macOS : sans certificat Developer ID, Squirrel.Mac refuse d'installer une mise à jour (signature ad hoc).
 *   On interroge donc l'API GitHub et on propose de télécharger le .dmg de la bonne architecture.
 * Rien n'est envoyé hormis la requête vers GitHub (aucune donnée de l'utilisateur).
 */

const REPO = 'DeTag-FR/nexus-mail'
const RELEASES_URL = `https://github.com/${REPO}/releases/latest`
const EVERY = 6 * 60 * 60_000
const isWin = process.platform === 'win32'

let status: UpdateStatus = { current: app.getVersion(), state: 'idle', mode: isWin ? 'install' : 'download' }
let timer: NodeJS.Timeout | undefined
let notifiedVersion: string | undefined
let onShow: (() => void) | undefined

function set(patch: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, ...patch }
  emit('app:update', status)
  return status
}

/** a > b pour des versions « 1.2.3 » (suffixes de préversion ignorés) */
export function isNewer(a: string, b: string): boolean {
  const parse = (v: string): number[] => v.replace(/^v/i, '').split(/[-+]/)[0].split('.').map((n) => Number(n) || 0)
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  }
  return false
}

/** Seuls des liens GitHub (page de la version, fichier .dmg) sont ouverts */
function openRelease(url: string | undefined): void {
  void shell.openExternal(url && /^https:\/\/github\.com\//.test(url) ? url : RELEASES_URL)
}

function notify(version: string): void {
  if (notifiedVersion === version || !Notification.isSupported()) return
  notifiedVersion = version
  const n = new Notification({
    title: t.updateTitle(version),
    body: isWin ? t.updateBodyWin : t.updateBodyOther
  })
  n.on('click', () => {
    if (!isWin) openRelease(status.url)
    else onShow?.()
  })
  n.show()
}

// ───────────── macOS (et autres) : simple vérification via l'API GitHub ─────────────

interface GhRelease {
  tag_name: string
  html_url: string
  draft: boolean
  prerelease: boolean
  assets: { name: string; browser_download_url: string }[]
}

async function checkGithub(): Promise<UpdateStatus> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Nexus' },
    signal: AbortSignal.timeout(20_000)
  })
  if (res.status === 404) return set({ state: 'none', version: undefined, url: undefined })
  if (!res.ok) throw new Error(t.githubStatus(res.status))
  const rel = (await res.json()) as GhRelease
  const version = rel.tag_name.replace(/^v/i, '')
  if (rel.draft || rel.prerelease || !isNewer(version, status.current)) return set({ state: 'none', version: undefined, url: undefined })
  // electron-builder : « Nexus-1.2.3-arm64.dmg » (Apple Silicon) et « Nexus-1.2.3.dmg » (Intel)
  const dmgs = rel.assets.filter((a) => a.name.toLowerCase().endsWith('.dmg'))
  const dmg = process.arch === 'arm64' ? dmgs.find((a) => /-arm64\.dmg$/i.test(a.name)) : dmgs.find((a) => !/-arm64\.dmg$/i.test(a.name))
  const next = set({ state: 'available', version, url: dmg?.browser_download_url ?? rel.html_url })
  notify(version)
  return next
}

// ───────────── Windows : electron-updater ─────────────

let wired = false
function wireWindows(): void {
  if (wired) return
  wired = true
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => set({ state: 'checking', error: undefined }))
  autoUpdater.on('update-not-available', () => set({ state: 'none', version: undefined, percent: undefined }))
  autoUpdater.on('update-available', (info) => set({ state: 'downloading', version: info.version, percent: 0, url: RELEASES_URL }))
  autoUpdater.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (info) => {
    set({ state: 'ready', version: info.version, percent: 100 })
    notify(info.version)
  })
  autoUpdater.on('error', (e) => set({ state: 'error', error: e?.message ?? String(e) }))
}

async function check(): Promise<UpdateStatus> {
  if (!app.isPackaged) return set({ state: 'disabled' })
  if (status.state === 'downloading' || status.state === 'ready') return status
  try {
    if (isWin) {
      wireWindows()
      await autoUpdater.checkForUpdates()
      return status
    }
    set({ state: 'checking', error: undefined })
    return await checkGithub()
  } catch (e) {
    return set({ state: 'error', error: (e as Error).message })
  }
}

/** Au démarrage : première vérification après 30 s, puis toutes les 6 h (si le réglage l'autorise) */
export function startUpdates(show: () => void): void {
  onShow = show
  if (!app.isPackaged) {
    status = { ...status, state: 'disabled' }
    return
  }
  const tick = (): void => {
    if (getSettings().updates.auto) void check()
  }
  setTimeout(tick, 30_000)
  timer = setInterval(tick, EVERY)
}

app.on('before-quit', () => timer && clearInterval(timer))

export const updateHandlers: Partial<Handlers> = {
  'app:updateStatus': () => status,
  'app:checkUpdates': () => check(),
  'app:installUpdate': async () => {
    if (isWin && status.state === 'ready') {
      markQuitting()
      autoUpdater.quitAndInstall()
      return
    }
    openRelease(status.url)
  }
}
