/** Suivi d'un glisser à la souris (pointer events) avec seuil, annulation par Échap */
export const DRAG_THRESHOLD = 4

let justDragged = false

/** Vrai juste après un glisser : le clic qui suit le relâchement doit être ignoré */
export function wasDragging(): boolean {
  return justDragged
}

interface Handlers {
  /** Appelé à chaque mouvement une fois le seuil franchi (dx, dy depuis le point de départ) */
  onMove: (ev: PointerEvent, dx: number, dy: number) => void
  /** Relâchement après un vrai glisser */
  onEnd: (ev: PointerEvent, dx: number, dy: number) => void
  /** Échap ou annulation pendant un glisser */
  onCancel: () => void
}

export function trackDrag(from: { clientX: number; clientY: number }, h: Handlers): void {
  let active = false
  const stop = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    document.body.classList.remove('cal-dragging')
    if (active) setTimeout(() => (justDragged = false), 0)
  }
  const move = (ev: PointerEvent): void => {
    const dx = ev.clientX - from.clientX
    const dy = ev.clientY - from.clientY
    if (!active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      active = true
      justDragged = true
      document.body.classList.add('cal-dragging')
    }
    h.onMove(ev, dx, dy)
  }
  const up = (ev: PointerEvent): void => {
    const was = active
    stop()
    if (was) h.onEnd(ev, ev.clientX - from.clientX, ev.clientY - from.clientY)
  }
  const cancel = (): void => {
    const was = active
    stop()
    if (was) h.onCancel()
  }
  const key = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || !active) return
    ev.preventDefault()
    ev.stopPropagation()
    cancel()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
}
