import type { LangSetting } from './i18n'
/**
 * Types partagés entre le processus principal (Node) et l'interface (renderer).
 * Toute donnée qui traverse l'IPC doit être décrite ici et être sérialisable (pas de classes, pas de Date).
 * Les dates sont des timestamps en millisecondes ou des chaînes ISO 8601.
 */

// ───────────────────────────── Comptes ─────────────────────────────

/** infomaniak = compte complet (mail + contacts + calendriers + API) ; caldav = calendrier/contacts externes */
export type ProviderId = 'infomaniak' | 'caldav'

export interface ServerConfig {
  host: string
  port: number
  /** true = TLS direct (993/465), false = STARTTLS (143/587) */
  secure: boolean
}

export interface MailSettings {
  email: string
  displayName: string
  username: string
  imap: ServerConfig
  smtp: ServerConfig
}

export interface DavSettings {
  username: string
  /** URL racine CalDAV (découverte automatique via .well-known si possible) */
  caldavUrl?: string
  /** URL racine CardDAV */
  carddavUrl?: string
  /** Réutiliser le mot de passe mail pour DAV */
  samePasswordAsMail?: boolean
}

export interface InfomaniakSettings {
  /** Identifiant du service mail (mail_hosting_id / service_mail) */
  mailHostingId?: number
  /** Partie locale de l'adresse (mailbox_name) */
  mailboxName?: string
  /** Mot de passe d'application créé par Nexus (l'API ne permet pas de le révoquer : à faire dans le profil Infomaniak) */
  appPasswordId?: number
  appPasswordName?: string
  /** Identifiant de la boîte dans l'API Mail (mail.infomaniak.com/api) : si présent, le mail passe par l'API */
  mailboxUuid?: string
  /** Boîte principale du profil (porte le nom de l'utilisateur, les calendriers et les contacts) */
  isPrimary?: boolean
}

export interface Account {
  id: string
  /** Libellé affiché (ex. « Pro », « Perso ») */
  name: string
  color: string
  provider: ProviderId
  mail?: MailSettings
  dav?: DavSettings
  infomaniak?: InfomaniakSettings
  createdAt: number
  /** Indique quels secrets sont enregistrés (jamais les valeurs) */
  hasSecrets?: { password: boolean; davPassword: boolean; apiToken: boolean }
}

export interface AccountSecrets {
  password?: string
  davPassword?: string
  apiToken?: string
}

export interface AccountInput {
  account: Omit<Account, 'id' | 'createdAt' | 'hasSecrets'> & { id?: string }
  /** Seuls les champs renseignés remplacent les secrets existants */
  secrets: AccountSecrets
}

export interface ProviderPreset {
  id: ProviderId
  label: string
  description: string
  imap?: ServerConfig
  smtp?: ServerConfig
  caldavUrl?: string
  carddavUrl?: string
  /** Le fournisseur expose une API complémentaire (Infomaniak) */
  supportsApi?: boolean
  /** Remarque affichée dans l'assistant (mot de passe d'application, etc.) */
  notes?: string
  helpUrl?: string
}

export interface ConnectionTestResult {
  imap?: { ok: boolean; error?: string }
  smtp?: { ok: boolean; error?: string }
  caldav?: { ok: boolean; error?: string; calendars?: number }
  carddav?: { ok: boolean; error?: string; addressBooks?: number }
  api?: { ok: boolean; error?: string; mailboxes?: number }
}

// ───────────────────────────── Réglages ─────────────────────────────

export type ThemeMode = 'system' | 'light' | 'dark'
export type CalendarViewMode = 'day' | 'week' | 'month' | 'agenda'
/** Historique cité en fin de message : replié derrière un bouton « ••• », affiché ou masqué */
export type QuotedHistoryMode = 'collapsed' | 'expanded' | 'hidden'

