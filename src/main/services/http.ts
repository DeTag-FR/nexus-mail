import { createWriteStream } from 'node:fs'
import { rename, unlink } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { t } from '../i18n-app'
import { pipeline } from 'node:stream/promises'

/**
 * Délais réseau pour les téléchargements : `AbortSignal.timeout()` passé à fetch coupe aussi la lecture
 * du corps (undici) et tronquerait les gros fichiers. Ici, le délai ne vaut que jusqu'à la réception des
 * en-têtes, puis devient un délai d'INACTIVITÉ réarmé à chaque bloc reçu.
 */
export class Deadline {
  private readonly ctl = new AbortController()
  private timer: NodeJS.Timeout | undefined
  timedOut = false

  get signal(): AbortSignal {
    return this.ctl.signal
  }

  /** (Ré)arme le délai : sans nouvel appel ni `clear()` dans `ms`, la requête est annulée */
  arm(ms: number): void {
    this.clear()
    this.timer = setTimeout(() => {
      this.timedOut = true
      this.ctl.abort()
    }, ms)
    this.timer.unref?.()
  }

  clear(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  /** Annulation volontaire (sans être comptée comme un dépassement de délai) */
  abort(): void {
    this.clear()
    this.ctl.abort()
  }
}

/** Message de dépassement de délai (lu à l'appel : la langue est fixée après le chargement des modules) */
export const timeoutMessage = (): string => t.serverNoLongerResponds

/** Blocs du corps de la réponse ; le délai d'inactivité est réarmé à chaque bloc */
async function* idleChunks(res: Response, dl: Deadline, idleMs: number): AsyncGenerator<Buffer> {
  if (!res.body) return
  dl.arm(idleMs)
  try {
    for await (const chunk of Readable.fromWeb(res.body as never) as AsyncIterable<Buffer>) {
      dl.arm(idleMs)
      yield chunk
    }
  } catch (e) {
    if (dl.timedOut) throw new Error(timeoutMessage())
    throw e
  } finally {
    dl.clear()
  }
}

/** Lit tout le corps en mémoire (plafonné à `maxBytes`) avec un délai d'inactivité */
export async function readBodyIdle(res: Response, dl: Deadline, idleMs: number, maxBytes: number, tooBig: string): Promise<Buffer> {
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of idleChunks(res, dl, idleMs)) {
    size += chunk.length
    if (size > maxBytes) {
      dl.abort()
      throw new Error(tooBig)
    }
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}

/** Écrit le corps dans `<cible>.part` puis renomme au succès ; le fichier partiel est supprimé en cas d'échec */
export async function saveBodyIdle(res: Response, dl: Deadline, idleMs: number, target: string): Promise<void> {
  const part = `${target}.part`
  try {
    await pipeline(Readable.from(idleChunks(res, dl, idleMs)), createWriteStream(part))
    await rename(part, target)
  } catch (e) {
    await unlink(part).catch(() => undefined)
    if (dl.timedOut) throw new Error(timeoutMessage())
    throw e
  }
}
