import type { ProviderPreset, ServerConfig } from './types'
import { defineMessages } from './i18n'

/** Textes affichés (lus à l'appel : la langue du processus principal n'est fixée qu'après le chargement des modules) */
const t = defineMessages({
  fr: {
    ikDescription: 'Mail, contacts et calendriers kSuite / Service Mail',
    externalLabel: 'Calendrier externe',
    externalDescription: 'Tout serveur CalDAV (et CardDAV) : iCloud, Nextcloud, Fastmail, Synology…',
    icloudNote: "Mot de passe d'application à créer sur appleid.apple.com"
  },
  de: {
    ikDescription: 'E-Mail, Kontakte und Kalender von kSuite / Service Mail',
    externalLabel: 'Externer Kalender',
    externalDescription: 'Jeder CalDAV-Server (und CardDAV): iCloud, Nextcloud, Fastmail, Synology…',
    icloudNote: 'App-Passwort, das auf appleid.apple.com erstellt werden muss'
  },
  it: {
    ikDescription: 'Mail, contatti e calendari kSuite / Service Mail',
    externalLabel: 'Calendario esterno',
    externalDescription: 'Qualsiasi server CalDAV (e CardDAV): iCloud, Nextcloud, Fastmail, Synology…',
    icloudNote: 'Password per app da creare su appleid.apple.com'
  },
  en: {
    ikDescription: 'kSuite / Service Mail email, contacts and calendars',
    externalLabel: 'External calendar',
    externalDescription: 'Any CalDAV (and CardDAV) server: iCloud, Nextcloud, Fastmail, Synology…',
    icloudNote: 'App password to create at appleid.apple.com'
  }
})

/** Serveurs Infomaniak (préconfigurés, jamais demandés à l'utilisateur) */
export const INFOMANIAK = {
  imap: { host: 'mail.infomaniak.com', port: 993, secure: true } satisfies ServerConfig,
  smtp: { host: 'mail.infomaniak.com', port: 465, secure: true } satisfies ServerConfig,
  davUrl: 'https://sync.infomaniak.com',
  tokenUrl: 'https://manager.infomaniak.com/v3/ng/accounts/token/list',
  syncHelpUrl: 'https://calendar.infomaniak.com'
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'infomaniak',
    label: 'Infomaniak',
    get description() {
      return t.ikDescription
    },
    imap: INFOMANIAK.imap,
    smtp: INFOMANIAK.smtp,
    caldavUrl: INFOMANIAK.davUrl,
    carddavUrl: INFOMANIAK.davUrl,
    supportsApi: true,
    helpUrl: INFOMANIAK.tokenUrl
  },
  {
    id: 'caldav',
    get label() {
      return t.externalLabel
    },
    get description() {
      return t.externalDescription
    }
  }
]

/** Raccourcis d'URL pour l'ajout d'un calendrier externe (fonction : la note dépend de la langue) */
export const caldavShortcuts = (): { label: string; caldavUrl: string; carddavUrl?: string; note?: string }[] => [
  { label: 'iCloud', caldavUrl: 'https://caldav.icloud.com', carddavUrl: 'https://contacts.icloud.com', note: t.icloudNote },
  { label: 'Nextcloud', caldavUrl: 'https://VOTRE-SERVEUR/remote.php/dav', carddavUrl: 'https://VOTRE-SERVEUR/remote.php/dav' },
  { label: 'Fastmail', caldavUrl: 'https://caldav.fastmail.com', carddavUrl: 'https://carddav.fastmail.com' },
  { label: 'Synology', caldavUrl: 'https://VOTRE-NAS:5001/caldav/' }
]

export function getPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id)
}