export interface AppSettings {
  /** Langue de l'interface (« system » : celle du système si elle est prise en charge, sinon l'anglais) */
  language: LangSetting
  theme: ThemeMode
  density: 'comfortable' | 'compact'
  /** Ordre et activation des modules de la barre latérale */
  modules: { id: string; enabled: boolean }[]
  mail: {
    loadRemoteImages: boolean
    /** Images distantes chargées d'office pour vos adresses, vos domaines et vos contacts */
    trustedSendersImages: boolean
    markAsReadDelayMs: number
    pageSize: number
    notifications: boolean
    /** Intervalle de vérification des nouveaux messages (secondes) */
    pollIntervalSec: number
    /** Regrouper les messages en conversations (fils de discussion) */
    threading: boolean
    /** Invitation : mettre le mail à la corbeille après Accepter / Peut-être / Refuser ou une annulation reportée */
    deleteInvitesAfterReply: boolean
    /** Historique cité en fin de message dans le lecteur */
    quotedHistory: QuotedHistoryMode
    /** Suivi des réponses : vues « À répondre » et « En attente de réponse » (services/mail/tracking.ts) */
    replyTracking: ReplyTrackingSettings
  }
  calendar: {
    weekStartsOn: 0 | 1
    defaultView: CalendarViewMode
    dayStartHour: number
    dayEndHour: number
    hiddenCalendars: string[]
    defaultCalendarId?: string
    /** Catégories d'événements et leur couleur (définies par l'utilisateur) */
    categories: EventCategory[]
    /** Catégorie mise d'office sur les nouveaux événements ('' = aucune) */
    defaultCategory: string
  }
  ai: AiSettings
  kchat: KchatSettings
  background: BackgroundSettings
  updates: {
    /** Vérifier les nouvelles versions au démarrage puis toutes les 6 h (GitHub Releases) */
    auto: boolean
  }
}

/** Mises à jour : Windows télécharge et installe ; macOS (sans certificat Apple) propose le téléchargement */
export interface UpdateStatus {
  /** Version installée */
  current: string
  state: 'disabled' | 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  mode: 'install' | 'download'
  /** Nouvelle version (sans « v ») */
  version?: string
  /** Téléchargement (macOS) ou page de la version */
  url?: string
  /** Progression du téléchargement (Windows), 0 à 100 */
  percent?: number
  error?: string
}

export interface BackgroundSettings {
  /** Fermer la fenêtre la masque : Nexus reste dans la barre des menus / zone de notification et continue de notifier */
  runInBackground: boolean
  /** Ouvrir Nexus (fenêtre masquée) à l'ouverture de session */
  launchAtLogin: boolean
  /** Notification d'accueil déjà affichée (elle déclenche la demande d'autorisation de macOS) */
  notificationsIntroShown?: boolean
  /** Message « Nexus continue en arrière-plan » déjà affiché */
  backgroundHintShown?: boolean
}

// ───────────────────────────── kChat ─────────────────────────────

export interface KchatSettings {
  /** Nom de l'espace : sous-domaine de <team>.kchat.infomaniak.com ('' = non configuré) */
  team: string
  /** Compte Infomaniak dont le jeton est utilisé (accès « kchat » requis) */
  accountId?: string
  /** Notifications système : tous les messages, messages directs + mentions, ou aucune */
  notifications: 'all' | 'mentions' | 'none'
}

/** O = public, P = privé, D = message direct, G = groupe */
export type KchatChannelType = 'O' | 'P' | 'D' | 'G'

export interface KchatChannel {
  id: string
  type: KchatChannelType
  /** Nom affiché (pour un message direct : nom de l'interlocuteur) */
  displayName: string
  /** Interlocuteur d'un message direct */
  otherUserId?: string
  unread: number
  mentions: number
  lastPostAt: number
  muted: boolean
  purpose?: string
}

export interface KchatUser {
  id: string
  username: string
  displayName: string
  email?: string
}

export interface KchatFile {
  id: string
  name: string
  size: number
  mimeType?: string
}

export interface KchatPost {
  id: string
  channelId: string
  userId: string
  /** Fil : identifiant du message racine */
  rootId?: string
  message: string
  createAt: number
  editAt?: number
  /** Message système (arrivée dans le canal…) */
  system: boolean
  replyCount: number
  reactions: { emoji: string; count: number; mine: boolean }[]
  files: KchatFile[]
}

export interface KchatSession {
  team: string
  teamId: string
  teamName: string
  me: KchatUser
}

export interface KchatPostPage {
  posts: KchatPost[]
  /** Utilisateurs cités par ces messages (noms à afficher) */
  users: KchatUser[]
  /** Des messages plus anciens existent */
  hasMore: boolean
}

// ───────────────────────────── Liens courts (chk.me) ─────────────────────────────

export interface ShortLink {
  code: string
  url: string
  /** https://chk.me/<code> */
  shortUrl: string
  createdAt: number
  /** ms ; absent = sans expiration */
  expiresAt?: number
}

export interface ShortLinkQuota {
  used: number
  limit: number
}

// ───────────────────────────── SwissTransfer ─────────────────────────────

export interface SwissTransferAccount {
  id: number
  name: string
  isDefault: boolean
}

export interface SwissTransferFile {
  filename: string
  /** Fichier choisi via `mail:pickAttachments` ou `swisstransfer:pickFiles` */
  path?: string
  /** Pièce déjà en mémoire (transfert d'un message) */
  contentBase64?: string
  size: number
  contentType?: string
}

