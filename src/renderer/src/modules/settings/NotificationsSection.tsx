import { useState } from 'react'
import { invoke, isMac } from '@/core/ipc'
import { toast, useApp, useSettings } from '@/core/store'
import { Button, Toggle } from '@/ui'
import { t } from './i18n'

export function NotificationsSection() {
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
