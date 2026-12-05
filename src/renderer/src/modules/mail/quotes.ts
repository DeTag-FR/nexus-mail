import type { QuotedHistoryMode } from '@shared/types'

/**
 * Historique cité en fin de message (« Le … a écrit : » + messages précédents) : détection et repli.
 *
 * Module pur (ni React ni globales du navigateur) : il travaille sur le Document qu'on lui passe, avec un sous-ensemble
 * minimal du DOM (parcours, getAttribute, createElement, insertBefore…) ; testé par tests/dav/t15_quotes.mts.
 *
 * HTML : le lecteur l'applique au document renvoyé par DOMPurify (sanitize.ts), jamais au HTML brut — un DOM non nettoyé
 * peut redéfinir nextSibling, nodeName… (DOM clobbering par <form>/<input name>) et faire boucler le parcours.
 * Le bouton fonctionne sans script dans l'iframe (élément natif).
 *
 * Seul l'historique EN FIN de message est replié : une citation suivie du texte de l'auteur (réponse entrecoupée) reste
 * visible, comme un message qui ne contient que la citation (transfert sans commentaire), un transfert explicite ou une
 * citation entrecoupée de réponses (« mes réponses ci-dessous »). Limite connue : des réponses en couleur écrites dans le
 * message d'origine d'Outlook (après #divRplyFwdMsg, sans citation imbriquée) ne sont pas reconnues.
 */

const REPLY = String.raw`Le .{3,200} a écrit\s*:|On .{3,200} wrote\s*:|Am .{3,200} schrieb .{0,200}:|Il .{3,200} ha scritto\s*:`
const SEPARATOR = String.raw`-{3,}\s*(?:Message d['’]origine|Original Message|Message transféré|Ursprüngliche Nachricht|Weitergeleitete Nachricht|Messaggio originale|Messaggio inoltrato|Forwarded message)`

