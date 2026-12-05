import { app, nativeTheme, shell } from 'electron'
import type { Handlers } from '@shared/ipc'
import { emit } from '../ipc'
import { getSettings, updateSettings } from '../store/settings'
import { applyLanguage } from '../i18n'
import { t } from '../i18n-app'
import { applyBackgroundSettings, openNotificationSettings, setTrayUnread, showTestNotification } from '../background'

export function applyTheme(): void {
  nativeTheme.themeSource = getSettings().theme
}

export const appHandlers: Partial<Handlers> = {
  'app:getSettings': () => getSettings(),
  'app:updateSettings': (patch) => {
    const next = updateSettings(patch)
    applyTheme()
    if (patch.language) applyLanguage()
    if (patch.background) applyBackgroundSettings()
    emit('settings:changed', next)
    return next
  },
  'app:openExternal': async (url) => {
    if (!/^(https?|mailto):/i.test(url)) throw new Error(t.linkNotAllowed)
    await shell.openExternal(url)
  },
  'app:platform': () => process.platform,
  'app:setBadge': (count) => {
    const n = Math.max(0, Math.floor(Number(count) || 0))
    app.setBadgeCount(n)
    setTrayUnread(n)
  },
  'app:testNotification': () => showTestNotification(t.notifTestTitle, t.notifTestBody),
  'app:openNotificationSettings': () => openNotificationSettings()
}