export interface SwissTransferInput {
  /** Identifiant choisi par l'interface pour suivre la progression (`swisstransfer:progress`) */
  uploadId: string
  files: SwissTransferFile[]
  title?: string
  message?: string
  password?: string
  /** 1, 3, 7, 15 ou 30 jours */
  expiresInDays: number
  /** 1, 20, 100 ou 250 téléchargements */
  maxDownload: number
  /** Destinataires prévenus par SwissTransfer (vide = lien seul) */
  recipients: string[]
  organizationAccountId?: number
}

export interface SwissTransferResult {
  linkId: string
  url: string
  expiresAt?: number
  totalSize: number
}

// ───────────────────────────── Assistant IA ─────────────────────────────

/** Fournisseur de l'assistant : Infomaniak AI Tools (API compatible OpenAI) ou serveur Ollama personnel */
export type AiProviderId = 'none' | 'infomaniak' | 'ollama'

export interface AiSettings {
  provider: AiProviderId
  /** Modèle choisi (identifiant du fournisseur) */
  model?: string
  /** Infomaniak : produit AI Tools (GET /1/ai) et compte dont le jeton est utilisé */
  infomaniakProductId?: number
  infomaniakAccountId?: string
  /** Ollama : adresse du serveur (ex. http://192.168.1.20:11434) */
  ollamaUrl: string
  /** Repérage des spams par l'IA (services/mail/spam.ts) */
  spam: SpamSettings
  /** Tri des mails par l'IA (services/mail/triage.ts) */
  triage: TriageSettings
  /** Recherche par sens dans les mails (services/mail/semantic.ts) */
  semantic: SemanticSettings
}

export interface SemanticSettings {
  /** Désactivé par défaut : aucun texte de mail n'est envoyé au serveur d'embeddings tant qu'il ne l'est pas */
  enabled: boolean
  /** Comptes exclus de l'index */
  excludedAccounts: string[]
}

/** État de l'index de recherche par sens */
export interface SemanticState {
  /** Messages indexés */
  count: number
  /** Indexation en cours */
  indexing: boolean
  /** Modèle d'embeddings utilisé (absent : pas encore choisi) */
  model?: string
  /** Dernière erreur d'indexation (message déjà lisible) */
  error?: string
}

export interface TriageSettings {
  /** Désactivé par défaut : aucun mail n'est envoyé au fournisseur d'IA tant qu'il ne l'est pas */
  enabled: boolean
  /** Comptes exclus (les nouveaux comptes sont triés une fois la fonction activée) */
  excludedAccounts: string[]
}

/** Verdict de tri à afficher pour un message ; `summary` est du texte, jamais du HTML */
export interface TriageBadge {
  category: 'action' | 'info' | 'newsletter' | 'invoice' | 'notification' | 'personal'
  priority: 'high' | 'normal' | 'low'
  summary: string
}

export interface SpamSettings {
  /** Désactivé par défaut : aucun mail n'est envoyé au fournisseur d'IA tant qu'il ne l'est pas */
  enabled: boolean
  /** Comptes exclus (les nouveaux comptes sont examinés une fois la fonction activée) */
  excludedAccounts: string[]
  /** Déplacer dans le spam, avec « Annuler », les messages jugés « spam » (jamais les « suspects ») */
  autoMove: boolean
}

/** Verdict à afficher pour un message (jamais « clean ») ; `reason` est du texte, jamais du HTML */
export interface SpamBadge {
  spam: 'spam' | 'suspicious'
  reason: string
}

/** Message à examiner à la demande (bouton « Est-ce un spam ? ») : de quoi retrouver le message et calculer sa clé */
export type SpamCheckRef = Pick<MessageSummary, 'accountId' | 'folder' | 'uid' | 'messageId' | 'subject' | 'from' | 'date'>

/** Avis demandé par l'utilisateur ; `key` = clé du verdict en cache (shared/spam.ts) pour « Ce n'est pas un spam » */
export interface SpamCheckResult {
  spam: 'spam' | 'suspicious' | 'clean'
  reason: string
  key: string
}

/** Message déplacé automatiquement dans le spam : l'interface propose « Annuler » */
export interface SpamMoved {
  accountId: string
  /** Dossier d'origine (valeur de l'interface : « INBOX » ou identifiant) */
  from: string
  /** Dossier spam de destination */
  to: string
  messageId?: string
  date: number
  subject: string
  key: string
}

export type AiTask = 'summarize' | 'reply' | 'improve' | 'shorten' | 'formal' | 'translate' | 'custom' | 'followup'

