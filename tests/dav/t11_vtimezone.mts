// VTIMEZONE généré : pas de RDATE, et ical.js (instant -> heure murale -> instant) conforme à Intl heure par heure
import { buildVTimezone, offsetMinutes } from '../../src/main/services/dav/vtimezone.ts'
import ICAL from 'ical.js'
import { check, done } from './h.mts'
const zones = ['Europe/Zurich', 'America/New_York', 'Australia/Sydney', 'Australia/Lord_Howe', 'America/Santiago', 'Africa/Casablanca', 'Asia/Tehran', 'America/Sao_Paulo', 'Pacific/Chatham', 'Europe/London']
for (const tz of zones) {
  const comp = buildVTimezone(tz, 2018, 2032)
  const s = comp.toString()
  check(`${tz} : pas de RDATE`, !/^RDATE/m.test(s))
  const zone = new ICAL.Timezone(comp)
  let bad: string[] = []
  // pour chaque heure UTC : heure murale Intl -> relue par ical.js dans ce VTIMEZONE -> doit redonner le décalage Intl
  for (let ms = Date.UTC(2019, 0, 1); ms < Date.UTC(2031, 0, 1); ms += 3600e3) {
    const off = offsetMinutes(tz, ms)
    const w = new Date(ms + off * 60e3)
    const t = ICAL.Time.fromData({ year: w.getUTCFullYear(), month: w.getUTCMonth() + 1, day: w.getUTCDate(), hour: w.getUTCHours(), minute: w.getUTCMinutes(), second: 0, isDate: false }, zone)
    const back = t.toUnixTime() * 1000
    if (back !== ms) {
      // heure répétée : l'autre lecture est acceptable seulement si le même mur existe deux fois
      const other = offsetMinutes(tz, back)
      if (back + other * 60e3 !== ms + off * 60e3) bad.push(new Date(ms).toISOString())
    }
  }
  check(`${tz} : heures murales relues correctement 2019–2030`, bad.length === 0, bad.slice(0, 4).concat(bad.length > 4 ? [`… ${bad.length}`] : []))
}
done()
