import { isMac } from '@/core/ipc'
import { useApp, useSettings } from '@/core/store'
import { Button, Toggle } from '@/ui'
import type { UpdateStatus } from '@shared/types'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { useUpdateStatus } from './useUpdateStatus'
import icon from '@/assets/nexus-icon.svg'

const REPO_URL = 'https://github.com/DeTag-FR/nexus-mail'
const LICENCE_URL = `${REPO_URL}/blob/main/LICENSE`

type Tone = 'ok' | 'info' | 'err' | 'idle'

/** Couleur de la pastille d'état des mises à jour (le texte porte le sens, la pastille le confirme) */
function toneOf(u?: UpdateStatus): Tone {
  switch (u?.state) {
    case 'none':
      return 'ok'
    case 'available':
    case 'downloading':
    case 'ready':
      return 'info'
    case 'error':
      return 'err'
    default:
      return 'idle'
  }
}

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
  const { u, install, check, openExternal } = useUpdateStatus()
  const canAct = u && (u.state === 'ready' || (u.mode === 'download' && u.state === 'available'))
  return (
    <>
      <header className="about-head">
        <img className="about-icon" src={icon} alt="" width={56} height={56} />
        <div>
          <h2>Nexus Mail</h2>
          <div className="muted">
            {t.version} {u?.current ?? '…'}
          </div>
        </div>
      </header>

      <section className="about-block">
        <h3>{t.updates}</h3>
        <div className="settings-rows">
          <div className="settings-row">
            <span className="about-status" aria-live="polite">
              <span className={`about-dot ${toneOf(u)}`} aria-hidden="true" />
              {u ? updateText(u) : '…'}
            </span>
            <div className="row about-actions">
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
              <div className="about-hint">
                {t.autoCheckHint}
                {isMac ? t.autoCheckMac : t.autoCheckWin}
              </div>
            </span>
            <Toggle label={t.autoCheckLabel} checked={s.updates.auto} onChange={(v) => update({ updates: { auto: v } })} />
          </div>
        </div>
      </section>

      <section className="about-block">
        <h3>{t.dataTitle}</h3>
        <dl className="about-facts">
          <dt>{t.protocols}</dt>
          <dd>{t.protocolsValue}</dd>
          <dt>{t.privacy}</dt>
          <dd>{t.privacyText}</dd>
        </dl>
      </section>

      <footer className="about-foot">
        <span className="faint">{t.licence}</span>
        <button className="about-link" onClick={() => openExternal(LICENCE_URL)}>
          PolyForm Shield 1.0.0
        </button>
        <button className="about-link" onClick={() => openExternal(REPO_URL)}>
          {t.sourceCode}
        </button>
      </footer>
    </>
  )
}
