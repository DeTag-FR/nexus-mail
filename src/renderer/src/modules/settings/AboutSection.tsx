import { isMac } from '@/core/ipc'
import { useApp, useSettings } from '@/core/store'
import { Button, Field, Toggle } from '@/ui'
import type { UpdateStatus } from '@shared/types'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { useUpdateStatus } from './useUpdateStatus'

function updateText(u: UpdateStatus): string {
  switch (u.state) {
    case 'disabled':
      return t.updDisabled
    case 'checking':
      return t.updChecking
    case 'none':
      return t.updNone
    case 'available':
      return common.updateAvailable(u.version ?? '')
    case 'downloading':
      return t.updDownloading(u.version ?? '', u.percent ?? 0)
    case 'ready':
      return t.updReady(u.version ?? '')
    case 'error':
      return t.updError(u.error ?? t.updUnknownError)
    default:
      return t.updNever
  }
}

export function AboutSection() {
  const s = useSettings()
  const update = useApp((st) => st.updateSettings)
  const { u, install, check } = useUpdateStatus()
  const canAct = u && (u.state === 'ready' || (u.mode === 'download' && u.state === 'available'))
  return (
    <>
      <h2>{t.aboutTitle}</h2>
      <div className="settings-rows">
        <Field label={t.version}>{u?.current ?? '…'}</Field>
        <div className="settings-row">
          <span>
            {t.updates}
            <div className="faint" style={{ fontSize: 12 }} aria-live="polite">{u ? updateText(u) : '…'}</div>
          </span>
          <div className="row" style={{ gap: 6, flexShrink: 0 }}>
            {canAct && (
              <Button size="sm" variant="primary" onClick={install}>
                {u.mode === 'install' ? common.restartInstall : common.download}
              </Button>
            )}
            <Button size="sm" loading={u?.state === 'checking'} disabled={u?.state === 'disabled' || u?.state === 'downloading'} onClick={check}>
              {t.search}
            </Button>
          </div>
        </div>
        <div className="settings-row">
          <span>
            {t.autoCheck}
            <div className="faint" style={{ fontSize: 12 }}>
              {t.autoCheckHint}{isMac ? t.autoCheckMac : t.autoCheckWin}
            </div>
          </span>
          <Toggle label={t.autoCheckLabel} checked={s.updates.auto} onChange={(v) => update({ updates: { auto: v } })} />
        </div>
        <Field label={t.protocols}>{t.protocolsValue}</Field>
        <Field label={t.privacy}>
          {t.privacyText}
        </Field>
      </div>
    </>
  )
}
