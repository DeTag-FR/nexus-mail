import { ArrowDown, ArrowUp } from 'lucide-react'
import { useApp, useSettings } from '@/core/store'
import { IconButton, Toggle } from '@/ui'
import { MODULES } from '@/modules/registry'
import { t } from './i18n'

export function ModulesSection() {
  const s = useSettings()
  const update = useApp((st) => st.updateSettings)
  const list = s.modules.filter((m) => MODULES.some((d) => d.id === m.id && !d.bottom))
  const move = (i: number, dir: -1 | 1): void => {
    const next = [...list]
    const j = i + dir
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    const rest = s.modules.filter((m) => !next.some((n) => n.id === m.id))
    void update({ modules: [...next, ...rest] })
  }
  return (
    <>
      <h2>{t.secModules}</h2>
      <p className="muted" style={{ marginTop: 0 }}>{t.modulesHint}</p>
      <div className="settings-list">
        {list.map((m, i) => {
          const def = MODULES.find((d) => d.id === m.id)!
          return (
            <div key={m.id} className="settings-list-item">
              <def.icon size={18} className="muted" />
              <span className="grow" style={{ fontWeight: 550 }}>{def.label}</span>
              <IconButton icon={ArrowUp} size="sm" label={t.moveUp} disabled={i === 0} onClick={() => move(i, -1)} />
              <IconButton icon={ArrowDown} size="sm" label={t.moveDown} disabled={i === list.length - 1} onClick={() => move(i, 1)} />
              <Toggle
                checked={m.enabled}
                label={t.enableModule(def.label)}
                onChange={(v) => update({ modules: s.modules.map((x) => (x.id === m.id ? { ...x, enabled: v } : x)) })}
              />
            </div>
          )
        })}
      </div>
    </>
  )
}