/** En-têtes de citation et de transfert (fr, de, it, en), en début de ligne : partie citée d'un mail (assistant) */
export const QUOTE_HEADER = new RegExp(`^\\s*(?:${REPLY}|${SEPARATOR})`, 'i')
/** Idem, n'importe où dans un texte (début de la partie citée d'un message en cours de rédaction) */
export const QUOTE_HEADER_ANY = new RegExp(`(?:^|\\n)\\s*(?:${REPLY}|${SEPARATOR})`, 'i')
/** Ligne d'attribution complète d'une réponse (« On … wrote: »), éventuellement sur plusieurs lignes */
const REPLY_LINE = new RegExp(`^\\s*(?:${REPLY})\\s*$`, 'is')
/** Séparateur d'Outlook en texte brut : tout ce qui suit est le message d'origine */
const ORIGINAL_LINE = /^\s*-{3,}\s*(?:Message d['’]origine|Original Message|Ursprüngliche Nachricht|Messaggio originale)\s*-{3,}\s*$/i
/** Marques de transfert : un message transféré n'est pas un historique à replier */
const FORWARD_MARK =
  /-{3,}\s*(?:Message transféré|Weitergeleitete Nachricht|Messaggio inoltrato|Forwarded message)|(?:Begin forwarded message|Début du message réexpédié|Anfang der weitergeleiteten Nachricht|Inizio messaggio inoltrato)\s*:/i

const ELEMENT = 1
const TEXT = 3

/** Classes qui marquent la citation elle-même (Gmail, Infomaniak) */
const QUOTE_CLASSES = ['gmail_quote', 'gmail_quote_container', 'ik_mail_quote']
/** Classes de l'attribution placée juste avant la citation (Thunderbird, Nexus, Gmail) */
const HEADER_CLASSES = ['moz-cite-prefix', 'nexus-quote-header', 'gmail_attr']
/** Conteneurs de transfert : jamais repliés */
const FORWARD_CLASSES = ['moz-forward-container', 'forwardContentMessage']
/** Sans contenu visible */
const SILENT_TAGS = new Set(['br', 'hr', 'wbr', 'style', 'script', 'title', 'meta', 'link', 'template', 'head', 'noscript'])
const MEDIA_TAGS = new Set(['img', 'svg', 'video', 'audio', 'canvas', 'picture', 'iframe', 'object', 'embed', 'input', 'button', 'select', 'textarea'])
const INLINE_TAGS = new Set(['a', 'span', 'b', 'strong', 'i', 'em', 'u', 'font', 'small', 'big', 'sub', 'sup', 'abbr', 'code', 'tt', 's', 'mark', 'bdi', 'bdo', 'q', 'cite', 'label'])
/** Parents où un <details> ne survivrait pas à la relecture du HTML (le parseur le déplacerait) */
const NO_WRAP_PARENTS = new Set(['p', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'select', 'optgroup', 'option', 'ul', 'ol', 'dl', 'ruby', 'html', 'head'])
const BLANK = /^[\s ​-‍⁠﻿]*$/

const tag = (n: Node): string => (n.nodeType === ELEMENT ? n.nodeName.toLowerCase() : '')
const attr = (n: Node, name: string): string => (n.nodeType === ELEMENT ? ((n as Element).getAttribute(name) ?? '') : '')
const hasClass = (n: Node, list: string[]): boolean => {
  const cls = attr(n, 'class').split(/\s+/)
  return list.some((c) => cls.includes(c))
}

/** Petite image (pixel de suivi) : pas un contenu de l'auteur */
function isPixel(n: Node): boolean {
  const w = parseInt(attr(n, 'width'), 10)
  const h = parseInt(attr(n, 'height'), 10)
  return (!Number.isNaN(w) && w <= 2) || (!Number.isNaN(h) && h <= 2)
}

/** Le nœud a-t-il un contenu visible (texte, image, média) ? */
function significant(n: Node): boolean {
  if (n.nodeType === TEXT) return !BLANK.test(n.textContent ?? '')
  if (n.nodeType !== ELEMENT) return false
  const name = tag(n)
  if (SILENT_TAGS.has(name)) return false
  if (MEDIA_TAGS.has(name)) return !(name === 'img' && isPixel(n))
  for (let c = n.firstChild; c; c = c.nextSibling) if (significant(c)) return true
  return false
}

/** Rien de visible après `n` jusqu'à la fin de `root` ? (frères suivants de n puis de chacun de ses ancêtres) */
function nothingAfter(n: Node, root: Node): boolean {
  for (let cur: Node | null = n; cur && cur !== root; cur = cur.parentNode) {
    for (let s = cur.nextSibling; s; s = s.nextSibling) if (significant(s)) return false
  }
  return true
}

/** Quelque chose de visible avant `n` dans `root` ? (le texte propre de l'auteur) */
function somethingBefore(n: Node, root: Node): boolean {
  for (let cur: Node | null = n; cur && cur !== root; cur = cur.parentNode) {
    for (let s = cur.previousSibling; s; s = s.previousSibling) if (significant(s)) return true
  }
  return false
}

/** Texte des `max` derniers caractères précédant `n` (dans `root`) */
function textBefore(n: Node, root: Node, max: number): string {
  let out = ''
  for (let cur: Node | null = n; cur && cur !== root && out.length < max; cur = cur.parentNode) {
    for (let s = cur.previousSibling; s && out.length < max; s = s.previousSibling) out = (s.textContent ?? '') + ' ' + out
  }
  return out.slice(-max)
}

function prevSignificant(n: Node): Node | null {
  let p = n.previousSibling
  while (p && !significant(p)) p = p.previousSibling
  return p
}

/**
 * Début de l'historique : la citation `q`, ou l'attribution qui la précède (« On … wrote: » dans un élément, une suite de
 * nœuds en ligne jusqu'au <br> précédent, ou un élément .moz-cite-prefix / .nexus-quote-header / .gmail_attr).
 */
function headerStart(q: Node): Node {
  const p = prevSignificant(q)
  if (!p) return q
  if (p.nodeType === ELEMENT && !INLINE_TAGS.has(tag(p))) {
    if (hasClass(p, HEADER_CLASSES)) return p
    // Un bloc n'est l'attribution que s'il tient sur une ligne : sinon il contient aussi le texte de l'auteur
    const text = p.textContent ?? ''
    return text.length < 500 && singleLine(p) && REPLY_LINE.test(text) ? p : q
  }
  // Attribution en ligne : texte et éléments en ligne jusqu'au <br> (ou à l'élément de bloc) précédent
  let first: Node = p
  let text = ''
  for (let s: Node | null = p; s; s = s.previousSibling) {
    if (s.nodeType === ELEMENT && !INLINE_TAGS.has(tag(s))) break
    if (s.nodeType !== ELEMENT && s.nodeType !== TEXT) continue
    text = (s.textContent ?? '') + text
    first = s
    if (text.length > 500) return q
  }
  return REPLY_LINE.test(text) ? first : q
}

/** Le contenu de `n` tient-il sur une seule ligne visible (lignes séparées par <br> ou par des éléments de bloc) ? */
function singleLine(n: Node): boolean {
  let lines = 0
  let current = false
  const flush = (): void => {
    if (current) lines++
    current = false
  }
  const visit = (x: Node): void => {
    for (let c = x.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === TEXT) {
        if (!BLANK.test(c.textContent ?? '')) current = true
      } else if (c.nodeType === ELEMENT) {
        const name = tag(c)
        if (name === 'br') flush()
        else if (INLINE_TAGS.has(name)) visit(c)
        else if (!SILENT_TAGS.has(name)) {
          flush()
          visit(c)
          flush()
        }
      }
    }
  }
  visit(n)
  flush()
  return lines === 1
}

const isQuoteBlock = (n: Node): boolean => n.nodeType === ELEMENT && (tag(n) === 'blockquote' || hasClass(n, QUOTE_CLASSES))

/**
 * Conteneur de citation (Gmail .gmail_quote_container…) entrecoupé de réponses : du contenu visible hors de toute citation
 * imbriquée suit une citation imbriquée. On ne le replie pas d'un bloc (la dernière citation peut l'être seule).
 */
function interleaved(container: Element): boolean {
  let seenQuote = false
  const visit = (n: Node): boolean => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (isQuoteBlock(c)) {
        seenQuote = true
        continue
      }
      if (c.nodeType === TEXT || MEDIA_TAGS.has(tag(c))) {
        if (seenQuote && significant(c)) return true
      } else if (c.nodeType === ELEMENT && visit(c)) return true
    }
    return false
  }
  return visit(container)
}

