import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Copy, Database, Mail, MessagesSquare, RotateCcw, SendHorizontal, Settings, Sparkles, SquarePen, X } from 'lucide-react'
import { format } from 'date-fns'
import type { AiAgentStep } from '@shared/types'
import { useApp, useSettings, toast } from '@/core/store'
import { Button, EmptyState, IconButton, Spinner } from '@/ui'
import { locale } from '@/core/format'
import { SUMMARY_QUESTION, useAssistant, type AssistantMessage, type AssistantProposal } from './store'
import { common } from '@/core/i18n'
import { t } from './i18n'
import './assistant.css'

/** Mise en forme légère d'une réponse : paragraphes, puces, **gras** — sans HTML injecté */
function Rich({ text }: { text: string }) {
  const inline = (line: string): ReactNode[] =>
    line.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      /^\*\*[^*]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>
    )
  const blocks = text.replace(/\r/g, '').split(/\n{2,}/)
  return (
    <>
      {blocks.map((block, i) => {
        const lines = block.split('\n').map((l) => l.replace(/^#{1,6}\s+/, ''))
        if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
          return (
            <ol key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>
              ))}
            </ol>
          )
        }
        if (lines.every((l) => /^\s*[•\-*]\s+/.test(l))) {
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*[•\-*]\s+/, ''))}</li>
              ))}
            </ul>
          )
        }
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </p>
        )
      })}
    </>
  )
}


/** Libellé d'une recherche faite par l'assistant (texte seul) */
function stepLabel(s: AiAgentStep): string {
  const q = s.arg ?? ''
  switch (s.tool) {
    case 'search_mail':
      return t.stepMail(q, s.count)
    case 'search_mail_meaning':
      return t.stepMeaning(q, s.count)
    case 'read_mail':
      return t.stepRead(s.count)
    case 'search_files':
      return t.stepFiles(q, s.count)
    case 'search_chat':
      return t.stepChat(q, s.count)
    case 'list_events':
      return t.stepEvents(q, s.count)
    case 'list_tasks':
      return t.stepTasks(s.count)
    case 'propose_task':
    case 'propose_event':
    case 'propose_reply':
      return t.stepProposal(q)
  }
}

/** Jour `AAAA-MM-JJ` ou instant ISO, affiché dans la langue de l'interface */
function whenLabel(v: string, allDay: boolean): string {
  const d = allDay || /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10))) : new Date(v)
  return Number.isNaN(d.getTime()) ? v : format(d, allDay || /^\d{4}-\d{2}-\d{2}$/.test(v) ? 'PPP' : 'PPPp', { locale })
}

/** Action proposée : montrée telle qu'elle sera exécutée, avec Confirmer / Ignorer */
function ProposalCard({ p, messageAt }: { p: AssistantProposal; messageAt: number }) {
  const apply = useAssistant((s) => s.applyProposal)
  const ignore = useAssistant((s) => s.ignoreProposal)
  const [busy, setBusy] = useState(false)
  const confirm = (): void => {
    setBusy(true)
    void apply(messageAt, p.id).finally(() => setBusy(false))
  }
  return (
    <div className="as-proposal">
      <div className="as-proposal-kind faint">
        {t.propKind(p.kind)}
        {p.target ? ` · ${p.target}` : ''}
      </div>
      <div className="as-proposal-title selectable">{p.title}</div>
      <dl className="as-proposal-fields selectable">
        {p.kind === 'reply' && p.to && (
          <>
            <dt>{t.propTo}</dt>
            <dd>{p.to}</dd>
          </>
        )}
        {p.kind === 'reply' && p.replyToFrom && (
          <>
            <dt aria-hidden>⚠</dt>
            <dd className="as-step-error">{t.propRedirected(p.replyToFrom)}</dd>
          </>
        )}
        {p.kind === 'task' && p.when && (
          <>
            <dt>{t.propDue}</dt>
            <dd>{whenLabel(p.when, true)}</dd>
          </>
        )}
      </dl>
      {p.kind === 'event' && p.when && (
        <div className="as-proposal-when selectable">
          {whenLabel(p.when, !!p.allDay)}
          {p.location ? ` · ${p.location}` : ''}
        </div>
      )}
      {p.body && <div className="as-proposal-body selectable">{p.body}</div>}
      {p.status ? (
        <div className={`as-proposal-status ${p.status === 'failed' ? 'as-step-error' : 'faint'}`}>
          {p.status === 'done' ? t.propDone(p.kind) : p.status === 'ignored' ? t.propIgnored : t.propFailed}
        </div>
      ) : (
        <div className="as-proposal-actions">
          <Button size="sm" variant="primary" disabled={busy} onClick={confirm}>
            {t.propConfirm(p.kind)}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => ignore(messageAt, p.id)}>
            {t.propCancel}
          </Button>
          <span className="faint as-proposal-hint">{t.propHint}</span>
        </div>
      )}
    </div>
  )
}

