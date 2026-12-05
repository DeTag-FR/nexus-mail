import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { emit } from './ipc'
import { t } from './i18n-app'

/** Menu natif : raccourcis globaux qui pilotent l'interface via l'événement app:navigate */
export function buildMenu(getWindow: () => BrowserWindow | null): Menu {
  const isMac = process.platform === 'darwin'
  const go = (module: string, params?: Record<string, string>) => () => {
    getWindow()?.show()
    emit('app:navigate', { module, params })
  }
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: t.menuFile,
      submenu: [
        { label: t.menuNewMessage, accelerator: 'CmdOrCtrl+N', click: go('mail', { action: 'compose' }) },
        { label: t.menuNewEvent, accelerator: 'CmdOrCtrl+Shift+E', click: go('calendar', { action: 'new' }) },
        { label: t.menuNewContact, accelerator: 'CmdOrCtrl+Shift+C', click: go('contacts', { action: 'new' }) },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit', label: t.menuQuit }
      ]
    },
    { role: 'editMenu', label: t.menuEdit },
    {
      label: t.menuView,
      submenu: [
        { label: t.menuMail, accelerator: 'CmdOrCtrl+1', click: go('mail') },
        { label: t.menuCalendar, accelerator: 'CmdOrCtrl+2', click: go('calendar') },
        { label: t.menuContacts, accelerator: 'CmdOrCtrl+3', click: go('contacts') },
        { label: t.menuSettings, accelerator: 'CmdOrCtrl+,', click: go('settings') },
        { type: 'separator' },
        { label: t.menuPalette, accelerator: 'CmdOrCtrl+K', click: go('command-palette') },
        { type: 'separator' },
        { role: 'reload', label: t.menuReload },
        { role: 'toggleDevTools', label: t.menuDevTools },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu', label: t.menuWindow }
  ]
  void app
  return Menu.buildFromTemplate(template)
}
