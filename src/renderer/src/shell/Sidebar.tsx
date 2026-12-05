import { useEffect } from 'react'
import { useApp, useSettings } from '@/core/store'
import { invoke, isMac } from '@/core/ipc'
import type { ModuleDefinition } from '@/core/modules'
import { MODULES } from '@/modules/registry'

function RailItem({ m, active }: { m: ModuleDefinition; active: boolean }) {
  const navigate = useApp((s) => s.navigate)
  const badge = m.useBadge?.()
  return (
    <button className={`rail-item no-drag ${active ? 'active' : ''}`} onClick={() => navigate(m.id)} title={`${m.label}${m.shortcut ? '  ' + m.shortcut : ''}`}>
      <m.icon size={20} strokeWidth={active ? 2.2 : 1.8} />
      <span className="rail-label">{m.label}</span>
      {!!badge && <span className="rail-badge">{badge > 99 ? '99+' : badge}</span>}
    </button>
  )
}

/** Pastille de l'icône de l'application (Dock) : somme des badges des modules (liste fixe : ordre des hooks stable) */
function DockBadge() {
  const total = MODULES.reduce((n, m) => n + (m.useBadge?.() ?? 0), 0)
  useEffect(() => {
    void invoke('app:setBadge', total).catch(() => undefined)
  }, [total])
  return null
}

export function Sidebar() {
  const settings = useSettings()
  const current = useApp((s) => s.nav.module)
  const ordered = settings.modules
    .filter((s) => s.enabled)
    .map((s) => MODULES.find((m) => m.id === s.id))
    .filter((m): m is ModuleDefinition => !!m)
  const top = ordered.filter((m) => !m.bottom)
  const bottom = MODULES.filter((m) => m.bottom && (m.required || ordered.includes(m)))
  return (
    <nav className={`rail drag ${isMac ? 'mac' : ''}`} style={{ paddingTop: isMac ? 48 : 12 }}>
      <DockBadge />
      {top.map((m) => (
        <RailItem key={m.id} m={m} active={current === m.id} />
      ))}
      <div className="spacer" />
      {bottom.map((m) => (
        <RailItem key={m.id} m={m} active={current === m.id} />
      ))}
    </nav>
  )
}
