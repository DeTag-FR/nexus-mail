import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import './styles/shell.css'
import { App } from './shell/App'
import { getLang } from '@shared/i18n'
import { isMac, platform } from '@/core/ipc'
import { isMessageWindow } from '@/core/window'

document.documentElement.lang = getLang()
// Classe de plateforme (mac | win | linux) : réserve des boutons natifs de la fenêtre sur Windows / Linux (base.css)
document.documentElement.classList.add(isMac ? 'mac' : platform === 'win32' ? 'win' : 'linux')
// Fenêtre « message » (#/message, ouverte par main/windows.ts) : le lecteur seul, sans barre des modules
if (isMessageWindow) document.documentElement.classList.add('message-window')
const MessageWindow = lazy(() => import('./shell/MessageWindow'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isMessageWindow ? (
      <Suspense fallback={null}>
        <MessageWindow />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>
)
