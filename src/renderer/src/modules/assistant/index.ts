import { lazy } from 'react'
import { Sparkles, SquarePen } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import { useAssistant } from './store'
import { t } from './i18n'

export const assistantModule: ModuleDefinition = {
  id: 'assistant',
  label: t.label,
  icon: Sparkles,
  component: lazy(() => import('./AssistantModule')),
  commands: [
    {
      id: 'assistant:open',
      label: t.cmdOpen,
      icon: Sparkles,
      keywords: t.cmdOpenKeywords,
      run: () => useApp.getState().navigate('assistant')
    },
    {
      id: 'assistant:new',
      label: t.cmdNew,
      icon: SquarePen,
      keywords: t.cmdNewKeywords,
      run: () => {
        useAssistant.getState().reset()
        useApp.getState().navigate('assistant')
      }
    }
  ]
}
