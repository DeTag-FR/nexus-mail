import type { Lang } from './i18n'
/**
 * Contrat IPC : la liste exhaustive des appels que l'interface peut faire au processus principal.
 *
 * Ajouter une fonctionnalité =
 *   1. déclarer le canal ici (`domaine:action`)
 *   2. implémenter le handler dans un service de `src/main/services/**` et l'exporter dans son `handlers`
 *   3. l'appeler côté interface avec `invoke('domaine:action', ...)` (src/renderer/src/core/ipc.ts)
 *
 * TypeScript garantit que les trois restent synchronisés.
 */
import type {
  UpdateStatus,
  ReplyTrackAction,
  ReplyTrackSentMark,
  ReplyTrackState,
  AiChatRequest,
  Account,
  AccountInput,
  AddressBook,
  AppSettings,
  CalendarEvent,
  CalendarInfo,
  ConnectionTestResult,
  Contact,
  ContactInput,
  EventDeleteInput,
  EventInput,
  EventRangeQuery,
  FlagChange,
  IkAutoReply,
  AiAgentRequest,
  AiAgentResult,
  AiDiagnostic,
  AiModel,
  AiProduct,
  AiRequest,
  AiSettings,
  IkConnectInput,
  IkConnectResult,
  IkAccessCheck, IkDiscovery,
  IkMailbox,
  IkMailboxInfo,
  IkSignatures,
  IkSnippet,
  MailFolder,
  MailQuery,
  MailSearchQuery,
  MessageDetail,
  InviteInfo,
  InviteResponse,
  InviteRespondOptions,
  MessagePage,
  SpamBadge,
  SpamCheckRef,
  SpamCheckResult,
  SpamMoved,
  TriageBadge,
  SemanticState,
  MessageSummary,
  MessageWindowContext,
  OutgoingAttachment,
  OutgoingMessage,
  ProviderPreset,
  KchatChannel,
  KchatPost,
  KchatPostPage,
  KchatSession,
  KchatUser,
  KdriveDrive,
  KdriveFile,
  KdrivePage,
  KdrivePickedFile,
  KdriveProgress,
  KdriveUploadFile,
  ShortLink,
  ShortLinkQuota,
  SwissTransferAccount,
  SwissTransferFile,
  SwissTransferInput,
  SwissTransferResult,
  Task,
  TaskInput,
  TaskList
} from './types'

export interface IpcContract {
  // Application
  'app:getSettings': () => AppSettings
  'app:updateSettings': (patch: DeepPartial<AppSettings>) => AppSettings
  'app:openExternal': (url: string) => void
  'app:platform': () => string
  /** Pastille de l'icône (Dock macOS / barre des tâches Linux) : total des non-lus */
  'app:setBadge': (count: number) => void
  'app:updateStatus': () => UpdateStatus
  /** Recherche immédiate d'une nouvelle version */
  'app:checkUpdates': () => UpdateStatus
  /** Windows : redémarre et installe la version téléchargée ; macOS : ouvre le téléchargement */
  'app:installUpdate': () => void
  /** Affiche une notification d'essai (sur macOS, la première déclenche la demande d'autorisation) */
  'app:testNotification': () => { ok: boolean; error?: string }
  /** Ouvre les réglages de notifications du système (macOS : Réglages Système, Windows : Paramètres) */
  'app:openNotificationSettings': () => void

  // Fenêtres secondaires — main/windows.ts
  /** Ouvre le message (ou sa conversation) dans sa propre fenêtre ; s'il est déjà ouvert, met sa fenêtre au premier plan */
  'window:openMessage': (ctx: MessageWindowContext) => void
  /** Fenêtre message : son contexte (null dans la fenêtre principale) */
  'window:context': () => MessageWindowContext | null
  /** Ferme la fenêtre message appelante (sans effet pour la principale) */
  'window:close': () => void
  /** Montre la fenêtre principale et y navigue : compositeur, contacts, calendrier, assistant n'existent que là */
  'window:navigateMain': (module: string, params?: Record<string, string | number>) => void

  // Comptes
  'accounts:list': () => Account[]
  'accounts:save': (input: AccountInput) => Account
  'accounts:remove': (id: string) => void
  'accounts:test': (input: AccountInput) => ConnectionTestResult
  'accounts:presets': () => ProviderPreset[]

