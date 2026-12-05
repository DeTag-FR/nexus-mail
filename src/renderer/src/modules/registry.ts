import type { ModuleDefinition } from '@/core/modules'
import { mailModule } from './mail'
import { calendarModule } from './calendar'
import { contactsModule } from './contacts'
import { tasksModule } from './tasks'
import { kchatModule } from './kchat'
import { kdriveModule } from './kdrive'
import { assistantModule } from './assistant'
import { settingsModule } from './settings'

/**
 * Registre des modules. L'ordre ici est l'ordre par défaut ;
 * l'utilisateur peut le modifier dans Réglages › Modules.
 */
export const MODULES: ModuleDefinition[] = [mailModule, calendarModule, contactsModule, tasksModule, kchatModule, kdriveModule, assistantModule, settingsModule]

export function getModule(id: string): ModuleDefinition | undefined {
  return MODULES.find((m) => m.id === id)
}