export interface AiRequest {
  task: AiTask
  /** Texte à traiter (brouillon, ou message pour un résumé) */
  text: string
  /** Message d'origine (réponse) */
  context?: string
  /** Langue cible (traduction), ex. « anglais » */
  language?: string
  /** Consigne libre (tâche « custom » ou précision pour une réponse) */
  instructions?: string
}

/** Assistant (module de discussion) : un tour de conversation */
export interface AiChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/** Discussion jointe à l'assistant (conversation mail, canal kChat) */
export interface AiChatContext {
  kind: 'mail' | 'kchat'
  title: string
  /** Texte de la discussion, du plus ancien au plus récent */
  text: string
  /** Nombre de messages joints (affichage) */
  count: number
}

export interface AiChatRequest {
  messages: AiChatMessage[]
  context?: AiChatContext
}

/** Assistant à outils : question posée avec accès (en lecture seule) aux mails, fichiers, discussions, agenda et tâches */
export interface AiAgentRequest {
  messages: AiChatMessage[]
}

/** Une recherche faite par l'assistant, montrée sous sa réponse */
export interface AiAgentStep {
  tool: 'search_mail' | 'search_mail_meaning' | 'read_mail' | 'search_files' | 'search_chat' | 'list_events' | 'list_tasks' | 'propose_task' | 'propose_event' | 'propose_reply'
  /** Requête, identifiant ou plage de dates */
  arg?: string
  count: number
  error?: boolean
}

/**
 * Action proposée par l'assistant, à confirmer : rien n'est écrit tant que l'utilisateur n'a pas cliqué.
 * Le contenu exécuté est exactement celui qui est montré (gardé côté processus principal, retrouvé par `id`).
 */
export interface AiAgentProposal {
  id: string
  kind: 'task' | 'event' | 'reply'
  title: string
  /** Tâche : échéance (jour) ; événement : début (jour si `allDay`, sinon ISO) */
  when?: string
  /** Événement : fin (jour exclusif si `allDay`, sinon ISO) */
  until?: string
  allDay?: boolean
  location?: string
  /** Notes (tâche, événement) ou texte de la réponse (brouillon) */
  body?: string
  /** Réponse : destinataire affiché */
  to?: string
  /** Réponse : adresse de l'expéditeur quand le mail demande de répondre ailleurs (Reply-To différent) */
  replyToFrom?: string
  /** Liste, calendrier ou compte où l'action sera faite */
  target?: string
}

export interface AiAgentResult {
  text: string
  steps: AiAgentStep[]
  proposals?: AiAgentProposal[]
}

export interface AiModel {
  id: string
  name: string
}

export interface AiProduct {
  id: number
  name: string
}

/** Résultat d'un contrôle du diagnostic IA : ok, partiel (à surveiller), refusé, ou non testé */
export type AiDiagStatus = 'ok' | 'warn' | 'ko' | 'skip'

export interface AiDiagCheck {
  /** tools : appel d'outils ; jsonSchema : sortie JSON imposée ; embeddings ; rerank ; contentSearch : recherche kDrive dans le contenu */
  id: 'tools' | 'jsonSchema' | 'embeddings' | 'rerank' | 'contentSearch'
  status: AiDiagStatus
  /** Précision brute (nom de modèle, dimension, message d'erreur du serveur) */
  detail?: string
}

/** Diagnostic des capacités du produit AI Tools (lecture seule, quelques appels d'essai de quelques jetons) */
export interface AiDiagnostic {
  /** Fournisseur testé */
  provider: 'infomaniak' | 'ollama'
  model?: string
  /** Noms des modèles disponibles par type d'endpoint */
  models: { chat: string[]; embeddings: string[]; rerank: string[] }
  checks: AiDiagCheck[]
}

// ───────────────────────────── Mail ─────────────────────────────

export type SpecialUse = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'flagged' | 'all'

export interface MailFolder {
  path: string
  name: string
  delimiter: string
  specialUse?: SpecialUse
  unread: number
  total: number
  noselect?: boolean
  children: MailFolder[]
}

export interface MailAddress {
  name?: string
  address: string
}

export interface MessageSummary {
  accountId: string
  folder: string
  uid: number
  messageId?: string
  subject: string
  from: MailAddress[]
  to: MailAddress[]
  cc: MailAddress[]
  date: number
  seen: boolean
  flagged: boolean
  answered: boolean
  hasAttachments: boolean
  size: number
  threadId?: string
  /** Pour le regroupement en conversations (IMAP : en-têtes ; API Mail : renseignés aussi, `threadId` prime) */
  inReplyTo?: string
  references?: string[]
  /** Aperçu du texte (API Mail seulement) */
  snippet?: string
}

