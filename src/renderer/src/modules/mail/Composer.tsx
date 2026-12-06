import { useRef, useState } from 'react'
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
import type { Account, IkSignature, OutgoingAttachment } from '@shared/types'
import { formatSize } from '@/core/format'
import { toast } from '@/core/store'
import { Button, IconButton, Toggle, confirmDialog, promptDialog, useContextMenu } from '@/ui'
import { RecipientInput, type RecipientInputHandle } from './RecipientInput'
import { type ComposerDraft } from './store'
import { sanitizeOwnContent } from './sanitize'
import { openShortLinkDialog } from './ShortLinkDialog'
import { openSwissTransferDialog, swissTransferHtml } from './SwissTransferDialog'
import { t } from './i18n-composer'
import { t as tm } from './i18n'
import { common } from '@/core/i18n'
import { t as tt } from './i18n-tracking'
import { useComposer } from './useComposer'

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
  const editorRef = useRef<HTMLDivElement>(null)
  const toRef = useRef<RecipientInputHandle>(null)
  const ccRef = useRef<RecipientInputHandle>(null)
  const bccRef = useRef<RecipientInputHandle>(null)
  const {
    accounts, close, accountId, to, setTo, cc, setCc, bcc, setBcc, showCc, setShowCc, subject, setSubject,
    attachments, setAttachments, sending, trackSent, setTrackSent, tracking, saving, setMinimized,
    dirty, setDirty, allSigs, identityId, snippets, showTrack, ik, signatures, aiEnabled, aiBusy, aiUndo, setAiUndo,
    showFull, reopen, chooseFrom, applyIdentity, removeSignature, ownRange, runAi, undoAi,
    send, saveDraft, tryClose, addFiles, totalSize, modKey
  } = useComposer(draft, { editorRef, toRef, ccRef, bccRef })
  const [dragOver, setDragOver] = useState(false)
  const menu = useContextMenu()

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
