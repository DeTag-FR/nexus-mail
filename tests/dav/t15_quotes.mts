// Historique cité en fin de message (modules/mail/quotes.ts) : extraits HTML et texte des principaux clients mail.
import { check, done } from './h.mts'
import { parseHTML } from './minidom.mjs'
import { QUOTE_HEADER, QUOTE_HEADER_ANY, foldQuotedHistory, splitPlainHistory } from '../../src/renderer/src/modules/mail/quotes.ts'

const LABEL = 'Afficher ou masquer le texte cité'

/** Replie l'historique d'un extrait ; renvoie le document, le <details> créé et le texte restant visible hors repli */
function fold(html: string, mode: 'collapsed' | 'expanded' | 'hidden' = 'collapsed') {
  const doc = parseHTML(html)
  const changed = foldQuotedHistory(doc as unknown as Document, mode, LABEL)
  const details = doc.querySelector('details.nexus-history')
  const visible = (n: any): string => (n.nodeType === 1 && n === details ? '' : n.nodeType === 3 ? n.data : ` ${n.childNodes?.map(visible).join('') ?? ''} `)
  const text = (s: string): string => s.replace(/\s+/g, ' ').trim()
  return { doc, changed, details, visible: text(visible(doc.body)), hidden: text(details?.textContent?.replace('•••', '') ?? '') }
}

const brief = (r: ReturnType<typeof fold>) => ({ changed: r.changed, visible: r.visible, hidden: r.hidden })

// ── Gmail ──────────────────────────────────────────────────────────────────────
{
  const html =
    '<div dir="ltr">Thanks, see you tomorrow.</div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Thu, 3 Dec 2026 at 10:00, Jean Dupont &lt;<a href="mailto:jean@example.com">jean@example.com</a>&gt; wrote:<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex"><div dir="ltr">Are we still on for tomorrow?</div></blockquote></div>'
  const r = fold(html)
  check('gmail : historique replié', r.changed && !!r.details)
  check('gmail : texte de l’auteur visible', r.visible === 'Thanks, see you tomorrow.', r.visible)
  check('gmail : attribution et citation dans le repli', r.hidden.startsWith('On Thu, 3 Dec 2026') && r.hidden.endsWith('Are we still on for tomorrow?'), r.hidden)
  const summary = r.details?.firstChild as any
  check('gmail : <summary> en premier, libellé en title et aria-label', summary?.nodeName === 'SUMMARY' && summary.getAttribute('title') === LABEL && summary.getAttribute('aria-label') === LABEL)
  check('gmail : le <details> remplace la citation à sa place', (r.details as any).parentNode === r.doc.body && (r.details as any).previousSibling?.nodeName === 'BR')
  check('gmail : <details> fermé par défaut', !(r.details as any).hasAttribute('open'))
}
{
  // Gmail en français, ancien format (attribution en texte dans .gmail_quote, sans .gmail_attr)
  const html =
    '<div dir="ltr">C’est noté, merci.</div><div class="gmail_extra"><br><div class="gmail_quote">Le jeu. 3 déc. 2026 à 10:00, Jean Dupont &lt;<a href="mailto:jean@example.com">jean@example.com</a>&gt; a écrit :<br><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px #ccc solid;padding-left:1ex"><div dir="ltr">Tu peux confirmer ?</div></blockquote></div><br></div>'
  const r = fold(html)
  check('gmail fr (ancien) : replié', r.changed && r.visible === 'C’est noté, merci.', r.visible)
  check('gmail fr (ancien) : tout .gmail_quote replié', r.hidden.startsWith('Le jeu. 3 déc.') && r.hidden.endsWith('Tu peux confirmer ?'), r.hidden)
}
{
  // Gmail : transfert avec un mot d'accompagnement → le message transféré reste visible
  const html =
    '<div dir="ltr">FYI</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>From: <strong class="gmail_sendername" dir="auto">Jean Dupont</strong> <span dir="auto">&lt;jean@example.com&gt;</span><br>Date: Thu, 3 Dec 2026 at 10:00<br>Subject: Budget<br>To: &lt;marie@example.com&gt;<br></div><br><br><div dir="ltr">Here is the budget.</div></div>'
  const r = fold(html)
  check('gmail : transfert jamais replié', !r.changed && !r.details)
}