// ───────────────────────────── Suivi des réponses ─────────────────────────────

export interface ReplyTrackingSettings {
  /** Désactivé par défaut : aucun balayage tant qu'il ne l'est pas */
  enabled: boolean
  /** Comptes exclus du suivi (les nouveaux comptes sont suivis) */
  excludedAccounts: string[]
  /** Fenêtre examinée : messages des N derniers jours */
  days: number
  /** Délai avant « En attente de réponse » : D jours ouvrés après l'envoi */
  workDays: number
  /** Notification de relance (une seule fois par message) */
  notifications: boolean
  /** Avis de l'IA sur les candidats « À répondre » et brouillon de relance (le texte des messages part au fournisseur d'IA) */
  ai: boolean
}

export type ReplyTrackKind = 'toReply' | 'awaiting'

export interface ReplyTrackItem {
  /** Clé de l'état local : `compte|Message-ID` */
  key: string
  kind: ReplyTrackKind
  message: MessageSummary
  /** Réception (à répondre), envoi ou début du suivi (en attente) */
  since: number
  /** En attente : fin du délai de D jours ouvrés */
  dueAt?: number
  /** Jours ouvrés écoulés depuis `since` */
  workDays: number
  /** Raison donnée par l'IA (100 caractères au plus) */
  aiReason?: string
  /** Suivi demandé à la main (menu ou compositeur) */
  manual?: boolean
}

export interface ReplyTrackAccount {
  toReply: ReplyTrackItem[]
  /** Seulement les messages dont le délai est écoulé */
  awaiting: ReplyTrackItem[]
  scannedAt?: number
  error?: string
}

export interface ReplyTrackState {
  scanning: boolean
  accounts: Record<string, ReplyTrackAccount>
}

export type ReplyTrackAction = { type: 'done' } | { type: 'snooze'; days: number }

/** Envoi signalé par le compositeur (« Me le rappeler s'il n'y a pas de réponse ») */
export interface ReplyTrackSentMark {
  accountId: string
  subject: string
  /** Adresses À et Cc */
  recipients: string[]
  /** true : suivre même si les règles l'excluent ; false : ne pas suivre ce message */
  track: boolean
}

export interface MessagePage {
  messages: MessageSummary[]
  total: number
  /** Offset à demander pour la page suivante, absent s'il n'y en a plus */
  nextOffset?: number
}

/** Contexte d'une fenêtre « message » (fenêtre secondaire, main/windows.ts) : la conversation à afficher, résumés seulement */
export interface MessageWindowContext {
  /** Clé du message ouvert, `compte|dossier|uid` (cf. `mkey` de modules/mail/store.ts) */
  key: string
  accountId: string
  /** Dossier d'origine : la fenêtre se ferme quand plus aucun message de la conversation n'y reste */
  folder: string
  /** Messages de la conversation, du plus ancien au plus récent (copies d'autres dossiers comprises) */
  messages: MessageSummary[]
}

export interface AttachmentInfo {
  /** Index de la pièce jointe dans le message analysé */
  index: number
  filename: string
  contentType: string
  size: number
  inline: boolean
}

export interface MessageDetail extends MessageSummary {
  bcc: MailAddress[]
  replyTo: MailAddress[]
  inReplyTo?: string
  references: string[]
  /** HTML déjà nettoyé côté interface ; les images cid: sont converties en data: */
  html?: string
  text?: string
  attachments: AttachmentInfo[]
  hasRemoteContent: boolean
}

export interface OutgoingAttachment {
  filename: string
  /** Chemin local (pièces choisies via la boîte de dialogue) */
  path?: string
  /** Contenu encodé en base64 (pièces transférées) */
  contentBase64?: string
  contentType?: string
  size?: number
}

export interface OutgoingMessage {
  accountId: string
  from?: MailAddress
  to: MailAddress[]
  cc: MailAddress[]
  bcc: MailAddress[]
  subject: string
  html: string
  text?: string
  attachments: OutgoingAttachment[]
  inReplyTo?: string
  references?: string[]
  /** Message d'origine : marqué « répondu » après envoi */
  replyTo?: { folder: string; uid: number }
  /** Brouillon à supprimer après envoi */
  draft?: { folder: string; uid: number }
  /** Identité d'envoi Infomaniak choisie (id de signature : nom affiché + adresse + signature) */
  identityId?: string
}

export interface MailQuery {
  accountId: string
  folder: string
  offset: number
  limit: number
  /** Pagination stable : messages d'UID strictement inférieur (page suivante) */
  beforeUid?: number
  /** Conversations : l'API Mail renvoie alors les fils entiers (messages d'autres dossiers compris, `threadId` renseigné) ; `offset`/`limit` comptent des fils */
  threading?: boolean
}

