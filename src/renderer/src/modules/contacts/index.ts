import { lazy } from 'react'
import { BookUser, UserPlus } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import { t } from './i18n'

export const contactsModule: ModuleDefinition = {
  id: 'contacts',
  label: t.label,
  icon: BookUser,
  shortcut: '⌘3',
  component: lazy(() => import('./ContactsModule')),
  commands: [
    {
      id: 'contacts:new',
      label: t.cmdNew,
      icon: UserPlus,
      keywords: t.cmdNewKeywords,
      shortcut: '⇧⌘C',
      run: () => useApp.getState().navigate('contacts', { action: 'new' })
    }
  ]
}
