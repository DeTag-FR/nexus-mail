import { Segmented, Toggle } from '@/ui'
import { useApp, useSettings } from '@/core/store'
import { LANGS } from '@/core/i18n'
import type { LangSetting } from '@shared/i18n'
import { ReplyTrackingSection } from './ReplyTrackingSection'
import { CategoriesSection } from './CategoriesSection'
import { NotificationsSection } from './NotificationsSection'
import { t } from './i18n'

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

export function GeneralSection() {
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