export interface MailSearchQuery {
  accountId: string
  folder: string
  query: string
  /** `mailbox` (défaut) : tous les dossiers de la boîte, sous-dossiers compris ; `folder` : le dossier indiqué seulement */
  scope?: 'folder' | 'mailbox'
}

export interface FlagChange {
  seen?: boolean
  flagged?: boolean
}

// ───────────────────────────── Contacts ─────────────────────────────

export interface AddressBook {
  id: string // URL de la collection
  accountId: string
  name: string
  /** Aucun droit d'écriture (ni ajout, ni modification, ni suppression) */
  readOnly: boolean
  /** Ajout d'un contact permis (DAV:bind) — absent = oui (cache antérieur, serveur muet) */
  canAdd?: boolean
  /** Suppression d'un contact permise (DAV:unbind) — absent = oui */
  canRemove?: boolean
}

export interface LabeledValue {
  type?: string // home, work, cell…
  value: string
}

export interface PostalAddress {
  type?: string
  street?: string
  city?: string
  postalCode?: string
  region?: string
  country?: string
}

export interface Contact {
  id: string // URL de la vCard
  accountId: string
  addressBookId: string
  etag?: string
  uid: string
  fullName: string
  firstName?: string
  lastName?: string
  organization?: string
  title?: string
  emails: LabeledValue[]
  phones: LabeledValue[]
  addresses: PostalAddress[]
  urls: string[]
  birthday?: string // YYYY-MM-DD
  note?: string
  /** Photo en data URI */
  photo?: string
  categories: string[]
}

export type ContactInput = Omit<Contact, 'id' | 'accountId' | 'etag' | 'uid'> & {
  id?: string
  uid?: string
  etag?: string
}

// ───────────────────────────── Calendrier ─────────────────────────────

export interface CalendarInfo {
  id: string // URL de la collection
  accountId: string
  name: string
  color: string
  readOnly: boolean
}

export interface Attendee {
  email: string
  name?: string
  status?: 'NEEDS-ACTION' | 'ACCEPTED' | 'DECLINED' | 'TENTATIVE' | 'DELEGATED'
  role?: string
}

export interface CalendarEvent {
  /** Identifiant unique de l'occurrence (url + date de l'occurrence pour les récurrences) */
  id: string
  /** URL de l'objet iCalendar sur le serveur */
  url: string
  etag?: string
  calendarId: string
  accountId: string
  uid: string
  summary: string
  description?: string
  location?: string
  /** ISO 8601 ; pour un événement « journée entière », YYYY-MM-DD */
  start: string
  /** Fin ; pour un événement « journée entière », date EXCLUSIVE (lendemain du dernier jour) */
  end: string
  allDay: boolean
  /** Règle de récurrence RRULE brute (ex. FREQ=WEEKLY;BYDAY=MO) */
  rrule?: string
  isRecurring: boolean
  /** Date de l'occurrence (ISO) quand l'événement est une instance de série */
  recurrenceId?: string
  /** Occurrence déjà modifiée individuellement (composant RECURRENCE-ID) : une modification ne touche qu'elle */
  isException?: boolean
  organizer?: string
  attendees: Attendee[]
  /** Rappels en minutes avant le début */
  alarms: number[]
  status?: 'TENTATIVE' | 'CONFIRMED' | 'CANCELLED'
  /** Catégories (propriété iCalendar CATEGORIES) ; leur couleur est définie dans les réglages */
  categories: string[]
}

export interface EventCategory {
  name: string
  /** Couleur #rrggbb */
  color: string
}

export interface EventInput {
  calendarId: string
  /** Présent pour une modification */
  url?: string
  etag?: string
  uid?: string
  summary: string
  description?: string
  location?: string
  start: string
  end: string
  allDay: boolean
  rrule?: string
  alarms: number[]
  attendees: Attendee[]
  /** Catégories ; absent = inchangées (déplacement par glisser-déposer…) */
  categories?: string[]
  /**
   * Pour une série : début d'origine de l'occurrence éditée (ISO).
   * Le décalage entre cette date et `start` est appliqué à toute la série.
   */
  recurrenceId?: string
}

export interface EventDeleteInput {
  calendarId: string
  url: string
  etag?: string
  /** Supprimer uniquement cette occurrence (ajoute une EXDATE) */
  onlyOccurrence?: string
}

export interface EventRangeQuery {
  /** ISO 8601 */
  from: string
  to: string
  calendarIds?: string[]
}

// ───────────────────────────── API Infomaniak ─────────────────────────────

