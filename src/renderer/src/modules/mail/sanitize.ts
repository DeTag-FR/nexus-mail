import DOMPurify from 'dompurify'
import type { QuotedHistoryMode } from '@shared/types'
import { foldQuotedHistory, splitPlainHistory } from './quotes'

/**
 * Nettoyage du HTML des messages.
 * - Lecture : document complet (styles conservés, isolés dans l'iframe), images distantes bloquées sur demande.
 * - Citation dans l'éditeur : pas de <style> (il s'appliquerait à toute l'application).
 */

const FORBID = ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base']

function stripRemoteUrls(css: string): string {
  return css.replace(/url\(\s*(['"]?)\s*https?:[^)]*\)/gi, 'none')
}

/**
 * Style d'un contenu inséré dans le document principal : retiré en entier s'il peut charger une ressource
 * (url(), image-set(), src(), échappements CSS, URL relative au protocole `//`), sinon neutralisé comme avant.
 */
function cleanInlineStyle(style: string): string {
  if (/\\|url\(|image-set\(|src\(|\/\//i.test(style)) return ''
  return stripOverlayStyles(stripRemoteUrls(style))
}

/** Toute URL qui n'est pas locale (data:, blob:, cid:, ancre) est considérée comme distante */
function isRemote(v: string): boolean {
  const s = v.trim().toLowerCase()
  return !!s && !/^(data:|blob:|cid:|#|about:)/.test(s)
}

/** Neutralise les styles capables de recouvrir l'interface (citation insérée dans l'éditeur) */
function stripOverlayStyles(style: string): string {
  return style.replace(/position\s*:\s*(fixed|absolute|sticky)/gi, 'position:static').replace(/z-index\s*:[^;]+;?/gi, '')
}

/**
 * Historique cité en fin de message : mode du réglage, libellé (title / aria-label) du bouton « ••• » et `forward` (objet
 * « Fwd: / TR: / WG: / I: » : le message est un transfert, son contenu n'est jamais replié).
 */
export interface QuotedHistory {
  mode: QuotedHistoryMode
  label: string
  forward?: boolean
}

/** Classe réservée à l'enveloppe de Nexus : retirée du HTML du message (un expéditeur ne peut pas imiter le bouton) */
const HISTORY_CLASS = 'nexus-history'

const foldsHistory = (history: QuotedHistory | undefined): history is QuotedHistory => !!history && history.mode !== 'expanded' && !history.forward

export function sanitizeForReading(html: string, allowRemote: boolean, history?: QuotedHistory): { html: string; blocked: number } {
  let blocked = 0
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element
    const tag = el.nodeName.toLowerCase()
    if (tag === 'a') {
      el.setAttribute('target', '_blank')
      el.setAttribute('rel', 'noopener noreferrer')
    } else if (el.hasAttribute?.('target')) el.removeAttribute('target')
    const cls = el.getAttribute?.('class')
    if (cls?.includes(HISTORY_CLASS)) el.setAttribute('class', cls.split(/\s+/).filter((c) => c !== HISTORY_CLASS).join(' '))
    if (allowRemote) return
    // Images SVG (<image>, <feImage>, <use>) : href / xlink:href
    if (tag === 'image' || tag === 'feimage' || tag === 'use') {
      for (const attr of ['href', 'xlink:href']) {
        const v = el.getAttribute(attr)
        if (v && isRemote(v)) {
          el.removeAttribute(attr)
          blocked++
        }
      }
    }
    for (const attr of ['src', 'background', 'srcset', 'poster']) {
      const v = el.getAttribute?.(attr)
      if (v && isRemote(v)) {
        el.removeAttribute(attr)
        if (attr === 'src') el.setAttribute('data-blocked-src', v)
        blocked++
      }
    }
    const style = el.getAttribute?.('style')
    if (style && /url\(\s*['"]?\s*https?:/i.test(style)) {
      el.setAttribute('style', stripRemoteUrls(style))
      blocked++
    }
  })
  DOMPurify.addHook('uponSanitizeElement', (node, data) => {
    if (!allowRemote && data.tagName === 'style' && node.textContent && /url\(\s*['"]?\s*https?:/i.test(node.textContent)) {
      node.textContent = stripRemoteUrls(node.textContent)
      blocked++
    }
  })
  try {
    // DOM nettoyé (élément <html>, WHOLE_DOCUMENT) : l'historique cité y est replié (quotes.ts), puis sérialisé une seule fois.
    // Jamais sur le HTML brut : sans <form>/<input> ni id/name dangereux, le parcours ne peut pas être détourné (DOM clobbering).
    const root = DOMPurify.sanitize(html, {
      WHOLE_DOCUMENT: true,
      ADD_TAGS: ['style'],
      ADD_ATTR: ['target'],
      FORBID_TAGS: FORBID,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      RETURN_DOM: true
    })
    if (!root) return { html: '', blocked }
    if (foldsHistory(history)) {
      try {
        foldQuotedHistory(root.ownerDocument, history.mode, history.label)
      } catch {
        // Repli impossible : le message reste affiché en entier
      }
    }
    return { html: root.outerHTML, blocked }
  } finally {
    DOMPurify.removeAllHooks()
  }
}

/**
 * HTML inséré dans le document principal (citations, signatures, modèles) :
 * pas de <style>, pas de ressource distante (les images distantes sont retirées), pas de superposition.
 */
export function sanitizeForQuote(html: string): string {
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element
    for (const attr of ['src', 'srcset', 'background', 'poster', 'href', 'xlink:href']) {
      const v = el.getAttribute?.(attr)
      if (v && isRemote(v) && !(attr === 'href' && el.nodeName.toLowerCase() === 'a')) el.removeAttribute(attr)
    }
    const style = el.getAttribute?.('style')
    if (style) el.setAttribute('style', cleanInlineStyle(style))
  })
  try {
    return DOMPurify.sanitize(html, {
      FORBID_TAGS: [...FORBID, 'style', 'title', 'head', 'svg'],
      FORBID_ATTR: ['class', 'id']
    })
  } finally {
    DOMPurify.removeAllHooks()
  }
}

/**
 * Contenu rédigé par l'utilisateur lui-même (signatures, modèles Infomaniak) : comme sanitizeForQuote,
 * mais les images https (logo de la signature) sont conservées. Pas de http en clair, pas de styles distants.
 */
export function sanitizeOwnContent(html: string): string {
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element
    const name = el.nodeName?.toLowerCase()
    for (const attr of ['src', 'srcset', 'background', 'poster', 'href', 'xlink:href']) {
      const v = el.getAttribute?.(attr)
      if (!v || !isRemote(v)) continue
      if (attr === 'href' && name === 'a') continue
      if (attr === 'src' && name === 'img' && /^https:\/\//i.test(v.trim())) continue
      el.removeAttribute(attr)
    }
    const style = el.getAttribute?.('style')
    if (style) el.setAttribute('style', cleanInlineStyle(style))
  })
  try {
    return DOMPurify.sanitize(html, {
      FORBID_TAGS: [...FORBID, 'style', 'title', 'head', 'svg'],
      FORBID_ATTR: ['class', 'id']
    })
  } finally {
    DOMPurify.removeAllHooks()
  }
}

/** Document servi dans l'iframe de lecture */
export function readerDocument(bodyHtml: string, dark: boolean, plain: boolean, allowRemote = false): string {
  // CSP du message : c'est le navigateur qui bloque les ressources distantes, pas seulement le nettoyage
  const csp = allowRemote
    ? "default-src 'none'; img-src data: blob: https: http:; style-src 'unsafe-inline' https:; font-src data: https:; media-src https:"
    : "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:"
  const base = `
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta charset="utf-8">
    <style>
      html, body { margin: 0; padding: 0; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
        font-size: 14px; line-height: 1.55; word-wrap: break-word; overflow-wrap: anywhere;
        color: ${plain && dark ? '#eceef2' : '#1d2129'};
        background: transparent;
        padding: 4px 2px 24px;
      }
      img { max-width: 100%; height: auto; }
      img[data-blocked-src] { display: inline-block; min-width: 24px; min-height: 16px; background: rgba(127,127,127,.12); }
      pre, code { white-space: pre-wrap; }
      blockquote[type=cite] { margin: 0 0 0 .8ex; border-left: 2px solid #c9ced8; padding-left: 1ex; color: inherit; }
      a { color: ${plain && dark ? '#7da2ff' : '#2f5de0'}; }
      .plain { white-space: pre-wrap; font-family: inherit; }
      /* Historique cité replié (quotes.ts) : bouton « ••• » natif, sans script */
      details.nexus-history { display: block; margin: 6px 0 0; }
      details.nexus-history > summary {
        display: inline-block; list-style: none; cursor: pointer; user-select: none;
        padding: 0 7px; border-radius: 6px; font: 700 12px/16px -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
        letter-spacing: 1px; color: inherit; opacity: .75; background: rgba(127,127,127,.18);
      }
      details.nexus-history > summary::-webkit-details-marker { display: none; }
      details.nexus-history > summary:hover { opacity: 1; background: rgba(127,127,127,.28); }
      details.nexus-history > summary:focus-visible { outline: 2px solid ${plain && dark ? '#7da2ff' : '#2f5de0'}; outline-offset: 2px; }
      details.nexus-history[open] > summary { margin-bottom: 8px; }
    </style>`
  const head = `${base}<base target="_blank">`
  // DOMPurify (WHOLE_DOCUMENT) renvoie un document complet : on injecte nos styles en tête pour que ceux du message priment
  if (/^\s*<html/i.test(bodyHtml)) {
    return '<!doctype html>' + (/<head[^>]*>/i.test(bodyHtml) ? bodyHtml.replace(/<head[^>]*>/i, (h) => h + head) : bodyHtml.replace(/<html[^>]*>/i, (h) => `${h}<head>${head}</head>`))
  }
  return `<!doctype html><html><head>${head}</head><body>${bodyHtml}</body></html>`
}

/** Message en texte brut : l'historique cité final (« On … wrote: » + lignes « > ») replié ou retiré selon le réglage */
export function plainMessageHtml(text: string, history: QuotedHistory): string {
  const split = foldsHistory(history) ? splitPlainHistory(text) : undefined
  if (!split) return plainToHtml(text)
  if (history.mode === 'hidden') return plainToHtml(split.own)
  const label = escapeText(history.label)
  return `${plainToHtml(split.own)}<details class="nexus-history"><summary title="${label}" aria-label="${label}">•••</summary>${plainToHtml(split.history)}</details>`
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export function plainToHtml(text: string): string {
  const esc = escapeText(text)
  const linked = esc.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
  return `<div class="plain">${linked}</div>`
}
