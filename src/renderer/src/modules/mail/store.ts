import { create } from 'zustand'
import type { MailAddress, MailFolder, MessageDetail, MessageSummary, MessageWindowContext, OutgoingAttachment, SpecialUse } from '@shared/types'
import { invoke } from '@/core/ipc'
import { toast, useApp } from '@/core/store'
import { isMessageWindow, navigateMain } from '@/core/window'
import { common, intlLocale } from '@/core/i18n'
import { t } from './i18n'
import { confirmDialog } from '@/ui'
import { FORWARD_PREFIX, REPLY_PREFIX, groupConversations, type Conversation } from './threads'
import { isReplyView, useTracking, viewItems } from './tracking'

/**
 * État du module Mail : compte/dossier courant, liste paginée, sélection, recherche et brouillon en cours.
 * Les composants restent simples : toute la logique de chargement est ici.
 */

export interface ComposerDraft {
  key: number
  accountId: string
  to: MailAddress[]
  cc: MailAddress[]
  bcc: MailAddress[]
  subject: string
  html: string
  attachments: OutgoingAttachment[]
  inReplyTo?: string
  references?: string[]
  replyTo?: { folder: string; uid: number }
  draft?: { folder: string; uid: number }
  mode: 'new' | 'reply' | 'replyAll' | 'forward' | 'draft'
  /** Réponse / transfert : adresses du message d'origine, pour choisir l'identité (alias) qui l'a reçu */
  preferFrom?: string[]
}

/** Portée de la recherche : dossier courant, boîte courante (sous-dossiers compris) ou toutes les boîtes */
export type SearchScope = 'folder' | 'mailbox' | 'all' | 'meaning'
const SCOPE_KEY = 'nexus.mail.searchScope'

/**
 * Identité d'un message : les UID se répètent d'un dossier et d'un compte à l'autre, la clé est donc composite.
 * Utilisée pour la sélection, le message ouvert, les UID masqués et le glisser-déposer.
 */
export const mkey = (m: { accountId: string; folder: string; uid: number }): string => `${m.accountId}|${m.folder}|${m.uid}`

export function parseKey(key: string): { accountId: string; folder: string; uid: number } {
  const a = key.indexOf('|')
  const b = key.lastIndexOf('|')
  return { accountId: key.slice(0, a), folder: key.slice(a + 1, b), uid: Number(key.slice(b + 1)) }
}

/** Regroupe des clés par (compte, dossier) */
function groupKeys(keys: string[]): { accountId: string; folder: string; uids: number[]; keys: string[] }[] {
  const groups = new Map<string, { accountId: string; folder: string; uids: number[]; keys: string[] }>()
  for (const k of keys) {
    const r = parseKey(k)
    const g = groups.get(`${r.accountId}|${r.folder}`) ?? { accountId: r.accountId, folder: r.folder, uids: [], keys: [] }
    g.uids.push(r.uid)
    g.keys.push(k)
    groups.set(`${r.accountId}|${r.folder}`, g)
  }
  return [...groups.values()]
}

function readScope(): SearchScope | undefined {
  try {
    const v = localStorage.getItem(SCOPE_KEY)
    return v === 'folder' || v === 'mailbox' || v === 'all' || v === 'meaning' ? v : undefined
  } catch {
    return undefined
  }
}

/** Choix mémorisé, sinon « Toutes les boîtes » si l'utilisateur a plusieurs comptes mail, sinon « Cette boîte » */
/** Recherche par sens offerte : activée dans les réglages, avec Ollama */
export function meaningAvailable(): boolean {
  const ai = useApp.getState().settings?.ai
  return ai?.provider === 'ollama' && !!ai.semantic?.enabled
}

export function effectiveScope(stored: SearchScope | undefined): SearchScope {
  if (stored && (stored !== 'meaning' || meaningAvailable())) return stored
  return useApp.getState().accounts.filter((a) => a.mail).length > 1 ? 'all' : 'mailbox'
}

