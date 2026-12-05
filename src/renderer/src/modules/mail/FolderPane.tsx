import { useEffect, useState } from 'react'
import {
  Archive,
  ChevronDown,
  ChevronRight,
  File,
  Flag,
  Folder,
  FolderPlus,
  Hourglass,
  Inbox,
  PenSquare,
  RefreshCw,
  Reply,
  Send,
  ShieldAlert,
  Trash2,
  type LucideIcon
} from 'lucide-react'
import type { MailFolder, SpecialUse } from '@shared/types'
import { useAccounts, useSettings } from '@/core/store'
import { invoke } from '@/core/ipc'
import { toast } from '@/core/store'
import { Button, IconButton, Modal, Field, Spinner, useContextMenu } from '@/ui'
import { modKey } from '@/core/ipc'
import { parseKey, useMail } from './store'
import { t } from './i18n'
import { common } from '@/core/i18n'
import { REPLY_VIEW, useTracking } from './tracking'
import { t as tt } from './i18n-tracking'

export const FOLDER_ICONS: Record<SpecialUse, LucideIcon> = {
  inbox: Inbox,
  sent: Send,
  drafts: File,
  trash: Trash2,
  junk: ShieldAlert,
  archive: Archive,
  flagged: Flag,
  all: Folder
}

export const DRAG_MIME = 'application/x-nexus-mail'

// Sous-dossiers repliés par défaut ; ceux que l'utilisateur déplie sont mémorisés (par compte)
const EXPANDED_KEY = 'nexus.mail.expandedFolders'

function readExpanded(): Record<string, string[]> {
  try {
    const v = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Record<string, string[]>) : {}
  } catch {
    return {}
  }
}

function isExpanded(accountId: string, path: string): boolean {
  return readExpanded()[accountId]?.includes(path) ?? false
}

function setExpanded(accountId: string, path: string, open: boolean): void {
  const all = readExpanded()
  const list = new Set(all[accountId] ?? [])
  if (open) list.add(path)
  else list.delete(path)
  all[accountId] = [...list]
  localStorage.setItem(EXPANDED_KEY, JSON.stringify(all))
}

/** Le dossier `path` est-il un descendant de `folder` ? */
function containsFolder(folder: MailFolder, path: string): boolean {
  return folder.children.some((c) => c.path === path || containsFolder(c, path))
}