interface Range {
  start: Node
  end: Node
}

/** Nœuds frères de `start` à `end` inclus */
function rangeNodes(range: Range): Node[] {
  const out: Node[] = []
  for (let n: Node | null = range.start; n; n = n === range.end ? null : n.nextSibling) out.push(n)
  return out
}

/** Historique d'un élément candidat, ou rien s'il n'est pas en fin de message */
function historyOf(el: Element, body: Node): Range | undefined {
  const parent = el.parentNode
  if (!parent || NO_WRAP_PARENTS.has(tag(parent))) return undefined
  // Parent SVG / MathML : DOMPurify et le parseur n'y accepteraient pas un <details>
  const ns = (parent as Element).namespaceURI
  if (ns && ns !== 'http://www.w3.org/1999/xhtml') return undefined
  // Un conteneur (pas une <blockquote>) entrecoupé de réponses de l'auteur reste visible
  if (tag(el) !== 'blockquote' && hasClass(el, QUOTE_CLASSES) && interleaved(el)) return undefined
  let range: Range
  const id = attr(el, 'id')
  if (id === 'appendonsend' || id === 'divRplyFwdMsg') {
    // Outlook : séparateur (#appendonsend, <hr>) puis en-tête De/Envoyé/À/Objet, puis le message d'origine jusqu'à la fin
    let start: Node = el
    for (let p = el.previousSibling; p; p = p.previousSibling) {
      if (significant(p)) break
      if (tag(p) === 'hr' || attr(p, 'id') === 'appendonsend') start = p
    }
    range = { start, end: parent.lastChild! }
  } else {
    range = { start: headerStart(el), end: el }
  }
  if (!nothingAfter(range.end, body) || !somethingBefore(range.start, body)) return undefined
  const nodes = rangeNodes(range)
  if (!nodes.some(significant)) return undefined
  // Transfert : marque juste avant ou au début de l'historique
  let head = ''
  for (const n of nodes) {
    if (head.length >= 400) break
    head += (n.textContent ?? '') + ' '
  }
  if (FORWARD_MARK.test(head.slice(0, 400)) || FORWARD_MARK.test(textBefore(range.start, body, 300))) return undefined
  for (let a: Node | null = el; a && a !== body; a = a.parentNode) if (hasClass(a, FORWARD_CLASSES) && !somethingBefore(el, a)) return undefined
  return range
}