interface MailState {
  accountId?: string
  folder: string
  folders: Record<string, MailFolder[]>
  foldersError: Record<string, string | undefined>
  messages: MessageSummary[]
  total: number
  nextOffset?: number
  loading: boolean
  loadingMore: boolean
  listError?: string
  selected: string[]
  openKey?: string
  query: string
  searchScope?: SearchScope
  searching: boolean
  composer: ComposerDraft | null
  /** Le compositeur ouvert contient des modifications non enregistrées (renseigné par le Composer) */
  composerDirty: boolean
  /** Incrémenté pour demander au compositeur ouvert de se montrer (rouvrir s'il est réduit ou masqué) */
  composerReveal: number
  setComposerDirty: (dirty: boolean) => void

  selectFolder: (accountId: string, folder: string) => void
  loadFolders: (accountId: string) => Promise<void>
  loadMessages: (opts?: { silent?: boolean }) => Promise<void>
  loadMore: () => Promise<void>
  search: (query: string) => Promise<void>
  setSearchScope: (scope: SearchScope) => void
  select: (keys: string[], open?: string) => void
  patchMessages: (keys: string[], patch: Partial<MessageSummary>) => void
  removeMessages: (keys: string[]) => void
  /** `exact` : ne touche que les messages indiqués (sinon toute la conversation, cf. `expandKeys`) */
  setFlags: (keys: string[], flags: { seen?: boolean; flagged?: boolean }, opts?: { exact?: boolean }) => Promise<void>
  moveTo: (keys: string[], target: string) => Promise<void>
  moveToSpecial: (keys: string[], use: SpecialUse) => Promise<void>
  /** `exact` : ne supprime que les messages indiqués (pas toute la conversation) */
  remove: (keys: string[], opts?: { exact?: boolean }) => Promise<void>
  openComposer: (draft: Partial<ComposerDraft> & { accountId?: string }) => void
  closeComposer: () => void
}

let composerKey = 0
/** Numéro du dernier chargement de liste lancé : une réponse plus ancienne n'écrase jamais une plus récente */
let listSeq = 0

/**
 * UID retirés localement (déplacés/supprimés) dont le serveur n'a peut-être pas encore pris acte :
 * masqués dans les listes rechargées entre-temps, pour éviter les messages « fantômes ».
 */
const hidden = new Set<string>()
const hkey = (accountId: string, folder: string, uid: number): string => mkey({ accountId, folder, uid })

function visible(accountId: string, folder: string, list: MessageSummary[]): MessageSummary[] {
  // En mode conversations la liste contient aussi des messages d'autres dossiers : chacun est testé avec son propre dossier
  const present = new Set(list.map((m) => hkey(m.accountId, m.folder, m.uid)))
  // Le serveur ne renvoie plus ces UID : inutile de continuer à les masquer
  for (const k of [...hidden]) if (k.startsWith(`${accountId}|${folder}|`) && !present.has(k)) hidden.delete(k)
  return list.filter((m) => !hidden.has(hkey(m.accountId, m.folder, m.uid)))
}

export function findSpecial(folders: MailFolder[] | undefined, use: SpecialUse): MailFolder | undefined {
  for (const f of folders ?? []) {
    if (f.specialUse === use) return f
    const child = findSpecial(f.children, use)
    if (child) return child
  }
  return undefined
}

// ───────────────────────────── Conversations ─────────────────────────────

/** Regroupement actif : réglage activé et pas de recherche en cours (les résultats multi-dossiers restent à plat) */
export function threadingActive(): boolean {
  // Vues du suivi des réponses : un message par ligne (le message à répondre ou à relancer), pas le fil
  const { query, folder } = useMail.getState()
  return (useApp.getState().settings?.mail.threading ?? true) && !query.trim() && !isReplyView(folder)
}

let convCache: { messages: MessageSummary[]; folder: string; accountId?: string; threading: boolean; value: Conversation[] } | undefined

/** Conversations de la liste courante (mémorisées tant que la liste ne change pas) */
export function currentConversations(): Conversation[] {
  const { messages, folder, accountId } = useMail.getState()
  const threading = threadingActive()
  const c = convCache
  if (c && c.messages === messages && c.folder === folder && c.accountId === accountId && c.threading === threading) return c.value
  const value = groupConversations(messages, folder, accountId, threading)
  convCache = { messages, folder, accountId, threading, value }
  return value
}

