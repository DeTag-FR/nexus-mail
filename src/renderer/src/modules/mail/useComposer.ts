import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Account, AiTask, IkSignature, IkSignatures, IkSnippet, OutgoingAttachment, OutgoingMessage } from '@shared/types'
import { invoke, modKey } from '@/core/ipc'
import { isValidEmail } from '@/core/format'
import { toast, useAccounts, useApp } from '@/core/store'
import { confirmDialog } from '@/ui'
import type { RecipientInputHandle } from './RecipientInput'
import { canUseInfomaniak, loadSignatures, myAddresses } from './identities'
import { useMail, type ComposerDraft } from './store'
import { sanitizeOwnContent } from './sanitize'
import { htmlToText, messageForAi, textToHtml, useAiEnabled } from './ai'
import { t } from './i18n-composer'
import { common } from '@/core/i18n'
import { QUOTE_HEADER_ANY } from './threads'

const SIGNATURE_MARK = 'data-nexus-signature'

/** Mots annonçant une pièce jointe dans le texte rédigé (rappel avant envoi) : fr, de, it, en */
const ATTACHMENT_WORDS = /pi[eè]ces? jointes?|ci-joint|en pj\b|anhang|angeh[aä]ngt|anbei|beigef[uü]gt|allegat[oi]|in allegato|attach/i

export type ComposerRefs = {
  editorRef: RefObject<HTMLDivElement | null>
  toRef: RefObject<RecipientInputHandle | null>
  ccRef: RefObject<RecipientInputHandle | null>
  bccRef: RefObject<RecipientInputHandle | null>
}

/** État et actions du compositeur ; les refs DOM (éditeur, champs destinataires) sont créées par la vue. */
export function useComposer(draft: ComposerDraft, { editorRef, toRef, ccRef, bccRef }: ComposerRefs) {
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
  const inMail = useApp((s) => s.nav.module === 'mail')
  const navigate = useApp((s) => s.navigate)
  const setComposerDirty = useMail((s) => s.setComposerDirty)
  const reveal = useMail((s) => s.composerReveal)
  const revealSeen = useRef(reveal)
  /** Brouillon actuellement enregistré sur le serveur (remplacé à chaque sauvegarde, supprimé à l'envoi) */
  const savedDraft = useRef(draft.draft)
  /** Verrou : empêche un double envoi / une double sauvegarde (raccourcis clavier répétés) */
  const busy = useRef(false)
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

  const totalSize = useMemo(() => attachments.reduce((s, a) => s + (a.size ?? 0), 0), [attachments])

  // Réduit, ou Mail masqué derrière un autre module : seule la barre réduite est visible. L'éditeur reste monté
  // (masqué) pour ne rien perdre de la saisie.
  const showFull = !minimized && inMail
  const reopen = (): void => {
    setMinimized(false)
    if (!inMail) navigate('mail')
  }

  return {
    accounts, close, accountId, to, setTo, cc, setCc, bcc, setBcc, showCc, setShowCc, subject, setSubject,
    attachments, setAttachments, sending, trackSent, setTrackSent, tracking, saving, minimized, setMinimized,
    dirty, setDirty, allSigs, identityId, snippets, showTrack, ik, signatures, aiEnabled, aiBusy, aiUndo, setAiUndo,
    showFull, reopen, chooseFrom, applyIdentity, removeSignature, ownRange, runAi, undoAi,
    send, saveDraft, tryClose, addFiles, totalSize,
    /** Symbole de la touche de commande (⌘ / Ctrl), pour les libellés de la vue */
    modKey
  }
}
