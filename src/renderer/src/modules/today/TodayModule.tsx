import { CalendarDays, ListTodo, Mail, MessagesSquare, RefreshCw, Reply, Sparkles, Sun, X } from 'lucide-react'
import type { CalendarEvent, MessageSummary, Task } from '@shared/types'
import { spamKey } from '@shared/spam'
import { Button, EmptyState, IconButton, Spinner } from '@/ui'
import { addressLabel } from '@/core/format'
import { dueLabel } from '@/modules/tasks/utils'
import { triageLabel } from '@/modules/mail/triage'
import { useToday } from './useToday'
import { t } from './i18n'
import './today.css'

function Section({ icon: Icon, title, hint, children }: { icon: typeof Mail; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="today-card">
      <h2 className="today-title">
        <Icon size={15} aria-hidden /> {title}
        {hint && <span className="faint today-hint">{hint}</span>}
      </h2>
      <div className="today-rows">{children}</div>
    </section>
  )
}

function Row({ lead, main, sub, onClick }: { lead?: string; main: string; sub?: string; onClick: () => void }) {
  return (
    <button type="button" className="today-row" onClick={onClick}>
      {lead && <span className="today-lead">{lead}</span>}
      <span className="grow today-text">
        <span className="truncate today-main">{main}</span>
        {sub && <span className="truncate faint today-sub">{sub}</span>}
      </span>
    </button>
  )
}

/** Vue du jour : agenda, tâches, mails à traiter, réponses et kChat. Les titres sont affichés en texte, jamais en HTML. */
export default function TodayModule() {
  const d = useToday()
  const mailRow = (m: MessageSummary, sub?: string) => (
    <Row key={`${m.accountId}|${m.folder}|${m.uid}`} main={m.subject} sub={sub ?? addressLabel(m.from[0])} onClick={() => d.openMessage(m)} />
  )
  const eventRow = (e: CalendarEvent) => <Row key={e.id} lead={d.timeOf(e)} main={e.summary} sub={e.location} onClick={d.openCalendar} />
  const taskRow = (x: Task) => <Row key={x.id} main={x.summary} sub={dueLabel(x)} onClick={d.openTasks} />

  return (
    <div className="today">
      <div className="pane-header drag window-edge">
        <h1 className="grow">
          {t.label} · <span className="today-date">{d.dayLabel}</span>
        </h1>
        {/* Boutons hors de la zone de déplacement de la fenêtre (sinon le système intercepte les clics) */}
        <div className="row no-drag" style={{ gap: 'var(--sp-2)' }}>
          {d.aiOn && (
            <Button size="sm" icon={Sparkles} loading={d.brief?.busy} disabled={d.empty} title={t.briefHint} onClick={() => void d.summarize()}>
              {d.brief?.busy ? t.briefBusy : t.brief}
            </Button>
          )}
          {d.refreshing ? <Spinner size={14} /> : <IconButton icon={RefreshCw} label={t.refresh} onClick={d.refresh} />}
        </div>
      </div>
      <div className="pane-scroll">
        <div className="today-inner">
          {d.loading ? (
            <div className="today-center">
              <Spinner size={22} />
            </div>
          ) : (
            <>
              {d.brief?.text && (
                <section className="today-card today-brief">
                  <h2 className="today-title">
                    <Sparkles size={15} aria-hidden /> {t.briefTitle}
                    <span className="grow" />
                    <IconButton icon={X} size="sm" label={t.briefClose} onClick={d.closeBrief} />
                  </h2>
                  <div className="selectable today-brief-text">{d.brief.text}</div>
                </section>
              )}

              {d.empty ? (
                <EmptyState icon={Sun} title={t.empty}>{t.emptyHint}</EmptyState>
              ) : (
                <>
                  {(d.agendaToday.length > 0 || d.agendaTomorrow.length > 0) && (
                    <Section icon={CalendarDays} title={t.agendaToday}>
                      {d.agendaToday.map(eventRow)}
                      {d.agendaTomorrow.length > 0 && <div className="today-sep faint">{t.agendaTomorrow}</div>}
                      {d.agendaTomorrow.map(eventRow)}
                    </Section>
                  )}
                  {(d.taskLate.length > 0 || d.taskToday.length > 0) && (
                    <Section icon={ListTodo} title={t.tasks}>
                      {d.taskLate.length > 0 && <div className="today-sep today-late">{t.overdue}</div>}
                      {d.taskLate.map(taskRow)}
                      {d.taskLate.length > 0 && d.taskToday.length > 0 && <div className="today-sep faint">{t.dueToday}</div>}
                      {d.taskToday.map(taskRow)}
                    </Section>
                  )}
                  {d.urgent.length > 0 && (
                    <Section icon={Mail} title={t.mails} hint={t.mailsHint}>
                      {d.urgent.map((m) => {
                        const b = d.badges[spamKey(m)]
                        return mailRow(m, `${b ? `${triageLabel(b)} · ` : ''}${b?.summary || addressLabel(m.from[0])}`)
                      })}
                    </Section>
                  )}
                  {(d.toReply.length > 0 || d.awaiting.length > 0) && (
                    <Section icon={Reply} title={t.replies}>
                      {d.toReply.length > 0 && <div className="today-sep faint">{t.toReply}</div>}
                      {d.toReply.slice(0, 5).map((i) => mailRow(i.message))}
                      {d.awaiting.length > 0 && <div className="today-sep faint">{t.awaiting}</div>}
                      {d.awaiting.slice(0, 5).map((i) => mailRow(i.message, addressLabel(i.message.to[0])))}
                    </Section>
                  )}
                  {d.chat.length > 0 && (
                    <Section icon={MessagesSquare} title={t.chat}>
                      {d.chat.map((c) => (
                        <Row key={c.id} main={c.displayName} sub={c.mentions > 0 ? t.mention(c.mentions) : t.unread(c.unread)} onClick={() => d.openChannel(c)} />
                      ))}
                    </Section>
                  )}
                </>
              )}
              {d.failedNames && <p className="faint today-note">{t.unavailable(d.failedNames)}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