/** Conversation contenant le message `key` (pour le lecteur) */
export function conversationOf(key: string | undefined): Conversation | undefined {
  if (key === undefined) return undefined
  return currentConversations().find((c) => c.messages.some((m) => mkey(m) === key))
}

/**
 * Règle des actions groupées : une action sur une conversation (archiver, supprimer, déplacer, suivre, lu/non lu)
 * s'applique à ses messages situés dans le DOSSIER COURANT, jamais aux copies d'autres dossiers (Envoyés, Corbeille…).
 */
export function expandKeys(keys: string[]): string[] {
  if (!threadingActive()) return keys
  const convs = currentConversations()
  const out = new Set<string>()
  for (const k of keys) {
    const c = convs.find((x) => x.messages.some((m) => mkey(m) === k))
    if (c) for (const m of c.inFolder) out.add(mkey(m))
    else out.add(k)
  }
  return [...out]
}

export const useMail = create<MailState>((set, get) => ({
  folder: 'INBOX',
  folders: {},
  foldersError: {},
  messages: [],
  total: 0,
  loading: false,
  loadingMore: false,
  selected: [],
  query: '',
  searchScope: readScope(),
  searching: false,
  composer: null,
  composerDirty: false,
  composerReveal: 0,

  selectFolder: (accountId, folder) => {
    set({ accountId, folder, messages: [], selected: [], openKey: undefined, query: '', nextOffset: undefined, total: 0 })
    void get().loadMessages()
  },

  loadFolders: async (accountId) => {
    try {
      const list = await invoke('mail:listFolders', accountId)
      set((s) => ({ folders: { ...s.folders, [accountId]: list }, foldersError: { ...s.foldersError, [accountId]: undefined } }))
    } catch (e) {
      set((s) => ({ foldersError: { ...s.foldersError, [accountId]: (e as Error).message } }))
    }
  },

  loadMessages: async ({ silent } = {}) => {
    // Fenêtre message : pas de dossier à recharger, on relit la conversation (après une erreur d'écriture)
    if (isMessageWindow) return reloadConversation()
    const { accountId, folder, query } = get()
    if (!accountId) return
    if (query) return get().search(query)
    if (isReplyView(folder)) {
      // Vue du suivi des réponses : état déjà calculé, puis nouveau balayage (limité côté processus principal)
      await useTracking.getState().load()
      applyReplyView()
      void useTracking.getState().refresh(accountId)
      return
    }
    if (!silent) set({ loading: true, listError: undefined })
    const seq = ++listSeq
    try {
      const pageSize = useApp.getState().settings?.mail.pageSize ?? 50
      // En rafraîchissement silencieux, on recharge au moins autant de messages qu'affichés
      const limit = silent ? Math.max(pageSize, get().messages.length) : pageSize
      const page = await invoke('mail:listMessages', { accountId, folder, offset: 0, limit, threading: threadingActive() })
      if (seq !== listSeq || get().accountId !== accountId || get().folder !== folder) return
      set({ messages: visible(accountId, folder, page.messages), total: page.total, nextOffset: page.nextOffset, listError: undefined })
    } catch (e) {
      if (seq === listSeq) set({ listError: (e as Error).message })
    } finally {
      if (seq === listSeq) set({ loading: false })
    }
  },

  loadMore: async () => {
    const { accountId, folder, nextOffset, loadingMore, query, messages } = get()
    if (!accountId || nextOffset === undefined || loadingMore || query || messages.length === 0) return
    set({ loadingMore: true })
    try {
      const pageSize = useApp.getState().settings?.mail.pageSize ?? 50
      // Pagination par UID : insensible aux suppressions et arrivées depuis le premier chargement
      const beforeUid = Math.min(...messages.filter((m) => m.folder === folder).map((m) => m.uid))
      const page = await invoke('mail:listMessages', { accountId, folder, offset: nextOffset, limit: pageSize, beforeUid, threading: threadingActive() })
      if (get().accountId !== accountId || get().folder !== folder) return
      const known = new Set(get().messages.map(mkey))
      const fresh = page.messages.filter((m) => !known.has(mkey(m)) && !hidden.has(mkey(m)))
      set((s) => ({ messages: [...s.messages, ...fresh], nextOffset: page.nextOffset }))
    } catch (e) {
      toast.error(e)
    } finally {
      set({ loadingMore: false })
    }
  },

  search: async (query) => {
    const { accountId } = get()
    // Depuis une vue du suivi des réponses, la recherche porte sur la boîte (la vue n'est pas un dossier du serveur)
    const replyView = isReplyView(get().folder)
    const folder = replyView ? 'INBOX' : get().folder
    set({ query })
    if (!accountId) return
    if (!query.trim()) {
      set({ searching: false })
      return get().loadMessages()
    }
    const scope = effectiveScope(get().searchScope)
    set({ searching: true, listError: undefined })
    const stale = (): boolean => get().query !== query || effectiveScope(get().searchScope) !== scope
    try {
      let results: MessageSummary[]
      if (scope === 'meaning') {
        // Index local, tous les comptes indexés : seuls les messages assez proches du sens reviennent ; la liste les range par date comme les autres recherches
        results = await invoke('mail:searchMeaning', query)
        if (stale()) return
      } else if (scope === 'all') {
        const accounts = useApp.getState().accounts.filter((a) => a.mail)
        const settled = await Promise.allSettled(accounts.map((a) => invoke('mail:search', { accountId: a.id, folder: 'INBOX', query, scope: 'mailbox' })))
        if (stale()) return
        results = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
        const failed = settled.flatMap((r, i) => (r.status === 'rejected' ? [accounts[i].name || accounts[i].mail?.email || accounts[i].id] : []))
        if (failed.length === settled.length && failed.length > 0) throw (settled[0] as PromiseRejectedResult).reason
        if (failed.length) toast.error(new Error(t.incompleteSearch(failed.join(', '))))
        results.sort((x, y) => y.date - x.date)
        results = results.slice(0, 200)
      } else {
        results = await invoke('mail:search', { accountId, folder, query, scope: scope === 'folder' && !replyView ? 'folder' : 'mailbox' })
        if (stale()) return
      }
      results = results.filter((m) => !hidden.has(mkey(m)))
      set({ messages: results, nextOffset: undefined, total: results.length })
    } catch (e) {
      if (!stale()) set({ listError: (e as Error).message })
    } finally {
      if (!stale()) set({ searching: false })
    }
  },

  setSearchScope: (scope) => {
    try {
      localStorage.setItem(SCOPE_KEY, scope)
    } catch {
      /* stockage indisponible : le choix vaut pour la session */
    }
    set({ searchScope: scope })
    const { query } = get()
    if (query.trim()) void get().search(query)
  },

  select: (keys, open) => set({ selected: keys, openKey: open ?? (keys.length === 1 ? keys[0] : get().openKey) }),

  patchMessages: (keys, patch) => {
    const set_ = new Set(keys)
    set((s) => ({ messages: s.messages.map((m) => (set_.has(mkey(m)) ? { ...m, ...patch } : m)) }))
  },

  removeMessages: (keys) => {
    const gone = new Set(keys)
    const { messages, openKey } = get()
    for (const k of keys) hidden.add(k)
    // Sélectionne la conversation suivante (ou le message suivant hors regroupement) pour enchaîner le tri rapidement
    let nextOpen: string | undefined
    if (openKey !== undefined && gone.has(openKey)) {
      const convs = currentConversations()
      const alive = (c: Conversation): string | undefined => c.inFolder.filter((m) => !gone.has(mkey(m))).map(mkey).pop()
      const idx = convs.findIndex((c) => c.messages.some((m) => mkey(m) === openKey))
      const cands = idx < 0 ? [] : [convs[idx], ...convs.slice(idx + 1), ...convs.slice(0, idx).reverse()]
      for (const c of cands) {
        nextOpen = alive(c)
        if (nextOpen) break
      }
    } else nextOpen = openKey
    set({
      messages: messages.filter((m) => !gone.has(mkey(m))),
      selected: nextOpen !== undefined ? [nextOpen] : [],
      openKey: nextOpen,
      total: Math.max(0, get().total - keys.length)
    })
  },

  setFlags: async (keys, flags, opts) => {
    if (!opts?.exact) keys = expandKeys(keys)
    if (keys.length === 0) return
    adjustUnread(keys, flags.seen)
    get().patchMessages(keys, flags)
    for (const g of groupKeys(keys)) {
      try {
        await invoke('mail:setFlags', g.accountId, g.folder, g.uids, flags)
      } catch (e) {
        toast.error(e)
        void get().loadMessages({ silent: true })
      }
    }
  },

  moveTo: async (keys, target) => {
    keys = expandKeys(keys)
    const groups = groupKeys(keys).filter((g) => g.folder !== target)
    if (groups.length === 0) return
    if (new Set(groups.map((g) => g.accountId)).size > 1) {
      toast.error(new Error(t.moveAcrossAccountsImpossible))
      return
    }
    get().removeMessages(groups.flatMap((g) => g.keys))
    const accountId = groups[0].accountId
    for (const g of groups) {
      try {
        await invoke('mail:move', accountId, g.folder, g.uids, target)
      } catch (e) {
        for (const k of g.keys) hidden.delete(k)
        toast.error(e)
        void get().loadMessages()
      }
    }
    void get().loadFolders(accountId)
  },

  moveToSpecial: async (keys, use) => {
    const { folders } = get()
    keys = expandKeys(keys)
    const byAccount = new Map<string, string[]>()
    for (const k of keys) {
      const acc = parseKey(k).accountId
      byAccount.set(acc, [...(byAccount.get(acc) ?? []), k])
    }
    for (const [acc, list] of byAccount) {
      const target = findSpecial(folders[acc], use)
      if (!target) {
        toast.error(new Error(use === 'archive' ? t.noArchiveFolder : t.folderNotFound(use)))
        continue
      }
      await get().moveTo(list, target.path)
    }
  },

  remove: async (keys, opts) => {
    const { folders } = get()
    if (!opts?.exact) keys = expandKeys(keys)
    if (keys.length === 0) return
    const groups = groupKeys(keys)
    // Dans la corbeille (ou sans corbeille), la suppression est définitive : on demande confirmation
    const permanent = groups.some((g) => {
      const trash = findSpecial(folders[g.accountId], 'trash')
      return !trash || trash.path === g.folder
    })
    if (permanent) {
      const n = keys.length
      const ok = await confirmDialog({
        title: n > 1 ? t.deletePermanentlyMany(n) : t.deletePermanentlyOne,
        message: t.irreversible,
        confirmLabel: common.delete,
        danger: true
      })
      if (!ok) return
    }
    get().removeMessages(keys)
    for (const g of groups) {
      try {
        await invoke('mail:delete', g.accountId, g.folder, g.uids)
        void get().loadFolders(g.accountId)
      } catch (e) {
        for (const k of g.keys) hidden.delete(k)
        toast.error(e)
        void get().loadMessages()
      }
    }
  },

  openComposer: (draft) => {
    // Fenêtre message : le compositeur n'existe que dans la fenêtre principale (« Écrire à… » d'un menu d'adresse)
    if (isMessageWindow) {
      const to = draft.to?.[0]
      const accountId = draft.accountId ?? get().accountId
      void navigateMain('mail', {
        action: 'compose',
        ...(accountId ? { accountId } : {}),
        ...(to ? { to: to.address, ...(to.name ? { name: to.name } : {}) } : {})
      }).catch(toast.error)
      return
    }
    const accounts = useApp.getState().accounts.filter((a) => a.mail)
    const accountId = draft.accountId ?? get().accountId ?? accounts[0]?.id
    if (!accountId) {
      toast.error(new Error(t.addMailAccountFirst))
      return
    }
    const open = (): void =>
      set({
        composerDirty: false,
        composer: {
          key: ++composerKey,
          accountId,
          to: [],
          cc: [],
          bcc: [],
          subject: '',
          html: '',
          attachments: [],
          mode: 'new',
          ...draft
        }
      })
    // Un message est en cours de rédaction : ne le remplacer qu'avec l'accord de l'utilisateur
    if (get().composer && get().composerDirty) {
      void confirmDialog({
        title: t.abandonCurrentTitle,
        message: t.abandonCurrentMessage,
        confirmLabel: t.abandon,
        danger: true
      }).then((ok) => {
        if (ok) open()
        else set({ composerReveal: get().composerReveal + 1 })
      })
      return
    }
    open()
  },

  setComposerDirty: (composerDirty) => set({ composerDirty }),

  closeComposer: () => set({ composer: null, composerDirty: false })
}))