export interface IkMailbox {
  /** Identifiant dans l'API Mail */
  uuid?: string
  mailHostingId: number
  mailboxName: string
  email: string
  isPrimary: boolean
}

export interface IkProfile {
  displayName: string
  email: string
  login?: string
}

/** Fonction de Nexus dont l'accès est vérifié sur un jeton Infomaniak (assistant de configuration) */
export type IkAccessFeature = 'profile' | 'mail' | 'mailSettings' | 'calendars' | 'kdrive' | 'kchat' | 'ai' | 'shortLinks'

/** Résultat de la vérification d'un accès : appel en lecture seule, accès manquant lu dans la réponse d'Infomaniak */
export interface IkAccessCheck {
  feature: IkAccessFeature
  /** Sans cet accès, la configuration ne peut pas aboutir */
  required: boolean
  /** ok ; missing = accès (scope) non coché sur le jeton ; denied = refus pour une autre raison ; error = vérification impossible */
  status: 'ok' | 'missing' | 'denied' | 'error'
  /** Accès à cocher dans le Manager (ex. « kchat »), tel que l'API le réclame */
  scope?: string
  /** Code HTTP ou message d'Infomaniak (diagnostic) */
  detail?: string
}

export interface IkDiscovery {
  profile: IkProfile
  mailboxes: IkMailbox[]
}

/** Configuration automatique d'un compte Infomaniak à partir du seul jeton API */
export interface IkConnectInput {
  token: string
  /** Boîtes à ajouter : un compte Nexus par boîte */
  mailboxes: IkMailbox[]
  displayName: string
  /** Ne pas configurer calendriers et contacts */
  skipPim?: boolean
}

export interface IkConnectResult {
  /** Comptes créés (vide si une vérification a échoué) */
  accounts: Account[]
  /** Échecs, pour affichage : mail par adresse, pim pour calendriers/contacts */
  errors: { mail: Record<string, string>; pim?: string }
}

export interface IkSignature {
  id: number
  name: string
  content: string
  isDefault: boolean
  /** Adresse d'expédition de cette identité (boîte ou alias) */
  sender?: string
  /** Nom affiché des messages envoyés avec cette signature (ex. « Contact Mon Entreprise ») */
  fullName?: string
}

export interface IkSignatures {
  signatures: IkSignature[]
  defaultSignatureId?: number
  defaultReplySignatureId?: number
  position?: string
}

export interface IkSnippet {
  id: string
  title: string
  preview?: string
  content?: string
}

export interface IkAutoReply {
  id: number
  name: string
  message: string
  isActive: boolean
  startedAt?: number
  endedAt?: number
  replyFromId?: number
  dontReplyTo: string[]
}

export interface IkAlias {
  alias: string
}

export interface IkMailboxInfo {
  email: string
  aliases: string[]
  hasAutoResponder: boolean
  hasMailFiltering: boolean
  hasMoveSpam: boolean
  sizeBytes?: number
  authorizedSenders: string[]
  blockedSenders: string[]
}

// ───────────────────────────── kDrive ─────────────────────────────
// (API publique Infomaniak /2/drive, /3/drive ; identifiants numériques)

export interface KdriveDrive {
  id: number
  name: string
  /** Quota total et espace utilisé, en octets */
  size: number
  usedSize: number
  /** Drive en maintenance ou verrouillé : lecture impossible */
  inMaintenance: boolean
}

export interface KdriveFile {
  id: number
  name: string
  isDir: boolean
  /** Octets (absent pour un dossier) */
  size?: number
  mimeType?: string
  /** Catégorie d'extension de l'API (image, pdf, video, audio, archive, code, text, spreadsheet, presentation…) */
  kind: string
  /** Dernière modification, en ms */
  modifiedAt?: number
  parentId?: number
  /** Chemin complet dans le drive (renseigné par les recherches) */
  path?: string
  hasShareLink?: boolean
  /**
   * Rôle particulier du dossier (absent pour un dossier ordinaire). Valeurs utiles :
   * `is_private_space` (répertoire privé de l'utilisateur, « Private »), `is_team_space` (« Common documents »),
   * `is_shared_space` (racine « Partagés avec moi »), `is_root`. À utiliser plutôt que le nom.
   */
  visibility?: string
}

export interface KdrivePage {
  items: KdriveFile[]
  /** À repasser pour obtenir la page suivante */
  cursor?: string
  hasMore: boolean
}

/** Fichier local à envoyer : chemin choisi via `kdrive:pickFiles`, ou contenu (glisser-déposer) */
export interface KdriveUploadFile {
  filename: string
  path?: string
  contentBase64?: string
}

