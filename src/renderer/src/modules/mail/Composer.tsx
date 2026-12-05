import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bold,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minimize2,
  Paperclip,
  Quote,
  RemoveFormatting,
  Save,
  Send,
  Signature,
  TextQuote,
  Trash2,
  Underline,
  X,
  Sparkles,
  Undo2,
  Scissors,
  CloudUpload
} from 'lucide-react'
import type { Account, AiTask, IkSignature, IkSignatures, IkSnippet, OutgoingAttachment, OutgoingMessage } from '@shared/types'
import { invoke, modKey } from '@/core/ipc'
import { formatSize, isValidEmail } from '@/core/format'
import { toast, useAccounts, useApp } from '@/core/store'
import { Button, IconButton, Toggle, confirmDialog, promptDialog, useContextMenu } from '@/ui'
import { RecipientInput, type RecipientInputHandle } from './RecipientInput'
import { canUseInfomaniak, loadSignatures, myAddresses } from './identities'
import { useMail, type ComposerDraft } from './store'
import { sanitizeOwnContent } from './sanitize'
import { htmlToText, messageForAi, textToHtml, useAiEnabled } from './ai'
import { openShortLinkDialog } from './ShortLinkDialog'
import { openSwissTransferDialog, swissTransferHtml } from './SwissTransferDialog'
import { t } from './i18n-composer'
import { t as tm } from './i18n'
import { common } from '@/core/i18n'
import { QUOTE_HEADER_ANY } from './threads'
import { t as tt } from './i18n-tracking'

const SIGNATURE_MARK = 'data-nexus-signature'

/** Mots annonçant une pièce jointe dans le texte rédigé (rappel avant envoi) : fr, de, it, en */
const ATTACHMENT_WORDS = /pi[eè]ces? jointes?|ci-joint|en pj\b|anhang|angeh[aä]ngt|anbei|beigef[uü]gt|allegat[oi]|in allegato|attach/i

/** Libellé d'une identité : « Nom affiché <adresse> », suivi du nom de la signature s'il apporte une info */
function identityLabel(account: Account, sig?: IkSignature): string {
  const name = sig?.fullName || account.mail?.displayName || ''
  const email = sig?.sender || account.mail?.email || ''
  const base = name ? `${name} <${email}>` : email
  return sig && sig.name && sig.name !== name ? `${base} — ${sig.name}` : base
}

function exec(cmd: string, value?: string): void {
  document.execCommand(cmd, false, value)
}