function FolderRow({ accountId, folder, depth }: { accountId: string; folder: MailFolder; depth: number }) {
  const { accountId: curAcc, folder: curFolder, selectFolder, moveTo } = useMail()
  const [open, setOpenState] = useState(() => isExpanded(accountId, folder.path))
  const setOpen = (v: boolean): void => {
    setOpenState(v)
    setExpanded(accountId, folder.path, v)
  }
  // Le dossier affiché reste visible : on déplie ses parents quand on y navigue
  const holdsActive = curAcc === accountId && !!curFolder && containsFolder(folder, curFolder)
  useEffect(() => {
    if (holdsActive) setOpenState(true)
  }, [holdsActive])
  const [over, setOver] = useState(false)
  const menu = useContextMenu()
  const Icon = folder.specialUse ? FOLDER_ICONS[folder.specialUse] : Folder
  const active = curAcc === accountId && curFolder === folder.path
  const hasChildren = folder.children.length > 0

  return (
    <>
      <button
        className={`side-item ${active ? 'active' : ''} ${over ? 'drop-target' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        disabled={folder.noselect}
        onClick={() => !folder.noselect && selectFolder(accountId, folder.path)}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG_MIME) || folder.noselect) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false)
          const data = JSON.parse(e.dataTransfer.getData(DRAG_MIME) || '{}') as { accountId?: string; keys?: string[] }
          if (!data.keys?.length || data.keys.some((k) => parseKey(k).accountId !== accountId)) {
            if (data.keys?.length) toast.error(new Error(t.moveAcrossAccounts))
            return
          }
          void moveTo(data.keys, folder.path)
        }}
        onContextMenu={menu.open([
          { label: t.newSubfolder, icon: FolderPlus, onClick: () => window.dispatchEvent(new CustomEvent('nexus:new-folder', { detail: { accountId, parent: folder } })) }
        ])}
      >
        {hasChildren ? (
          <span
            onClick={(e) => {
              e.stopPropagation()
              setOpen(!open)
            }}
            style={{ display: 'flex', marginLeft: -4 }}
          >
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </span>
        ) : null}
        <Icon size={15} />
        <span className="truncate">{folder.name}</span>
        {folder.unread > 0 && folder.specialUse !== 'sent' && folder.specialUse !== 'trash' && <span className="count">{folder.unread}</span>}
      </button>
      {menu.element}
      {open && folder.children.map((c) => <FolderRow key={c.path} accountId={accountId} folder={c} depth={depth + 1} />)}
    </>
  )
}

/** Vues du suivi des réponses d'un compte : « À répondre » et « En attente de réponse », avec leur compteur */
function ReplyViews({ accountId }: { accountId: string }) {
  const { accountId: curAcc, folder: curFolder, selectFolder } = useMail()
  const acc = useTracking((s) => s.state.accounts[accountId])
  const rows = [
    { folder: REPLY_VIEW.toReply, label: tt.toReply, icon: Reply, count: acc?.toReply.length ?? 0 },
    { folder: REPLY_VIEW.awaiting, label: tt.awaiting, icon: Hourglass, count: acc?.awaiting.length ?? 0 }
  ]
  return (
    <>
      {rows.map(({ folder, label, icon: Icon, count }) => (
        <button
          key={folder}
          className={`side-item ${curAcc === accountId && curFolder === folder ? 'active' : ''}`}
          style={{ paddingLeft: 8 }}
          onClick={() => selectFolder(accountId, folder)}
        >
          <Icon size={15} />
          <span className="truncate">{label}</span>
          {count > 0 && <span className="count">{count}</span>}
        </button>
      ))}
    </>
  )
}

function NewFolderDialog() {
  const [state, setState] = useState<{ accountId: string; parent?: MailFolder } | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const loadFolders = useMail((s) => s.loadFolders)
  useEffect(() => {
    const h = (e: Event): void => {
      setState((e as CustomEvent).detail)
      setName('')
    }
    window.addEventListener('nexus:new-folder', h)
    return () => window.removeEventListener('nexus:new-folder', h)
  }, [])
  if (!state) return null
  const submit = async (): Promise<void> => {
    if (!name.trim()) return
    setBusy(true)
    try {
      const path = state.parent ? `${state.parent.path}${state.parent.delimiter}${name.trim()}` : name.trim()
      await invoke('mail:createFolder', state.accountId, path)
      await loadFolders(state.accountId)
      setState(null)
    } catch (e) {
      toast.error(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={state.parent ? t.newFolderIn(state.parent.name) : t.newFolder}
      onClose={() => setState(null)}
      width={400}
      footer={
        <>
          <Button onClick={() => setState(null)}>{common.cancel}</Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            {t.create}
          </Button>
        </>
      }
    >
      <Field label={t.name}>
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </Field>
    </Modal>
  )
}

export function FolderPane() {
  const accounts = useAccounts().filter((a) => a.mail)
  const { folders, foldersError, loadFolders, openComposer } = useMail()
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [refreshing, setRefreshing] = useState(false)
  const tracking = useSettings().mail.replyTracking
  // Suivi des réponses : état relu à chaque montage ; les mises à jour arrivent par `tracking:changed` (modules/mail/tracking.ts)
  useEffect(() => {
    void useTracking.getState().load()
  }, [])

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    await Promise.all(accounts.map((a) => loadFolders(a.id)))
    await useMail.getState().loadMessages({ silent: true })
    setRefreshing(false)
  }

  return (
    <aside className="pane-side">
      <div className="pane-header drag" style={{ justifyContent: 'space-between' }}>
        <span />
        <div className="row no-drag" style={{ gap: 2 }}>
          <IconButton icon={RefreshCw} label={t.refresh} onClick={refresh} className={refreshing ? 'spinning' : ''} />
          <IconButton icon={PenSquare} label={t.newMessageHint(modKey)} onClick={() => openComposer({})} />
        </div>
      </div>
      <div className="pane-scroll">
        {accounts.map((a) => (
          <div className="side-section" key={a.id}>
            <div
              className="side-title"
              onClick={() => setCollapsed((c) => ({ ...c, [a.id]: !c[a.id] }))}
              onContextMenu={(e) => {
                e.preventDefault()
                window.dispatchEvent(new CustomEvent('nexus:new-folder', { detail: { accountId: a.id } }))
              }}
            >
              <span className="dot" style={{ background: a.color }} />
              <span className="truncate grow">{a.name}</span>
              {collapsed[a.id] ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            </div>
            {!collapsed[a.id] &&
              (folders[a.id] ? (
                <>
                  {tracking.enabled && !tracking.excludedAccounts.includes(a.id) && <ReplyViews accountId={a.id} />}
                  {folders[a.id].map((f) => <FolderRow key={f.path} accountId={a.id} folder={f} depth={0} />)}
                </>
              ) : foldersError[a.id] ? (
                <div className="error-box" style={{ margin: '4px 8px' }}>
                  {foldersError[a.id]}
                  <div style={{ marginTop: 6 }}>
                    <Button size="sm" onClick={() => loadFolders(a.id)}>
                      {common.retry}
                    </Button>
                  </div>
                </div>
              ) : (
                <div style={{ padding: '6px 12px' }}>
                  <Spinner size={14} />
                </div>
              ))}
          </div>
        ))}
      </div>
      <NewFolderDialog />
    </aside>
  )
}
