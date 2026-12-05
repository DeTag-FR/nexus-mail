import { useRef, useState } from 'react'
import { Check, Pipette } from 'lucide-react'
import type { EventCategory } from '@shared/types'
import { Button, Field, Modal, openDialog } from '@/ui'
import { CATEGORY_PALETTE } from './layout'
import { colorName } from '@/core/colorNames'
import { common } from '@/core/i18n'
import { t } from './i18n'
import './calendar.css'

/** Coche lisible sur la couleur choisie (sombre sur les teintes claires comme le jaune) */
function inkFor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return 'var(--accent-fg)'
  const n = parseInt(m[1], 16)
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return lum > 0.7 ? 'rgba(0, 0, 0, 0.75)' : 'rgba(255, 255, 255, 0.95)'
}

/** Pastilles de couleur + couleur personnalisée (sélecteur du système) */
export function ColorSwatches({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const custom = useRef<HTMLInputElement>(null)
  const isCustom = !CATEGORY_PALETTE.includes(value.toLowerCase())
  return (
    <div className="cal-swatches" role="radiogroup" aria-label={t.color}>
      {CATEGORY_PALETTE.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value.toLowerCase() === c}
          aria-label={colorName(c)}
          title={colorName(c)}
          className={`cal-swatch ${value.toLowerCase() === c ? 'on' : ''}`}
          style={{ background: c, color: inkFor(c) }}
          onClick={() => onChange(c)}
        >
          {value.toLowerCase() === c && <Check size={14} />}
        </button>
      ))}
      <button
        type="button"
        role="radio"
        aria-checked={isCustom}
        className={`cal-swatch custom ${isCustom ? 'on' : ''}`}
        style={isCustom ? { background: value, color: inkFor(value) } : undefined}
        title={t.customColorTitle}
        aria-label={common.customColor}
        onClick={() => custom.current?.click()}
      >
        {isCustom ? <Check size={14} /> : <Pipette size={14} />}
      </button>
      <input ref={custom} type="color" className="cal-swatch-native" tabIndex={-1} aria-hidden value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

function CategoryBody({
  title,
  initial,
  taken,
  done
}: {
  title: string
  initial: EventCategory
  taken: string[]
  done: (v: EventCategory | null) => void
}) {
  const [name, setName] = useState(initial.name)
  const [color, setColor] = useState(initial.color)
  const trimmed = name.trim()
  const duplicate = taken.some((n) => n.toLowerCase() === trimmed.toLowerCase())
  const ok = !!trimmed && !duplicate
  const submit = (): void => {
    if (ok) done({ name: trimmed, color })
  }
  return (
    <Modal
      title={title}
      onClose={() => done(null)}
      width={420}
      footer={
        <>
          <Button onClick={() => done(null)}>{common.cancel}</Button>
          <Button variant="primary" disabled={!ok} onClick={submit}>
            {common.save}
          </Button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        <Field label={t.name} hint={duplicate ? t.categoryExists : undefined}>
          <div className="row" style={{ gap: 10 }}>
            <i className="dot" style={{ background: color, width: 14, height: 14 }} />
            <input
              className="input grow"
              autoFocus
              value={name}
              placeholder={t.categoryPlaceholder}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
          </div>
        </Field>
        <Field label={t.color}>
          <ColorSwatches value={color} onChange={setColor} />
        </Field>
      </div>
    </Modal>
  )
}

/**
 * Création / modification d'une catégorie (nom + couleur).
 * `taken` : noms déjà utilisés par les autres catégories.
 */
export function openCategoryDialog(opts: { title: string; category?: EventCategory; suggestedColor?: string; taken: string[] }): Promise<EventCategory | null> {
  const initial = opts.category ?? { name: '', color: opts.suggestedColor ?? CATEGORY_PALETTE[0] }
  return openDialog<EventCategory | null>((done) => <CategoryBody title={opts.title} initial={initial} taken={opts.taken} done={done} />)
}
