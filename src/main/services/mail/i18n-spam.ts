import { defineMessages } from '@shared/i18n'

/** Textes du repérage des spams (spam.ts). À lire dans une fonction : la langue est fixée après le chargement des modules. */
export const t = defineMessages({
  fr: {
    blockedSender: 'Expéditeur bloqué dans vos réglages Infomaniak',
    invalidRequest: 'Demande invalide.'
  },
  de: {
    blockedSender: 'Absender in Ihren Infomaniak-Einstellungen gesperrt',
    invalidRequest: 'Ungültige Anfrage.'
  },
  it: {
    blockedSender: 'Mittente bloccato nelle tue impostazioni Infomaniak',
    invalidRequest: 'Richiesta non valida.'
  },
  en: {
    blockedSender: 'Sender blocked in your Infomaniak settings',
    invalidRequest: 'Invalid request.'
  }
})