// ── Outlook ────────────────────────────────────────────────────────────────────
const outlook = (from: string, sent: string) =>
  `<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"><style type="text/css" style="display:none;"> P {margin-top:0;margin-bottom:0;} </style></head><body dir="ltr"><div class="elementToProof" style="font-family: Aptos, sans-serif; font-size: 12pt;">Sounds good.</div><div class="elementToProof"><br></div><div id="appendonsend"></div><hr style="display:inline-block;width:98%" tabindex="-1"><div id="divRplyFwdMsg" dir="ltr"><font face="Calibri, sans-serif" style="font-size:11pt" color="#000000"><b>${from}</b> Jean Dupont &lt;jean@example.com&gt;<br><b>${sent}</b> Thursday, 3 December 2026 10:00<br><b>To:</b> Marie &lt;marie@example.com&gt;<br><b>Subject:</b> Meeting</font><div>&nbsp;</div></div><div class="x_elementToProof">Are we still on?</div><div class="x_elementToProof"><br></div></body></html>`
{
  const r = fold(outlook('From:', 'Sent:'))
  check('outlook : replié', r.changed && r.visible === 'Sounds good.', r.visible)
  const kids = (r.details as any)?.childNodes.map((c: any) => c.getAttribute?.('id') || c.nodeName) ?? []
  check('outlook : #appendonsend, séparateur, #divRplyFwdMsg et le message d’origine dans le repli', JSON.stringify(kids.slice(0, 5)) === JSON.stringify(['SUMMARY', 'appendonsend', 'HR', 'divRplyFwdMsg', 'DIV']), kids)
  check('outlook : message d’origine replié', r.hidden.includes('Are we still on?'))
}
{
  // Outlook sans #appendonsend (anciennes versions) + mode « masqué »
  const html = outlook('Von:', 'Gesendet:').replace('<div id="appendonsend"></div>', '')
  const r = fold(html, 'hidden')
  check('outlook (de, masqué) : historique retiré', r.changed && !r.details && r.visible === 'Sounds good.', r.visible)
  check('outlook (de, masqué) : séparateur retiré aussi', !r.doc.querySelector('hr'))
}

// ── Apple Mail ─────────────────────────────────────────────────────────────────
{
  // iOS : l'attribution est dans sa propre <blockquote type=cite>, dans un <div>, avant la vraie citation
  const html =
    '<html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"></head><body dir="auto"><div dir="ltr">D’accord, merci !</div><div dir="ltr"><br><blockquote type="cite">Le 3 déc. 2026 à 10:00, Jean Dupont &lt;jean@example.com&gt; a écrit&nbsp;:<br><br></blockquote></div><blockquote type="cite"><div dir="ltr">Tu viens demain ?</div></blockquote></body></html>'
  const r = fold(html)
  check('apple iOS (fr) : replié avec l’attribution', r.changed && r.visible === 'D’accord, merci !' && r.hidden.startsWith('Le 3 déc. 2026'), brief(r))
}
{
  // macOS : citation dans un <div> avec l'attribution à l'intérieur de la citation, <br> final
  const html =
    '<html><body style="overflow-wrap: break-word;"><div>Danke!<br><div><br><blockquote type="cite"><div>Am 03.12.2026 um 10:00 schrieb Jean Dupont &lt;jean@example.com&gt;:</div><br class="Apple-interchange-newline"><div><div>Kommst du morgen?</div></div></blockquote></div><br></div></body></html>'
  const r = fold(html)
  check('apple macOS (de) : replié', r.changed && r.visible === 'Danke!' && r.hidden.startsWith('Am 03.12.2026'), r.visible)
}
{
  // Transfert Apple Mail : jamais replié
  const html =
    '<html><body><div>Voir ci-dessous.</div><div><br><blockquote type="cite"><div>Début du message réexpédié&nbsp;:</div><br class="Apple-interchange-newline"><div><b>De: </b>Jean Dupont</div><div>Budget 2027</div></blockquote></div></body></html>'
  check('apple : transfert jamais replié', !fold(html).changed)
}