  // Mail
  'mail:listFolders': (accountId: string) => MailFolder[]
  'mail:listMessages': (query: MailQuery) => MessagePage
  'mail:search': (query: MailSearchQuery) => MessageSummary[]
  /** Recherche par sens (index local, services/mail/semantic.ts) dans tous les comptes indexés (50 au plus, au-dessus du seuil de proximité) ; drapeaux non connus */
  'mail:searchMeaning': (query: string) => MessageSummary[]
  'mail:getMessage': (accountId: string, folder: string, uid: number) => MessageDetail
  'mail:setFlags': (accountId: string, folder: string, uids: number[], flags: FlagChange) => void
  'mail:move': (accountId: string, folder: string, uids: number[], target: string) => void
  'mail:delete': (accountId: string, folder: string, uids: number[]) => void
  'mail:createFolder': (accountId: string, path: string) => void
  'mail:send': (message: OutgoingMessage) => void
  /** Renvoie l'emplacement du brouillon enregistré (pour le remplacer à la sauvegarde suivante) */
  'mail:saveDraft': (message: OutgoingMessage) => { folder: string; uid: number } | null
  'mail:saveAttachment': (accountId: string, folder: string, uid: number, index: number) => string | null
  'mail:openAttachment': (accountId: string, folder: string, uid: number, index: number) => void
  'mail:pickAttachments': () => OutgoingAttachment[]
  'mail:getAttachmentsForForward': (accountId: string, folder: string, uid: number) => OutgoingAttachment[]

  // Invitations iCalendar reçues par mail (iMIP) — services/invites.ts
  /** Invitation contenue dans le message (partie text/calendar ou pièce .ics), sinon null */
  'mail:getInvite': (accountId: string, folder: string, uid: number) => InviteInfo | null
  /** REQUEST : enregistre (ou retire, si refus) l'événement dans le calendrier, puis envoie la réponse METHOD:REPLY si demandé */
  'mail:respondInvite': (accountId: string, folder: string, uid: number, response: InviteResponse, opts: InviteRespondOptions) => InviteInfo
  /** CANCEL : retire l'événement (ou l'occurrence) ; REPLY : met à jour le statut du participant ; PUBLISH : ajoute au calendrier */
  'mail:applyInvite': (accountId: string, folder: string, uid: number, opts?: { calendarId?: string; force?: boolean }) => InviteInfo

  // Contacts (CardDAV)
  'contacts:listBooks': () => AddressBook[]
  'contacts:list': (refresh?: boolean) => Contact[]
  'contacts:save': (addressBookId: string, contact: ContactInput) => Contact
  'contacts:remove': (contact: Pick<Contact, 'id' | 'etag' | 'addressBookId'>) => void
  /** Déplace un contact vers un autre carnet du même compte (création puis suppression de l'original) */
  'contacts:move': (contactId: string, addressBookId: string) => Contact
  /** Copie un contact vers un autre carnet du même compte, sous un nouvel UID */
  'contacts:copy': (contactId: string, addressBookId: string) => Contact
  'contacts:autocomplete': (query: string) => { name?: string; address: string }[]

  // Calendrier (CalDAV)
  'calendar:listCalendars': (refresh?: boolean) => CalendarInfo[]
  'calendar:listEvents': (query: EventRangeQuery) => CalendarEvent[]
  'calendar:saveEvent': (input: EventInput) => CalendarEvent
  'calendar:deleteEvent': (input: EventDeleteInput) => void

  // Tâches (CalDAV VTODO)
  'tasks:listLists': (refresh?: boolean) => TaskList[]
  /** Tâches ouvertes + terminées depuis 30 jours ; `listId` absent = toutes les listes */
  'tasks:list': (listId?: string) => Task[]
  'tasks:save': (input: TaskInput) => Task
  'tasks:delete': (input: { listId: string; id: string; etag?: string }) => void

