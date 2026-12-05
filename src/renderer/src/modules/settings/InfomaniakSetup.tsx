import { useState } from 'react'
import { AlertCircle, ArrowLeft, CheckCircle2, Copy, ExternalLink, KeyRound, XCircle } from 'lucide-react'
import type { IkAccessCheck, IkAccessFeature, IkConnectResult, IkDiscovery, IkMailbox } from '@shared/types'
import { INFOMANIAK } from '@shared/providers'
import { invoke } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { Button, ErrorBox, Field, Modal } from '@/ui'
import { common } from '@/core/i18n'
import { t } from './i18n'

/** Accès (scopes) du jeton utilisés par Nexus, tels que les API d'Infomaniak les nomment */
// Accès à cocher dans le Manager (même ordre que sa liste) : « Tout » les inclut
const SCOPES = ['user_info', 'user_password', 'mail', 'workspace:mail', 'workspace:contact', 'workspace:calendar', 'drive', 'kchat', 'ai-tools', 'chk']

const FEATURE_LABEL: Record<IkAccessFeature, () => string> = {
  profile: () => t.featProfile,
  mail: () => t.featMail,
  calendars: () => t.featCalendars,
  mailSettings: () => t.featMailSettings,
  kdrive: () => t.featKdrive,
  kchat: () => t.featKchat,
  ai: () => t.featAi,
  shortLinks: () => t.featShortLinks
}

const copyText = (text: string, done: string): void => {
  void navigator.clipboard.writeText(text).then(() => toast.success(done))
}

/** Résultat de la vérification des accès du jeton, fonction par fonction */
function AccessList({ checks }: { checks: IkAccessCheck[] }) {
  const missing = [...new Set(checks.filter((c) => c.status === 'missing' && c.scope).map((c) => c.scope!))]
  const requiredMissing = checks.some((c) => c.required && c.status !== 'ok')
  return (
    <div className="setup-access">
      <div className="setup-access-head">
        <b>{t.accessTitle}</b>
        {missing.length > 0 && (
          <button className="link-btn" onClick={() => copyText(missing.join(', '), t.scopesCopied)}>
            <Copy size={11} /> {t.copyMissing}
          </button>
        )}
      </div>
      {checks.map((c) => (
        <div key={c.feature} className="setup-access-row">
          {c.status === 'ok' ? (
            <CheckCircle2 size={14} color="var(--success)" aria-hidden />
          ) : c.status === 'missing' ? (
            <XCircle size={14} color="var(--danger)" aria-hidden />
          ) : (
            <AlertCircle size={14} color="var(--warning)" aria-hidden />
          )}
          <span className="grow">
            {FEATURE_LABEL[c.feature]()}
            {c.required && <span className="faint"> · {t.accessRequired}</span>}
          </span>
          {c.status !== 'ok' && (
            <span className="faint" title={c.detail}>
              {c.status === 'missing' ? t.accessMissing(c.scope ?? '') : c.status === 'denied' ? t.accessDeniedOther : t.accessCheckFailed}
            </span>
          )}
        </div>
      ))}
      {(requiredMissing || missing.length > 0) && (
        <p className="faint" style={{ margin: 0, fontSize: 12 }}>
          {requiredMissing ? t.accessRequiredMissing : t.accessOptionalMissing}
        </p>
      )}
    </div>
  )
}

/**
 * Assistant « Connecter Infomaniak » : l'utilisateur ne fournit que son jeton API.
 * Toutes les boîtes liées au compte sont proposées (un compte Nexus par boîte). Mail, calendriers
 * et contacts passent par les API d'Infomaniak avec ce seul jeton : aucun mot de passe.
 */
