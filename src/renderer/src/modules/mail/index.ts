import { lazy } from 'react'
import { CloudUpload, Mail, PenSquare, Scissors, Search } from 'lucide-react'
import type { ModuleDefinition } from '@/core/modules'
import { useApp } from '@/core/store'
import type { MailFolder } from '@shared/types'
import { useMail } from './store'
import './spam'
import { t } from './i18n'

function inboxUnread(list: MailFolder[] | undefined): number {
  return list?.find((f) => f.specialUse === 'inbox')?.unread ?? 0
}

export const mailModule: ModuleDefinition = {
  id: 'mail',
  label: t.label,
  icon: Mail,
  shortcut: '⌘1',
  component: lazy(() => import('./MailModule')),
  useBadge: () => useMail((s) => Object.values(s.folders).reduce((sum, f) => sum + inboxUnread(f), 0)),
  commands: [
    {
      id: 'mail:compose',
      label: t.cmdCompose,
      icon: PenSquare,
      keywords: t.cmdComposeKeywords,
      shortcut: '⌘N',
      run: () => {
        useApp.getState().navigate('mail')
        useMail.getState().openComposer({})
      }
    },
    {
      id: 'mail:search',
      label: t.cmdSearch,
      icon: Search,
      run: () => {
        useApp.getState().navigate('mail')
        setTimeout(() => window.dispatchEvent(new Event('nexus:mail-search')), 50)
      }
    },
    {
      id: 'tools:shortlink',
      label: t.cmdShortlink,
      icon: Scissors,
      keywords: t.cmdShortlinkKeywords,
      run: () => void import('./ShortLinkDialog').then((m) => m.openShortLinkDialog())
    },
    {
      id: 'tools:swisstransfer',
      label: t.cmdSwiss,
      icon: CloudUpload,
      keywords: t.cmdSwissKeywords,
      run: () => void import('./SwissTransferDialog').then((m) => m.openSwissTransferDialog())
    }
  ]
}