// ───────────────────────────── Fenêtre message ─────────────────────────────

/**
 * Amorce le store d'une fenêtre message avec la conversation reçue du processus principal (shell/MessageWindow.tsx).
 * Message ouvert : `preferKey` s'il est encore là, sinon la clé du contexte, sinon le dernier message du dossier.
 */
export function seedMessageWindow(ctx: MessageWindowContext, preferKey?: string): void {
  const has = (k: string | undefined): k is string => k !== undefined && ctx.messages.some((m) => mkey(m) === k)
  const key = has(preferKey) ? preferKey : has(ctx.key) ? ctx.key : ctx.messages.filter((m) => m.accountId === ctx.accountId && m.folder === ctx.folder).map(mkey).pop()
  for (const m of ctx.messages) hidden.delete(mkey(m))
  useMail.setState({ accountId: ctx.accountId, folder: ctx.folder, messages: ctx.messages, total: ctx.messages.length, selected: key !== undefined ? [key] : [], openKey: key, query: '' })
}

/**
 * Fenêtre message : « recharger » = reprendre le contexte tenu par le processus principal (état confirmé par le serveur,
 * `patchMessageWindows` de main/windows.ts), ce qui annule une mise à jour optimiste que le serveur a refusée.
 * Jamais le dossier entier : la fenêtre agirait sur des messages sans rapport avec elle.
 */