// ── Thunderbird ────────────────────────────────────────────────────────────────
{
  const html =
    '<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head><body><p>Va bene, ci vediamo domani.</p><p><br></p><div class="moz-cite-prefix">Il 03/12/2026 10:00, Jean Dupont ha scritto:<br></div><blockquote type="cite" cite="mid:abc@example.com"><p>Ci vediamo domani?</p></blockquote><br></body></html>'
  const r = fold(html)
  check('thunderbird (it) : replié depuis .moz-cite-prefix', r.changed && r.visible === 'Va bene, ci vediamo domani.' && r.hidden.startsWith('Il 03/12/2026'), brief(r))
}
{
  // Signature placée sous la citation : du texte de l'auteur suit → visible
  const html =
    '<html><body><p>Ok.</p><div class="moz-cite-prefix">On 03/12/2026 10:00, Jean wrote:<br></div><blockquote type="cite">Ready?</blockquote><pre class="moz-signature" cols="72">-- \nMarie</pre></body></html>'
  check('thunderbird : citation suivie d’une signature → visible', !fold(html).changed)
}
{
  const html =
    '<html><body><p>Voir le message transféré.</p><div class="moz-forward-container"><br><br>-------- Forwarded Message --------<table class="moz-email-headers-table"><tbody><tr><th>Subject:</th><td>Budget</td></tr></tbody></table><br><blockquote type="cite">Old</blockquote></div></body></html>'
  check('thunderbird : transfert jamais replié', !fold(html).changed)
}

// ── Infomaniak (webmail / apps : .ik_mail_quote) ───────────────────────────────
{
  const html =
    '<div>Merci pour ton retour.</div><div><br></div><div class="ik_mail_quote answerContentMessage"><div>Le 3 déc. 2026, à 10:00, Jean Dupont &lt;jean@example.com&gt; a écrit :</div><blockquote class="ws-ng-quote"><div>Tu as pu regarder ?</div></blockquote></div>'
  const r = fold(html)
  check('infomaniak : replié', r.changed && r.visible === 'Merci pour ton retour.' && r.hidden.startsWith('Le 3 déc. 2026'), brief(r))
}

// ── Nexus (store.ts buildReply / buildForward) ─────────────────────────────────
{
  const html =
    '<p>Bonjour, c’est noté.</p><p><br></p><div>--<br>Marie</div><div class="nexus-quote-header">Le jeudi 3 décembre 2026 à 10:00, Jean Dupont &lt;jean@example.com&gt; a écrit :</div><blockquote type="cite" style="margin:0 0 0 .8ex;border-left:2px solid #ccc;padding-left:1ex"><div>Tu confirmes ?</div></blockquote>'
  const r = fold(html)
  check('nexus : replié depuis .nexus-quote-header', r.changed && r.visible === 'Bonjour, c’est noté. -- Marie' && r.hidden.startsWith('Le jeudi 3 décembre'), brief(r))
}
{
  const html =
    '<p>Pour info</p><p><br></p><div class="nexus-quote-header">---------- Message transféré ----------<br>De : Jean Dupont<br>Objet : Budget</div><br><div>Voici le budget.</div>'
  check('nexus : transfert jamais replié', !fold(html).changed)
}

// ── En-têtes « a écrit » dans les 4 langues, en ligne avant une citation nue ──
for (const [lang, header] of [
  ['fr', 'Le jeu. 3 déc. 2026 à 10:00, Jean Dupont &lt;<a href="mailto:j@example.com">j@example.com</a>&gt; a écrit&nbsp;:'],
  ['de', 'Am Do., 3. Dez. 2026 um 10:00 Uhr schrieb Jean Dupont &lt;<a href="mailto:j@example.com">j@example.com</a>&gt;:'],
  ['it', 'Il giorno gio 3 dic 2026 alle ore 10:00 Jean Dupont &lt;<a href="mailto:j@example.com">j@example.com</a>&gt; ha scritto:'],
  ['en', 'On Thu, Dec 3, 2026 at 10:00 AM Jean Dupont &lt;<a href="mailto:j@example.com">j@example.com</a>&gt; wrote:']
]) {
  const r = fold(`Réponse ${lang}<br><br>${header}<br><blockquote type="cite">Question ?</blockquote>`)
  check(`en-tête ${lang} en ligne : inclus dans le repli`, r.changed && r.visible === `Réponse ${lang}` && r.hidden.endsWith('Question ?'), brief(r))
}

