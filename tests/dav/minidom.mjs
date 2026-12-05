// DOM minimal pour tester les modules purs qui manipulent un Document (modules/mail/quotes.ts) sans navigateur :
// parseur HTML tolérant (balises vides, texte brut de <style>/<script>, fermetures implicites par la balise fermante),
// parcours (parentNode, firstChild, nextSibling…), getAttribute, createElement, insertBefore, sérialisation.
// Ne reproduit PAS les règles fines du parseur HTML5 : les extraits de test doivent être bien formés.

const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'wbr', 'col', 'area', 'base', 'source', 'embed', 'param', 'track'])
const RAW = new Set(['style', 'script', 'title', 'textarea'])
const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" }
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e.toLowerCase()] ?? m)
  )
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;')
const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

class MNode {
  constructor(type, name, doc) {
    this.nodeType = type
    this.nodeName = name
    this.ownerDocument = doc
    this.parentNode = null
    this.childNodes = []
  }
  get firstChild() { return this.childNodes[0] ?? null }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null }
  get nextSibling() {
    const p = this.parentNode
    return p ? (p.childNodes[p.childNodes.indexOf(this) + 1] ?? null) : null
  }
  get previousSibling() {
    const p = this.parentNode
    return p ? (p.childNodes[p.childNodes.indexOf(this) - 1] ?? null) : null
  }
  get textContent() {
    if (this.nodeType === 3) return this.data
    if (this.nodeType === 8) return ''
    return this.childNodes.map((c) => c.textContent).join('')
  }
  appendChild(n) { return this.insertBefore(n, null) }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n)
    const i = ref ? this.childNodes.indexOf(ref) : -1
    if (ref && i < 0) throw new Error('insertBefore : référence absente')
    if (i < 0) this.childNodes.push(n)
    else this.childNodes.splice(i, 0, n)
    n.parentNode = this
    return n
  }
  removeChild(n) {
    const i = this.childNodes.indexOf(n)
    if (i < 0) throw new Error('removeChild : enfant absent')
    this.childNodes.splice(i, 1)
    n.parentNode = null
    return n
  }
}

class MElement extends MNode {
  constructor(name, doc) {
    super(1, name.toUpperCase(), doc)
    this.attrs = new Map()
  }
  get tagName() { return this.nodeName }
  getAttribute(k) { return this.attrs.has(k.toLowerCase()) ? this.attrs.get(k.toLowerCase()) : null }
  setAttribute(k, v) { this.attrs.set(k.toLowerCase(), String(v)) }
  hasAttribute(k) { return this.attrs.has(k.toLowerCase()) }
  get innerHTML() { return this.childNodes.map(serialize).join('') }
  get outerHTML() { return serialize(this) }
  /** Sélecteurs simples seulement : balise, .classe, #id, combinés (ex. details.nexus-history) */
  querySelectorAll(sel) {
    const m = sel.match(/^([a-z0-9]*)((?:[.#][\w-]+)*)$/i)
    if (!m) throw new Error(`sélecteur non pris en charge : ${sel}`)
    const tagName = m[1].toUpperCase()
    const parts = m[2].match(/[.#][\w-]+/g) ?? []
    const out = []
    const visit = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType !== 1) continue
        const cls = (c.getAttribute('class') ?? '').split(/\s+/)
        const ok = (!tagName || c.nodeName === tagName) && parts.every((p) => (p[0] === '.' ? cls.includes(p.slice(1)) : c.getAttribute('id') === p.slice(1)))
        if (ok) out.push(c)
        visit(c)
      }
    }
    visit(this)
    return out
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null }
}

class MText extends MNode {
  constructor(data, doc) {
    super(3, '#text', doc)
    this.data = data
  }
}

class MComment extends MNode {
  constructor(data, doc) {
    super(8, '#comment', doc)
    this.data = data
  }
}

class MDocument extends MNode {
  constructor() {
    super(9, '#document', null)
    this.ownerDocument = this
  }
  createElement(name) { return new MElement(name, this) }
  createTextNode(data) { return new MText(data, this) }
  get documentElement() { return this.childNodes.find((c) => c.nodeType === 1) ?? null }
  get body() { return this.documentElement?.querySelector('body') ?? null }
  querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel) }
  querySelector(sel) { return this.documentElement.querySelector(sel) }
}

function serialize(n) {
  if (n.nodeType === 3) return n.parentNode && RAW.has(n.parentNode.nodeName.toLowerCase()) ? n.data : escText(n.data)
  if (n.nodeType === 8) return `<!--${n.data}-->`
  const name = n.nodeName.toLowerCase()
  const attrs = [...n.attrs].map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('')
  if (VOID.has(name)) return `<${name}${attrs}>`
  return `<${name}${attrs}>${n.childNodes.map(serialize).join('')}</${name}>`
}

/** Analyse un document ou un fragment (placé dans <body>) */
export function parseHTML(html) {
  const doc = new MDocument()
  const root = doc.createElement('#root')
  const stack = [root]
  const top = () => stack[stack.length - 1]
  const re = /<!--([\s\S]*?)-->|<!(?:[^>]*)>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+|<)/g
  let m
  while ((m = re.exec(html))) {
    const [, comment, close, open, rawAttrs, selfClose, text] = m
    if (comment !== undefined) top().appendChild(new MComment(comment, doc))
    else if (close) {
      const name = close.toLowerCase()
      const i = stack.map((e) => e.nodeName.toLowerCase()).lastIndexOf(name)
      if (i > 0) stack.length = i
    } else if (open) {
      const name = open.toLowerCase()
      const el = doc.createElement(name)
      for (const a of (rawAttrs ?? '').matchAll(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        el.setAttribute(a[1], decode(a[2] ?? a[3] ?? a[4] ?? ''))
      }
      top().appendChild(el)
      if (RAW.has(name)) {
        const end = html.toLowerCase().indexOf(`</${name}`, re.lastIndex)
        const stop = end < 0 ? html.length : end
        el.appendChild(new MText(html.slice(re.lastIndex, stop), doc))
        re.lastIndex = stop
        stack.push(el)
      } else if (!VOID.has(name) && !selfClose) stack.push(el)
    } else if (text !== undefined) top().appendChild(new MText(decode(text), doc))
  }
  // Structure html > head + body, comme un vrai parseur
  let htmlEl = root.childNodes.find((c) => c.nodeType === 1 && c.nodeName === 'HTML')
  if (!htmlEl) {
    htmlEl = doc.createElement('html')
    const body = doc.createElement('body')
    htmlEl.appendChild(doc.createElement('head'))
    htmlEl.appendChild(body)
    for (const c of [...root.childNodes]) body.appendChild(c)
  } else if (!htmlEl.querySelector('body')) {
    const body = doc.createElement('body')
    for (const c of [...htmlEl.childNodes]) if (!(c.nodeType === 1 && c.nodeName === 'HEAD')) body.appendChild(c)
    htmlEl.appendChild(body)
  }
  doc.appendChild(htmlEl)
  return doc
}