async function reloadConversation(): Promise<void> {
  const ctx = await invoke('window:context')
  if (ctx) seedMessageWindow(ctx, useMail.getState().openKey)
}

/** Met à jour localement le compteur de non-lus des dossiers concernés (avant confirmation serveur) ; à appeler avant de modifier les messages */
function adjustUnread(keys: string[], seen: boolean | undefined): void {
  if (seen === undefined) return
  const { messages, folders } = useMail.getState()
  const wanted = new Set(keys)
  const deltas = new Map<string, number>()
  for (const m of messages) {
    if (!wanted.has(mkey(m)) || m.seen === seen) continue
    const id = `${m.accountId}|${m.folder}`
    deltas.set(id, (deltas.get(id) ?? 0) + (seen ? -1 : 1))
  }
  if (!deltas.size) return
  const next = { ...folders }
  for (const [id, delta] of deltas) {
    const i = id.indexOf('|')
    const accountId = id.slice(0, i)
    const folder = id.slice(i + 1)
    const walk = (list: MailFolder[]): MailFolder[] =>
      list.map((f) => (f.path === folder ? { ...f, unread: Math.max(0, f.unread + delta) } : { ...f, children: walk(f.children) }))
    next[accountId] = walk(next[accountId] ?? [])
  }
  useMail.setState({ folders: next })
}

