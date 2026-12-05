import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { MailAddress } from '@shared/types'
import { invoke } from '@/core/ipc'
import { addressFull, addressLabel, isValidEmail, parseAddressList } from '@/core/format'
import { useDebounced } from '@/core/hooks'
import { t } from './i18n-composer'

export interface RecipientInputHandle {
  /** Valide le texte en cours de saisie et renvoie la liste complète (l'état du parent n'est pas encore à jour) */
  flush: () => MailAddress[]
}

/** Champ de destinataires : pastilles + autocomplétion (contacts CardDAV et adresses déjà utilisées) */
export const RecipientInput = forwardRef<
  RecipientInputHandle,
  {
    label: string
    value: MailAddress[]
    onChange: (v: MailAddress[]) => void
    autoFocus?: boolean
    extra?: React.ReactNode
  }
>(function RecipientInput({ label, value, onChange, autoFocus, extra }, ref) {
  const [text, setText] = useState('')
  const [suggestions, setSuggestions] = useState<MailAddress[]>([])
  const [sel, setSel] = useState(0)
  const debounced = useDebounced(text, 120)
  const inputRef = useRef<HTMLInputElement>(null)
  // État vu par flush() : mis à jour de façon synchrone par commit/pick, car ⌘Entrée valide le champ
  // puis envoie dans le même événement, avant que le parent n'ait refait son rendu
  const live = useRef({ value, text })
  live.current = { value, text }
  const emit = (next: MailAddress[]): void => {
    live.current = { value: next, text: '' }
    onChange(next)
  }

  useEffect(() => {
    let alive = true
    if (!debounced.trim()) {
      setSuggestions([])
      return
    }
    invoke('contacts:autocomplete', debounced)
      .then((r) => {
        if (!alive) return
        const existing = new Set(value.map((v) => v.address.toLowerCase()))
        setSuggestions(r.filter((s) => !existing.has(s.address.toLowerCase())))
        setSel(0)
      })
      .catch(() => setSuggestions([]))
    return () => {
      alive = false
    }
  }, [debounced, value])

  const commit = (raw?: string): boolean => {
    const src = (raw ?? live.current.text).trim()
    if (!src) return false
    const parsed = parseAddressList(src)
    if (parsed.length === 0) return false
    emit([...live.current.value, ...parsed])
    setText('')
    setSuggestions([])
    return true
  }

  // Le délai de la validation au blur doit voir l'état le plus récent (sinon double ajout après un flush)
  const commitRef = useRef(commit)
  commitRef.current = commit

  useImperativeHandle(ref, () => ({
    flush: () => {
      const { value: cur, text: pending } = live.current
      const parsed = pending.trim() ? parseAddressList(pending.trim()) : []
      if (parsed.length === 0) return cur
      const next = [...cur, ...parsed]
      emit(next)
      setText('')
      setSuggestions([])
      return next
    }
  }))

  const pick = (a: MailAddress): void => {
    emit([...live.current.value, a])
    setText('')
    setSuggestions([])
    inputRef.current?.focus()
  }

  return (
    <div className="composer-field" onClick={() => inputRef.current?.focus()}>
      <span className="composer-label">{label}</span>
      <div className="recipients">
        {value.map((a, i) => (
          <span key={i} className={`recipient ${isValidEmail(a.address) ? '' : 'invalid'}`} title={addressFull(a)}>
            {addressLabel(a)}
            <button
              onClick={(e) => {
                e.stopPropagation()
                onChange(value.filter((_, j) => j !== i))
              }}
              aria-label={t.remove}
            >
              <X size={11} />
            </button>
          </span>
        ))}
        <div style={{ position: 'relative', flex: 1, minWidth: 140 }}>
          <input
            ref={inputRef}
            className="input-bare"
            style={{ width: '100%', height: 26 }}
            autoFocus={autoFocus}
            value={text}
            onChange={(e) => {
              const v = e.target.value
              if (/[,;]\s*$/.test(v) && commit(v.replace(/[,;]\s*$/, ''))) return
              setText(v)
            }}
            onPaste={(e) => {
              const t = e.clipboardData.getData('text')
              if (/[,;\n]/.test(t)) {
                e.preventDefault()
                commit(t.replace(/\n/g, ','))
              }
            }}
            onKeyDown={(e) => {
              if (suggestions.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                setSel((s) => (e.key === 'ArrowDown' ? Math.min(s + 1, suggestions.length - 1) : Math.max(s - 1, 0)))
              } else if (e.key === 'Enter' || e.key === 'Tab') {
                if (suggestions[sel]) {
                  e.preventDefault()
                  pick(suggestions[sel])
                } else if (text.trim()) {
                  if (e.key === 'Enter') e.preventDefault()
                  commit()
                }
              } else if (e.key === 'Backspace' && !text && value.length) {
                onChange(value.slice(0, -1))
              } else if (e.key === 'Escape' && suggestions.length) {
                e.stopPropagation()
                setSuggestions([])
              }
            }}
            onBlur={() => setTimeout(() => commitRef.current(), 150)}
          />
          {suggestions.length > 0 && (
            <div className="menu" style={{ position: 'absolute', top: 30, left: 0, minWidth: 300 }}>
              {suggestions.map((s, i) => (
                <button
                  key={s.address}
                  className="menu-item"
                  style={i === sel ? { background: 'var(--accent)', color: 'var(--accent-fg)' } : undefined}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    pick(s)
                  }}
                >
                  <span className="truncate grow">
                    {s.name ? <b>{s.name}</b> : null} <span style={{ opacity: 0.7 }}>{s.address}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {extra}
    </div>
  )
})