export function InfomaniakSetup({ onClose, onManual }: { onClose: () => void; onManual: () => void }) {
  const accounts = useApp((s) => s.accounts)
  const [step, setStep] = useState<'token' | 'mailbox'>('token')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [discovery, setDiscovery] = useState<IkDiscovery>()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [displayName, setDisplayName] = useState('')
  const [result, setResult] = useState<IkConnectResult>()
  const [checks, setChecks] = useState<IkAccessCheck[]>()

  const existing = new Set(accounts.map((a) => a.mail?.email.toLowerCase()))

  const discover = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    setChecks(undefined)
    try {
      // 1. accès du jeton, fonction par fonction (lecture seule) ; on s'arrête si un accès indispensable manque
      const c = await invoke('infomaniak:checkAccess', token)
      setChecks(c)
      if (c.every((x) => x.status === 'denied' && x.detail?.startsWith('401'))) {
        setChecks(undefined)
        throw new Error(t.tokenRejected)
      }
      if (c.some((x) => x.required && (x.status === 'missing' || x.status === 'denied'))) return
      // 2. profil et boîtes
      const d = await invoke('infomaniak:discover', token)
      const list = d.mailboxes
      if (!list.length) throw new Error(t.noMailboxAccessible)
      setDiscovery(d)
      setSelected(new Set(list.filter((m) => !existing.has(m.email.toLowerCase())).map((m) => m.email)))
      setDisplayName(d.profile.displayName)
      setStep('mailbox')
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const chosen: IkMailbox[] = discovery?.mailboxes.filter((m) => selected.has(m.email)) ?? []

  const toggle = (email: string): void => {
    const next = new Set(selected)
    if (next.has(email)) next.delete(email)
    else next.add(email)
    setSelected(next)
  }

  const connect = async (skipPim = false): Promise<void> => {
    if (!chosen.length) return
    setBusy(true)
    setError(undefined)
    try {
      const r = await invoke('infomaniak:connect', {
        token,
        mailboxes: chosen,
        displayName,
        skipPim
      })
      setResult(r)
      if (r.accounts.length) {
        await useApp.getState().reloadAccounts()
        toast.success(r.accounts.length === 1 ? t.connectedOne(r.accounts[0].name) : t.connectedMany(r.accounts.length))
        onClose()
        useApp.getState().navigate('mail')
      }
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const mailErrors = Object.entries(result?.errors.mail ?? {}).filter(([e]) => selected.has(e))
  const pimError = result?.errors.pim

  if (step === 'token') {
    return (
      <Modal
        title={t.connectIk}
        onClose={onClose}
        width={560}
        footer={
          <>
            <Button variant="ghost" onClick={onManual}>{t.manualConfig}</Button>
            <span className="spacer" />
            <Button onClick={onClose}>{common.cancel}</Button>
            <Button variant="primary" loading={busy} disabled={token.trim().length < 20} onClick={discover}>
              {t.continue}
            </Button>
          </>
        }
      >
        <div className="col" style={{ gap: 14 }}>
          <ol className="setup-steps">
            <li>
              {t.setupStep1}
              <button className="link-btn" onClick={() => invoke('app:openExternal', INFOMANIAK.tokenUrl)}>
                {t.open} <ExternalLink size={11} />
              </button>
            </li>
            <li>
              {t.tokenStep2}
              <div className="setup-scopes">
                <span className="faint">{t.tokenScopes}</span>
                {SCOPES.map((sc) => (
                  <code key={sc}>{sc}</code>
                ))}
                <button className="link-btn" onClick={() => copyText(SCOPES.join(', '), t.scopesCopied)}>
                  <Copy size={11} /> {t.copyScopes}
                </button>
              </div>
            </li>
            <li>{t.setupStep3}</li>
          </ol>
          <Field label={t.apiToken}>
            <input
              className="input"
              type="password"
              autoFocus
              value={token}
              placeholder={t.pasteToken}
              onChange={(e) => (setToken(e.target.value), setChecks(undefined))}
              onKeyDown={(e) => e.key === 'Enter' && token.trim().length >= 20 && discover()}
            />
          </Field>
          {checks && <AccessList checks={checks} />}
          <ErrorBox error={error} />
          <p className="faint" style={{ margin: 0, fontSize: 12 }}>
            {t.tokenPrivacy}
          </p>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      title={
        <span className="row">
          <button className="icon-btn sm" onClick={() => (setStep('token'), setResult(undefined))} aria-label={t.back}>
            <ArrowLeft size={15} />
          </button>
          {t.chooseMailboxes}
        </span>
      }
      onClose={onClose}
      width={580}
      footer={
        <>
          {pimError && (
            <Button variant="ghost" disabled={busy} onClick={() => connect(true)}>
              {t.continueWithoutPim}
            </Button>
          )}
          <span className="spacer" />
          <Button onClick={onClose}>{common.cancel}</Button>
          <Button variant="primary" loading={busy} disabled={!chosen.length} onClick={() => connect(false)}>
            {chosen.length > 1 ? t.connectN(chosen.length) : t.connect}
          </Button>
        </>
      }
    >
      <div className="col" style={{ gap: 16 }}>
        {discovery && (
          <div className="row" style={{ gap: 8 }}>
            <CheckCircle2 size={16} color="var(--success)" />
            <span>
              {t.connectedAs}<b>{discovery.profile.displayName || discovery.profile.email}</b>
            </span>
          </div>
        )}

        {checks?.some((c) => c.status !== 'ok') && <AccessList checks={checks} />}

        <div className="settings-list">
          {discovery?.mailboxes.map((m) => {
            const already = existing.has(m.email.toLowerCase())
            return (
              <label key={`${m.mailHostingId}|${m.email}`} className="settings-list-item" style={{ opacity: already ? 0.55 : 1 }}>
                <input type="checkbox" className="checkbox" disabled={already} checked={selected.has(m.email)} onChange={() => toggle(m.email)} />
                <span className="grow" style={{ fontWeight: 550 }}>{m.email}</span>
                {m.isPrimary && <span className="badge soft">{t.primary}</span>}
                {already && <span className="faint" style={{ fontSize: 12 }}>{t.alreadyAdded}</span>}
              </label>
            )
          })}
        </div>

        {discovery && discovery.mailboxes.every((m) => existing.has(m.email.toLowerCase())) && (
          <p className="muted" style={{ margin: 0 }}>{t.allAdded}</p>
        )}

        <Field label={t.displayNameOnMails}>
          <input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>

        {(mailErrors.length > 0 || pimError) && (
          <div className="setup-need">
            <KeyRound size={16} />
            <div className="grow col" style={{ gap: 6 }}>
              <b>{t.accessDenied}</b>
              <span className="muted" style={{ fontSize: 12.5 }}>
                {t.accessDeniedHint}
              </span>
              {mailErrors.map(([email, msg]) => (
                <span key={email} className="faint" style={{ fontSize: 11.5 }}>
                  {t.errorLine(email, msg)}
                </span>
              ))}
              {pimError && <span className="faint" style={{ fontSize: 11.5 }}>{t.pimErrorLine(pimError)}</span>}
            </div>
          </div>
        )}

        <ErrorBox error={error} />
      </div>
    </Modal>
  )
}
