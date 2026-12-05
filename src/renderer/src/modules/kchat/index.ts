import { lazy } from 'react'
import { MessagesSquare, MessageSquarePlus } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import { useIpcEvent } from '@/core/hooks'
import { useKchat } from './store'
import { t } from './i18n'

export const kchatModule: ModuleDefinition = {
  id: 'kchat',
  label: 'kChat',
  icon: MessagesSquare,
  shortcut: '⌘4',
  component: lazy(() => import('./KchatModule')),
  useBadge: () => {
    const badge = useKchat((s) => s.badge)
    useIpcEvent('kchat:changed', (p) => useKchat.getState().setBadge(p.unread))
    return badge || undefined
  },
  commands: [
    {
      id: 'kchat:open',
      label: t.cmdOpen,
      icon: MessagesSquare,
      keywords: t.cmdOpenKeywords,
      run: () => useApp.getState().navigate('kchat')
    },
    {
      id: 'kchat:dm',
      label: t.cmdDm,
      icon: MessageSquarePlus,
      keywords: t.cmdDmKeywords,
      run: () => useApp.getState().navigate('kchat', { action: 'dm' })
    }
  ]
}
