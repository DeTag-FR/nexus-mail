// Resynchronisation à l'arrivée d'un message (ticket #2) : modules/mail/resync.ts, avec une horloge simulée.
import { check, done } from './h.mts'
import { RESYNC_RETRY_DELAYS, createResync } from '../../src/renderer/src/modules/mail/resync.ts'

const flush = () => new Promise<void>((r) => setImmediate(r))

/** Horloge simulée : minuteries triées par échéance */
function fakeClock() {
  let now = 0
  let id = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => (timers.set(++id, { at: now + ms, fn }), id),
    clearTimer: (h: unknown) => void timers.delete(h as number),
    pending: () => timers.size,
    async advance(ms: number) {
      const end = now + ms
      for (;;) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > end) break
        timers.delete(next[0])
        now = next[1].at
        next[1].fn()
        await flush()
      }
      now = end
      await flush()
    }
  }
}

/** Serveur simulé : la liste contient les clés de `listed` ; chaque resynchronisation est horodatée */
function setup(opts: { slowMs?: number } = {}) {
  const clock = fakeClock()
  const listed = new Set<string>()
  const runsAt: number[] = []
  let inFlight = 0
  let maxInFlight = 0
  let viewChanged = false
  const r = createResync({
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    run: async () => {
      runsAt.push(clock.now())
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (opts.slowMs) await new Promise<void>((res) => clock.setTimer(res, opts.slowMs!))
      inFlight--
      if (viewChanged) return null
      const snapshot = new Set(listed)
      return (k: string) => snapshot.has(k)
    }
  })
  return { clock, listed, runsAt, r, maxInFlight: () => maxInFlight, changeView: () => (viewChanged = true) }
}

check('délais : 3 s, 10 s, 30 s', JSON.stringify(RESYNC_RETRY_DELAYS) === '[3000,10000,30000]')

{
  // Événement sans message attendu : une seule resynchronisation, regroupée
  const s = setup()
  s.r.request()
  s.r.request()
  s.r.request()
  await s.clock.advance(120_000)
  check('événements rapprochés : une seule resynchronisation', s.runsAt.length === 1, s.runsAt)
  check('regroupement de 700 ms', s.runsAt[0] === 700, s.runsAt)
}
{
  // Message déjà présent au premier passage : pas de nouvelle tentative
  const s = setup()
  s.listed.add('a|INBOX|10')
  s.r.request(['a|INBOX|10'])
  await s.clock.advance(120_000)
  check('message présent : une resynchronisation', s.runsAt.length === 1, s.runsAt)
  check('message présent : plus rien d’attendu', s.r.waiting().length === 0)
}
{
  // Le serveur ne liste jamais le message : 1 + 3 tentatives (0,7 s, +3 s, +10 s, +30 s), puis abandon
  const s = setup()
  s.r.request(['a|INBOX|11'])
  await s.clock.advance(600_000)
  check('absent : 4 resynchronisations puis arrêt', JSON.stringify(s.runsAt) === JSON.stringify([700, 3_700, 13_700, 43_700]), s.runsAt)
  check('absent : abandon (rien d’attendu, aucune minuterie)', s.r.waiting().length === 0 && s.clock.pending() === 0)
}
{
  // Le message apparaît entre la 2e et la 3e tentative
  const s = setup()
  s.r.request(['a|INBOX|12'])
  await s.clock.advance(5_000)
  s.listed.add('a|INBOX|12')
  await s.clock.advance(600_000)
  check('apparu à 10 s : arrêt après la tentative qui le trouve', JSON.stringify(s.runsAt) === JSON.stringify([700, 3_700, 13_700]), s.runsAt)
}
{
  // Nouvelle arrivée pendant l'attente de 30 s : resynchronisation 700 ms après, puis reprise du calendrier
  const s = setup()
  s.r.request(['a|INBOX|13'])
  await s.clock.advance(20_000) // 700, 3 700, 13 700 ; prochaine à 43 700
  s.r.request(['a|INBOX|14'])
  await s.clock.advance(600_000)
  check(
    'nouvel événement : passe avant l’attente, chaque message garde son propre compte',
    JSON.stringify(s.runsAt) === JSON.stringify([700, 3_700, 13_700, 20_700, 23_700, 33_700, 63_700]),
    s.runsAt
  )
  check('nouvel événement : abandon final', s.r.waiting().length === 0 && s.clock.pending() === 0)
}
{
  // Resynchronisation lente (2 s) et événements pendant son exécution : jamais deux à la fois, une seule relance
  const s = setup({ slowMs: 2_000 })
  s.listed.add('a|INBOX|20')
  s.r.request(['a|INBOX|20'])
  await s.clock.advance(1_000) // partie à 700, en cours
  s.r.request(['a|INBOX|21'])
  s.r.request()
  s.r.request(['a|INBOX|21'])
  s.listed.add('a|INBOX|21')
  await s.clock.advance(600_000)
  check('pendant une resynchronisation : jamais deux en parallèle', s.maxInFlight() === 1)
  check('pendant une resynchronisation : une seule relance, juste après', JSON.stringify(s.runsAt) === JSON.stringify([700, 2_700]), s.runsAt)
  check('pendant une resynchronisation : rien d’attendu ensuite', s.r.waiting().length === 0)
}
{
  // Demande pendant une resynchronisation lente : ne compte pas comme un essai manqué
  const s = setup({ slowMs: 2_000 })
  s.r.request()
  await s.clock.advance(1_000)
  s.r.request(['a|INBOX|30'])
  await s.clock.advance(2_000) // 1re finie à 2 700 → relance immédiate (2 700 → 4 700)
  check('demande pendant l’exécution : encore attendu, aucun essai compté', s.r.waiting().includes('a|INBOX|30'))
  await s.clock.advance(600_000)
  check(
    'demande pendant l’exécution : calendrier complet après la relance',
    JSON.stringify(s.runsAt) === JSON.stringify([700, 2_700, 7_700, 19_700, 51_700]),
    s.runsAt
  )
}
{
  // Changement de vue (run renvoie null) ou reset : plus rien d'attendu
  const s = setup()
  s.r.request(['a|INBOX|40'])
  await s.clock.advance(1_000)
  s.changeView()
  await s.clock.advance(600_000)
  check('vue changée : arrêt', JSON.stringify(s.runsAt) === JSON.stringify([700, 3_700]), s.runsAt)
  const t = setup()
  t.r.request(['a|INBOX|41'])
  await t.clock.advance(1_000)
  t.r.reset()
  await t.clock.advance(600_000)
  check('reset : la tentative programmée est annulée', JSON.stringify(t.runsAt) === JSON.stringify([700]) && t.clock.pending() === 0, t.runsAt)
}
{
  // Échec de la resynchronisation (réseau) : compte comme un essai, le calendrier reste borné
  const clock = fakeClock()
  const runsAt: number[] = []
  const r = createResync({ setTimer: clock.setTimer, clearTimer: clock.clearTimer, run: async () => (runsAt.push(clock.now()), Promise.reject(new Error('réseau'))) })
  r.request(['a|INBOX|50'])
  await clock.advance(600_000)
  check('échecs : 4 tentatives puis arrêt', runsAt.length === 4 && clock.pending() === 0, runsAt)
}
done()
