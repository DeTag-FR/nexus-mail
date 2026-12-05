import { defineMessages } from '@shared/i18n'

/** Textes du suivi des réponses (tracking.ts) : notifications de relance et de rappel. À lire dans une fonction. */
export const t = defineMessages({
  fr: {
    awaitingTitle: 'Toujours sans réponse',
    awaitingBody: (subject: string, who: string) => `« ${subject} » — à ${who}`,
    awaitingMany: (n: number) => `${n} messages toujours sans réponse`,
    fromBody: (subject: string, who: string) => `« ${subject} » — de ${who}`,
    reminderTitle: 'Rappel',
    reminderMany: (n: number) => `${n} rappels`,
    openHint: 'Cliquez pour les voir et relancer.',
    noSubject: '(sans objet)',
    nobody: 'destinataire inconnu',
    invalidRequest: 'Demande de suivi invalide.'
  },
  de: {
    awaitingTitle: 'Noch keine Antwort',
    awaitingBody: (subject: string, who: string) => `«${subject}» – an ${who}`,
    awaitingMany: (n: number) => `${n} Nachrichten noch ohne Antwort`,
    fromBody: (subject: string, who: string) => `«${subject}» – von ${who}`,
    reminderTitle: 'Erinnerung',
    reminderMany: (n: number) => `${n} Erinnerungen`,
    openHint: 'Klicken Sie, um sie anzuzeigen und nachzufassen.',
    noSubject: '(kein Betreff)',
    nobody: 'unbekannter Empfänger',
    invalidRequest: 'Ungültige Anfrage zur Antwortverfolgung.'
  },
  it: {
    awaitingTitle: 'Ancora senza risposta',
    awaitingBody: (subject: string, who: string) => `«${subject}» — a ${who}`,
    awaitingMany: (n: number) => `${n} messaggi ancora senza risposta`,
    fromBody: (subject: string, who: string) => `«${subject}» — da ${who}`,
    reminderTitle: 'Promemoria',
    reminderMany: (n: number) => `${n} promemoria`,
    openHint: 'Fai clic per vederli e sollecitare.',
    noSubject: '(nessun oggetto)',
    nobody: 'destinatario sconosciuto',
    invalidRequest: 'Richiesta di monitoraggio non valida.'
  },
  en: {
    awaitingTitle: 'Still no reply',
    awaitingBody: (subject: string, who: string) => `‘${subject}’ — to ${who}`,
    awaitingMany: (n: number) => `${n} messages still without a reply`,
    fromBody: (subject: string, who: string) => `‘${subject}’ — from ${who}`,
    reminderTitle: 'Reminder',
    reminderMany: (n: number) => `${n} reminders`,
    openHint: 'Click to see them and follow up.',
    noSubject: '(no subject)',
    nobody: 'unknown recipient',
    invalidRequest: 'Invalid reply-tracking request.'
  }
})
