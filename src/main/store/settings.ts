import type { AppSettings } from '@shared/types'
import type { DeepPartial } from '@shared/ipc'
import { JsonFile } from './jsonFile'

export const DEFAULT_MODULES = ['mail', 'calendar', 'contacts', 'tasks', 'kchat', 'kdrive', 'assistant', 'today', 'settings']

export function defaultSettings(): AppSettings {
  return {
    theme: 'system',
    density: 'comfortable',
    language: 'system',
    modules: DEFAULT_MODULES.map((id) => ({ id, enabled: true })),
    mail: {
      loadRemoteImages: false,
      trustedSendersImages: true,
      markAsReadDelayMs: 800,
      pageSize: 50,
      notifications: true,
      pollIntervalSec: 120,
      threading: true,
      deleteInvitesAfterReply: true,
      quotedHistory: 'collapsed',
      replyTracking: { enabled: false, excludedAccounts: [], days: 30, workDays: 3, notifications: true, ai: false }
    },
    calendar: {
      weekStartsOn: 1,
      defaultView: 'week',
      dayStartHour: 7,
      dayEndHour: 21,
      hiddenCalendars: [],
      categories: [],
      defaultCategory: ''
    },
    ai: {
      provider: 'none',
      ollamaUrl: 'http://localhost:11434',
      spam: { enabled: false, excludedAccounts: [], autoMove: false },
      triage: { enabled: false, excludedAccounts: [] },
      semantic: { enabled: false, excludedAccounts: [] }
    },
    kchat: { team: '', notifications: 'mentions' },
    background: { runInBackground: true, launchAtLogin: false },
    updates: { auto: true }
  }
}

const file = new JsonFile<AppSettings>('settings.json', defaultSettings)

function deepMerge<T>(base: T, patch: DeepPartial<T> | undefined): T {
  if (patch === undefined || patch === null) return base
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return patch as T
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === undefined) continue
    const cur = out[k]
    out[k] =
      cur && typeof cur === 'object' && !Array.isArray(cur) && v && typeof v === 'object' && !Array.isArray(v)
        ? deepMerge(cur, v as DeepPartial<typeof cur>)
        : v
  }
  return out as T
}

export function getSettings(): AppSettings {
  // Fusion avec les valeurs par défaut : les nouveaux réglages apparaissent sans migration
  const merged = deepMerge(defaultSettings(), file.read() as DeepPartial<AppSettings>)
  // Ajoute les modules apparus depuis la dernière sauvegarde
  for (const id of DEFAULT_MODULES) {
    if (!merged.modules.some((m) => m.id === id)) merged.modules.push({ id, enabled: true })
  }
  return merged
}

export function updateSettings(patch: DeepPartial<AppSettings>): AppSettings {
  const next = deepMerge(getSettings(), patch)
  file.write(next)
  return next
}
