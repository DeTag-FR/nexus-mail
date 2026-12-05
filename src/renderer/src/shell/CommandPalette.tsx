import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useApp, useSettings } from '@/core/store'
import { useHotkey } from '@/core/hooks'
import type { PaletteCommand } from '@/core/modules'
import { MODULES } from '@/modules/registry'
import { common } from '@/core/i18n'

/** Palette ⌘K : navigation + commandes déclarées par les modules */
export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, navigate } = useApp()
  const settings = useSettings()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useHotkey('mod+k', () => setPaletteOpen(!paletteOpen), { allowInInputs: true })

  const commands = useMemo<PaletteCommand[]>(() => {
    const enabled = new Set(settings.modules.filter((m) => m.enabled).map((m) => m.id))
    const mods = MODULES.filter((m) => enabled.has(m.id) || m.required)
    return [
      ...mods.map((m) => ({ id: `go:${m.id}`, label: common.goTo(m.label), icon: m.icon, shortcut: m.shortcut, run: () => navigate(m.id) })),
      ...mods.flatMap((m) => m.commands ?? [])
    ]
  }, [settings.modules, navigate])

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase()
    if (!n) return commands
    return commands.filter((c) => `${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(n))
  }, [q, commands])

  useEffect(() => {
    if (paletteOpen) {
      setQ('')
      setSel(0)
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [paletteOpen])
  useEffect(() => setSel(0), [q])

  if (!paletteOpen) return null
  const run = (c?: PaletteCommand): void => {
    if (!c) return
    setPaletteOpen(false)
    c.run()
  }
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setPaletteOpen(false)}>
      <div className="modal palette" style={{ width: 560 }}>
        <div className="palette-input">
          <Search size={17} className="faint" />
          <input
            ref={inputRef}
            className="input-bare grow"
            placeholder={common.paletteSearch}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, filtered.length - 1))
              else if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0))
              else if (e.key === 'Enter') run(filtered[sel])
              else if (e.key === 'Escape') setPaletteOpen(false)
              else return
              e.preventDefault()
            }}
          />
        </div>
        <div className="palette-list">
          {filtered.map((c, i) => (
            <button key={c.id} className={`palette-item ${i === sel ? 'sel' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => run(c)}>
              {c.icon && <c.icon size={16} />}
              <span className="grow">{c.label}</span>
              {c.shortcut && <span className="kbd">{c.shortcut}</span>}
            </button>
          ))}
          {filtered.length === 0 && <div className="faint" style={{ padding: 16 }}>{common.paletteEmpty}</div>}
        </div>
      </div>
    </div>,
    document.body
  )
}
