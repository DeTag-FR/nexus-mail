import { useEffect, useState } from 'react'
import { Blocks, Cloud, Palette, Sparkles, Users, Info, type LucideIcon } from 'lucide-react'
import { useApp } from '@/core/store'
import { Resizer } from '@/ui'
import { InfomaniakPanel } from './InfomaniakPanel'
import { AiSection } from './AiSection'
import { AccountsSection } from './AccountsSection'
import { GeneralSection } from './GeneralSection'
import { ModulesSection } from './ModulesSection'
import { AboutSection } from './AboutSection'
import { t } from './i18n'
import './settings.css'

type Section = 'accounts' | 'general' | 'modules' | 'infomaniak' | 'ai' | 'about'

const SECTIONS: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: 'accounts', label: t.secAccounts, icon: Users },
  { id: 'general', label: t.secGeneral, icon: Palette },
  { id: 'modules', label: t.secModules, icon: Blocks },
  { id: 'infomaniak', label: t.secInfomaniak, icon: Cloud },
  { id: 'ai', label: t.secAi, icon: Sparkles },
  { id: 'about', label: t.secAbout, icon: Info }
]

export default function SettingsModule() {
  const nav = useApp((s) => s.nav)
  const [section, setSection] = useState<Section>((nav.params?.section as Section) ?? 'accounts')
  useEffect(() => {
    if (nav.module === 'settings' && nav.params?.section) setSection(nav.params.section as Section)
  }, [nav])
  return (
    <div className="pane-layout">
      <aside className="pane-side">
        <div className="pane-header drag">
          <h1>{t.label}</h1>
        </div>
        <div className="side-section">
          {SECTIONS.map((s) => (
            <button key={s.id} className={`side-item ${section === s.id ? 'active' : ''}`} onClick={() => setSection(s.id)}>
              <s.icon size={15} />
              {s.label}
            </button>
          ))}
        </div>
      </aside>
      <Resizer cssVar="--pane-side-w" storageKey="settings.side" min={180} max={380} />
      <div className="grow" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div className="pane-header drag window-edge" />
        <div className="pane-scroll">
          <div className="settings-content">
            {section === 'accounts' && <AccountsSection />}
            {section === 'general' && <GeneralSection />}
            {section === 'modules' && <ModulesSection />}
            {section === 'infomaniak' && (
              <>
                <h2>{t.infomaniakTools}</h2>
                <InfomaniakPanel />
              </>
            )}
            {section === 'ai' && <AiSection />}
            {section === 'about' && <AboutSection />}
          </div>
        </div>
      </div>
    </div>
  )
}