function isCandidate(el: Element): boolean {
  const name = tag(el)
  if (name === 'blockquote' && attr(el, 'type').toLowerCase() === 'cite') return true
  const id = attr(el, 'id')
  return id === 'divRplyFwdMsg' || id === 'appendonsend' || hasClass(el, QUOTE_CLASSES)
}

/** Premier historique en fin de message (ordre du document : le plus englobant l'emporte) */
export function findQuotedHistory(doc: Document): Range | undefined {
  const body = doc.body
  if (!body) return undefined
  const walk = (n: Node): Range | undefined => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== ELEMENT) continue
      if (isCandidate(c as Element)) {
        const r = historyOf(c as Element, body)
        if (r) return r
      }
      const r = walk(c)
      if (r) return r
    }
    return undefined
  }
  return walk(body)
}

/**
 * Replie (`collapsed` : <details class="nexus-history"><summary>•••</summary>…</details>) ou retire (`hidden`) l'historique
 * cité en fin de message. `label` : titre et nom accessible du bouton. Renvoie vrai si le document a changé.
 */
export function foldQuotedHistory(doc: Document, mode: QuotedHistoryMode, label: string): boolean {
  if (mode === 'expanded') return false
  const range = findQuotedHistory(doc)
  if (!range) return false
  const parent = range.start.parentNode!
  const nodes = rangeNodes(range)
  if (mode === 'hidden') {
    for (const n of nodes) parent.removeChild(n)
    return true
  }
  const details = doc.createElement('details')
  details.setAttribute('class', 'nexus-history')
  const summary = doc.createElement('summary')
  summary.setAttribute('title', label)
  summary.setAttribute('aria-label', label)
  summary.appendChild(doc.createTextNode('•••'))
  details.appendChild(summary)
  parent.insertBefore(details, range.start)
  for (const n of nodes) details.appendChild(n)
  return true
}

/**
 * Texte brut : sépare le texte de l'auteur de l'historique final — attribution (« On … wrote: », sur une ou deux lignes)
 * suivie de lignes « > », ou séparateur d'Outlook (« -----Original Message----- ») suivi du message d'origine.
 */
export function splitPlainHistory(text: string): { own: string; history: string } | undefined {
  const lines = text.split('\n')
  const blank = (l: string): boolean => BLANK.test(l)
  const quoted = (l: string): boolean => /^\s*>/.test(l)
  let end = lines.length - 1
  while (end >= 0 && blank(lines[end])) end--
  let start = -1
  if (end >= 0 && quoted(lines[end])) {
    let i = end
    while (i >= 0 && (quoted(lines[i]) || blank(lines[i]))) i--
    if (i >= 0 && REPLY_LINE.test(lines[i])) start = i
    else if (i >= 1 && REPLY_LINE.test(`${lines[i - 1]} ${lines[i]}`)) start = i - 1
  }
  if (start < 0) start = lines.findIndex((l) => ORIGINAL_LINE.test(l))
  if (start < 0) return undefined
  const own = lines.slice(0, start).join('\n').replace(/\s+$/, '')
  if (blank(own)) return undefined
  // Transfert : marque à la fin du texte conservé ou au début de l'historique
  const history = lines.slice(start).join('\n')
  if (FORWARD_MARK.test(own.slice(-300)) || FORWARD_MARK.test(history.slice(0, 400))) return undefined
  return { own, history }
}
