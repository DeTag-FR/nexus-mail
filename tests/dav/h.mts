let fails = 0
export function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) fails++
  console.log(`${ok ? 'OK  ' : 'FAIL'} [${process.env.TZ}] ${name}${!ok && detail !== undefined ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`)
}
/** Limite connue, hors du périmètre des corrections : signalée sans faire échouer la suite */
export function known(name: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? 'OK  ' : 'CONNU'} [${process.env.TZ}] ${name}${!ok && detail !== undefined ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`)
}
export function done() { if (fails) { console.log(`${fails} échec(s)`); process.exitCode = 1 } }
export const ctx = { url: 'https://dav.example.com/cal/e.ics', calendarId: 'c', accountId: 'a' }
export const ics = (...lines: string[]) => lines.join('\r\n') + '\r\n'
/** heure locale murale d'un ISO dans un fuseau */
export function wall(iso: string, tz: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).format(new Date(iso))
}
export function wd(iso: string, tz: string) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(new Date(iso))
}
