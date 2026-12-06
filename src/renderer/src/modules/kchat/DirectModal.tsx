import type { KchatChannel } from '@shared/types'
import { Avatar, ErrorBox, Modal, Spinner } from '@/ui'
import { useDirectSearch } from './useDirectSearch'
import { t } from './i18n'

export function DirectModal({ onClose, onOpen }: { onClose: () => void; onOpen: (c: KchatChannel) => void }) {
  const { term, setTerm, results, busy, error, pick } = useDirectSearch(onOpen)
  return (
    <Modal title={t.newDirect} onClose={onClose} width={420}>
      <input autoFocus className="input" style={{ width: '100%' }} placeholder={t.searchPerson} value={term} onChange={(e) => setTerm(e.target.value)} />
      <div className="kc-results">
        {busy && <div className="kc-center"><Spinner /></div>}
        <ErrorBox error={error} />
        {results.map((u) => (
          <button key={u.id} className="side-item kc-user" onClick={() => void pick(u)}>
            <Avatar name={u.displayName || u.username} seed={u.id} size={24} />
            <span className="kc-name">{u.displayName || u.username}</span>
            <span className="kc-muted">@{u.username}</span>
          </button>
        ))}
        {!busy && term.trim().length >= 2 && !results.length && !error && <div className="kc-center kc-muted">{t.noResult}</div>}
      </div>
    </Modal>
  )
}
