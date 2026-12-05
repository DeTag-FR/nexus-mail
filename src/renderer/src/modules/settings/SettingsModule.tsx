import { useEffect, useState } from 'react'
import { Blocks, Cloud, Palette, Sparkles, Pencil, Plus, Trash2, Users, Info, ArrowUp, ArrowDown, type LucideIcon } from 'lucide-react'
import type { Account, EventCategory, UpdateStatus } from '@shared/types'
import { invoke, isMac } from '@/core/ipc'
import { useIpcEvent } from '@/core/hooks'
import { toast, useApp, useSettings } from '@/core/store'
import { Button, EmptyState, Field, IconButton, Segmented, Toggle, confirmDialog, Resizer } from '@/ui'
import { CATEGORY_PALETTE } from '@/modules/calendar/layout'
import { openCategoryDialog } from '@/modules/calendar/CategoryDialog'
import { MODULES } from '@/modules/registry'
import { AccountEditor } from './AccountEditor'
import { InfomaniakPanel } from './InfomaniakPanel'
import { AiSection } from './AiSection'
import { ReplyTrackingSection } from './ReplyTrackingSection'
import { LANGS, common } from '@/core/i18n'
import type { LangSetting } from '@shared/i18n'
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

const PROVIDER_LABEL: Record<string, string> = { infomaniak: 'Infomaniak', get caldav() { return t.externalCalendar } }

let handledSeq = -1

