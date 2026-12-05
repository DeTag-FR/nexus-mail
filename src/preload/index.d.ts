import type { PreloadApi } from '../shared/ipc'

declare global {
  interface Window {
    nexus: PreloadApi
  }
}

export {}