export function Composer({ draft }: { draft: ComposerDraft }) {
  const accounts = useAccounts().filter((a) => a.mail)
  const close = useMail((s) => s.closeComposer)
  const [accountId, setAccountId] = useState(draft.accountId)
  const [to, setTo] = useState(draft.to)
  const [cc, setCc] = useState(draft.cc)
  const [bcc, setBcc] = useState(draft.bcc)
  const [showCc, setShowCc] = useState(draft.cc.length > 0 || draft.bcc.length > 0)
  const [subject, setSubject] = useState(draft.subject)
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>(draft.attachments)
  const [sending, setSending] = useState(false)
  // Suivi des réponses : « Me le rappeler s'il n'y a pas de réponse » (décoché → ce message n'est pas suivi)
  const [trackSent, setTrackSent] = useState(true)
  const tracking = useApp((st) => st.settings?.mail.replyTracking)
  const [saving, setSaving] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const [dirty, setDirty] = useState(false)
  /** Signatures Infomaniak de chaque compte : chacune est une identité d'envoi (nom affiché, adresse, signature) */
  const [allSigs, setAllSigs] = useState<Record<string, IkSignatures>>({})
  /** Identité choisie (id de signature) ; null = identité par défaut du compte */
  const [identityId, setIdentityId] = useState<number | null>(null)
  const [snippets, setSnippets] = useState<IkSnippet[]>()
  const [dragOver, setDragOver] = useState(false)
  const editorRef = useRef<HTMLDivElement>(null)
  const toRef = useRef<RecipientInputHandle>(null)
  const ccRef = useRef<RecipientInputHandle>(null)
  const bccRef = useRef<RecipientInputHandle>(null)
  const inMail = useApp((s) => s.nav.module === 'mail')
  const navigate = useApp((s) => s.navigate)
  const setComposerDirty = useMail((s) => s.setComposerDirty)
  const reveal = useMail((s) => s.composerReveal)
  const revealSeen = useRef(reveal)
  /** Brouillon actuellement enregistré sur le serveur (remplacé à chaque sauvegarde, supprimé à l'envoi) */
  const savedDraft = useRef(draft.draft)
  /** Verrou : empêche un double envoi / une double sauvegarde (raccourcis clavier répétés) */
  const busy = useRef(false)
  const menu = useContextMenu()
  const account = accounts.find((a) => a.id === accountId)
  const showTrack = !!tracking?.enabled && !tracking.excludedAccounts.includes(accountId)
  const ik = canUseInfomaniak(account)
  const signatures = allSigs[accountId] as IkSignatures | undefined
  const identity = signatures?.signatures.find((s) => s.id === identityId)

  // Expose l'état « modifié » au store (confirmation avant de remplacer ce message)
  useEffect(() => setComposerDirty(dirty), [dirty, setComposerDirty])

  // Demande de réaffichage (l'utilisateur a refusé d'abandonner ce message) : sortir de l'état réduit, revenir à Mail
  useEffect(() => {
    if (reveal === revealSeen.current) return
    revealSeen.current = reveal
    setMinimized(false)
    navigate('mail')
  }, [reveal, navigate])

  // Contenu initial
  useEffect(() => {
    if (editorRef.current) editorRef.current.innerHTML = draft.html || '<p><br></p>'
    if (draft.mode === 'reply' || draft.mode === 'replyAll' || draft.mode === 'forward') {
      editorRef.current?.focus()
      const sel = window.getSelection()
      sel?.collapse(editorRef.current!.firstChild ?? editorRef.current!, 0)
    }
  }, [draft])

  // Modèles de réponses Infomaniak du compte choisi
  useEffect(() => {
    setSnippets(undefined)
    if (!ik) return
    invoke('infomaniak:snippets', accountId).then(setSnippets).catch(() => undefined)
  }, [accountId, ik])

  // Identités de tous les comptes Infomaniak (pour le champ « De »)
  const accountIds = accounts.filter(canUseInfomaniak).map((a) => a.id).join(',')
  useEffect(() => {
    let alive = true
    for (const id of accountIds ? accountIds.split(',') : []) {
      loadSignatures(id)
        .then((sigs) => alive && setAllSigs((cur) => ({ ...cur, [id]: sigs })))
        .catch(() => undefined)
    }
    return () => {
      alive = false
    }
  }, [accountIds])

  /**
   * Identité par défaut d'un compte. Réponse / transfert : celle de l'adresse (boîte ou alias) qui a reçu le message,
   * sinon la signature par défaut (des réponses pour une réponse).
   */
  const defaultIdentity = (sigs: IkSignatures, acc?: Account): IkSignature | undefined => {
    const isReply = draft.mode === 'reply' || draft.mode === 'replyAll' || draft.mode === 'forward'
    const id = (isReply ? sigs.defaultReplySignatureId : undefined) ?? sigs.defaultSignatureId
    const own = acc?.mail?.email.toLowerCase()
    for (const addr of isReply || draft.mode === 'draft' ? (draft.preferFrom ?? []) : []) {
      const matching = sigs.signatures.filter((s) => s.sender?.toLowerCase() === addr)
      if (matching.length === 0) continue
      // Plusieurs signatures pour cette adresse : la signature par défaut si elle en fait partie
      return matching.find((s) => s.id === id) ?? matching.find((s) => s.isDefault) ?? matching[0]
    }
    return (
      sigs.signatures.find((s) => s.id === id) ??
      sigs.signatures.find((s) => s.isDefault) ??
      sigs.signatures.find((s) => s.sender?.toLowerCase() === own)
    )
  }

  /** Choisit l'identité d'envoi : nom affiché, adresse et signature du message suivent */
  const applyIdentity = (sig: IkSignature | undefined, insert = true): void => {
    setIdentityId(sig?.id ?? null)
    // Répondre à tous : ne pas se mettre soi-même en destinataire avec l'alias choisi
    const self = sig?.sender?.toLowerCase()
    if (self) {
      const hasSelf = (list: { address: string }[]): boolean => list.some((a) => a.address.toLowerCase() === self)
      if (hasSelf(cc)) setCc((l) => l.filter((a) => a.address.toLowerCase() !== self))
      if (hasSelf(to) && to.length > 1) setTo((l) => l.filter((a) => a.address.toLowerCase() !== self))
    }
    if (!insert) return
    if (sig?.content.trim()) insertSignature(sig.content)
    else removeSignature()
  }

  // Identité par défaut dès que les signatures du compte sont connues (à l'ouverture ou après changement de compte).
  // Brouillon rouvert : on garde son contenu tel quel (signature déjà présente).
  const pickedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!signatures || pickedFor.current === accountId) return
    const first = pickedFor.current === null
    pickedFor.current = accountId
    applyIdentity(defaultIdentity(signatures, account), !(first && draft.mode === 'draft'))
  }, [signatures, accountId])

  /** Changement dans le champ « De » : valeur `compte|idSignature` */
  const chooseFrom = (value: string): void => {
    const [accId, sid] = value.split('|')
    const sig = allSigs[accId]?.signatures.find((x) => String(x.id) === sid)
    if (accId !== accountId) setAccountId(accId)
    if (sig) {
      pickedFor.current = accId
      applyIdentity(sig)
    } else if (accId !== accountId) {
      // Compte sans signature connue : retirer celle de l'ancien compte, l'identité par défaut viendra au chargement
      removeSignature()
      setIdentityId(null)
      pickedFor.current = allSigs[accId] ? accId : null
      if (allSigs[accId]) applyIdentity(defaultIdentity(allSigs[accId], accounts.find((a) => a.id === accId)))
    }
    setDirty(true)
  }

  const removeSignature = (): void => {
    editorRef.current?.querySelector(`[${SIGNATURE_MARK}]`)?.remove()
  }

  const insertSignature = (html: string): void => {
    const ed = editorRef.current
    if (!ed) return
    ed.querySelector(`[${SIGNATURE_MARK}]`)?.remove()
    const block = document.createElement('div')
    block.setAttribute(SIGNATURE_MARK, '')
    block.innerHTML = `<br>${sanitizeOwnContent(html)}`
    // Avant la citation éventuelle, sinon à la fin
    const quote = ed.querySelector('.nexus-quote-header') ?? ed.querySelector('blockquote')
    if (quote) ed.insertBefore(block, quote)
    else ed.appendChild(block)
  }

  // ── Assistant IA : agit sur le texte de l'utilisateur (avant la signature et la citation) ──
  const aiEnabled = useAiEnabled()
  const [aiBusy, setAiBusy] = useState(false)
  const [aiUndo, setAiUndo] = useState<string>()

  /**
   * Plage du texte rédigé par l'utilisateur : du début de l'éditeur jusqu'à la première signature, en-tête
   * de citation/transfert ou citation, même imbriqués (brouillon rouvert enveloppé dans un <div>).
   */
  const ownRange = (): Range | undefined => {
    const ed = editorRef.current
    if (!ed) return undefined
    const boundary = ed.querySelector(`[${SIGNATURE_MARK}], .nexus-quote-header, blockquote`)
    const range = document.createRange()
    range.setStart(ed, 0)
    if (boundary) range.setEndBefore(boundary)
    else range.setEnd(ed, ed.childNodes.length)
    return range
  }

  const runAi = async (task: AiTask, language?: string): Promise<void> => {
    const ed = editorRef.current
    if (!ed || aiBusy) return
    const range = ownRange()
    const box = document.createElement('div')
    if (range) box.append(range.cloneContents())
    const own = htmlToText(box.innerHTML)
    let context: string | undefined
    if (task === 'reply') {
      if (!draft.replyTo) return
      try {
        const original = await invoke('mail:getMessage', accountId, draft.replyTo.folder, draft.replyTo.uid)
        context = messageForAi(original)
      } catch (e) {
        toast.error(e)
        return
      }
    } else if (!own) {
      toast.error(t.aiWriteFirst)
      return
    }
    // Éditeur verrouillé pendant la génération : la plage ne peut pas changer sous nos pieds
    setAiBusy(true)
    try {
      const result = await invoke('ai:run', { task, text: own, context, language })
      const current = ownRange()
      if (!current) return
      setAiUndo(ed.innerHTML)
      const tpl = document.createElement('template')
      tpl.innerHTML = textToHtml(result)
      current.deleteContents()
      current.insertNode(tpl.content)
      setDirty(true)
    } catch (e) {
      toast.error(e)
    } finally {
      setAiBusy(false)
    }
  }

  const undoAi = (): void => {
    if (aiUndo !== undefined && editorRef.current) editorRef.current.innerHTML = aiUndo
    setAiUndo(undefined)
  }

  // ── Sélection conservée pendant qu'une fenêtre est ouverte (lien, lien court) ──
  const saveSelection = (): Range | undefined => {
    const sel = window.getSelection()
    if (!sel?.rangeCount || !editorRef.current) return undefined
    const r = sel.getRangeAt(0)
    return editorRef.current.contains(r.commonAncestorContainer) ? r.cloneRange() : undefined
  }
  const restoreSelection = (r?: Range): void => {
    editorRef.current?.focus()
    if (!r) return
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(r)
  }

  const addLink = async (): Promise<void> => {
    const saved = saveSelection()
    const url = await promptDialog({ title: t.insertLink, label: t.linkAddress, value: 'https://', confirmLabel: t.insert })
    if (!url || !/^(https?:|mailto:)/i.test(url)) return
    restoreSelection(saved)
    if (saved && !saved.collapsed) exec('createLink', url)
    else exec('insertHTML', `<a href="${url.replace(/"/g, '&quot;')}">${url.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)}</a>&nbsp;`)
    setDirty(true)
  }

  /** Lien court chk.me : remplace le lien sélectionné (ou l'adresse sélectionnée), sinon l'insère au curseur */
  const shortenLink = async (): Promise<void> => {
    const saved = saveSelection()
    const node = saved?.commonAncestorContainer
    const anchor = (node instanceof Element ? node : node?.parentElement)?.closest('a')
    const selected = saved?.toString().trim() ?? ''
    const initial = anchor?.getAttribute('href') ?? (/^https?:\/\/\S+$/i.test(selected) ? selected : undefined)
    const link = await openShortLinkDialog({ url: initial, insert: true })
    if (!link) return
    const esc = link.shortUrl.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
    if (anchor && editorRef.current?.contains(anchor)) {
      if (anchor.textContent?.trim() === anchor.getAttribute('href')) anchor.textContent = link.shortUrl
      anchor.setAttribute('href', link.shortUrl)
    } else {
      restoreSelection(saved)
      exec('insertHTML', `<a href="${esc}">${esc}</a>&nbsp;`)
    }
    setDirty(true)
    toast.success(t.shortLinkCreated(link.shortUrl))
  }

  /** Bloc inséré à la fin du texte de l'utilisateur (avant la signature et la citation) */
  const insertBeforeSignature = (html: string): void => {
    const r = ownRange()
    if (!r) return
    r.collapse(false)
    const tpl = document.createElement('template')
    tpl.innerHTML = sanitizeOwnContent(html)
    r.insertNode(tpl.content)
    setDirty(true)
  }

  /** Envoie des fichiers par SwissTransfer et insère le lien ; `fromAttachments` : les pièces jointes actuelles */
  const sendWithSwissTransfer = async (fromAttachments: boolean): Promise<void> => {
    const usable = fromAttachments ? attachments.filter((a) => a.path || a.contentBase64) : []
    const outcome = await openSwissTransferDialog({
      forMail: true,
      title: subject.trim() || undefined,
      files: usable.map((a) => ({ filename: a.filename, path: a.path, contentBase64: a.contentBase64, contentType: a.contentType, size: a.size ?? 0 }))
    })
    if (!outcome) return
    insertBeforeSignature(swissTransferHtml(outcome))
    // Les pièces envoyées par SwissTransfer ne partent plus en pièces jointes
    const sent = new Set(outcome.files.map((f) => f.path ?? f.contentBase64))
    setAttachments((l) => l.filter((a) => !sent.has(a.path ?? a.contentBase64)))
    toast.success(t.swissAdded)
  }

  const insertHtmlAtCursor = (html: string): void => {
    editorRef.current?.focus()
    exec('insertHTML', sanitizeOwnContent(html))
    setDirty(true)
  }

  /** Valide les adresses en cours de saisie dans les trois champs et renvoie les listes à jour */
  const flushRecipients = (): { to: typeof to; cc: typeof cc; bcc: typeof bcc } => ({
    to: toRef.current?.flush() ?? to,
    cc: ccRef.current?.flush() ?? cc,
    bcc: bccRef.current?.flush() ?? bcc
  })

  const buildMessage = (lists: { to: typeof to; cc: typeof cc; bcc: typeof bcc }): OutgoingMessage => ({
    accountId,
    ...(identity && account?.mail
      ? {
          from: { name: identity.fullName || account.mail.displayName || '', address: identity.sender || account.mail.email },
          identityId: String(identity.id)
        }
      : {}),
    to: lists.to,
    cc: lists.cc,
    bcc: lists.bcc,
    subject,
    html: editorRef.current?.innerHTML ?? '',
    text: editorRef.current?.innerText,
    attachments,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
    replyTo: draft.replyTo,
    draft: savedDraft.current
  })

  const markSent = async (lists: { to: typeof to; cc: typeof cc }, track: boolean): Promise<void> => {
    const recipients = [...lists.to, ...lists.cc].map((a) => a.address)
    if (track) {
      const mine = new Set(await myAddresses(accounts))
      if (!recipients.every((r) => mine.has(r.toLowerCase()))) return
    }
    await invoke('tracking:markSent', { accountId, subject, recipients, track }).catch(() => undefined)
  }

  const send = async (): Promise<void> => {
    if (busy.current) return
    const lists = flushRecipients()
    const all = [...lists.to, ...lists.cc, ...lists.bcc]
    if (all.length === 0) return toast.error(new Error(t.addRecipient))
    const bad = all.find((a) => !isValidEmail(a.address))
    if (bad) return toast.error(new Error(t.invalidAddress(bad.address)))
    if (!subject.trim() && !(await confirmDialog({ title: t.sendNoSubject, confirmLabel: t.send }))) return
    const body = editorRef.current?.innerText ?? ''
    if (ATTACHMENT_WORDS.test(body.split(QUOTE_HEADER_ANY)[0]) && attachments.length === 0) {
      if (!(await confirmDialog({ title: t.forgottenTitle, message: t.forgottenMessage, confirmLabel: t.sendAnyway }))) return
    }
    busy.current = true
    setSending(true)
    try {
      await invoke('mail:send', buildMessage(lists))
      // Retrouvé ensuite dans Envoyés (même objet, mêmes destinataires) : case décochée → pas suivi ; case cochée pour un
      // message adressé à moi seul (que les règles écartent) → suivi quand même
      if (showTrack) void markSent(lists, trackSent)
      toast.success(t.sent)
      close()
    } catch (e) {
      toast.error(e)
    } finally {
      busy.current = false
      setSending(false)
    }
  }

  const saveDraft = async (thenClose: boolean): Promise<void> => {
    if (busy.current) return
    const lists = flushRecipients()
    busy.current = true
    setSaving(true)
    try {
      savedDraft.current = (await invoke('mail:saveDraft', buildMessage(lists))) ?? undefined
      toast.success(t.draftSaved)
      setDirty(false)
      if (thenClose) close()
    } catch (e) {
      toast.error(e)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const tryClose = async (): Promise<void> => {
    if (!dirty) return close()
    if (await confirmDialog({ title: t.saveDraftTitle, message: t.saveDraftMessage, confirmLabel: common.save }))
      await saveDraft(true)
    else close()
  }

  const addFiles = async (): Promise<void> => {
    try {
      const picked = await invoke('mail:pickAttachments')
      if (picked.length) {
        setAttachments((a) => [...a, ...picked])
        setDirty(true)
      }
    } catch (e) {
      toast.error(e)
    }
  }

  const onDropFiles = async (files: FileList): Promise<void> => {
    const list = await Promise.all(
      Array.from(files).map(
        (f) =>
          new Promise<OutgoingAttachment>((resolve, reject) => {
            const r = new FileReader()
            r.onload = () => resolve({ filename: f.name, contentType: f.type || undefined, size: f.size, contentBase64: String(r.result).split(',')[1] })
            r.onerror = () => reject(r.error)
            r.readAsDataURL(f)
          })
      )
    )
    setAttachments((a) => [...a, ...list])
    setDirty(true)
  }

  const totalSize = useMemo(() => attachments.reduce((s, a) => s + (a.size ?? 0), 0), [attachments])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      void send()
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void saveDraft(false)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      void tryClose()
    }
  }

  const title = subject.trim() || (draft.mode === 'forward' ? t.titleForward : draft.mode.startsWith('reply') ? t.titleReply : tm.newMessage)

  // Réduit, ou Mail masqué derrière un autre module : seule la barre réduite est visible. L'éditeur reste monté
  // (masqué) pour ne rien perdre de la saisie.
  const showFull = !minimized && inMail
  const reopen = (): void => {
    setMinimized(false)
    if (!inMail) navigate('mail')
  }

  const fullComposer = (
    <div className="composer-backdrop" style={showFull ? undefined : { display: 'none' }}>
      <div
        className={`composer ${dragOver ? 'drag-over' : ''}`}
        onKeyDown={onKeyDown}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            setDragOver(true)
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          setDragOver(false)
          void onDropFiles(e.dataTransfer.files)
        }}
      >
        <div className="composer-head">
          <span className="truncate grow" style={{ fontWeight: 600 }}>{title}</span>
          <IconButton icon={Minimize2} size="sm" label={t.minimize} onClick={() => setMinimized(true)} />
          <IconButton icon={X} size="sm" label={t.closeEsc} onClick={tryClose} />
        </div>

        <div className="composer-field">
          <span className="composer-label">{tm.from}</span>
          {/* Une ligne par identité Infomaniak (signature) ; en réponse ou brouillon, le compte est fixe mais l'identité reste modifiable */}
          <select className="input-bare grow" value={`${accountId}|${identityId ?? ''}`} onChange={(e) => chooseFrom(e.target.value)}>
            {accounts.map((a) => {
              const fixed = (!!draft.replyTo || !!draft.draft) && a.id !== accountId
              const sigs = allSigs[a.id]?.signatures ?? []
              if (sigs.length === 0) {
                return (
                  <option key={a.id} value={`${a.id}|`} disabled={fixed}>
                    {identityLabel(a)} — {a.name}
                  </option>
                )
              }
              return (
                <optgroup key={a.id} label={a.name}>
                  {sigs.map((x) => (
                    <option key={x.id} value={`${a.id}|${x.id}`} disabled={fixed}>
                      {identityLabel(a, x)}
                    </option>
                  ))}
                  {a.id === accountId && identityId === null && <option value={`${a.id}|`}>{identityLabel(a)}</option>}
                </optgroup>
              )
            })}
          </select>
        </div>
        <RecipientInput
          ref={toRef}
          label={tm.to}
          value={to}
          onChange={(v) => (setTo(v), setDirty(true))}
          autoFocus={draft.mode === 'new' && to.length === 0}
          extra={
            !showCc && (
              <button className="btn btn-ghost btn-sm" onClick={() => setShowCc(true)}>
                {t.ccBcc}
              </button>
            )
          }
        />
        {showCc && (
          <>
            <RecipientInput ref={ccRef} label={tm.cc} value={cc} onChange={(v) => (setCc(v), setDirty(true))} />
            <RecipientInput ref={bccRef} label={tm.bcc} value={bcc} onChange={(v) => (setBcc(v), setDirty(true))} />
          </>
        )}
        <div className="composer-field">
          <span className="composer-label">{tm.subject}</span>
          <input
            className="input-bare grow"
            value={subject}
            autoFocus={draft.mode === 'new' && to.length > 0}
            onChange={(e) => (setSubject(e.target.value), setDirty(true))}
          />
        </div>

        <div className="composer-toolbar">
          <IconButton icon={Bold} size="sm" label={t.bold(modKey)} onMouseDown={(e) => (e.preventDefault(), exec('bold'))} />
          <IconButton icon={Italic} size="sm" label={t.italic(modKey)} onMouseDown={(e) => (e.preventDefault(), exec('italic'))} />
          <IconButton icon={Underline} size="sm" label={t.underline(modKey)} onMouseDown={(e) => (e.preventDefault(), exec('underline'))} />
          <span className="toolbar-sep" />
          <IconButton icon={List} size="sm" label={t.bullets} onMouseDown={(e) => (e.preventDefault(), exec('insertUnorderedList'))} />
          <IconButton icon={ListOrdered} size="sm" label={t.numbered} onMouseDown={(e) => (e.preventDefault(), exec('insertOrderedList'))} />
          <IconButton icon={Quote} size="sm" label={t.quote} onMouseDown={(e) => (e.preventDefault(), exec('formatBlock', 'blockquote'))} />
          <IconButton
            icon={Link2}
            size="sm"
            label={t.link}
            onMouseDown={(e) => {
              e.preventDefault()
              void addLink()
            }}
          />
          {ik && (
            <IconButton
              icon={Scissors}
              size="sm"
              label={t.shortLink}
              onMouseDown={(e) => {
                e.preventDefault()
                void shortenLink()
              }}
            />
          )}
          <IconButton icon={RemoveFormatting} size="sm" label={t.clearFormat} onMouseDown={(e) => (e.preventDefault(), exec('removeFormat'))} />
          <span className="toolbar-sep" />
          <IconButton icon={Paperclip} size="sm" label={t.attach} onClick={addFiles} />
          {ik && <IconButton icon={CloudUpload} size="sm" label={t.swiss} onClick={() => void sendWithSwissTransfer(false)} />}
          {ik && signatures && signatures.signatures.length > 0 && (
            <IconButton
              icon={Signature}
              size="sm"
              label={t.signature}
              onClick={(e) =>
                menu.openAt(e.clientX, e.clientY, [
                  { heading: t.signaturesHeading },
                  ...signatures.signatures.map((s) => ({
                    label: s.name + (s.fullName && s.fullName !== s.name ? ` (${s.fullName})` : '') + (s.isDefault ? t.defaultSuffix : ''),
                    onClick: () => (applyIdentity(s), setDirty(true))
                  })),
                  { separator: true },
                  { label: t.removeSignature, onClick: () => (removeSignature(), setDirty(true)) }
                ])
              }
            />
          )}
          {aiEnabled && (
            <IconButton
              icon={Sparkles}
              size="sm"
              label={aiBusy ? t.aiWriting : t.aiAssistant}
              disabled={aiBusy}
              className={aiBusy ? 'pulse' : ''}
              onClick={(e) =>
                menu.openAt(e.clientX, e.clientY, [
                  { heading: t.aiAssistant },
                  ...(draft.replyTo ? [{ label: t.aiReply, onClick: () => void runAi('reply') }] : []),
                  { label: t.aiImprove, onClick: () => void runAi('improve') },
                  { label: t.aiShorten, onClick: () => void runAi('shorten') },
                  { label: t.aiFormal, onClick: () => void runAi('formal') },
                  { separator: true },
                  { label: t.translateEn, onClick: () => void runAi('translate', t.langEn) },
                  { label: t.translateDe, onClick: () => void runAi('translate', t.langDe) },
                  { label: t.translateFr, onClick: () => void runAi('translate', t.langFr) }
                ])
              }
            />
          )}
          {ik && snippets && snippets.length > 0 && (
            <IconButton
              icon={TextQuote}
              size="sm"
              label={t.snippets}
              onClick={(e) =>
                menu.openAt(e.clientX, e.clientY, [
                  { heading: t.snippetsHeading },
                  ...snippets.map((s) => ({ label: s.title, onClick: () => insertHtmlAtCursor(s.content ?? s.preview ?? '') }))
                ])
              }
            />
          )}
        </div>

        {aiUndo !== undefined && (
          <div className="composer-ai-bar">
            <Sparkles size={13} />
            <span className="grow">{t.aiBar}</span>
            <Button size="sm" variant="ghost" icon={Undo2} onClick={undoAi}>
              {t.undo}
            </Button>
            <IconButton icon={X} size="sm" label={t.hide} onClick={() => setAiUndo(undefined)} />
          </div>
        )}
        <div
          ref={editorRef}
          className="composer-editor selectable"
          contentEditable={!aiBusy}
          aria-busy={aiBusy}
          suppressContentEditableWarning
          spellCheck
          onInput={() => setDirty(true)}
          onPaste={(e) => {
            // Colle les images comme pièces jointes, le reste normalement
            if (e.clipboardData.files.length) {
              e.preventDefault()
              void onDropFiles(e.clipboardData.files)
            }
          }}
        />

        {attachments.length > 0 && (
          <div className="composer-attachments">
            {attachments.map((a, i) => (
              <span key={i} className="chip">
                <Paperclip size={11} />
                <span className="truncate" style={{ maxWidth: 200 }}>{a.filename}</span>
                {a.size ? <span className="faint">{formatSize(a.size)}</span> : null}
                <button className="icon-btn sm" style={{ width: 16, height: 16 }} onClick={() => setAttachments((l) => l.filter((_, j) => j !== i))} aria-label={t.remove}>
                  <X size={11} />
                </button>
              </span>
            ))}
            {totalSize > 20 * 1024 * 1024 && (
              <span className="row" style={{ gap: 6, color: 'var(--warning)', fontSize: 12 }}>
                {t.totalSizeHigh(formatSize(totalSize))}
                {ik && (
                  <Button size="sm" variant="ghost" icon={CloudUpload} onClick={() => void sendWithSwissTransfer(true)}>
                    {t.sendViaSwiss}
                  </Button>
                )}
              </span>
            )}
          </div>
        )}

        <div className="composer-foot">
          <Button variant="primary" icon={Send} loading={sending} onClick={send}>
            {t.send} <span style={{ opacity: 0.7, fontSize: 11.5 }}>{modKey}↵</span>
          </Button>
          <Button icon={Save} loading={saving} onClick={() => saveDraft(false)} variant="ghost">
            {t.draft}
          </Button>
          {showTrack && (
            <label className="composer-track">
              <Toggle label={tt.composerTrack(tracking!.workDays)} checked={trackSent} onChange={setTrackSent} />
              <span className="truncate">{tt.composerTrack(tracking!.workDays)}</span>
            </label>
          )}
          <span className="spacer" />
          <IconButton
            icon={Trash2}
            label={t.discard}
            onClick={async () => {
              if (!dirty || (await confirmDialog({ title: t.discardTitle, confirmLabel: t.discard, danger: true }))) close()
            }}
          />
        </div>
        {menu.element}
      </div>
    </div>
  )

  return (
    <>
      {!showFull &&
        createPortal(
          <div
            className="composer-min"
            role="button"
            tabIndex={0}
            aria-label={t.reopen}
            onClick={reopen}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                reopen()
              }
            }}
          >
            <span className="truncate grow">{title}</span>
            <IconButton icon={X} size="sm" label={common.close} onClick={(e) => (e.stopPropagation(), void tryClose())} />
          </div>,
          document.body
        )}
      {createPortal(fullComposer, document.body)}
    </>
  )
}
