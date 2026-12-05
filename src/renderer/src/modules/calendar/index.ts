import { lazy } from 'react'
import { CalendarDays, CalendarPlus } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import { t } from './i18n'

export const calendarModule: ModuleDefinition = {
  id: 'calendar',
  label: t.label,
  icon: CalendarDays,
  shortcut: '⌘2',
  component: lazy(() => import('./CalendarModule')),
  commands: [
    {
      id: 'calendar:new',
      label: t.cmdNew,
      icon: CalendarPlus,
      keywords: t.cmdNewKeywords,
      shortcut: '⇧⌘E',
      run: () => useApp.getState().navigate('calendar', { action: 'new' })
    },
    { id: 'calendar:today', label: t.cmdToday, icon: CalendarDays, run: () => useApp.getState().navigate('calendar', { action: 'today' }) }
  ]
}
