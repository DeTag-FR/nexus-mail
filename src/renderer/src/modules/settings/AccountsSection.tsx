import { useEffect, useState } from 'react'
import { Pencil, Plus, Trash2, Users } from 'lucide-react'
import type { Account } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { Button, EmptyState, IconButton, confirmDialog } from '@/ui'
import { common } from '@/core/i18n'
import { AccountEditor } from './AccountEditor'
import { t } from './i18n'

const PROVIDER_LABEL: Record<string, string> = { infomaniak: 'Infomaniak', get caldav() { return t.externalCalendar } }

let handledSeq = -1

export function AccountsSection() {
  const accounts = useApp((s) => s.accounts)
  const nav = useApp((s) => s.nav)
  const [editing, setEditing] = useState<Account | 'new' | null>(null)

  useEffect(() => {
    if (nav.module === 'settings' && nav.seq !== handledSeq) {
      handledSeq = nav.seq
      if (nav.params?.action === 'add') setEditing('new')
    }
  }, [nav])
  useEffect(() => {
    if (accounts.length === 0 && handledSeq <= 0) setEditing('new')
  }, [accounts.length])

  return (
    <>
      <div className="settings-section-head">
        <h2>{t.secAccounts}</h2>
        <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>{t.add}</Button>
      </div>
      {accounts.length === 0 && (
        <EmptyState icon={Users} title={t.welcomeTitle}>
          {t.welcomeBody}
        </EmptyState>
      )}
      <div className="settings-list">
        {accounts.map((a) => (
          <div key={a.id} className="settings-list-item account-item">
            <span className="dot" style={{ background: a.color, width: 12, height: 12 }} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>
                {a.name} <span className="faint" style={{ fontWeight: 400 }}>· {PROVIDER_LABEL[a.provider]}</span>
              </div>
              <div className="row faint" style={{ fontSize: 12, gap: 6, flexWrap: 'wrap' }}>
                {a.mail && <span className="chip">{t.chipMail(a.mail.email)}</span>}
                {a.dav?.caldavUrl && <span className="chip">{t.chipCalendars}</span>}
                {a.dav?.carddavUrl && <span className="chip">{t.chipContacts}</span>}
                {a.hasSecrets?.apiToken && <span className="chip">{t.chipApi}</span>}
              </div>
            </div>
            <IconButton icon={Pencil} label={common.edit} onClick={() => setEditing(a)} />
            <IconButton
              icon={Trash2}
              label={common.delete}
              onClick={async () => {
                if (!(await confirmDialog({ title: t.deleteAccountTitle(a.name), message:
                      t.deleteAccountMessage +
                      (a.infomaniak?.appPasswordName ? t.revokeAppPassword(a.infomaniak.appPasswordName) : ''),
                    danger: true, confirmLabel: common.delete }))) return
                try {
                  await invoke('accounts:remove', a.id)
                  await useApp.getState().reloadAccounts()
                } catch (e) {
                  toast.error(e)
                }
              }}
            />
          </div>
        ))}
      </div>
      {editing && <AccountEditor account={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}
