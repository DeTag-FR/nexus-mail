import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Petit stockage JSON atomique dans le dossier de données de l'application. */
export class JsonFile<T> {
  private cache: T | undefined
  readonly path: string

  constructor(
    name: string,
    private readonly defaults: () => T
  ) {
    this.path = join(app.getPath('userData'), name)
  }

  read(): T {
    if (this.cache !== undefined) return this.cache
    try {
      if (existsSync(this.path)) {
        this.cache = JSON.parse(readFileSync(this.path, 'utf8')) as T
        return this.cache
      }
    } catch (err) {
      console.error(`[store] lecture impossible de ${this.path}`, err)
    }
    this.cache = this.defaults()
    return this.cache
  }

  write(value: T): void {
    this.cache = value
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp`
    writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
    renameSync(tmp, this.path)
  }

  update(fn: (current: T) => T): T {
    const next = fn(this.read())
    this.write(next)
    return next
  }
}