function AccountsSection() {
  const accounts = useApp((s) => s.accounts)
  const nav = useApp((s) => s.nav)
  const [editing, setEditing] = useState<Account | 'new' | null>(null)

  useEffect(() => {
    if (nav.module === 'settings' && nav.seq !== handledSeq) {
      handledSeq = nav.seq
      if (nav.params?.action === 'add') setEditing('new')
    }
  }, [nav])
  useEffect(() => {
    if (accounts.length === 0 && handledSeq <= 0) setEditing('new')
  }, [accounts.length])

  return (
    <>
      <div className="settings-section-head">
        <h2>{t.secAccounts}</h2>
        <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>{t.add}</Button>
      </div>
      {accounts.length === 0 && (
        <EmptyState icon={Users} title={t.welcomeTitle}>
          {t.welcomeBody}
        </EmptyState>
      )}
      <div className="settings-list">
        {accounts.map((a) => (
          <div key={a.id} className="settings-list-item account-item">
            <span className="dot" style={{ background: a.color, width: 12, height: 12 }} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>
                {a.name} <span className="faint" style={{ fontWeight: 400 }}>· {PROVIDER_LABEL[a.provider]}</span>
              </div>
              <div className="row faint" style={{ fontSize: 12, gap: 6, flexWrap: 'wrap' }}>
                {a.mail && <span className="chip">{t.chipMail(a.mail.email)}</span>}
                {a.dav?.caldavUrl && <span className="chip">{t.chipCalendars}</span>}
                {a.dav?.carddavUrl && <span className="chip">{t.chipContacts}</span>}
                {a.hasSecrets?.apiToken && <span className="chip">{t.chipApi}</span>}
              </div>
            </div>
            <IconButton icon={Pencil} label={common.edit} onClick={() => setEditing(a)} />
            <IconButton
              icon={Trash2}
              label={common.delete}
              onClick={async () => {
                if (!(await confirmDialog({ title: t.deleteAccountTitle(a.name), message:
                      t.deleteAccountMessage +
                      (a.infomaniak?.appPasswordName ? t.revokeAppPassword(a.infomaniak.appPasswordName) : ''),
                    danger: true, confirmLabel: common.delete }))) return
                try {
                  await invoke('accounts:remove', a.id)
                  await useApp.getState().reloadAccounts()
                } catch (e) {
                  toast.error(e)
                }
              }}
            />
          </div>
        ))}
      </div>
      {editing && <AccountEditor account={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/** Langue de l'interface : enregistrée puis appliquée en rechargeant la fenêtre (textes fixés au chargement) */
function LanguageRow() {
  const s = useSettings()
  const update = useApp((st) => st.updateSettings)
  const change = async (language: LangSetting): Promise<void> => {
    await update({ language })
    location.reload()
  }
  return (
    <div className="settings-row">
      <span>
        {t.language}
        <div className="faint" style={{ fontSize: 12 }}>{t.languageHint}</div>
      </span>
      <select className="select" aria-label={t.language} value={s.language ?? 'system'} onChange={(e) => void change(e.target.value as LangSetting)}>
        <option value="system">{t.languageSystem}</option>
        {LANGS.map((l) => (
          <option key={l.id} value={l.id} lang={l.id}>
            {l.name}
          </option>
        ))}
      </select>
    </div>
  )
}

function GeneralSection() {
  const s = useSettings()
  const update = useApp((st) => st.updateSettings)
  return (
    <div className="col" style={{ gap: 26 }}>
      <section>
        <h2>{t.appearance}</h2>
        <div className="settings-rows">
          <LanguageRow />
          <div className="settings-row">
            <span>{t.theme}</span>
            <Segmented value={s.theme} onChange={(theme) => update({ theme })} options={[{ value: 'system', label: t.themeSystem }, { value: 'light', label: t.themeLight }, { value: 'dark', label: t.themeDark }]} />
          </div>
          <div className="settings-row">
            <span>{t.density}</span>
            <Segmented value={s.density} onChange={(density) => update({ density })} options={[{ value: 'comfortable', label: t.densityComfortable }, { value: 'compact', label: t.densityCompact }]} />
          </div>
        </div>
      </section>
      <NotificationsSection />
      <section>
        <h2>{t.mail}</h2>
        <div className="settings-rows">
          <div className="settings-row">
            <span>{t.loadRemoteImages}<div className="faint" style={{ fontSize: 12 }}>{t.loadRemoteImagesHint}</div></span>
            <Toggle label={t.loadRemoteImages} checked={s.mail.loadRemoteImages} onChange={(v) => update({ mail: { loadRemoteImages: v } })} />
          </div>
          {!s.mail.loadRemoteImages && (
            <div className="settings-row">
              <span>{t.trustedSenders}<div className="faint" style={{ fontSize: 12 }}>{t.trustedSendersHint}</div></span>
              <Toggle label={t.trustedSendersLabel} checked={s.mail.trustedSendersImages} onChange={(v) => update({ mail: { trustedSendersImages: v } })} />
            </div>
          )}
          <div className="settings-row">
            <span>{t.threading}</span>
            <Toggle label={t.threading} checked={s.mail.threading} onChange={(v) => update({ mail: { threading: v } })} />
          </div>
          <div className="settings-row">
            <span>
              {t.quotedHistory}
              <div className="faint" style={{ fontSize: 12 }}>{t.quotedHistoryHint}</div>
            </span>
            <Segmented
              value={s.mail.quotedHistory}
              onChange={(quotedHistory) => update({ mail: { quotedHistory } })}
              options={[{ value: 'collapsed', label: t.quotedCollapsed }, { value: 'expanded', label: t.quotedExpanded }, { value: 'hidden', label: t.quotedHidden }]}
            />
          </div>
          <div className="settings-row">
            <span>
              {t.trashInvites}
              <div className="faint" style={{ fontSize: 12 }}>{t.trashInvitesHint}</div>
            </span>
            <Toggle label={t.trashInvites} checked={s.mail.deleteInvitesAfterReply} onChange={(v) => update({ mail: { deleteInvitesAfterReply: v } })} />
          </div>
          <div className="settings-row">
            <span>{t.pollNew}</span>
            <select className="select" value={s.mail.pollIntervalSec} onChange={(e) => update({ mail: { pollIntervalSec: Number(e.target.value) } })}>
              {[30, 60, 120, 300, 900].map((v) => (
                <option key={v} value={v}>{v < 60 ? t.everySeconds(v) : t.everyMinutes(v / 60)}</option>
              ))}
            </select>
          </div>
          <div className="settings-row">
            <span>{t.markReadAfter}</span>
            <select className="select" value={s.mail.markAsReadDelayMs} onChange={(e) => update({ mail: { markAsReadDelayMs: Number(e.target.value) } })}>
              <option value={0}>{t.immediately}</option>
              <option value={800}>{t.seconds08}</option>
              <option value={2000}>{t.seconds2}</option>
              <option value={5000}>{t.seconds5}</option>
              <option value={86_400_000}>{t.neverAuto}</option>
            </select>
          </div>
        </div>
      </section>
      <ReplyTrackingSection />
      <section>
        <h2>{t.calendar}</h2>
        <div className="settings-rows">
          <div className="settings-row">
            <span>{t.weekStarts}</span>
            <Segmented value={String(s.calendar.weekStartsOn) as '0' | '1'} onChange={(v) => update({ calendar: { weekStartsOn: Number(v) as 0 | 1 } })} options={[{ value: '1', label: t.monday }, { value: '0', label: t.sunday }]} />
          </div>
          <div className="settings-row">
            <span>{t.defaultView}</span>
            <Segmented value={s.calendar.defaultView} onChange={(v) => update({ calendar: { defaultView: v } })} options={[{ value: 'day', label: t.viewDay }, { value: 'week', label: t.viewWeek }, { value: 'month', label: t.viewMonth }, { value: 'agenda', label: t.viewAgenda }]} />
          </div>
          <div className="settings-row">
            <span>{t.workHours}</span>
            <div className="row">
              <select className="select" value={s.calendar.dayStartHour} onChange={(e) => update({ calendar: { dayStartHour: Number(e.target.value) } })}>
                {Array.from({ length: 13 }, (_, h) => <option key={h} value={h}>{t.hour(h)}</option>)}
              </select>
              <span className="faint">{t.hoursTo}</span>
              <select className="select" value={s.calendar.dayEndHour} onChange={(e) => update({ calendar: { dayEndHour: Number(e.target.value) } })}>
                {Array.from({ length: 12 }, (_, i) => i + 12).map((h) => <option key={h} value={h}>{t.hour(h)}</option>)}
              </select>
            </div>
          </div>
        </div>
      </section>
      <CategoriesSection />
    </div>
  )
}

/** Catégories d'événements : nom (propriété CATEGORIES des événements) et couleur, propre à Nexus */
function CategoriesSection() {
  const { categories, defaultCategory } = useSettings().calendar
  const update = useApp((st) => st.updateSettings)
  const save = (next: EventCategory[], nextDefault = defaultCategory): void => {
    // La catégorie par défaut suit les renommages et disparaît avec sa catégorie
    const stillThere = next.some((c) => c.name.toLowerCase() === nextDefault.toLowerCase())
    void update({ calendar: { categories: next, defaultCategory: stillThere ? nextDefault : '' } })
  }
  const isDefault = (c: EventCategory): boolean => !!defaultCategory && c.name.toLowerCase() === defaultCategory.toLowerCase()
  const others = (i: number): string[] => categories.filter((_, j) => j !== i).map((c) => c.name)
  const add = async (): Promise<void> => {
    const created = await openCategoryDialog({
      title: t.catNew,
      suggestedColor: CATEGORY_PALETTE[categories.length % CATEGORY_PALETTE.length],
      taken: categories.map((c) => c.name)
    })
    if (created) save([...categories, created])
  }
  const edit = async (i: number): Promise<void> => {
    const next = await openCategoryDialog({ title: t.catEdit, category: categories[i], taken: others(i) })
    if (next) save(categories.map((c, j) => (j === i ? next : c)), isDefault(categories[i]) ? next.name : defaultCategory)
  }
  return (
    <section>
      <div className="settings-section-head">
        <h2>{t.catTitle}</h2>
        <Button icon={Plus} onClick={() => void add()}>{t.add}</Button>
      </div>
      <p className="faint" style={{ fontSize: 12, margin: '0 0 10px' }}>
        {t.catHelp}
      </p>
      {categories.length > 0 && (
        <div className="settings-rows">
          <div className="settings-row">
            <span>
              {t.catDefault}
              <div className="faint" style={{ fontSize: 12 }}>{t.catDefaultHint}</div>
            </span>
            <select className="select" value={categories.find(isDefault)?.name ?? ''} onChange={(e) => void update({ calendar: { defaultCategory: e.target.value } })}>
              <option value="">{t.catNone}</option>
              {categories.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {categories.map((c, i) => (
            <div className="settings-row" key={`${c.name}-${i}`}>
              <div className="row grow" style={{ gap: 12 }}>
                <button className="cal-cat-dot" style={{ background: c.color }} title={t.changeColor} aria-label={t.colorOf(c.name)} onClick={() => void edit(i)} />
                <span className="truncate">{c.name}</span>
                {isDefault(c) && <span className="badge soft">{t.defaultBadge}</span>}
              </div>
              <div className="row" style={{ gap: 2 }}>
                <IconButton icon={Pencil} label={t.editName(c.name)} onClick={() => void edit(i)} />
                <IconButton icon={Trash2} label={t.deleteName(c.name)} onClick={() => save(categories.filter((_, j) => j !== i))} />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function NotificationsSection() {
  const s = useSettings()
  const update = useApp((st) => st.updateSettings)
  const [testing, setTesting] = useState(false)
  const test = async (): Promise<void> => {
    setTesting(true)
    try {
      const r = await invoke('app:testNotification')
      if (!r.ok) toast.error(new Error(t.notifRefused(r.error)))
    } catch (e) {
      toast.error(e)
    } finally {
      setTesting(false)
    }
  }
  const openSystem = (): void => void invoke('app:openNotificationSettings').catch((e) => toast.error(e))
  return (
    <section>
      <h2>{t.notifTitle}</h2>
      <div className="settings-rows">
        <div className="settings-row">
          <span>{t.notifMail}</span>
          <Toggle label={t.notifMail} checked={s.mail.notifications} onChange={(v) => update({ mail: { notifications: v } })} />
        </div>
        <div className="settings-row">
          <span>{t.notifKchat}</span>
          <select className="select" value={s.kchat.notifications} onChange={(e) => update({ kchat: { notifications: e.target.value as typeof s.kchat.notifications } })}>
            <option value="mentions">{t.kchatMentions}</option>
            <option value="all">{t.kchatAll}</option>
            <option value="none">{t.kchatNone}</option>
          </select>
        </div>
        <div className="settings-row">
          <span>
            {t.background}
            <div className="faint" style={{ fontSize: 12 }}>{isMac ? t.backgroundHintMac : t.backgroundHintWin}</div>
          </span>
          <Toggle label={t.backgroundShort} checked={s.background.runInBackground} onChange={(v) => update({ background: { runInBackground: v } })} />
        </div>
        <div className="settings-row">
          <span>
            {t.launchAtLogin}
            <div className="faint" style={{ fontSize: 12 }}>{t.launchAtLoginHint}{import.meta.env.DEV ? t.launchAtLoginDev : ''}</div>
          </span>
          <Toggle label={t.launchAtLogin} checked={s.background.launchAtLogin} onChange={(v) => update({ background: { launchAtLogin: v } })} />
        </div>
        <div className="settings-row">
          <span>
            {t.systemPermission}
            <div className="faint" style={{ fontSize: 12 }}>
              {isMac ? t.systemPermissionMac : t.systemPermissionWin}
            </div>
          </span>
          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            <Button size="sm" loading={testing} onClick={test}>{t.test}</Button>
            <Button size="sm" onClick={openSystem}>{t.systemSettings}</Button>
          </div>
        </div>
      </div>
    </section>
  )
}

function ModulesSection() {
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

function updateText(u: UpdateStatus): string {
  switch (u.state) {
    case 'disabled':
      return t.updDisabled
    case 'checking':
      return t.updChecking
    case 'none':
      return t.updNone
    case 'available':
      return common.updateAvailable(u.version ?? '')
    case 'downloading':
      return t.updDownloading(u.version ?? '', u.percent ?? 0)
    case 'ready':
      return t.updReady(u.version ?? '')
    case 'error':
      return t.updError(u.error ?? t.updUnknownError)
    default:
      return t.updNever
  }
}

function AboutSection() {
  const s = useSettings()
  const update = useApp((st) => st.updateSettings)
  const [u, setU] = useState<UpdateStatus>()
  useEffect(() => {
    void invoke('app:updateStatus').then(setU)
  }, [])
  useIpcEvent('app:update', setU)
  const canAct = u && (u.state === 'ready' || (u.mode === 'download' && u.state === 'available'))
  return (
    <>
      <h2>{t.aboutTitle}</h2>
      <div className="settings-rows">
        <Field label={t.version}>{u?.current ?? '…'}</Field>
        <div className="settings-row">
          <span>
            {t.updates}
            <div className="faint" style={{ fontSize: 12 }} aria-live="polite">{u ? updateText(u) : '…'}</div>
          </span>
          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            {canAct && (
              <Button size="sm" variant="primary" onClick={() => void invoke('app:installUpdate')}>
                {u.mode === 'install' ? common.restartInstall : common.download}
              </Button>
            )}
            <Button size="sm" loading={u?.state === 'checking'} disabled={u?.state === 'disabled' || u?.state === 'downloading'} onClick={() => void invoke('app:checkUpdates').then(setU).catch((e) => toast.error(e))}>
              {t.search}
            </Button>
          </div>
        </div>
        <div className="settings-row">
          <span>
            {t.autoCheck}
            <div className="faint" style={{ fontSize: 12 }}>
              {t.autoCheckHint}{isMac ? t.autoCheckMac : t.autoCheckWin}
            </div>
          </span>
          <Toggle label={t.autoCheckLabel} checked={s.updates.auto} onChange={(v) => update({ updates: { auto: v } })} />
        </div>
        <Field label={t.protocols}>{t.protocolsValue}</Field>
        <Field label={t.privacy}>
          {t.privacyText}
        </Field>
      </div>
    </>
  )
}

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
