import { lazy } from 'react'
import { Settings, UserPlus } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import { t } from './i18n'

export const settingsModule: ModuleDefinition = {
  id: 'settings',
  label: t.label,
  icon: Settings,
  shortcut: '⌘,',
  required: true,
  bottom: true,
  component: lazy(() => import('./SettingsModule')),
  commands: [
    {
      id: 'settings:add-account',
      label: t.cmdAddAccount,
      icon: UserPlus,
      keywords: t.cmdAddAccountKeywords,
      run: () => useApp.getState().navigate('settings', { section: 'accounts', action: 'add' })
    }
  ]
}