// ── Ce qui reste visible ───────────────────────────────────────────────────────
{
  const html = '<p>Comme tu le disais :</p><blockquote type="cite">Il faut avancer.</blockquote><p>Je suis d’accord.</p>'
  check('citation suivie du texte de l’auteur → visible', !fold(html).changed)
}
{
  const html =
    '<div>On Thu, Jean wrote:</div><blockquote type="cite">Question 1?</blockquote><div>Answer 1.</div><blockquote type="cite">Question 2?</blockquote><div>Answer 2.</div>'
  check('réponse entrecoupée → visible', !fold(html).changed)
}
{
  const html = '<div class="gmail_quote"><div class="gmail_attr">On Thu, Jean wrote:</div><blockquote class="gmail_quote">Only the quote</blockquote></div>'
  check('message sans texte de l’auteur → visible', !fold(html).changed)
}
{
  const html = '<p>Merci</p><blockquote type="cite">Question ?</blockquote><p>&nbsp;</p><br><img src="https://t.example.com/p.gif" width="1" height="1"><!-- fin -->'
  check('espaces, <br>, commentaire et pixel de suivi après la citation → replié', fold(html).changed)
}
{
  const html = '<p>Merci</p><blockquote type="cite">Question ?</blockquote><img src="cid:logo" width="120" height="40">'
  check('image après la citation → visible', !fold(html).changed)
}
{
  const r = fold('<p>Merci</p><blockquote type="cite">Question ?</blockquote>', 'expanded')
  check('mode « déplié » : document inchangé', !r.changed && !r.details && r.visible === 'Merci Question ?', r.visible)
}
{
  // Citation dans une cellule de tableau : repli dans la cellule
  const r = fold('<table><tbody><tr><td><p>Merci</p><blockquote type="cite">Question ?</blockquote></td></tr></tbody></table>')
  check('citation dans un <td> : repli dans la cellule', r.changed && (r.details as any)?.parentNode?.nodeName === 'TD')
}
{
  // Imbrication : la citation la plus englobante est repliée d'un bloc
  const r = fold('<p>Ok</p><div class="moz-cite-prefix">On Thu, Jean wrote:</div><blockquote type="cite"><p>Sure</p><blockquote type="cite">Older</blockquote></blockquote>')
  check('citations imbriquées : un seul repli englobant', r.changed && r.doc.querySelectorAll('details').length === 1 && r.hidden.endsWith('Older'), r.hidden)
}

{
  // Gmail « mes réponses ci-dessous » : réponses de l'auteur entre les citations, DANS .gmail_quote_container
  const html =
    '<div dir="ltr">Mes réponses ci-dessous.</div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Thu, Jean wrote:<br></div><blockquote class="gmail_quote">Question 1?</blockquote><div>Réponse 1.</div><blockquote class="gmail_quote">Question 2?</blockquote></div>'
  const r = fold(html)
  check('gmail entrecoupé : les réponses restent visibles', r.visible.includes('Réponse 1.'), brief(r))
  check('gmail entrecoupé : seule la dernière citation est repliée', r.changed && r.hidden === 'Question 2?', brief(r))
}
{
  // Bloc qui contient le texte de l'auteur puis l'attribution : seul « a écrit » ne suffit pas, le bloc reste visible
  const html =
    '<div>Bonjour,</div><div>Le devis est joint.<br>Merci,<br>Paul<br><br>Le jeu. 3 déc. 2026, Marie a écrit :</div><blockquote type="cite">Tu as le devis ?</blockquote>'
  const r = fold(html)
  check('attribution dans le bloc de l’auteur : texte de l’auteur visible', r.changed && r.visible.includes('Le devis est joint.') && r.visible.includes('Paul') && r.hidden === 'Tu as le devis ?', brief(r))
}

