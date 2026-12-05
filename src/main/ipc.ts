import { BrowserWindow, ipcMain } from 'electron'
import type { Handlers, IpcArgs, IpcChannel, IpcEvents, IpcResponse, IpcResult } from '@shared/ipc'
import { t } from './i18n-app'

/** Canaux déjà enregistrés (registerHandlers et handleFromWindow) : un canal n'a qu'un handler */
const seen = new Set<string>()

function claim(channel: string): void {
  if (seen.has(channel)) throw new Error(`Canal IPC déclaré deux fois : ${channel}`)
  seen.add(channel)
}

/** Enveloppe commune des réponses : Electron perd le message des erreurs levées, on le transporte explicitement */
async function respond(channel: string, run: () => unknown): Promise<IpcResponse<unknown>> {
  try {
    return { ok: true, data: await run() }
  } catch (err) {
    const e = err as Error & { code?: string; responseText?: string }
    console.error(`[ipc] ${channel}`, e)
    return { ok: false, error: humanizeError(e), code: e.code }
  }
}

/**
 * Enregistre les handlers de chaque service. Chaque service exporte un `Partial<Handlers>` ;
 * on vérifie au démarrage qu'aucun canal n'est déclaré deux fois.
 */
export function registerHandlers(...groups: Partial<Handlers>[]): void {
  for (const group of groups) {
    for (const [channel, fn] of Object.entries(group) as [IpcChannel, (...a: unknown[]) => unknown][]) {
      claim(channel)
      ipcMain.handle(channel, (_event, ...args: unknown[]) => respond(channel, () => fn(...args)))
    }
  }
}

/**
 * Handler qui connaît la fenêtre appelante (fenêtres secondaires : contexte, fermeture).
 * Même enveloppe et même détection de doublon que `registerHandlers`.
 */
export function handleFromWindow<K extends IpcChannel>(
  channel: K,
  fn: (win: BrowserWindow | null, ...args: IpcArgs<K>) => IpcResult<K> | Promise<IpcResult<K>>
): void {
  claim(channel)
  ipcMain.handle(channel, (event, ...args: unknown[]) => respond(channel, () => fn(BrowserWindow.fromWebContents(event.sender), ...(args as IpcArgs<K>))))
}

/** Diffuse un événement à toutes les fenêtres (principale et fenêtres message) */
export function emit<E extends keyof IpcEvents>(event: E, payload: IpcEvents[E]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(`event:${event}`, payload)
  }
}

function humanizeError(e: Error & { code?: string; responseText?: string; responseCode?: number; authenticationFailed?: boolean }): string {
  if (e.authenticationFailed || e.responseCode === 535 || /AUTHENTICATIONFAILED|Invalid credentials|\b535\b/i.test(e.responseText ?? ''))
    return t.authRefused
  if (e.code === 'ENOTFOUND') return t.serverNotFound
  if (e.code === 'ECONNREFUSED') return t.connRefused
  if (e.code === 'ETIMEDOUT' || e.code === 'ETIMEOUT') return t.serverTimeout
  if (e.code === 'NoConnection') return t.connLost
  return e.responseText || e.message || String(e)
}
