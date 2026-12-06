import { lazy } from 'react'
import { Sun } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import { t } from './i18n'

export const todayModule: ModuleDefinition = {
  id: 'today',
  label: t.label,
  icon: Sun,
  component: lazy(() => import('./TodayModule')),
  commands: [
    {
      id: 'today:open',
      label: t.cmdOpen,
      icon: Sun,
      keywords: t.cmdKeywords,
      run: () => useApp.getState().navigate('today')
    }
  ]
}