// ── Texte brut ─────────────────────────────────────────────────────────────────
{
  const s = splitPlainHistory('Thanks!\n\nOn Thu, 3 Dec 2026 at 10:00, Jean Dupont <jean@example.com>\nwrote:\n\n> Are we still on?\n>\n> Jean\n\n')
  check('texte (gmail en, attribution sur 2 lignes) : séparé', s?.own === 'Thanks!' && !!s?.history.startsWith('On Thu, 3 Dec'), s)
}
for (const [lang, header] of [
  ['fr', 'Le 3 déc. 2026 à 10:00, Jean Dupont <jean@example.com> a écrit :'],
  ['de', 'Am 03.12.2026 um 10:00 schrieb Jean Dupont:'],
  ['it', 'Il giorno gio 3 dic 2026 alle ore 10:00 Jean Dupont <jean@example.com> ha scritto:'],
  ['en', 'On 03/12/2026 10:00, Jean Dupont wrote:']
]) {
  const s = splitPlainHistory(`Réponse ${lang}\r\n\r\n${header}\r\n> Question ?\r\n> > Plus ancien\r\n`)
  check(`texte (${lang}, CRLF) : séparé`, s?.own === `Réponse ${lang}` && !!s?.history.startsWith(header.slice(0, 10)), s)
}
{
  const s = splitPlainHistory('OK pour moi.\n\n-----Original Message-----\nFrom: Jean Dupont\nSent: Thursday, 3 December 2026 10:00\nSubject: Meeting\n\nAre we still on?')
  check('texte (outlook « Original Message ») : séparé', s?.own === 'OK pour moi.' && !!s?.history.startsWith('-----Original Message-----'), s)
}
check("texte (outlook fr, apostrophe droite) : séparé", splitPlainHistory("Ok\n-----Message d'origine-----\nDe : Jean")?.own === 'Ok')
check('texte : transfert (« Begin forwarded message: ») → rien', splitPlainHistory('FYI\n\nBegin forwarded message:\n\nOn Thu, Jean wrote:\n> q') === undefined)
check('texte : transfert (« -------- Message transféré -------- ») → rien', splitPlainHistory('Pour info\n\n---------- Message transféré ----------\nDe : Jean\n\nLe 3 déc., Jean a écrit :\n> q') === undefined)
check('texte : réponse entrecoupée → rien', splitPlainHistory('On Thu, Jean wrote:\n> q1\nanswer 1\n> q2\nanswer 2') === undefined)
check('texte : citation finale sans attribution → rien', splitPlainHistory('answer\n> q') === undefined)
check('texte : seulement la citation → rien', splitPlainHistory('On Thu, Jean wrote:\n> q') === undefined)
check('texte : sans citation → rien', splitPlainHistory('Bonjour,\nà demain.') === undefined)

// ── Regex partagées avec l'assistant et le compositeur ─────────────────────────
for (const line of [
  'Le 3 déc. 2026 à 10:00, Jean a écrit :',
  'Am 03.12.2026 um 10:00 schrieb Jean Dupont:',
  'Il 03/12/2026 10:00, Jean ha scritto:',
  'On Thu, Jean wrote:',
  '-----Original Message-----',
  "-----Message d'origine-----",
  '-----Message d’origine-----',
  '---------- Weitergeleitete Nachricht ----------',
  '---------- Messaggio inoltrato ----------'
]) {
  check(`QUOTE_HEADER : ${line}`, QUOTE_HEADER.test(line))
  check(`QUOTE_HEADER_ANY : ${line}`, QUOTE_HEADER_ANY.test(`Texte\n${line}\n> x`))
}
check('QUOTE_HEADER : texte ordinaire non reconnu', !QUOTE_HEADER.test('Le projet avance bien.'))

done()