  // API Infomaniak (administration de la boîte : signatures, répondeur, modèles…)
  /** Jeton saisi, ou à défaut celui déjà enregistré pour `accountId` */
  // Assistant IA
  /** Suivi des réponses (services/mail/tracking.ts) : état calculé au dernier balayage */
  'tracking:state': () => ReplyTrackState
  /** auto : balayage limité à un par minute et par compte ; force : balayage immédiat ; local : recalcul sans réseau */
  'tracking:refresh': (accountId?: string, mode?: 'auto' | 'force' | 'local') => ReplyTrackState
  'tracking:action': (accountId: string, key: string, action: ReplyTrackAction) => ReplyTrackState
  /** Suivi manuel d'un message : `conversationIds` = Message-ID connus de sa conversation */
  'tracking:track': (message: MessageSummary, conversationIds: string[]) => ReplyTrackState
  'tracking:markSent': (mark: ReplyTrackSentMark) => void
  /** Repérage des spams (services/mail/spam.ts) : verdicts à montrer, par clé `compte|Message-ID` (shared/spam.ts) */
  /** « Est-ce un spam ? » demandé pour un message (l'utilisateur déclenche l'envoi à l'IA) */
  'spam:check': (message: SpamCheckRef) => SpamCheckResult
  'spam:state': () => Record<string, SpamBadge>
  /** « Ce n'est pas un spam » : le verdict n'est plus montré ; renvoie les verdicts restants */
  'spam:dismiss': (key: string) => Record<string, SpamBadge>
  /** Tri des mails (services/mail/triage.ts) : verdicts à montrer, par clé `compte|Message-ID|empreinte` (shared/spam.ts) */
  'triage:state': () => Record<string, TriageBadge>
  /** Écarte le badge d'un message ; renvoie les verdicts restants */
  'triage:dismiss': (key: string) => Record<string, TriageBadge>
  /** Trie maintenant les derniers messages de la Réception d'un compte ; renvoie le nombre de messages mis en file */
  'triage:run': (accountId: string) => number
  /** Recherche par sens : état de l'index, indexation immédiate (derniers messages de la Réception), effacement de l'index */
  'semantic:state': () => SemanticState
  'semantic:run': () => void
  'semantic:clear': () => SemanticState
  'ai:products': (accountId?: string) => AiProduct[]
  'ai:models': (settings?: Partial<AiSettings>) => AiModel[]
  'ai:run': (request: AiRequest) => string
  /** Assistant à outils (Ollama) : cherche lui-même dans les mails, fichiers, discussions, agenda et tâches ; ses écritures ne sont que des PROPOSITIONS */
  'ai:agent': (request: AiAgentRequest) => AiAgentResult
  /** Exécute une proposition de l'assistant après confirmation de l'utilisateur (tâche, événement ou brouillon de réponse) ; une seule fois */
  'ai:agentApply': (proposalId: string) => void
  /** Réglages › Assistant IA › Diagnostic : appel d'outils, JSON imposé, embeddings, rerank, recherche kDrive (Infomaniak) */
  'ai:diagnose': () => AiDiagnostic
  /** Assistant : réponse au dernier message de la conversation (avec la discussion jointe éventuelle) */
  'ai:chat': (request: AiChatRequest) => string

  'infomaniak:listMailboxes': (auth: { token?: string; accountId?: string }) => IkMailbox[]
  /** Vérifie, en lecture seule, les accès du jeton pour chaque fonction (avant la configuration) */
  'infomaniak:checkAccess': (token: string) => IkAccessCheck[]
  'infomaniak:discover': (token: string) => IkDiscovery
  'infomaniak:connect': (input: IkConnectInput) => IkConnectResult
  'infomaniak:mailboxInfo': (accountId: string) => IkMailboxInfo
  'infomaniak:signatures': (accountId: string) => IkSignatures
  'infomaniak:snippets': (accountId: string) => IkSnippet[]
  'infomaniak:saveSnippet': (accountId: string, snippet: Partial<IkSnippet>) => IkSnippet
  'infomaniak:deleteSnippet': (accountId: string, id: string) => void
  'infomaniak:autoReplies': (accountId: string) => IkAutoReply[]
  'infomaniak:saveAutoReply': (accountId: string, reply: Partial<IkAutoReply> & { name: string; message: string }) => IkAutoReply
  'infomaniak:setAutoReplyActive': (accountId: string, id: number, active: boolean) => void
  'infomaniak:blockSender': (accountId: string, address: string) => void
  'infomaniak:updateSenders': (accountId: string, lists: { authorized?: string[]; blocked?: string[] }) => void
  'infomaniak:emptyFolder': (accountId: string, which: 'spam' | 'trash') => void

  // Liens courts chk.me (API Infomaniak /2/url-shortener)
  'shortener:create': (url: string, expiresAt?: number) => ShortLink
  'shortener:list': (search?: string) => ShortLink[]
  'shortener:quota': () => ShortLinkQuota

  // SwissTransfer (API swisstransfer.infomaniak.com/api/1, jeton Infomaniak)
  'swisstransfer:accounts': () => SwissTransferAccount[]
  'swisstransfer:pickFiles': () => SwissTransferFile[]
  'swisstransfer:send': (input: SwissTransferInput) => SwissTransferResult
  'swisstransfer:cancel': (uploadId: string) => void

  // kChat (API Mattermost v4 sur <team>.kchat.infomaniak.com)
  /** Vérifie l'espace et le jeton ; `team` absent = espace enregistré */
  'kchat:connect': (team?: string, accountId?: string) => KchatSession
  'kchat:channels': () => KchatChannel[]
  'kchat:posts': (channelId: string, before?: string) => KchatPostPage
  'kchat:thread': (rootId: string) => KchatPostPage
  /** `files` : fichiers choisis via `kchat:pickFiles` (chemin) ou collés/déposés (base64), 10 au plus */
  'kchat:send': (channelId: string, message: string, rootId?: string, files?: OutgoingAttachment[]) => KchatPost
  'kchat:pickFiles': () => OutgoingAttachment[]
  /** Canal affiché à l'écran (pas de notification pour lui quand la fenêtre est active) ; null = aucun */
  'kchat:setActive': (channelId: string | null) => void
  'kchat:markRead': (channelId: string) => void
  'kchat:users': (ids: string[]) => KchatUser[]
  'kchat:react': (postId: string, emoji: string, on: boolean) => void
  /** Ouvre (ou crée) la conversation directe avec un utilisateur */
  'kchat:direct': (userId: string) => KchatChannel
  'kchat:searchUsers': (term: string) => KchatUser[]
  'kchat:downloadFile': (fileId: string, name: string) => string | null

