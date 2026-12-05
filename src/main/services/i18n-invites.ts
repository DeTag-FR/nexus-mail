import { defineMessages } from '@shared/i18n'

/**
 * Textes des invitations reçues (iMIP) : réponse envoyée à l'organisateur (écrite dans la langue de l'interface)
 * et messages d'erreur. À lire dans une fonction : la langue est fixée après le chargement des modules.
 */

/** Réponse à une invitation : ACCEPTED / TENTATIVE / DECLINED */
export type Reply = 'ACCEPTED' | 'TENTATIVE' | 'DECLINED'

export const t = defineMessages({
  fr: {
    /** Préfixe de l'objet : « Accepté : Réunion » */
    subjectPrefix: (r: Reply) => ({ ACCEPTED: 'Accepté', TENTATIVE: 'Provisoire', DECLINED: 'Refusé' })[r],
    /** Corps : « Alice a accepté l’invitation « Réunion ». » */
    replyLine: (who: string, r: Reply, summary: string) =>
      `${who} ${({ ACCEPTED: 'a accepté', TENTATIVE: 'a accepté provisoirement', DECLINED: 'a refusé' })[r]} l’invitation « ${summary} ».`,
    noInvite: 'Aucune invitation iCalendar dans ce message.',
    modifiedMeanwhile: 'L’événement a été modifié entre-temps dans le calendrier : réessayez.',
    writeRefused: 'Le serveur refuse l’écriture : calendrier en lecture seule, ou événement déjà présent dans ce calendrier.',
    actionUpdate: 'Mise à jour de l’événement',
    actionAdd: 'Ajout de l’événement',
    actionDelete: 'Suppression de l’événement',
    calendarRefused: (action: string, status: number) => `${action} refusée par le serveur de calendrier (${status}).`,
    noMailConfig: 'Ce compte n’a pas de configuration mail : la réponse ne peut pas être envoyée à l’organisateur.',
    unreadable: 'Invitation illisible.',
    noWritableCalendar: 'Aucun calendrier modifiable : ajoutez un compte avec des calendriers (CalDAV) dans les réglages.',
    notReplyable: 'Ce message n’est pas une invitation à laquelle on peut répondre.',
    youAreOrganizer: 'Vous êtes l’organisateur de cet événement.',
    noAttendeeAddress: 'Adresse de participant introuvable pour ce compte.',
    replyNotSent: (msg: string) => `Le calendrier est à jour, mais la réponse n’a pas pu être envoyée à l’organisateur : ${msg}`,
    eventNotInCalendars: 'L’événement correspondant est introuvable dans vos calendriers.',
    notOrganizer: 'Vous n’êtes pas l’organisateur de cet événement : la réponse ne peut pas y être reportée.',
    attendeeNotInEvent: 'Ce participant ne figure pas dans l’événement enregistré.',
    unsupportedMethod: (method: string) => `Type d’invitation non pris en charge (${method}).`
  },
  de: {
    subjectPrefix: (r: Reply) => ({ ACCEPTED: 'Zugesagt', TENTATIVE: 'Vorläufig', DECLINED: 'Abgesagt' })[r],
    replyLine: (who: string, r: Reply, summary: string) =>
      `${who} hat die Einladung «${summary}» ${({ ACCEPTED: 'zugesagt', TENTATIVE: 'vorläufig zugesagt', DECLINED: 'abgesagt' })[r]}.`,
    noInvite: 'Keine iCalendar-Einladung in dieser Nachricht.',
    modifiedMeanwhile: 'Der Termin wurde inzwischen im Kalender geändert: Versuchen Sie es erneut.',
    writeRefused: 'Der Server lehnt das Schreiben ab: Kalender schreibgeschützt oder Termin bereits in diesem Kalender vorhanden.',
    actionUpdate: 'Das Aktualisieren des Termins',
    actionAdd: 'Das Hinzufügen des Termins',
    actionDelete: 'Das Löschen des Termins',
    calendarRefused: (action: string, status: number) => `${action} wurde vom Kalenderserver abgelehnt (${status}).`,
    noMailConfig: 'Dieses Konto hat keine E-Mail-Konfiguration: Die Antwort kann nicht an den Organisator gesendet werden.',
    unreadable: 'Einladung nicht lesbar.',
    noWritableCalendar: 'Kein bearbeitbarer Kalender: Fügen Sie in den Einstellungen ein Konto mit Kalendern (CalDAV) hinzu.',
    notReplyable: 'Diese Nachricht ist keine Einladung, auf die geantwortet werden kann.',
    youAreOrganizer: 'Sie sind der Organisator dieses Termins.',
    noAttendeeAddress: 'Teilnehmeradresse für dieses Konto nicht gefunden.',
    replyNotSent: (msg: string) => `Der Kalender ist aktuell, aber die Antwort konnte nicht an den Organisator gesendet werden: ${msg}`,
    eventNotInCalendars: 'Der zugehörige Termin wurde in Ihren Kalendern nicht gefunden.',
    notOrganizer: 'Sie sind nicht der Organisator dieses Termins: Die Antwort kann dort nicht übernommen werden.',
    attendeeNotInEvent: 'Dieser Teilnehmer ist im gespeicherten Termin nicht aufgeführt.',
    unsupportedMethod: (method: string) => `Einladungstyp wird nicht unterstützt (${method}).`
  },
  it: {
    subjectPrefix: (r: Reply) => ({ ACCEPTED: 'Accettato', TENTATIVE: 'Provvisorio', DECLINED: 'Rifiutato' })[r],
    replyLine: (who: string, r: Reply, summary: string) =>
      `${who} ${({ ACCEPTED: 'ha accettato', TENTATIVE: 'ha accettato provvisoriamente', DECLINED: 'ha rifiutato' })[r]} l’invito «${summary}».`,
    noInvite: 'Nessun invito iCalendar in questo messaggio.',
    modifiedMeanwhile: 'L’evento è stato modificato nel frattempo nel calendario: riprova.',
    writeRefused: 'Il server rifiuta la scrittura: calendario in sola lettura o evento già presente in questo calendario.',
    actionUpdate: 'aggiornamento dell’evento',
    actionAdd: 'aggiunta dell’evento',
    actionDelete: 'eliminazione dell’evento',
    calendarRefused: (action: string, status: number) => `Operazione rifiutata dal server del calendario (${status}): ${action}.`,
    noMailConfig: 'Questo account non ha una configurazione di posta: la risposta non può essere inviata all’organizzatore.',
    unreadable: 'Invito illeggibile.',
    noWritableCalendar: 'Nessun calendario modificabile: aggiungi nelle impostazioni un account con calendari (CalDAV).',
    notReplyable: 'Questo messaggio non è un invito a cui si può rispondere.',
    youAreOrganizer: 'Sei l’organizzatore di questo evento.',
    noAttendeeAddress: 'Indirizzo del partecipante non trovato per questo account.',
    replyNotSent: (msg: string) => `Il calendario è aggiornato, ma la risposta non ha potuto essere inviata all’organizzatore: ${msg}`,
    eventNotInCalendars: 'L’evento corrispondente non è stato trovato nei tuoi calendari.',
    notOrganizer: 'Non sei l’organizzatore di questo evento: la risposta non può esservi riportata.',
    attendeeNotInEvent: 'Questo partecipante non figura nell’evento salvato.',
    unsupportedMethod: (method: string) => `Tipo di invito non supportato (${method}).`
  },
  en: {
    subjectPrefix: (r: Reply) => ({ ACCEPTED: 'Accepted', TENTATIVE: 'Tentative', DECLINED: 'Declined' })[r],
    replyLine: (who: string, r: Reply, summary: string) =>
      `${who} ${({ ACCEPTED: 'has accepted', TENTATIVE: 'has provisionally accepted', DECLINED: 'has declined' })[r]} the invitation “${summary}”.`,
    noInvite: 'No iCalendar invitation in this message.',
    modifiedMeanwhile: 'The event was modified in the meantime in the calendar: try again.',
    writeRefused: 'The server refuses the write: read-only calendar, or event already present in this calendar.',
    actionUpdate: 'Updating the event',
    actionAdd: 'Adding the event',
    actionDelete: 'Deleting the event',
    calendarRefused: (action: string, status: number) => `${action} was refused by the calendar server (${status}).`,
    noMailConfig: 'This account has no mail configuration: the reply cannot be sent to the organiser.',
    unreadable: 'Unreadable invitation.',
    noWritableCalendar: 'No editable calendar: add an account with calendars (CalDAV) in the settings.',
    notReplyable: 'This message is not an invitation that can be replied to.',
    youAreOrganizer: 'You are the organiser of this event.',
    noAttendeeAddress: 'Attendee address not found for this account.',
    replyNotSent: (msg: string) => `The calendar is up to date, but the reply could not be sent to the organiser: ${msg}`,
    eventNotInCalendars: 'The matching event was not found in your calendars.',
    notOrganizer: 'You are not the organiser of this event: the reply cannot be recorded there.',
    attendeeNotInEvent: 'This attendee is not listed in the stored event.',
    unsupportedMethod: (method: string) => `Invitation type not supported (${method}).`
  }
})
