import { useMemo, useState } from 'react'
import { CalendarPlus, CheckCircle2, Cloud, PlugZap, Search, XCircle } from 'lucide-react'
import type { Account, AccountInput, ConnectionTestResult, IkMailbox, ProviderId } from '@shared/types'
import { caldavShortcuts, INFOMANIAK } from '@shared/providers'
import { invoke } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { Button, Field, Modal, Toggle } from '@/ui'
import { colorName } from '@/core/colorNames'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { InfomaniakSetup } from './InfomaniakSetup'

const COLORS = ['#3b6cf6', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#d6409f', '#64748b']

interface FormState {
  name: string
  color: string
  provider: ProviderId
  email: string
  displayName: string
  password: string
  davEnabled: boolean
  davUsername: string
  davPassword: string
  caldavUrl: string
  carddavUrl: string
  apiToken: string
  mailHostingId?: number
  mailboxName?: string
}

function fromAccount(a: Account): FormState {
  return {
    name: a.name,
    color: a.color,
    provider: a.provider,
    email: a.mail?.email ?? '',
    displayName: a.mail?.displayName ?? '',
    password: '',
    davEnabled: !!a.dav,
    davUsername: a.dav?.username ?? '',
    davPassword: '',
    caldavUrl: a.dav?.caldavUrl ?? '',
    carddavUrl: a.dav?.carddavUrl ?? '',
    apiToken: '',
    mailHostingId: a.infomaniak?.mailHostingId,
    mailboxName: a.infomaniak?.mailboxName
  }
}

function blank(provider: ProviderId, index: number): FormState {
  return {
    name: provider === 'infomaniak' ? 'Infomaniak' : '',
    color: COLORS[index % COLORS.length],
    provider,
    email: '',
    displayName: '',
    password: '',
    davEnabled: true,
    davUsername: '',
    davPassword: '',
    caldavUrl: provider === 'infomaniak' ? INFOMANIAK.davUrl : '',
    carddavUrl: provider === 'infomaniak' ? INFOMANIAK.davUrl : '',
    apiToken: ''
  }
}

/** Même boîte que le compte enregistré : on conserve alors ce que le formulaire n'affiche pas (mailboxUuid, isPrimary…) */
function isSameBox(f: FormState, prev?: Account): boolean {
  return !!prev?.infomaniak && prev.mail?.email === f.email.trim() && prev.infomaniak.mailboxName === f.mailboxName && prev.infomaniak.mailHostingId === f.mailHostingId
}

function toInput(f: FormState, prev?: Account): AccountInput {
  const id = prev?.id
  const ik = f.provider === 'infomaniak'
  // Conserver ce que le formulaire n'affiche pas (identifiant API Mail, boîte principale, mot de passe d'application),
  // tant que la boîte reste la même : sinon le compte repasserait en IMAP
  const sameBox = isSameBox(f, prev)
  return {
    account: {
      id,
      name: f.name.trim() || f.email || t.defaultAccountName,
      color: f.color,
      provider: f.provider,
      mail: ik
        ? { email: f.email.trim(), displayName: f.displayName.trim(), username: f.email.trim(), imap: INFOMANIAK.imap, smtp: INFOMANIAK.smtp }
        : undefined,
      dav: f.davEnabled
        ? {
            username: f.davUsername.trim() || f.email.trim(),
            caldavUrl: (ik ? INFOMANIAK.davUrl : f.caldavUrl.trim()) || undefined,
            carddavUrl: (ik ? INFOMANIAK.davUrl : f.carddavUrl.trim()) || undefined
          }
        : undefined,
      infomaniak: ik ? { ...(sameBox ? prev!.infomaniak : {}), mailHostingId: f.mailHostingId, mailboxName: f.mailboxName } : undefined
    },
    secrets: {
      password: f.password || undefined,
      davPassword: f.davPassword || undefined,
      apiToken: f.apiToken || undefined
    }
  }
}

function TestLine({ label, r, extra }: { label: string; r?: { ok: boolean; error?: string }; extra?: string }) {
  if (!r) return null
  return (
    <div className="row" style={{ alignItems: 'flex-start', fontSize: 12.5 }}>
      {r.ok ? <CheckCircle2 size={15} color="var(--success)" /> : <XCircle size={15} color="var(--danger)" />}
      <span style={{ fontWeight: 600, width: 80 }}>{label}</span>
      <span style={{ color: r.ok ? 'var(--text-muted)' : 'var(--danger)', flex: 1 }}>{r.ok ? extra ?? t.connectionOk : r.error}</span>
    </div>
  )
}

/** Formulaire détaillé : modification d'un compte, configuration manuelle Infomaniak, ou calendrier externe */
function AccountForm({ account, provider, onClose }: { account?: Account; provider: ProviderId; onClose: () => void }) {
  const accounts = useApp((s) => s.accounts)
  const [f, setF] = useState<FormState>(account ? fromAccount(account) : blank(provider, accounts.length))
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [test, setTest] = useState<ConnectionTestResult>()
  const [mailboxes, setMailboxes] = useState<IkMailbox[]>()
  const [detecting, setDetecting] = useState(false)
  const set = <K extends keyof FormState>(k: K, v: FormState[K]): void => setF((s) => ({ ...s, [k]: v }))
  const ik = f.provider === 'infomaniak'
  const secrets = account?.hasSecrets
  // Compte configuré par jeton (API Mail) : aucun mot de passe de boîte n'est enregistré ni nécessaire,
  // tant que l'adresse reste la même (sinon toInput ne conserve pas mailboxUuid et le compte repasse en IMAP)
  const apiMail = ik && !!account?.infomaniak?.mailboxUuid && isSameBox(f, account) && (!!secrets?.apiToken || !!f.apiToken)

  const valid = useMemo(() => {
    if (ik) return !!f.email && (apiMail || !!f.password || !!secrets?.password)
    return !!f.caldavUrl.trim() || !!f.carddavUrl.trim()
  }, [f, ik, secrets, apiMail])

  const runTest = async (): Promise<void> => {
    setTesting(true)
    setTest(undefined)
    try {
      setTest(await invoke('accounts:test', toInput(f, account)))
    } catch (e) {
      toast.error(e)
    } finally {
      setTesting(false)
    }
  }

  const detect = async (): Promise<void> => {
    setDetecting(true)
    try {
      const list = await invoke('infomaniak:listMailboxes', { token: f.apiToken || undefined, accountId: account?.id })
      setMailboxes(list)
      const match = list.find((m) => m.email.toLowerCase() === f.email.toLowerCase())
      if (match) setF((s) => ({ ...s, mailHostingId: match.mailHostingId, mailboxName: match.mailboxName }))
      if (list.length === 0) toast.info(t.noMailboxWithToken)
    } catch (e) {
      toast.error(e)
    } finally {
      setDetecting(false)
    }
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await invoke('accounts:save', toInput(f, account))
      await useApp.getState().reloadAccounts()
      toast.success(account ? t.accountUpdated : t.accountAdded)
      onClose()
    } catch (e) {
      toast.error(e)
    } finally {
      setSaving(false)
    }
  }

  const keep = (has?: boolean): string => (has ? t.unchanged : '')
  const title = account ? t.editAccountTitle(account.name) : ik ? t.manualTitle : t.addExternalTitle

  return (
    <Modal
      title={title}
      onClose={onClose}
      width={660}
      footer={
        <>
          <Button icon={PlugZap} loading={testing} onClick={runTest} disabled={!valid}>
            {t.testConnection}
          </Button>
          <span className="spacer" />
          <Button onClick={onClose}>{common.cancel}</Button>
          <Button variant="primary" loading={saving} disabled={!valid} onClick={save}>
            {common.save}
          </Button>
        </>
      }
    >
      <div className="col" style={{ gap: 18 }}>
        <div className="form-grid">
          <Field label={t.name}>
            <input className="input" value={f.name} placeholder={ik ? t.namePlaceholderIk : t.namePlaceholderCal} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label={t.color}>
            <div className="row" style={{ height: 32 }} role="radiogroup" aria-label={t.color}>
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={f.color === c}
                  className={`color-swatch ${f.color === c ? 'on' : ''}`}
                  style={{ background: c }}
                  onClick={() => set('color', c)}
                  aria-label={colorName(c)}
                  title={colorName(c)}
                />
              ))}
            </div>
          </Field>
        </div>

        {ik && (
          <section className="form-section">
            <div className="form-section-head">
              <h3>{t.mail}</h3>
            </div>
            <div className="form-grid">
              <Field label={t.email}>
                <input className="input" type="email" value={f.email} autoFocus={!account} onChange={(e) => set('email', e.target.value)} />
              </Field>
              <Field label={t.displayName}>
                <input className="input" value={f.displayName} onChange={(e) => set('displayName', e.target.value)} />
              </Field>
              {!apiMail && (
                <Field label={t.mailboxPassword}>
                  <input className="input" type="password" value={f.password} placeholder={keep(secrets?.password)} onChange={(e) => set('password', e.target.value)} />
                </Field>
              )}
            </div>
          </section>
        )}

        <section className="form-section">
          <div className="form-section-head">
            <h3>{ik ? t.contactsAndCalendars : t.server}</h3>
            {ik && <Toggle label={t.contactsAndCalendars} checked={f.davEnabled} onChange={(v) => set('davEnabled', v)} />}
          </div>
          {!ik && (
            <div className="row" style={{ gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
              <span className="faint" style={{ fontSize: 12 }}>{t.prefill}</span>
              {caldavShortcuts().map((s) => (
                <button
                  key={s.label}
                  className="btn btn-sm"
                  title={s.note}
                  onClick={() => setF((x) => ({ ...x, caldavUrl: s.caldavUrl, carddavUrl: s.carddavUrl ?? '', name: x.name || s.label }))}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
          {f.davEnabled && (
            <div className="form-grid">
              {!ik && (
                <>
                  <Field label={t.caldavUrl}>
                    <input className="input" value={f.caldavUrl} placeholder="https://…" autoFocus={!account} onChange={(e) => set('caldavUrl', e.target.value)} />
                  </Field>
                  <Field label={t.carddavUrl} hint={t.carddavHint}>
                    <input className="input" value={f.carddavUrl} placeholder="https://…" onChange={(e) => set('carddavUrl', e.target.value)} />
                  </Field>
                </>
              )}
              <Field label={ik ? t.syncLogin : t.login} hint={ik ? t.syncLoginHint : undefined}>
                <input className="input" value={f.davUsername} placeholder={ik ? 'ABC12345' : ''} onChange={(e) => set('davUsername', e.target.value)} />
              </Field>
              <Field label={ik ? t.appPassword : t.password}>
                <input className="input" type="password" value={f.davPassword} placeholder={keep(secrets?.davPassword)} onChange={(e) => set('davPassword', e.target.value)} />
              </Field>
            </div>
          )}
        </section>

        {ik && (
          <section className="form-section">
            <div className="form-section-head">
              <h3>{t.apiInfomaniak}</h3>
            </div>
            <div className="form-grid">
              <Field label={t.apiToken}>
                <input className="input" type="password" value={f.apiToken} placeholder={keep(secrets?.apiToken)} onChange={(e) => set('apiToken', e.target.value)} />
              </Field>
              <Field label={t.linkedMailbox}>
                <div className="row">
                  {mailboxes && mailboxes.length > 0 ? (
                    <select
                      className="select grow"
                      value={f.mailHostingId && f.mailboxName ? `${f.mailHostingId}|${f.mailboxName}` : ''}
                      onChange={(e) => {
                        const [id, n] = e.target.value.split('|')
                        setF((s) => ({ ...s, mailHostingId: Number(id), mailboxName: n }))
                      }}
                    >
                      <option value="">{t.choose}</option>
                      {mailboxes.map((m) => (
                        <option key={`${m.mailHostingId}|${m.mailboxName}`} value={`${m.mailHostingId}|${m.mailboxName}`}>{m.email}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="grow muted" style={{ fontSize: 12.5 }}>{f.mailboxName ? t.serviceOf(f.mailboxName, f.mailHostingId ?? 0) : t.notLinked}</span>
                  )}
                  <Button size="sm" icon={Search} loading={detecting} onClick={detect}>{t.detect}</Button>
                </div>
              </Field>
            </div>
          </section>
        )}

        {test && (
          <div className="card col" style={{ padding: 12, gap: 6 }}>
            <TestLine label="IMAP" r={test.imap} />
            <TestLine label="SMTP" r={test.smtp} />
            <TestLine label="CalDAV" r={test.caldav} extra={test.caldav?.ok ? t.calendarsFound(test.caldav.calendars ?? 0) : undefined} />
            <TestLine label="CardDAV" r={test.carddav} extra={test.carddav?.ok ? t.addressBooksFound(test.carddav.addressBooks ?? 0) : undefined} />
            <TestLine label="API" r={test.api} extra={test.api?.ok ? t.mailboxesAccessible(test.api.mailboxes ?? 0) : undefined} />
          </div>
        )}
      </div>
    </Modal>
  )
}

/**
 * Point d'entrée : nouveau compte (choix Infomaniak / calendrier externe) ou modification d'un compte existant.
 */
export function AccountEditor({ account, onClose }: { account?: Account; onClose: () => void }) {
  const [mode, setMode] = useState<'choose' | 'infomaniak' | 'manual' | 'caldav'>(account ? (account.provider === 'caldav' ? 'caldav' : 'manual') : 'choose')

  if (mode === 'infomaniak') return <InfomaniakSetup onClose={onClose} onManual={() => setMode('manual')} />
  if (mode === 'manual') return <AccountForm account={account} provider="infomaniak" onClose={onClose} />
  if (mode === 'caldav') return <AccountForm account={account} provider="caldav" onClose={onClose} />

  return (
    <Modal title={t.addTitle} onClose={onClose} width={560}>
      <div className="provider-grid">
        <button className="provider-card" onClick={() => setMode('infomaniak')}>
          <Cloud size={22} color="var(--accent)" />
          <span className="provider-name">{t.ikAccount}</span>
          <span className="faint" style={{ fontSize: 12 }}>{t.ikAccountHint}</span>
        </button>
        <button className="provider-card" onClick={() => setMode('caldav')}>
          <CalendarPlus size={22} color="var(--accent)" />
          <span className="provider-name">{t.externalCalendar}</span>
          <span className="faint" style={{ fontSize: 12 }}>{t.externalHint}</span>
        </button>
      </div>
    </Modal>
  )
}
