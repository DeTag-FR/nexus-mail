import { contextBridge, ipcRenderer } from 'electron'
import type { PreloadApi } from '@shared/ipc'

/** Seul pont entre l'interface et Node : deux fonctions typées (+ plateforme et langue), rien d'autre n'est exposé. */
const api: PreloadApi = {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (event, listener) => {
    const wrapped = (_e: Electron.IpcRendererEvent, payload: unknown): void => listener(payload as never)
    ipcRenderer.on(`event:${event}`, wrapped)
    return () => ipcRenderer.removeListener(`event:${event}`, wrapped)
  },
  platform: process.platform,
  // Lecture synchrone : la langue doit être connue avant le chargement des modules de l'interface
  lang: ipcRenderer.sendSync('nexus:lang')
}

contextBridge.exposeInMainWorld('nexus', api)
