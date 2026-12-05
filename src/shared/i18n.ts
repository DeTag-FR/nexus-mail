/**
 * Langues de l'interface : français (langue source), allemand, italien, anglais.
 * Module pur (ni Node ni DOM) partagé par le processus principal, l'interface et les tests.
 *
 * Chaque zone déclare ses textes avec `defineMessages({ fr, de, it, en })` et les lit comme des propriétés :
 *   const t = defineMessages({ fr: { save: 'Enregistrer', count: (n: number) => `${n} message${n > 1 ? 's' : ''}` }, de: …, it: …, en: … })
 *   t.save ; t.count(3)
 * TypeScript exige les mêmes clés et les mêmes signatures dans les quatre langues.
 *
 * La langue est fixée au démarrage (interface : lue de façon synchrone par le preload, avant tout autre module ;
 * processus principal : `applyLanguage()` de main/i18n.ts). Changer de langue recharge l'interface :
 * les textes n'ont donc pas besoin d'être réactifs.
 */

export type Lang = 'fr' | 'de' | 'it' | 'en'
export type LangSetting = 'system' | Lang

/** Langues proposées, chacune dans sa propre langue */
export const LANGS: { id: Lang; name: string }[] = [
  { id: 'fr', name: 'Français' },
  { id: 'de', name: 'Deutsch' },
  { id: 'it', name: 'Italiano' },
  { id: 'en', name: 'English' }
]

/** Locales BCP 47 pour Intl (toLocaleString, localeCompare…) */
export const INTL_LOCALE: Record<Lang, string> = { fr: 'fr', de: 'de', it: 'it', en: 'en-GB' }

const isLang = (v: unknown): v is Lang => v === 'fr' || v === 'de' || v === 'it' || v === 'en'

let current: Lang = (() => {
  // Interface : langue transmise par le preload (window.nexus.lang) ; ailleurs : français jusqu'à setLang()
  const fromPreload = (globalThis as { nexus?: { lang?: unknown } }).nexus?.lang
  return isLang(fromPreload) ? fromPreload : 'fr'
})()

export function getLang(): Lang {
  return current
}

export function setLang(lang: Lang): void {
  current = lang
}

/** Locale Intl de la langue courante */
export function intlLocale(): string {
  return INTL_LOCALE[current]
}

/**
 * Langue effective : celle choisie dans les réglages, sinon la première langue du système prise en charge
 * (« de-CH » → de, « it-IT » → it…), sinon l'anglais.
 */
export function resolveLang(setting: LangSetting | undefined, preferred: readonly string[]): Lang {
  if (setting && setting !== 'system' && isLang(setting)) return setting
  for (const tag of preferred) {
    const base = tag.toLowerCase().split(/[-_]/)[0]
    if (isLang(base)) return base
  }
  return 'en'
}

// ───────────── Dictionnaires ─────────────

/** Valeur d'un texte : chaîne, liste de chaînes, ou fonction (valeurs insérées, pluriels) */
type Entry = string | readonly string[] | ((...args: never[]) => string)

/** Traduction d'un dictionnaire français : mêmes clés, mêmes signatures */
export type Translation<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => string ? (...args: A) => string : T[K] extends readonly string[] ? readonly string[] : string
}

/**
 * Déclare les textes d'une zone dans les quatre langues et renvoie un objet dont chaque propriété
 * donne le texte dans la langue courante (repli sur le français si une clé manquait à l'exécution).
 */
export function defineMessages<T extends Record<string, Entry>>(messages: {
  fr: T
  de: Translation<T>
  it: Translation<T>
  en: Translation<T>
}): Translation<T> {
  const all = messages as unknown as Record<Lang, Record<string, unknown>>
  return new Proxy({} as Translation<T>, {
    get: (_target, key) => {
      if (typeof key !== 'string') return undefined
      const v = all[current][key]
      return v !== undefined ? v : all.fr[key]
    }
  })
}