  // ── kDrive (API publique Infomaniak, jeton du compte) ──
  'kdrive:drives': () => KdriveDrive[]
  /** `folderId` : 1 = racine du drive. `cursor` : page suivante renvoyée par l'appel précédent */
  /** `dirsOnly` : dossiers seulement (arbre) */
  'kdrive:list': (driveId: number, folderId: number, cursor?: string, dirsOnly?: boolean) => KdrivePage
  'kdrive:search': (driveId: number, query: string, cursor?: string) => KdrivePage
  /** Boîte « Enregistrer sous » puis téléchargement ; renvoie le chemin ou null si annulé */
  'kdrive:download': (driveId: number, fileId: number, name: string) => string | null
  /** Télécharge dans un dossier temporaire et ouvre avec l'application par défaut */
  'kdrive:open': (driveId: number, fileId: number, name: string) => void
  'kdrive:pickFiles': () => KdrivePickedFile[]
  'kdrive:upload': (driveId: number, folderId: number, files: KdriveUploadFile[], uploadId: string) => KdriveFile[]
  'kdrive:mkdir': (driveId: number, parentId: number, name: string) => KdriveFile
  'kdrive:rename': (driveId: number, fileId: number, name: string) => void
  'kdrive:move': (driveId: number, fileId: number, destinationId: number) => void
  'kdrive:trash': (driveId: number, fileId: number) => void
  /** Crée (ou récupère) le lien public et renvoie son URL */
  'kdrive:shareLink': (driveId: number, fileId: number) => string
}

/** Événements poussés du processus principal vers l'interface */
export interface IpcEvents {
  /** `added` : uid des messages arrivés dans `folder` (surveillance) ; l'interface relance la resynchronisation tant qu'ils manquent */
  'mail:changed': { accountId: string; folder?: string; added?: number[] }
  'mail:newMessages': { accountId: string; count: number; latest?: MessageSummary }
  /** Écriture confirmée par le serveur : drapeaux changés, ou messages partis du dossier (`gone` : déplacés / supprimés) */
  'mail:patched': { accountId: string; folder: string; uids: number[]; flags?: FlagChange; gone?: boolean }
  'accounts:changed': Record<string, never>
  'calendar:changed': Record<string, never>
  'contacts:changed': Record<string, never>
  'tasks:changed': Record<string, never>
  'app:navigate': { module: string; params?: Record<string, string | number> }
  'app:update': UpdateStatus
  /** Réglages enregistrés (thème, densité, mail…) : les fenêtres message les reprennent sans rechargement */
  'settings:changed': AppSettings
  'swisstransfer:progress': { uploadId: string; sent: number; total: number }
  /** Nouveaux messages kChat détectés par le sondage (badge, notification) */
  'kchat:changed': { unread: number; mentions: number }
  'kdrive:progress': KdriveProgress
  /** Suivi des réponses recalculé (balayage, action, réglage) */
  'tracking:changed': ReplyTrackState
  /** Verdicts de spam à montrer, recalculés */
  'spam:changed': Record<string, SpamBadge>
  /** Verdicts de tri à montrer, recalculés */
  'triage:changed': Record<string, TriageBadge>
  'semantic:changed': SemanticState
  /** Message déplacé automatiquement dans le spam (réglage « Déplacer automatiquement ») */
  'spam:moved': SpamMoved
}

export type IpcChannel = keyof IpcContract
export type IpcArgs<K extends IpcChannel> = Parameters<IpcContract[K]>
export type IpcResult<K extends IpcChannel> = Awaited<ReturnType<IpcContract[K]>>

/** Enveloppe de réponse : Electron perd le message des erreurs levées, on les transporte donc explicitement */
export type IpcResponse<T> = { ok: true; data: T } | { ok: false; error: string; code?: string }

export type Handlers = {
  [K in IpcChannel]: (...args: IpcArgs<K>) => IpcResult<K> | Promise<IpcResult<K>>
}

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends (infer U)[] ? U[] : T[P] extends object ? DeepPartial<T[P]> : T[P]
}

export interface PreloadApi {
  invoke<K extends IpcChannel>(channel: K, ...args: IpcArgs<K>): Promise<IpcResponse<IpcResult<K>>>
  on<E extends keyof IpcEvents>(event: E, listener: (payload: IpcEvents[E]) => void): () => void
  platform: string
  /** Langue de l'interface, fixée au chargement de la fenêtre (voir shared/i18n.ts) */
  lang: Lang
}
