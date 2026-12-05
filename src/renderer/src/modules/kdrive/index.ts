import { lazy } from 'react'
import { HardDrive } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import { t } from './i18n'

export const kdriveModule: ModuleDefinition = {
  id: 'kdrive',
  label: 'kDrive',
  icon: HardDrive,
  component: lazy(() => import('./KdriveModule')),
  commands: [
    {
      id: 'kdrive:open',
      label: t.cmdOpen,
      icon: HardDrive,
      keywords: t.cmdOpenKeywords,
      run: () => useApp.getState().navigate('kdrive')
    }
  ]
}
