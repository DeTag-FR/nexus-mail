import { Fragment, type ReactNode } from 'react'
import { invoke } from '@/core/ipc'

export const EMOJIS: Record<string, string> = {
  '+1': '👍', '-1': '👎', heart: '❤️', smile: '😄', laughing: '😆', joy: '😂', tada: '🎉',
  white_check_mark: '✅', eyes: '👀', pray: '🙏', fire: '🔥', rocket: '🚀', thinking: '🤔',
  ok_hand: '👌', clap: '👏', wave: '👋'
}
export const emojiOf = (name: string): string => EMOJIS[name] ?? `:${name}:`

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|((?<![\w])_[^_\n]+_(?![\w]))|(https?:\/\/[^\s<>]+)|(@[\w.\-]+)/g

function inline(text: string, me: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  for (const m of text.matchAll(INLINE)) {
    const idx = m.index ?? 0
    if (idx > last) out.push(text.slice(last, idx))
    const s = m[0]
    const k = `${key}-${i++}`
    if (m[1]) out.push(<code key={k} className="kc-code">{s.slice(1, -1)}</code>)
    else if (m[2]) out.push(<strong key={k}>{s.slice(2, -2)}</strong>)
    else if (m[3] || m[4]) out.push(<em key={k}>{s.slice(1, -1)}</em>)
    else if (m[5]) {
      // ponctuation finale exclue du lien
      const url = s.replace(/[.,;:!?)\]]+$/, '')
      out.push(
        <a key={k} href={url} className="kc-link" onClick={(e) => { e.preventDefault(); void invoke('app:openExternal', url) }}>{url}</a>
      )
      if (url.length < s.length) out.push(s.slice(url.length))
    } else {
      const name = s.slice(1).toLowerCase()
      const self = name === me.toLowerCase() || name === 'here' || name === 'channel' || name === 'all'
      out.push(<span key={k} className={self ? 'kc-mention kc-mention-me' : 'kc-mention'}>{s}</span>)
    }
    last = idx + s.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** Rendu sûr (aucun HTML) : blocs de code, gras, italique, code, liens http(s), mentions */
export function renderMessage(text: string, me: string): ReactNode {
  const parts = text.split(/```/)
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      return <pre key={i} className="kc-pre">{part.replace(/^[\w+-]*\n/, '').replace(/\n$/, '')}</pre>
    }
    const lines = part.replace(/^\n/, '').replace(/\n$/, '').split('\n')
    return (
      <Fragment key={i}>
        {lines.map((l, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(l, me, `${i}-${j}`)}
          </Fragment>
        ))}
      </Fragment>
    )
  })
}
