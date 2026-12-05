import { create } from 'zustand'
import type { DeepPartial } from '@shared/ipc'
import type { Account, AppSettings } from '@shared/types'
import { invoke } from './ipc'
import { isMessageWindow, navigateMain } from './window'

export interface NavState {
  module: string
  /** Paramètres ponctuels (ex. ouvrir un message, créer un événement) ; consommés par le module */
  params?: Record<string, string | number>
  /** Incrémenté à chaque navigation pour que les modules réagissent même si les paramètres sont identiques */
  seq: number
}

interface AppState {
  ready: boolean
  accounts: Account[]
  settings: AppSettings | undefined
  nav: NavState
  paletteOpen: boolean
  init: () => Promise<void>
  reloadAccounts: () => Promise<void>
  updateSettings: (patch: DeepPartial<AppSettings>) => Promise<void>
  navigate: (module: string, params?: Record<string, string | number>) => void
  setPaletteOpen: (open: boolean) => void
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  accounts: [],
  settings: undefined,
  nav: { module: 'mail', seq: 0 },
  paletteOpen: false,

  init: async () => {
    const [accounts, settings] = await Promise.all([invoke('accounts:list'), invoke('app:getSettings')])
    set({ accounts, settings, ready: true, nav: { module: accounts.length ? 'mail' : 'settings', seq: 0 } })
  },

  reloadAccounts: async () => set({ accounts: await invoke('accounts:list') }),

  updateSettings: async (patch) => set({ settings: await invoke('app:updateSettings', patch) }),

  navigate: (module, params) => {
    // Fenêtre message : les modules n'existent que dans la fenêtre principale, qui est montrée et reçoit la navigation
    if (isMessageWindow) return void navigateMain(module, params).catch(() => undefined)
    if (module === 'command-palette') return set({ paletteOpen: true })
    set({ nav: { module, params, seq: get().nav.seq + 1 } })
  },

  setPaletteOpen: (paletteOpen) => set({ paletteOpen })
}))

export const useSettings = (): AppSettings => useApp((s) => s.settings!)
export const useAccounts = (): Account[] => useApp((s) => s.accounts)

// ───────────────────────────── Notifications internes (toasts) ─────────────────────────────

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'error'
  message: string
  action?: { label: string; run: () => void }
}

interface ToastState {
  toasts: Toast[]
  push: (t: Omit<Toast, 'id'>, ms?: number) => void
  dismiss: (id: number) => void
}

let toastId = 0
export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t, ms = 4500) => {
    const id = ++toastId
    set({ toasts: [...get().toasts, { ...t, id }] })
    setTimeout(() => get().dismiss(id), ms)
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) })
}))

export const toast = {
  info: (message: string, action?: Toast['action']) => useToasts.getState().push({ kind: 'info', message, action }),
  success: (message: string, action?: Toast['action']) => useToasts.getState().push({ kind: 'success', message, action }),
  error: (err: unknown) =>
    useToasts.getState().push({ kind: 'error', message: err instanceof Error ? err.message : String(err) }, 7000)
}
