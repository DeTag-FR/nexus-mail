import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react'
import type { IpcEvents } from '@shared/ipc'
import { onEvent } from './ipc'

export interface AsyncState<T> {
  data: T | undefined
  error: Error | undefined
  loading: boolean
  reload: () => Promise<void>
  setData: (updater: T | ((prev: T | undefined) => T)) => void
}

/** Exécute une fonction asynchrone et suit son état ; ignore les réponses obsolètes */
export function useAsync<T>(fn: () => Promise<T>, deps: DependencyList, opts: { enabled?: boolean } = {}): AsyncState<T> {
  const [data, setDataState] = useState<T>()
  const [error, setError] = useState<Error>()
  const [loading, setLoading] = useState(opts.enabled !== false)
  const seq = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  const reload = useCallback(async () => {
    const id = ++seq.current
    setLoading(true)
    setError(undefined)
    try {
      const result = await fnRef.current()
      if (id === seq.current) setDataState(result)
    } catch (e) {
      if (id === seq.current) setError(e as Error)
    } finally {
      if (id === seq.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (opts.enabled === false) {
      setLoading(false)
      return
    }
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, opts.enabled])

  const setData = useCallback((updater: T | ((prev: T | undefined) => T)) => {
    setDataState((prev) => (typeof updater === 'function' ? (updater as (p: T | undefined) => T)(prev) : updater))
  }, [])

  return { data, error, loading, reload, setData }
}

/** S'abonne à un événement poussé par le processus principal */
export function useIpcEvent<E extends keyof IpcEvents>(event: E, listener: (payload: IpcEvents[E]) => void): void {
  const ref = useRef(listener)
  ref.current = listener
  useEffect(() => onEvent(event, (p) => ref.current(p)), [event])
}

/** Raccourci clavier local (ignoré pendant la saisie dans un champ, sauf `allowInInputs`) */
export function useHotkey(
  combo: string,
  handler: (e: KeyboardEvent) => void,
  opts: { enabled?: boolean; allowInInputs?: boolean } = {}
): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    if (opts.enabled === false) return
    const parts = combo.toLowerCase().split('+')
    const key = parts[parts.length - 1]
    const needMod = parts.includes('mod')
    const needShift = parts.includes('shift')
    const needAlt = parts.includes('alt')
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const typing = !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      if (typing && !opts.allowInInputs) return
      const mod = e.metaKey || e.ctrlKey
      if (needMod !== mod || needShift !== e.shiftKey || needAlt !== e.altKey) return
      if (e.key.toLowerCase() !== key) return
      e.preventDefault()
      ref.current(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [combo, opts.enabled, opts.allowInInputs])
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}
