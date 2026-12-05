import { lazy } from 'react'
import { ListTodo, Plus } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import { useTasksBadge } from './badge'
import { t } from './i18n'

export const tasksModule: ModuleDefinition = {
  id: 'tasks',
  label: t.label,
  icon: ListTodo,
  component: lazy(() => import('./TasksModule')),
  useBadge: useTasksBadge,
  commands: [
    {
      id: 'tasks:new',
      label: t.cmdNew,
      icon: Plus,
      keywords: t.cmdNewKeywords,
      run: () => useApp.getState().navigate('tasks', { action: 'new' })
    }
  ]
}