export interface KdrivePickedFile {
  filename: string
  path: string
  size: number
}

export interface KdriveProgress {
  uploadId: string
  /** Octets envoyés / total, tous fichiers confondus */
  sent: number
  total: number
  /** Fichier en cours */
  filename: string
  index: number
  count: number
  done?: boolean
}

// ───────────────────────────── Tâches (CalDAV VTODO) ─────────────────────────────

export interface TaskList {
  id: string // URL de la collection CalDAV
  accountId: string
  name: string
  color: string
  readOnly: boolean
}

export type TaskStatus = 'NEEDS-ACTION' | 'IN-PROCESS' | 'COMPLETED' | 'CANCELLED'

export interface Task {
  id: string // URL de l'objet CalDAV
  listId: string
  uid: string
  etag?: string
  summary: string
  description?: string
  /** Échéance : YYYY-MM-DD (jour entier) ou date-heure ISO 8601 UTC */
  due?: string
  start?: string
  completed: boolean
  completedAt?: string
  /** 0 (aucune) à 9 ; 1 = la plus haute (RFC 5545) */
  priority: number
  percent?: number
  status: TaskStatus
  categories: string[]
  /** UID de la tâche parente (RELATED-TO) */
  parentUid?: string
  url?: string
  created?: string
  modified?: string
}

export interface TaskInput {
  listId: string
  /** URL de l'objet existant (absent = création) */
  id?: string
  etag?: string
  uid?: string
  summary: string
  description?: string
  due?: string
  start?: string
  completed: boolean
  priority: number
  percent?: number
  status?: TaskStatus
  categories: string[]
  parentUid?: string
  url?: string
}

// ───────────────────────────── Invitations iCalendar (iMIP, RFC 6047 / iTIP, RFC 5546) ─────────────────────────────

/** Réponse d'un participant à une invitation */
export type InviteResponse = 'ACCEPTED' | 'TENTATIVE' | 'DECLINED'

/** Événement correspondant (même UID) déjà présent dans un calendrier de l'utilisateur */
export interface InviteExisting {
  calendarId: string
  url: string
  /** Votre statut dans la version enregistrée (pour l'occurrence visée si l'invitation n'en concerne qu'une) */
  partstat?: Attendee['status']
  /** REPLY : statut du participant qui répond, dans la version enregistrée */
  replierStatus?: Attendee['status']
  /** L'occurrence visée par une annulation est encore présente */
  occurrencePresent?: boolean
  sequence: number
}

/** Invitation trouvée dans un message (partie text/calendar ou pièce .ics) */
export interface InviteInfo {
  /** REQUEST, CANCEL, REPLY, PUBLISH, COUNTER… (RFC 5546 §1.4) */
  method: string
  uid: string
  sequence: number
  /** L'invitation ne concerne qu'une occurrence d'une série (ISO, ou YYYY-MM-DD) */
  recurrenceId?: string
  summary: string
  description?: string
  location?: string
  /** ISO 8601 ; journée entière : YYYY-MM-DD, `end` exclusif ; chaîne vide si l'événement n'a pas de DTSTART (REPLY minimal) */
  start: string
  end: string
  allDay: boolean
  /** TZID d'origine de DTSTART (affichage) */
  timezone?: string
  rrule?: string
  /** Récurrence en clair (« Toutes les semaines le lundi ») */
  recurrenceText?: string
  /** STATUS de l'événement (CANCELLED…) */
  status?: string
  organizer?: MailAddress
  attendees: Attendee[]
  /** Votre entrée parmi les participants (adresse du compte, sinon destinataire du message) */
  self?: Attendee
  /** Vous êtes l'organisateur (cas d'un REPLY) */
  organizerIsSelf: boolean
  /** REPLY : le participant qui répond */
  replier?: Attendee
  /** COMMENT joint par l'expéditeur */
  comment?: string
  /** L'expéditeur du message n'est ni l'organisateur (REQUEST/CANCEL) ni le participant qui répond (REPLY) */
  senderMismatch: boolean
  existing?: InviteExisting
  /** La version enregistrée est plus récente que cette invitation (SEQUENCE supérieure) */
  outdated: boolean
  /** Calendrier proposé pour l'ajout (réglage par défaut, sinon premier calendrier du compte) */
  defaultCalendarId?: string
}

export interface InviteRespondOptions {
  /** Calendrier de destination si l'événement n'existe pas encore */
  calendarId?: string
  /** Commentaire joint à la réponse (COMMENT) */
  comment?: string
  /** Envoyer la réponse iTIP (METHOD:REPLY) à l'organisateur */
  sendReply: boolean
}