function Bubble({ m, last, onRetry }: { m: AssistantMessage; last: boolean; onRetry: () => void }) {
  const copy = (): void => {
    void navigator.clipboard.writeText(m.content).then(() => toast.success(t.copied))
  }
  if (m.role === 'user') return <div className="as-msg as-user selectable">{m.content}</div>
  return (
    <div className={`as-msg as-bot ${m.error ? 'as-error' : ''}`}>
      <div className="as-bot-text selectable">{m.error ? m.content : <Rich text={m.content} />}</div>
      {m.steps && m.steps.length > 0 && (
        <ul className="as-steps faint">
          {m.steps.map((st, i) => (
            <li key={i} className={st.error ? 'as-step-error' : ''}>
              <Database size={11} aria-hidden /> {st.error ? `${stepLabel(st)} — ${t.stepFailed}` : stepLabel(st)}
            </li>
          ))}
        </ul>
      )}
      {m.proposals?.map((p) => (
        <ProposalCard key={p.id} p={p} messageAt={m.at} />
      ))}
      <div className="as-bot-actions">
        {m.error ? (
          last && (
            <Button size="sm" icon={RotateCcw} onClick={onRetry}>
              {common.retry}
            </Button>
          )
        ) : (
          <IconButton icon={Copy} size="sm" label={t.copy} onClick={copy} />
        )}
      </div>
    </div>
  )
}

/** Dernière navigation traitée (évite de rejouer un résumé au remontage du module) */
let handledSeq = -1

export default function AssistantModule() {
  const ai = useSettings().ai
  const navigate = useApp((s) => s.navigate)
  const nav = useApp((s) => s.nav)
  const { messages, context, busy, tools, setTools, send, retry, reset, removeContext } = useAssistant()
  const [text, setText] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const ready = ai.provider !== 'none' && !!ai.model
  const toolsAvailable = ai.provider === 'ollama' && !context

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [messages.length, busy])

  useEffect(() => {
    area.current?.focus()
  }, [])

  // Résumé demandé depuis une fenêtre message (assistant/context.ts) : la discussion arrive dans les paramètres de navigation
  useEffect(() => {
    if (nav.module !== 'assistant' || nav.seq === handledSeq) return
    handledSeq = nav.seq
    const p = nav.params ?? {}
    if (p.action !== 'summarize' || typeof p.text !== 'string') return
    const context = { kind: p.kind === 'kchat' ? ('kchat' as const) : ('mail' as const), title: String(p.title ?? ''), text: p.text, count: Number(p.count) || 0 }
    void useAssistant.getState().startWithContext(context, SUMMARY_QUESTION)
  }, [nav])

  const submit = (value = text): void => {
    if (!value.trim() || busy) return
    setText('')
    if (area.current) area.current.style.height = ''
    void send(value)
  }

  const provider = ai.provider === 'ollama' ? 'Ollama' : 'Infomaniak AI'

  return (
    <div className="as-root">
      <div className="pane-header drag window-edge as-head">
        <h1 className="as-title">
          <Sparkles size={16} /> {t.label}
        </h1>
        {ready && <span className="faint as-model">{provider} · {ai.model}</span>}
        <div className="spacer" />
        <IconButton className="no-drag" icon={SquarePen} label={t.newConversation} disabled={!messages.length && !context} onClick={reset} />
      </div>

      {!ready ? (
        <EmptyState
          icon={Sparkles}
          title={t.notConfigured}
          action={
            <Button icon={Settings} variant="primary" onClick={() => navigate('settings', { section: 'ai' })}>
              {t.configure}
            </Button>
          }
        >
          {t.notConfiguredHint}
        </EmptyState>
      ) : (
        <>
          <div className="as-scroll" ref={scroller}>
            <div className="as-thread">
              {context && (
                <div className="as-context">
                  {context.kind === 'mail' ? <Mail size={15} /> : <MessagesSquare size={15} />}
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="truncate as-context-title">{context.title}</div>
                    <div className="faint as-context-sub">
                      {t.contextSub(context.count, context.kind)}
                    </div>
                  </div>
                  <IconButton icon={X} size="sm" label={t.removeContext} onClick={removeContext} />
                </div>
              )}
              {!messages.length && !context && (
                <div className="as-welcome">
                  <Sparkles size={28} />
                  <h2>{t.welcome}</h2>
                  <p className="faint">{t.welcomeHint}</p>
                  <div className="as-suggestions">
                    {t.suggestions.map((s) => (
                      <button key={s} className="as-suggestion" onClick={() => submit(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((m, i) => (
                <Bubble key={`${m.at}-${i}`} m={m} last={i === messages.length - 1} onRetry={() => void retry()} />
              ))}
              {busy && (
                <div className="as-msg as-bot as-pending" aria-live="polite">
                  <Spinner size={14} /> <span className="faint">{t.thinking}</span>
                </div>
              )}
            </div>
          </div>

          <div className="as-tools">
            <button
              type="button"
              className={`as-tools-toggle ${tools && toolsAvailable ? 'on' : ''}`}
              aria-pressed={tools && toolsAvailable}
              disabled={!toolsAvailable}
              title={!toolsAvailable ? (context ? t.toolsNeedNoContext : t.toolsNeedOllama) : t.toolsHint}
              onClick={() => setTools(!tools)}
            >
              <Database size={13} aria-hidden /> {t.toolsToggle}
            </button>
          </div>
          <div className="as-compose">
            <textarea
              ref={area}
              className="as-input"
              rows={1}
              value={text}
              placeholder={context ? t.placeholderContext : t.placeholder}
              aria-label={t.inputLabel}
              onChange={(e) => {
                setText(e.target.value)
                e.target.style.height = 'auto'
                e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit()
                }
              }}
            />
            <IconButton icon={SendHorizontal} label={t.send} disabled={busy || !text.trim()} onClick={() => submit()} />
          </div>
          <div className="as-foot faint">
            {t.footer(provider, ai.provider === 'ollama')}
          </div>
        </>
      )}
    </div>
  )
}
