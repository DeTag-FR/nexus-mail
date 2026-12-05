// Après `npm run dist:mac` : supprime les Nexus.app intermédiaires de release/ (seuls les .dmg servent).
// Sinon macOS les indexe et Launchpad / Spotlight affichent plusieurs « Nexus ».
import { readdirSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const release = join(process.cwd(), 'release')
if (existsSync(release)) {
  for (const dir of readdirSync(release)) {
    if (!/^mac(-|$)/.test(dir)) continue
    rmSync(join(release, dir), { recursive: true, force: true })
    console.log(`release/${dir} supprimé (les .dmg restent)`)
  }
}
