import { useEffect } from 'react'
import { useApp } from '@/core/store'

/** Applique le thème (clair, sombre ou système) et la densité au document ; commun à la fenêtre principale et aux fenêtres message */
export function useThemeSync(): void {
  const settings = useApp((s) => s.settings)
  useEffect(() => {
    if (!settings) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && media.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      document.documentElement.dataset.density = settings.density
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings])
}
