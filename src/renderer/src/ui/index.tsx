/**
 * Kit UI partagé par tous les modules. Toujours réutiliser ces composants (et les classes de styles/base.css)
 * plutôt que de recréer des boutons/modales dans un module.
 */
import { Children, cloneElement, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X, type LucideIcon } from 'lucide-react'
import { colorFor, initials } from '@/core/format'
import { common } from '@/core/i18n'

// ───────────────────────────── Bouton ─────────────────────────────

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'danger' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
  icon?: LucideIcon
  loading?: boolean
}

export function Button({ variant = 'default', size = 'md', icon: Icon, loading, children, className = '', disabled, ...rest }: ButtonProps) {
  return (
    <button
      className={`btn ${variant !== 'default' ? 'btn-' + variant : ''} ${size !== 'md' ? 'btn-' + size : ''} ${className}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <span className="spinner" style={{ width: 13, height: 13 }} /> : Icon ? <Icon size={size === 'sm' ? 13 : 15} /> : null}
      {children}
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon
  label: string
  active?: boolean
  size?: 'sm' | 'md'
  iconSize?: number
}

export function IconButton({ icon: Icon, label, active, size = 'md', iconSize, className = '', ...rest }: IconButtonProps) {
  return (
    <button className={`icon-btn ${size === 'sm' ? 'sm' : ''} ${active ? 'active' : ''} ${className}`} title={label} aria-label={label} {...rest}>
      <Icon size={iconSize ?? (size === 'sm' ? 14 : 17)} />
    </button>
  )
}

// ───────────────────────────── Champs ─────────────────────────────

const FIELD_CONTROLS = ['input', 'select', 'textarea']

export function Field({ label, hint, children }: { label?: string; hint?: ReactNode; children: ReactNode }) {
  const uid = useId()
  const only = Children.count(children) === 1 && isValidElement(children) ? (children as ReactElement<{ id?: string }>) : null
  const direct = !!only && typeof only.type === 'string' && FIELD_CONTROLS.includes(only.type)
  const controlId = direct ? (only!.props.id ?? uid) : undefined
  const labelId = `${uid}-label`
  return (
    <div className="field" role={label && !direct ? 'group' : undefined} aria-labelledby={label && !direct ? labelId : undefined}>
      {label && (
        <label id={labelId} htmlFor={controlId}>
          {label}
        </label>
      )}
      {direct && only!.props.id === undefined ? cloneElement(only!, { id: controlId }) : children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  )
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)} />
  )
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ───────────────────────────── Avatar ─────────────────────────────

export function Avatar({ name, src, size = 32, seed }: { name: string; src?: string; size?: number; seed?: string }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.38), background: src ? undefined : colorFor(seed ?? name) }}>
      {src ? <img src={src} alt="" /> : initials(name)}
    </span>
  )
}

// ───────────────────────────── États ─────────────────────────────

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} />
}

export function EmptyState({ icon: Icon, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {Icon && <Icon size={42} strokeWidth={1.4} />}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null
  return <div className="error-box">{error instanceof Error ? error.message : String(error)}</div>
}

// ───────────────────────────── Modale ─────────────────────────────

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement)
}

/** Le focus est « perdu » (sur body) ou encore dans le conteneur qui se ferme : on peut le restaurer */
function focusLost(container: HTMLElement | null | undefined): boolean {
  const a = document.activeElement
  return !a || a === document.body || (!!container && container.contains(a))
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 520,
  headerExtra
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
  headerExtra?: ReactNode
}) {
  const titleId = useId()
  const boxRef = useRef<HTMLDivElement>(null)
  // Élément qui avait le focus avant l'ouverture (capturé au premier rendu, avant tout autoFocus)
  const [previous] = useState(() => document.activeElement as HTMLElement | null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const box = boxRef.current
    if (box && !box.contains(document.activeElement)) {
      const list = focusables(box)
      const first = list.find((el) => !el.closest('.modal-header')) ?? list[0]
      ;(first ?? box).focus()
    }
    return () => {
      // Ne pas voler le focus si un autre élément l'a pris entre-temps (autoFocus d'une vue ouverte par la modale)
      if (previous && previous.isConnected && focusLost(box)) previous.focus()
    }
  }, [previous])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const box = boxRef.current
      if (e.key === 'Escape') {
        // Seule la modale la plus haute réagit
        const all = document.querySelectorAll('.modal')
        if (all[all.length - 1] !== box) return
        e.stopPropagation()
        closeRef.current()
      } else if (e.key === 'Tab' && box) {
        const all = document.querySelectorAll('.modal')
        if (all[all.length - 1] !== box) return
        const list = focusables(box)
        if (!list.length) return e.preventDefault()
        const first = list[0]
        const last = list[list.length - 1]
        const active = document.activeElement
        if (e.shiftKey && (active === first || !box.contains(active))) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && (active === last || !box.contains(active))) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" ref={boxRef} style={{ width }} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-header">
          <h2 id={titleId}>{title}</h2>
          {headerExtra}
          <IconButton icon={X} label={common.close} onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

/** Confirmation asynchrone : `if (await confirmDialog({...}))` */
export function confirmDialog(opts: { title: string; message?: string; confirmLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    import('react-dom/client').then(({ createRoot }) => {
      const root = createRoot(host)
      const done = (v: boolean): void => {
        root.unmount()
        host.remove()
        resolve(v)
      }
      root.render(
        <Modal
          title={opts.title}
          onClose={() => done(false)}
          width={420}
          footer={
            <>
              <Button onClick={() => done(false)}>{common.cancel}</Button>
              <Button variant={opts.danger ? 'danger' : 'primary'} autoFocus onClick={() => done(true)}>
                {opts.confirmLabel ?? common.confirm}
              </Button>
            </>
          }
        >
          {opts.message && <p style={{ margin: 0 }} className="muted">{opts.message}</p>}
        </Modal>
      )
    })
  })
}

/** Monte une fenêtre hors de l'arbre React courant ; la promesse se résout à sa fermeture */
export function openDialog<T>(render: (done: (value: T) => void) => ReactNode): Promise<T> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    import('react-dom/client').then(({ createRoot }) => {
      const root = createRoot(host)
      const done = (v: T): void => {
        root.unmount()
        host.remove()
        resolve(v)
      }
      root.render(render(done))
    })
  })
}

/** Saisie d'une valeur (remplace window.prompt, non pris en charge par Electron) */
export function promptDialog(opts: { title: string; label?: string; value?: string; placeholder?: string; confirmLabel?: string }): Promise<string | null> {
  return openDialog<string | null>((done) => <PromptBody {...opts} done={done} />)
}

function PromptBody({ title, label, value, placeholder, confirmLabel, done }: Parameters<typeof promptDialog>[0] & { done: (v: string | null) => void }) {
  const [v, setV] = useState(value ?? '')
  return (
    <Modal
      title={title}
      onClose={() => done(null)}
      width={460}
      footer={
        <>
          <Button onClick={() => done(null)}>{common.cancel}</Button>
          <Button variant="primary" disabled={!v.trim()} onClick={() => done(v.trim())}>
            {confirmLabel ?? common.validate}
          </Button>
        </>
      }
    >
      <Field label={label}>
        <input
          className="input"
          autoFocus
          value={v}
          placeholder={placeholder}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && v.trim() && done(v.trim())}
        />
      </Field>
    </Modal>
  )
}

// ───────────────────────────── Séparateur de colonnes ─────────────────────────────

/**
 * Poignée à glisser entre deux colonnes. Elle règle la variable CSS `cssVar` (ex. `--pane-side-w`) sur l'élément
 * parent ; la colonne l'utilise dans son `width: var(--pane-side-w, 240px)`. Largeur mémorisée sous `storageKey`,
 * double-clic = largeur par défaut. `side="next"` : la colonne réglée est à droite de la poignée (panneau de droite).
 */
export function Resizer({
  cssVar,
  storageKey,
  min,
  max,
  side = 'prev'
}: {
  cssVar: string
  storageKey: string
  min: number
  max: number
  side?: 'prev' | 'next'
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const key = `nexus.width.${storageKey}`

  useLayoutEffect(() => {
    const saved = Number(localStorage.getItem(key))
    if (saved) ref.current?.parentElement?.style.setProperty(cssVar, `${Math.min(max, Math.max(min, saved))}px`)
  }, [key, cssVar, min, max])

  const target = (): HTMLElement | null =>
    (side === 'prev' ? ref.current?.previousElementSibling : ref.current?.nextElementSibling) as HTMLElement | null

  const onPointerDown = (e: React.PointerEvent): void => {
    const el = target()
    const parent = ref.current?.parentElement
    if (!el || !parent || e.button !== 0) return
    e.preventDefault()
    const startX = e.clientX
    const startW = el.getBoundingClientRect().width
    let width = startW
    setDragging(true)
    document.body.classList.add('resizing')
    const move = (ev: PointerEvent): void => {
      const delta = (ev.clientX - startX) * (side === 'prev' ? 1 : -1)
      width = Math.round(Math.min(max, Math.max(min, startW + delta)))
      parent.style.setProperty(cssVar, `${width}px`)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing')
      setDragging(false)
      localStorage.setItem(key, String(width))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div
      ref={ref}
      className={`resizer no-drag ${dragging ? 'dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      title={common.resizeHint}
      onPointerDown={onPointerDown}
      onDoubleClick={() => {
        localStorage.removeItem(key)
        ref.current?.parentElement?.style.removeProperty(cssVar)
      }}
    />
  )
}

// ───────────────────────────── Menu contextuel ─────────────────────────────

export type MenuEntry =
  | { label: string; icon?: LucideIcon; onClick: () => void; danger?: boolean; shortcut?: string }
  | { separator: true }
  | { heading: string }

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) })
  }, [x, y])
  // Focus sur le premier élément à l'ouverture, restauré à la fermeture
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const node = ref.current
    node?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    return () => {
      // Ex. « Écrire à… » : le compositeur a déjà pris le focus (autoFocus), on ne le lui reprend pas
      if (previous && previous.isConnected && focusLost(node)) previous.focus()
    }
  }, [])
  const onMenuKey = (e: React.KeyboardEvent): void => {
    const els = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    if (!els.length) return
    const i = els.indexOf(document.activeElement as HTMLElement)
    let next = -1
    if (e.key === 'ArrowDown') next = (i + 1) % els.length
    else if (e.key === 'ArrowUp') next = (i - 1 + els.length) % els.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = els.length - 1
    else if (e.key === 'Tab') {
      e.preventDefault()
      return onClose()
    } else return
    e.preventDefault()
    els[next].focus()
  }
  useEffect(() => {
    const close = (e: Event): void => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', onClose)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return createPortal(
    <div className="menu" ref={ref} role="menu" onKeyDown={onMenuKey} style={{ left: pos.x, top: pos.y }}>
      {items.map((it, i) =>
        'separator' in it ? (
          <div key={i} className="menu-sep" role="separator" />
        ) : 'heading' in it ? (
          <div key={i} className="menu-label" role="presentation">{it.heading}</div>
        ) : (
          <button
            key={i}
            role="menuitem"
            type="button"
            className={`menu-item ${it.danger ? 'danger' : ''}`}
            onClick={() => {
              onClose()
              it.onClick()
            }}
          >
            {it.icon && <it.icon size={15} />}
            <span className="grow">{it.label}</span>
            {it.shortcut && <span style={{ opacity: 0.6, fontSize: 12 }}>{it.shortcut}</span>}
          </button>
        )
      )}
    </div>,
    document.body
  )
}

/** Gestion simple d'un menu contextuel : `const menu = useContextMenu(); onContextMenu={menu.open(items)}` */
export function useContextMenu() {
  const [state, setState] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null)
  return {
    open: (items: MenuEntry[]) => (e: { clientX: number; clientY: number; preventDefault: () => void }) => {
      e.preventDefault()
      setState({ x: e.clientX, y: e.clientY, items })
    },
    openAt: (x: number, y: number, items: MenuEntry[]) => setState({ x, y, items }),
    element: state ? <ContextMenu x={state.x} y={state.y} items={state.items} onClose={() => setState(null)} /> : null
  }
}
export * from './layout'
