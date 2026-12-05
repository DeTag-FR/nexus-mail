// macOS : signe ad hoc l'Electron de développement (node_modules/electron) pour que les notifications
// fonctionnent avec `npm run dev`. Sans signature complète du paquet, macOS refuse les notifications
// (« UNErrorDomain erreur 1 ») sans jamais demander l'autorisation. Sans effet ailleurs que sur macOS.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

if (process.platform === 'darwin') {
  const appPath = join(process.cwd(), 'node_modules/electron/dist/Electron.app')
  if (existsSync(appPath)) {
    let valid = true
    try {
      execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'pipe' })
    } catch {
      valid = false
    }
    if (!valid) {
      try {
        execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'pipe' })
        console.log('Electron de développement signé (ad hoc) : notifications macOS possibles en mode dev.')
      } catch (e) {
        console.warn('Signature ad hoc de l’Electron de développement impossible :', e.message)
      }
    }
  }
}
