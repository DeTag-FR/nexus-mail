/**
 * Resynchronisation de la liste à l'arrivée de messages (ticket #2). Module PUR (testé par tests/dav/t19_resync.mts) :
 * ni React, ni store, ni `@/…` ; les minuteries et la resynchronisation elle-même sont injectées.
 *
 * La liste du serveur peut ne pas encore contenir un message que le sondage vient d'annoncer. Règles :
 *  - les demandes rapprochées sont regroupées (`debounceMs`) ; jamais deux resynchronisations en même temps :
 *    une demande reçue pendant l'exécution relance UNE resynchronisation juste après ;
 *  - un message attendu encore absent provoque de nouvelles tentatives aux délais `delays` (3 s, 10 s, 30 s),
 *    puis on abandonne : pas de boucle ;
 *  - une resynchronisation ne compte comme essai que pour les messages demandés AVANT son départ.
 */

/** Délais (ms) des nouvelles tentatives tant qu'un message annoncé manque dans la liste */
export const RESYNC_RETRY_DELAYS = [3_000, 10_000, 30_000]

export interface ResyncDeps {
  /**
   * Resynchronise la vue ouverte. Renvoie un test « ce message est-il réglé ? » (présent dans la liste, ou hors de
   * la vue ouverte), ou `null` s'il n'y a plus rien à attendre (vue changée pendant le chargement, recherche…).
   */
  run: () => Promise<((key: string) => boolean) | null>
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  delays?: number[]
  /** Regroupement des demandes rapprochées (ms) */
  debounceMs?: number
}

export interface Resync {
  /** Demande une resynchronisation ; `expect` : clés (`compte|dossier|uid`) des messages qui doivent apparaître */
  request: (expect?: string[]) => void
  /** Oublie les messages attendus et la tentative programmée (changement de vue) */
  reset: () => void
  /** Clés encore attendues (tests, diagnostic) */
  waiting: () => string[]
}

export function createResync(deps: ResyncDeps): Resync {
  const delays = deps.delays ?? RESYNC_RETRY_DELAYS
  const debounceMs = deps.debounceMs ?? 700
  /** clé → { essais manqués, numéro de la dernière resynchronisation partie avant la demande } */
  const expected = new Map<string, { misses: number; after: number }>()
  let timer: unknown
  let running = false
  let again = false
  let runs = 0
  let generation = 0

  const schedule = (ms: number): void => {
    if (timer !== undefined) deps.clearTimer(timer)
    timer = deps.setTimer(() => {
      timer = undefined
      void execute()
    }, ms)
  }

  async function execute(): Promise<void> {
    if (running) {
      again = true
      return
    }
    running = true
    again = false
    const seq = ++runs
    const gen = generation
    let settled: ((key: string) => boolean) | null | undefined
    try {
      settled = await deps.run()
    } catch {
      settled = undefined // échec : compte comme un essai manqué
    } finally {
      running = false
    }
    if (gen === generation) {
      for (const [key, e] of expected) {
        if (e.after >= seq) continue // demandé pendant cette resynchronisation : pas encore essayé
        if (settled === null || settled?.(key)) expected.delete(key)
        else if (e.misses + 1 > delays.length) expected.delete(key)
        else expected.set(key, { ...e, misses: e.misses + 1 })
      }
    }
    if (again) return void schedule(0)
    if (timer !== undefined) return // une demande a déjà programmé la suite
    const tried = [...expected.values()].filter((e) => e.misses > 0)
    if (tried.length) schedule(delays[Math.min(...tried.map((e) => e.misses)) - 1])
    else if (expected.size) schedule(0)
  }

  return {
    request(expect = []) {
      for (const key of expect) if (!expected.has(key)) expected.set(key, { misses: 0, after: runs })
      if (running) {
        again = true
        return
      }
      schedule(debounceMs)
    },
    reset() {
      generation++
      expected.clear()
      again = false
      if (timer !== undefined) deps.clearTimer(timer)
      timer = undefined
    },
    waiting: () => [...expected.keys()]
  }
}
