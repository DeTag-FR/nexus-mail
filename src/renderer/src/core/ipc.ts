import type { IpcArgs, IpcChannel, IpcEvents, IpcResult } from '@shared/ipc'

export class IpcError extends Error {
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message)
  }
}

/** Appel typé vers le processus principal ; lève une IpcError lisible en cas d'échec */
export async function invoke<K extends IpcChannel>(channel: K, ...args: IpcArgs<K>): Promise<IpcResult<K>> {
  const res = await window.nexus.invoke(channel, ...args)
  if (!res.ok) throw new IpcError(res.error, res.code)
  return res.data
}

export function onEvent<E extends keyof IpcEvents>(event: E, listener: (payload: IpcEvents[E]) => void): () => void {
  return window.nexus.on(event, listener)
}

export const platform = window.nexus.platform
export const isMac = platform === 'darwin'
export const modKey = isMac ? '⌘' : 'Ctrl'