// ───────────────────────────── Réponses / transferts ─────────────────────────────

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function addrHtml(list: MailAddress[]): string {
  return list.map((a) => escapeHtml(a.name ? `${a.name} <${a.address}>` : a.address)).join(', ')
}

export function quoteBody(m: MessageDetail, sanitize: (html: string) => string): string {
  if (m.html) return sanitize(m.html)
  return `<div style="white-space:pre-wrap">${escapeHtml(m.text ?? '')}</div>`
}

/**
 * Adresses du message d'origine qui peuvent être l'une de nos identités : l'expéditeur (réponse à un message
 * envoyé par nous), puis les destinataires directs, puis la copie. Le compositeur prend la première qui correspond.
 */
function originAddresses(m: MessageDetail): string[] {
  return [...m.from, ...m.to, ...m.cc].map((a) => a.address.toLowerCase())
}

/**
 * `sentByMe` : le message vient de nous de façon sûre (dossier « Envoyés », ou expéditeur = adresse principale d'un compte).
 * Une adresse de signature seule ne suffit pas : ce peut être une adresse partagée (info@…) qui nous écrit.
 */
export function buildReply(
  m: MessageDetail,
  mode: 'reply' | 'replyAll',
  myAddresses: string[],
  sanitize: (html: string) => string,
  sentByMe = false
): Partial<ComposerDraft> {
  const mine = new Set(myAddresses.map((a) => a.toLowerCase()))
  const dedupe = (list: MailAddress[], seen: Set<string>): MailAddress[] =>
    list.filter((a) => {
      const k = a.address.toLowerCase()
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  // Réponse à un message envoyé par nous (copie « Envoyés ») : les destinataires d'origine, pas nous-mêmes
  const othersInTo = m.to.filter((a) => !mine.has(a.address.toLowerCase()))
  const fromMe = sentByMe && m.from.some((a) => mine.has(a.address.toLowerCase())) && othersInTo.length > 0
  const primary = fromMe ? m.to : m.replyTo.length ? m.replyTo : m.from
  const to = dedupe(primary.filter((a) => !mine.has(a.address.toLowerCase())), new Set())
  let cc: MailAddress[] = []
  if (mode === 'replyAll') {
    cc = dedupe(fromMe ? m.cc : [...m.to, ...m.cc], new Set([...to.map((a) => a.address.toLowerCase()), ...mine]))
  }
  const date = new Date(m.date).toLocaleString(intlLocale(), { dateStyle: 'full', timeStyle: 'short' })
  const who = m.from[0] ? addrHtml([m.from[0]]) : t.theSender
  return {
    accountId: m.accountId,
    mode,
    to: to.length ? to : primary,
    cc,
    subject: REPLY_PREFIX.test(m.subject) ? m.subject : `${t.replyPrefix}${m.subject}`,
    inReplyTo: m.messageId,
    references: [...m.references, ...(m.messageId ? [m.messageId] : [])],
    replyTo: { folder: m.folder, uid: m.uid },
    preferFrom: originAddresses(m),
    html: `<p><br></p><p><br></p><div class="nexus-quote-header">${t.quoteHeader(escapeHtml(date), who)}</div><blockquote type="cite" style="margin:0 0 0 .8ex;border-left:2px solid #ccc;padding-left:1ex">${quoteBody(m, sanitize)}</blockquote>`
  }
}

export function buildForward(m: MessageDetail, sanitize: (html: string) => string): Partial<ComposerDraft> {
  const date = new Date(m.date).toLocaleString(intlLocale(), { dateStyle: 'full', timeStyle: 'short' })
  const header = [
    t.fwdMarker,
    `${t.fwdFrom} ${addrHtml(m.from)}`,
    `${t.fwdDate} ${escapeHtml(date)}`,
    `${t.fwdSubject} ${escapeHtml(m.subject)}`,
    `${t.fwdTo} ${addrHtml(m.to)}`,
    ...(m.cc.length ? [`${t.fwdCc} ${addrHtml(m.cc)}`] : [])
  ].join('<br>')
  return {
    accountId: m.accountId,
    mode: 'forward',
    preferFrom: originAddresses(m),
    subject: FORWARD_PREFIX.test(m.subject) ? m.subject : `${t.forwardPrefix}${m.subject}`,
    // L'en-tête de transfert sert de limite : signature insérée avant, assistant IA sans effet après
    html: `<p><br></p><p><br></p><div class="nexus-quote-header">${header}</div><br>${quoteBody(m, sanitize)}`
  }
}

// ───────────────────────────── Suivi des réponses ─────────────────────────────

/** Remplit la liste avec les éléments de la vue « À répondre » / « En attente de réponse » ouverte */
export function applyReplyView(): void {
  const { accountId, folder, query } = useMail.getState()
  if (!accountId || !isReplyView(folder) || query.trim()) return
  const state = useTracking.getState().state
  const messages = visible(accountId, folder, viewItems(state, accountId, folder).map((i) => i.message))
  useMail.setState({ messages, total: messages.length, nextOffset: undefined, loading: false, listError: state.accounts[accountId]?.error })
}
useTracking.subscribe((s, prev) => {
  if (s.state !== prev.state) applyReplyView()
})
