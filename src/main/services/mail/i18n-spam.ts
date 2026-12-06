import { defineMessages } from '@shared/i18n'

/** Textes du repérage des spams (spam.ts). À lire dans une fonction : la langue est fixée après le chargement des modules. */
export const t = defineMessages({
  fr: {
    knownSender: 'Expéditeur connu (vos contacts ou vos adresses)',
    cannotRead: 'Impossible de lire ce message pour l’analyser.',
    badAnswer: 'L’IA n’a pas donné de réponse exploitable.',
    blockedSender: 'Expéditeur bloqué dans vos réglages Infomaniak',
    invalidRequest: 'Demande invalide.'
  },
  de: {
    knownSender: 'Bekannter Absender (Ihre Kontakte oder Adressen)',
    cannotRead: 'Diese Nachricht kann für die Analyse nicht gelesen werden.',
    badAnswer: 'Die KI hat keine verwertbare Antwort geliefert.',
    blockedSender: 'Absender in Ihren Infomaniak-Einstellungen gesperrt',
    invalidRequest: 'Ungültige Anfrage.'
  },
  it: {
    knownSender: 'Mittente noto (i tuoi contatti o i tuoi indirizzi)',
    cannotRead: 'Impossibile leggere questo messaggio per analizzarlo.',
    badAnswer: 'L’IA non ha dato una risposta utilizzabile.',
    blockedSender: 'Mittente bloccato nelle tue impostazioni Infomaniak',
    invalidRequest: 'Richiesta non valida.'
  },
  en: {
    knownSender: 'Known sender (your contacts or your addresses)',
    cannotRead: 'This message cannot be read for analysis.',
    badAnswer: 'The AI did not give a usable answer.',
    blockedSender: 'Sender blocked in your Infomaniak settings',
    invalidRequest: 'Invalid request.'
  }
})
