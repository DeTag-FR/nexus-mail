import type { ReactNode } from 'react'
import { Copy, CopyPlus, ExternalLink, FolderInput, Pencil, Send, Trash2 } from 'lucide-react'
import type { Contact } from '@shared/types'
import { Avatar, Button, IconButton } from '@/ui'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'
import type { ContactActions } from './ContactList'
import { t } from './i18n'
import { common } from '@/core/i18n'
import { addressLines, displayName, formatBirthday, isEmptyAddress, normalizeUrl, typeLabel } from './utils'

async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(what)
  } catch (e) {
    toast.error(e)
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="ct-section">
      <div className="ct-section-title">{title}</div>
      <div className="ct-section-body">{children}</div>
    </div>
  )
}

export function ContactDetail({
  contact: c,
  bookName,
  readOnly,
  canDelete,
  actions
}: {
  contact: Contact
  bookName?: string
  readOnly: boolean
  /** Le carnet autorise la suppression (DAV:unbind) */
  canDelete: boolean
  actions: ContactActions
}) {
  const name = displayName(c)
  const sub = [c.title, c.organization].filter(Boolean).join(' · ')
  const addresses = c.addresses.filter((a) => !isEmptyAddress(a))
  const birthday = formatBirthday(c.birthday)
  const hasEmail = c.emails.length > 0

  return (
    <div className="ct-detail">
      <div className="pane-header drag window-edge">
        <span className="grow" />
        {actions.canCopy(c) && (
          <>
            <IconButton
              className="no-drag"
              size="sm"
              icon={FolderInput}
              label={t.moveTo}
              title={actions.canMove(c) ? t.moveToTitle : t.cannotLeaveBook}
              disabled={!actions.canMove(c)}
              onClick={() => actions.move(c)}
            />
            <IconButton className="no-drag" size="sm" icon={CopyPlus} label={t.copyTo} onClick={() => actions.copy(c)} />
          </>
        )}
        <Button className="no-drag" size="sm" icon={Pencil} disabled={readOnly} onClick={() => actions.edit(c)} title={t.editTitle}>
          {common.edit}
        </Button>
        <Button className="no-drag" size="sm" variant="danger" icon={Trash2} disabled={!canDelete} onClick={() => actions.remove(c)} title={t.deleteTitle}>
          {common.delete}
        </Button>
      </div>
      <div className="pane-scroll">
        <div className="ct-card selectable">
          <div className="ct-hero">
            <Avatar name={name} src={c.photo} size={96} />
            <h2 className="ct-name">{name}</h2>
            {sub && <div className="ct-sub">{sub}</div>}
            {bookName && <div className="ct-book muted">{bookName}</div>}
            <div className="ct-actions">
              <Button icon={Send} variant="primary" disabled={!hasEmail} onClick={() => actions.compose(c)}>
                {t.write}
              </Button>
              <Button icon={Copy} disabled={!hasEmail} onClick={() => actions.copyEmail(c)}>
                {t.copyEmail}
              </Button>
            </div>
          </div>

          {c.emails.length > 0 && (
            <Section title={t.secEmail}>
              {c.emails.map((e, i) => (
                <div className="ct-item" key={i}>
                  <span className="ct-item-type">{typeLabel(e.type)}</span>
                  <a
                    className="ct-link grow"
                    href={`mailto:${e.value}`}
                    onClick={(ev) => {
                      ev.preventDefault()
                      actions.composeTo(e.value)
                    }}
                  >
                    {e.value}
                  </a>
                  <IconButton size="sm" icon={Copy} label={t.copy} onClick={() => void copy(e.value, t.emailCopied)} />
                </div>
              ))}
            </Section>
          )}

          {c.phones.length > 0 && (
            <Section title={t.secPhone}>
              {c.phones.map((p, i) => (
                <div className="ct-item" key={i}>
                  <span className="ct-item-type">{typeLabel(p.type)}</span>
                  <span className="grow">{p.value}</span>
                  <IconButton size="sm" icon={Copy} label={t.copy} onClick={() => void copy(p.value, t.numberCopied)} />
                </div>
              ))}
            </Section>
          )}

          {addresses.length > 0 && (
            <Section title={t.secAddress}>
              {addresses.map((a, i) => (
                <div className="ct-item top" key={i}>
                  <span className="ct-item-type">{typeLabel(a.type)}</span>
                  <span className="grow ct-address">
                    {addressLines(a).map((l, j) => (
                      <span key={j}>{l}</span>
                    ))}
                  </span>
                </div>
              ))}
            </Section>
          )}

          {birthday && (
            <Section title={t.secBirthday}>
              <div className="ct-item">{birthday}</div>
            </Section>
          )}

          {c.urls.length > 0 && (
            <Section title={t.secWebsites}>
              {c.urls.map((u, i) => (
                <div className="ct-item" key={i}>
                  <a
                    className="ct-link grow ct-ellipsis"
                    href={normalizeUrl(u)}
                    onClick={(ev) => {
                      ev.preventDefault()
                      invoke('app:openExternal', normalizeUrl(u)).catch(toast.error)
                    }}
                  >
                    {u}
                  </a>
                  <ExternalLink size={13} className="muted" />
                </div>
              ))}
            </Section>
          )}

          {c.categories.length > 0 && (
            <Section title={t.secCategories}>
              <div className="ct-chips">
                {c.categories.map((cat) => (
                  <span className="chip" key={cat}>
                    {cat}
                  </span>
                ))}
              </div>
            </Section>
          )}

          {c.note && (
            <Section title={t.secNote}>
              <div className="ct-note">{c.note}</div>
            </Section>
          )}
        </div>
      </div>
    </div>
  )
}
