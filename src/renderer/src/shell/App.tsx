import { Suspense, useEffect } from 'react'
import { useMail } from '@/modules/mail/store'
import { useApp, useToasts } from '@/core/store'
import { invoke } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { Spinner } from '@/ui'
import { Toasts } from '@/ui/Toasts'
import { getModule, MODULES } from '@/modules/registry'
import { Sidebar } from './Sidebar'
import { CommandPalette } from './CommandPalette'
import { useThemeSync } from './theme'
import { common } from '@/core/i18n'

const announced = new Set<string>()

export function App() {
  const { ready, init, nav, navigate, reloadAccounts } = useApp()
  // Un message est en cours de rédaction : Mail reste monté (masqué) même si un autre module est actif
  const composing = useMail((s) => !!s.composer)
  useThemeSync()
  useEffect(() => {
    void init()
  }, [init])
  useIpcEvent('app:navigate', ({ module, params }) => navigate(module, params))
  useIpcEvent('accounts:changed', () => void reloadAccounts())
  // Nouvelle version : message durable avec l'action adaptée (une fois par version)
  useIpcEvent('app:update', (u) => {
    const ready = u.state === 'ready' || (u.mode === 'download' && u.state === 'available')
    if (!ready || !u.version || announced.has(u.version)) return
    announced.add(u.version)
    useToasts.getState().push(
      {
        kind: 'info',
        message: u.mode === 'install' ? common.updateReady(u.version ?? '') : common.updateAvailable(u.version ?? ''),
        action: {
          label: u.mode === 'install' ? common.restartInstall : common.download,
          run: () => void invoke('app:installUpdate')
        }
      },
      30_000
    )
  })

  if (!ready) {
    return (
      <div className="empty">
        <Spinner size={22} />
      </div>
    )
  }
  const mod = getModule(nav.module) ?? MODULES[0]
  const Component = mod.component
  const MailComponent = getModule('mail')?.component
  const keepMail = composing && mod.id !== 'mail' && !!MailComponent
  return (
    <div className="app">
      <Sidebar />
      <main className="module-host">
        <Suspense
          fallback={
            <div className="empty">
              <Spinner />
            </div>
          }
        >
          {/* Wrappers à clé stable : Mail n'est pas remonté en passant de actif à masqué (et inversement) */}
          {(mod.id === 'mail' || keepMail) && MailComponent && (
            <div key="mail" style={{ display: mod.id === 'mail' ? 'contents' : 'none' }} hidden={mod.id !== 'mail'}>
              <MailComponent />
            </div>
          )}
          {mod.id !== 'mail' && (
            <div key={mod.id} style={{ display: 'contents' }}>
              <Component />
            </div>
          )}
        </Suspense>
      </main>
      <CommandPalette />
      <Toasts />
    </div>
  )
}
