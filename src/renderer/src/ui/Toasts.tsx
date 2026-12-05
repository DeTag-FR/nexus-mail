import { X } from 'lucide-react'
import { useToasts } from '@/core/store'
import { common } from '@/core/i18n'

export function Toasts() {
  const { toasts, dismiss } = useToasts()
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span className="grow">{t.message}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action!.run()
                dismiss(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
          <button onClick={() => dismiss(t.id)} aria-label={common.close}>
            <X size={14} color="currentColor" />
          </button>
        </div>
      ))}
    </div>
  )
}
