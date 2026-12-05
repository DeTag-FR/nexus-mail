// Tests des modules purs iCalendar / vCard / iTIP (tests/dav/t*.mts), exécutés par Node dans plusieurs fuseaux.
// Usage : npm run test:dav  (ou node tests/run-dav.mjs [filtre])
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), 'dav')
const zones = ['Europe/Zurich', 'America/New_York', 'Australia/Sydney', 'UTC']
const filter = process.argv[2]
const files = readdirSync(dir)
  .filter((f) => /^t\d+.*\.mts$/.test(f) && (!filter || f.includes(filter)))
  .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))

const failed = []
for (const tz of zones) {
  for (const f of files) {
    const r = spawnSync(process.execPath, ['--no-warnings', '--import', './register.mjs', f], {
      cwd: dir,
      env: { ...process.env, TZ: tz },
      encoding: 'utf8'
    })
    const out = (r.stdout ?? '') + (r.stderr ?? '')
    const ok = r.status === 0
    if (!ok) failed.push(`${tz} ${f}`)
    if (!ok || process.env.VERBOSE) process.stdout.write(out.split('\n').filter((l) => !ok || l).map((l) => `  ${l}`).join('\n') + '\n')
    console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${tz.padEnd(17)} ${f}`)
  }
}
console.log(failed.length ? `\n${failed.length} échec(s) :\n  ${failed.join('\n  ')}` : '\nTous les tests passent.')
process.exitCode = failed.length ? 1 : 0
