import type { MessageDetail } from '@shared/types'
import { useSettings } from '@/core/store'
import { t } from './i18n'

/** Assistant IA configuré (fournisseur et modèle choisis) */
export function useAiEnabled(): boolean {
  const ai = useSettings().ai
  return ai.provider !== 'none' && !!ai.model
}

/** Texte brut d'un fragment HTML (DOMParser n'exécute ni scripts ni chargements) */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('style, script, head, title').forEach((n) => n.remove())
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'))
  doc.querySelectorAll('p, div, li, tr, h1, h2, h3, h4, blockquote').forEach((n) => n.append('\n'))
  return (doc.body.textContent ?? '').replace(/[ \t ]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim()
}

/** Message reçu sous forme de texte, avec ses en-têtes utiles, pour l'assistant */
export function messageForAi(m: Pick<MessageDetail, 'subject' | 'from' | 'date' | 'html' | 'text'>): string {
  const body = m.text?.trim() || (m.html ? htmlToText(m.html) : '')
  const from = m.from[0] ? `${m.from[0].name ? m.from[0].name + ' ' : ''}<${m.from[0].address}>` : ''
  return `${t.fwdFrom} ${from}\n${t.fwdSubject} ${m.subject}\n\n${body}`
}

/** Texte → HTML simple (paragraphes et retours à la ligne), échappé */
export function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('')
}
