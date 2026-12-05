import { defineMessages } from '@shared/i18n'

/**
 * Textes du côté DAV : messages d'erreur (iCalendar, tâches, invitations iTIP, CalDAV/CardDAV) et description
 * d'une récurrence (`describeRrule` d'itip.ts). Module pur : seul '@shared/i18n' est importé (testé par Node).
 * À lire dans une fonction : la langue est fixée après le chargement des modules.
 */

/** Action d'écriture refusée par le serveur */
export type DavAction = 'create' | 'update' | 'delete'

/** Une récurrence décomposée : chaque langue a sa propre grammaire (voir `describeRrule` d'itip.ts) */
export const t = defineMessages({
  fr: {
    // Jours (lundi → dimanche), mois, ordinaux
    dayNames: ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'],
    monthNames: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
    /** Nom de l'ordinal d'un rang de jour (« premier »), '' si inconnu */
    ordinal: (n: number) => ({ 1: 'premier', 2: 'deuxième', 3: 'troisième', 4: 'quatrième', 5: 'cinquième', [-1]: 'dernier', [-2]: 'avant-dernier' } as Record<number, string>)[n] ?? '',
    /** « le lundi », « le premier lundi », « le 7e lundi » */
    dayRef: (name: string, day: number, ord: string, rank: number | undefined) => `le ${ord ? ord + ' ' : rank !== undefined ? rank + 'e ' : ''}${name}`,
    every: (freq: string, n: number) =>
      ({
        DAILY: n > 1 ? `Tous les ${n} jours` : 'Tous les jours',
        WEEKLY: n > 1 ? `Toutes les ${n} semaines` : 'Toutes les semaines',
        MONTHLY: n > 1 ? `Tous les ${n} mois` : 'Tous les mois',
        YEARLY: n > 1 ? `Tous les ${n} ans` : 'Tous les ans',
        HOURLY: n > 1 ? `Toutes les ${n} heures` : 'Toutes les heures',
        MINUTELY: n > 1 ? `Toutes les ${n} minutes` : 'Toutes les minutes'
      } as Record<string, string>)[freq] ?? `Récurrence ${freq.toLowerCase()}`,
    weekdaysOnly: 'Tous les jours ouvrés (lundi au vendredi)',
    withDays: (text: string, days: string[]) => `${text} ${days.join(', ').replace(/, ([^,]*)$/, ' et $1')}`,
    monthDay: (d: number) => (d === -1 ? 'dernier jour' : d === 1 ? '1er' : String(d)),
    withMonthDays: (text: string, list: string[]) => `${text} le ${list.join(', ')}`,
    withMonths: (text: string, list: string[]) => `${text} en ${list.join(', ')}`,
    withCount: (text: string, n: number) => `${text}, ${n} fois`,
    withUntil: (text: string, day: number, month: string, year: number) =>
      `${text}, jusqu’au ${day === 1 ? '1er' : day} ${month} ${year}`,
    // Erreurs iCalendar / iTIP
    inviteUnreadable: 'Invitation illisible : le contenu iCalendar est invalide.',
    inviteNoVcalendar: 'Invitation illisible : objet VCALENDAR attendu.',
    noEventUid: 'Ce fichier iCalendar ne contient pas d’événement (VEVENT avec UID).',
    organizerMismatch: 'L’organisateur indiqué dans ce message ne correspond pas à celui de l’événement enregistré : action refusée.',
    uidMismatchInvite: 'L’événement enregistré ne correspond pas à cette invitation (UID différent).',
    uidMismatchReply: 'L’événement enregistré ne correspond pas à cette réponse (UID différent).',
    uidMismatchCancel: 'L’événement enregistré ne correspond pas à cette annulation (UID différent).',
    staleCancel: 'Cette annulation est antérieure à la version enregistrée de l’événement (reprogrammé depuis) : rien n’a été retiré.',
    noVevent: 'Objet iCalendar sans VEVENT.',
    untitled: '(sans titre)',
    occurrenceNotFound: 'Occurrence introuvable.',
    onlyOccurrence: 'C’est la seule occurrence de cet objet : supprimez l’événement entier.',
    // Tâches
    invalidDate: 'Date invalide.',
    noTodo: 'Cet objet ne contient pas de tâche.',
    // Serveurs DAV
    noDavUrl: (kind: 'caldav' | 'carddav') => `Aucune URL ${kind === 'caldav' ? 'CalDAV' : 'CardDAV'} configurée.`,
    calendarNotFound: 'Calendrier introuvable.',
    eventNotFound: 'Événement introuvable sur le serveur.',
    eventModifiedElsewhere: 'Cet événement a été modifié ailleurs. Rafraîchissez puis réessayez.',
    calendarReadOnly: 'Ce calendrier est en lecture seule.',
    taskListNotFound: 'Liste de tâches introuvable.',
    taskNotFound: 'Tâche introuvable sur le serveur.',
    taskModifiedElsewhere: 'Cette tâche a été modifiée ailleurs. Rafraîchissez puis réessayez.',
    listReadOnly: 'Cette liste est en lecture seule.',
    taskUnreadable: 'Tâche illisible après enregistrement.',
    addressBookNotFound: 'Carnet d’adresses introuvable.',
    contactModifiedElsewhere: 'Ce contact a été modifié ailleurs. Rafraîchissez puis réessayez.',
    serverError: (status: number) => `Erreur serveur ${status}`,
    deleteRefused: (status: number) => `Suppression refusée (${status})`,
    contactNotFound: 'Contact introuvable sur le serveur. Rafraîchissez puis réessayez.',
    bookReadOnly: 'Ce carnet d’adresses est en lecture seule.',
    sameAddressBook: 'Le contact est déjà dans ce carnet d’adresses.',
    otherAccountBook: 'Un contact ne peut être déplacé ou copié que vers un carnet d’adresses du même compte.',
    contactAlreadyInBook: 'Ce contact existe déjà dans le carnet d’adresses de destination.',
    /** Le déplacement a échoué et la copie n'a pas pu être retirée */
    contactReadFailed: 'Impossible de lire le contact sur le serveur. Vérifiez la connexion puis réessayez.',
    cannotRemoveFromBook: 'Ce carnet d’adresses n’autorise pas la suppression de contacts : utilisez plutôt « Copier vers… ».',
    transferUncertain: 'La connexion au serveur a été interrompue pendant le transfert. Vérifiez dans quel carnet d’adresses se trouve le contact.',
    moveLeftCopy: (status: number) => `L’original n’a pas pu être supprimé (${status}) et la copie n’a pas pu être retirée : le contact figure maintenant dans les deux carnets d’adresses.`,
    /** « Création refusée par le serveur (403). » */
    refused: (action: DavAction, status: number) => `${{ create: 'Création', update: 'Modification', delete: 'Suppression' }[action]} refusée par le serveur (${status}).`
  },
  de: {
    dayNames: ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'],
    monthNames: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
    ordinal: (n: number) => ({ 1: 'ersten', 2: 'zweiten', 3: 'dritten', 4: 'vierten', 5: 'fünften', [-1]: 'letzten', [-2]: 'vorletzten' } as Record<number, string>)[n] ?? '',
    dayRef: (name: string, day: number, ord: string, rank: number | undefined) => `${ord ? ord + ' ' : rank !== undefined ? rank + '. ' : ''}${name}`,
    every: (freq: string, n: number) =>
      ({
        DAILY: n > 1 ? `Alle ${n} Tage` : 'Jeden Tag',
        WEEKLY: n > 1 ? `Alle ${n} Wochen` : 'Jede Woche',
        MONTHLY: n > 1 ? `Alle ${n} Monate` : 'Jeden Monat',
        YEARLY: n > 1 ? `Alle ${n} Jahre` : 'Jedes Jahr',
        HOURLY: n > 1 ? `Alle ${n} Stunden` : 'Jede Stunde',
        MINUTELY: n > 1 ? `Alle ${n} Minuten` : 'Jede Minute'
      } as Record<string, string>)[freq] ?? `Wiederholung ${freq.toLowerCase()}`,
    weekdaysOnly: 'Jeden Werktag (Montag bis Freitag)',
    withDays: (text: string, days: string[]) => `${text} am ${days.join(', ').replace(/, ([^,]*)$/, ' und $1')}`,
    monthDay: (d: number) => (d === -1 ? 'letzten Tag' : `${d}.`),
    withMonthDays: (text: string, list: string[]) => `${text} am ${list.join(', ')}`,
    withMonths: (text: string, list: string[]) => `${text} im ${list.join(', ')}`,
    withCount: (text: string, n: number) => `${text}, ${n} Mal`,
    withUntil: (text: string, day: number, month: string, year: number) =>
      `${text}, bis zum ${day}. ${month} ${year}`,
    inviteUnreadable: 'Einladung nicht lesbar: Der iCalendar-Inhalt ist ungültig.',
    inviteNoVcalendar: 'Einladung nicht lesbar: VCALENDAR-Objekt erwartet.',
    noEventUid: 'Diese iCalendar-Datei enthält keinen Termin (VEVENT mit UID).',
    organizerMismatch: 'Der in dieser Nachricht angegebene Organisator stimmt nicht mit dem des gespeicherten Termins überein: Aktion abgelehnt.',
    uidMismatchInvite: 'Der gespeicherte Termin passt nicht zu dieser Einladung (andere UID).',
    uidMismatchReply: 'Der gespeicherte Termin passt nicht zu dieser Antwort (andere UID).',
    uidMismatchCancel: 'Der gespeicherte Termin passt nicht zu dieser Absage (andere UID).',
    staleCancel: 'Diese Absage ist älter als die gespeicherte Version des Termins (inzwischen neu angesetzt): Es wurde nichts entfernt.',
    noVevent: 'iCalendar-Objekt ohne VEVENT.',
    untitled: '(ohne Titel)',
    occurrenceNotFound: 'Termin der Serie nicht gefunden.',
    onlyOccurrence: 'Dies ist der einzige Termin dieses Objekts: Löschen Sie den gesamten Termin.',
    invalidDate: 'Ungültiges Datum.',
    noTodo: 'Dieses Objekt enthält keine Aufgabe.',
    noDavUrl: (kind: 'caldav' | 'carddav') => `Keine ${kind === 'caldav' ? 'CalDAV' : 'CardDAV'}-URL konfiguriert.`,
    calendarNotFound: 'Kalender nicht gefunden.',
    eventNotFound: 'Termin auf dem Server nicht gefunden.',
    eventModifiedElsewhere: 'Dieser Termin wurde anderswo geändert. Aktualisieren Sie die Ansicht und versuchen Sie es erneut.',
    calendarReadOnly: 'Dieser Kalender ist schreibgeschützt.',
    taskListNotFound: 'Aufgabenliste nicht gefunden.',
    taskNotFound: 'Aufgabe auf dem Server nicht gefunden.',
    taskModifiedElsewhere: 'Diese Aufgabe wurde anderswo geändert. Aktualisieren Sie die Ansicht und versuchen Sie es erneut.',
    listReadOnly: 'Diese Liste ist schreibgeschützt.',
    taskUnreadable: 'Aufgabe nach dem Speichern nicht lesbar.',
    addressBookNotFound: 'Adressbuch nicht gefunden.',
    contactModifiedElsewhere: 'Dieser Kontakt wurde anderswo geändert. Aktualisieren Sie die Ansicht und versuchen Sie es erneut.',
    serverError: (status: number) => `Serverfehler ${status}`,
    deleteRefused: (status: number) => `Löschen abgelehnt (${status})`,
    contactNotFound: 'Kontakt auf dem Server nicht gefunden. Aktualisieren Sie die Ansicht und versuchen Sie es erneut.',
    bookReadOnly: 'Dieses Adressbuch ist schreibgeschützt.',
    sameAddressBook: 'Der Kontakt ist bereits in diesem Adressbuch.',
    otherAccountBook: 'Ein Kontakt kann nur in ein Adressbuch desselben Kontos verschoben oder kopiert werden.',
    contactAlreadyInBook: 'Dieser Kontakt ist im Zieladressbuch bereits vorhanden.',
    /** Le déplacement a échoué et la copie n'a pas pu être retirée */
    contactReadFailed: 'Der Kontakt konnte nicht vom Server gelesen werden. Prüfen Sie die Verbindung und versuchen Sie es erneut.',
    cannotRemoveFromBook: 'In diesem Adressbuch können keine Kontakte gelöscht werden: Verwenden Sie stattdessen «Kopieren nach…».',
    transferUncertain: 'Die Verbindung zum Server wurde während der Übertragung unterbrochen. Prüfen Sie, in welchem Adressbuch sich der Kontakt befindet.',
    moveLeftCopy: (status: number) => `Das Original konnte nicht gelöscht werden (${status}) und die Kopie konnte nicht entfernt werden: Der Kontakt ist jetzt in beiden Adressbüchern.`,
    refused: (action: DavAction, status: number) => `${{ create: 'Erstellen', update: 'Ändern', delete: 'Löschen' }[action]} vom Server abgelehnt (${status}).`
  },
  it: {
    dayNames: ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'],
    monthNames: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
    ordinal: (n: number) => ({ 1: 'primo', 2: 'secondo', 3: 'terzo', 4: 'quarto', 5: 'quinto', [-1]: 'ultimo', [-2]: 'penultimo' } as Record<number, string>)[n] ?? '',
    dayRef: (name: string, day: number, ord: string, rank: number | undefined) => {
      // « la domenica » (femminile) ; con ordinale femminile : « la prima domenica »
      const fem = day === 6
      const o = ord ? (fem ? ord.replace(/o$/, 'a') : ord) : rank !== undefined ? `${rank}º` : ''
      // Élision devant une voyelle : « l’ultimo venerdì », « l’ultima domenica »
      if (/^[aeiou]/i.test(o)) return `l’${o} ${name}`
      return `${fem ? 'la' : 'il'} ${o ? o + ' ' : ''}${name}`
    },
    every: (freq: string, n: number) =>
      ({
        DAILY: n > 1 ? `Ogni ${n} giorni` : 'Ogni giorno',
        WEEKLY: n > 1 ? `Ogni ${n} settimane` : 'Ogni settimana',
        MONTHLY: n > 1 ? `Ogni ${n} mesi` : 'Ogni mese',
        YEARLY: n > 1 ? `Ogni ${n} anni` : 'Ogni anno',
        HOURLY: n > 1 ? `Ogni ${n} ore` : 'Ogni ora',
        MINUTELY: n > 1 ? `Ogni ${n} minuti` : 'Ogni minuto'
      } as Record<string, string>)[freq] ?? `Ricorrenza ${freq.toLowerCase()}`,
    weekdaysOnly: 'Tutti i giorni feriali (dal lunedì al venerdì)',
    withDays: (text: string, days: string[]) => `${text}, ${days.join(', ').replace(/, ([^,]*)$/, ' e $1')}`,
    monthDay: (d: number) => (d === -1 ? 'ultimo giorno' : d === 1 ? '1º' : String(d)),
    withMonthDays: (text: string, list: string[]) => `${text}, il ${list.join(', ')}`,
    withMonths: (text: string, list: string[]) => `${text}, a ${list.join(', ')}`,
    withCount: (text: string, n: number) => `${text}, ${n} ${n === 1 ? 'volta' : 'volte'}`,
    withUntil: (text: string, day: number, month: string, year: number) =>
      `${text}, fino a${day === 8 || day === 11 ? 'll’' : 'l '}${day === 1 ? '1º' : day} ${month} ${year}`,
    inviteUnreadable: 'Invito illeggibile: il contenuto iCalendar non è valido.',
    inviteNoVcalendar: 'Invito illeggibile: era atteso un oggetto VCALENDAR.',
    noEventUid: 'Questo file iCalendar non contiene nessun evento (VEVENT con UID).',
    organizerMismatch: 'L’organizzatore indicato in questo messaggio non corrisponde a quello dell’evento salvato: azione rifiutata.',
    uidMismatchInvite: 'L’evento salvato non corrisponde a questo invito (UID diverso).',
    uidMismatchReply: 'L’evento salvato non corrisponde a questa risposta (UID diverso).',
    uidMismatchCancel: 'L’evento salvato non corrisponde a questo annullamento (UID diverso).',
    staleCancel: 'Questo annullamento è precedente alla versione salvata dell’evento (nel frattempo riprogrammato): non è stato rimosso nulla.',
    noVevent: 'Oggetto iCalendar senza VEVENT.',
    untitled: '(senza titolo)',
    occurrenceNotFound: 'Occorrenza non trovata.',
    onlyOccurrence: 'È l’unica occorrenza di questo oggetto: elimina l’intero evento.',
    invalidDate: 'Data non valida.',
    noTodo: 'Questo oggetto non contiene nessuna attività.',
    noDavUrl: (kind: 'caldav' | 'carddav') => `Nessun URL ${kind === 'caldav' ? 'CalDAV' : 'CardDAV'} configurato.`,
    calendarNotFound: 'Calendario non trovato.',
    eventNotFound: 'Evento non trovato sul server.',
    eventModifiedElsewhere: 'Questo evento è stato modificato altrove. Aggiorna e riprova.',
    calendarReadOnly: 'Questo calendario è in sola lettura.',
    taskListNotFound: 'Elenco attività non trovato.',
    taskNotFound: 'Attività non trovata sul server.',
    taskModifiedElsewhere: 'Questa attività è stata modificata altrove. Aggiorna e riprova.',
    listReadOnly: 'Questo elenco è in sola lettura.',
    taskUnreadable: 'Attività illeggibile dopo il salvataggio.',
    addressBookNotFound: 'Rubrica non trovata.',
    contactModifiedElsewhere: 'Questo contatto è stato modificato altrove. Aggiorna e riprova.',
    serverError: (status: number) => `Errore del server ${status}`,
    deleteRefused: (status: number) => `Eliminazione rifiutata (${status})`,
    contactNotFound: 'Contatto non trovato sul server. Aggiorna e riprova.',
    bookReadOnly: 'Questa rubrica è in sola lettura.',
    sameAddressBook: 'Il contatto è già in questa rubrica.',
    otherAccountBook: 'Un contatto può essere spostato o copiato solo in una rubrica dello stesso account.',
    contactAlreadyInBook: 'Questo contatto esiste già nella rubrica di destinazione.',
    /** Le déplacement a échoué et la copie n'a pas pu être retirée */
    contactReadFailed: 'Impossibile leggere il contatto sul server. Controlla la connessione e riprova.',
    cannotRemoveFromBook: 'Questa rubrica non consente di eliminare contatti: usa invece «Copia in…».',
    transferUncertain: 'La connessione al server si è interrotta durante il trasferimento. Controlla in quale rubrica si trova il contatto.',
    moveLeftCopy: (status: number) => `Non è stato possibile eliminare l’originale (${status}) né rimuovere la copia: il contatto ora si trova in entrambe le rubriche.`,
    refused: (action: DavAction, status: number) => `${{ create: 'Creazione', update: 'Modifica', delete: 'Eliminazione' }[action]} rifiutata dal server (${status}).`
  },
  en: {
    dayNames: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    monthNames: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    ordinal: (n: number) => ({ 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', [-1]: 'last', [-2]: 'second to last' } as Record<number, string>)[n] ?? '',
    dayRef: (name: string, _day: number, ord: string, rank: number | undefined) => {
      const suffix = (k: number): string => `${k}${[11, 12, 13].includes(k % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[k % 10] ?? 'th'}`
      const o = ord || (rank !== undefined ? suffix(rank) : '')
      return o ? `the ${o} ${name}` : name
    },
    every: (freq: string, n: number) =>
      ({
        DAILY: n > 1 ? `Every ${n} days` : 'Every day',
        WEEKLY: n > 1 ? `Every ${n} weeks` : 'Every week',
        MONTHLY: n > 1 ? `Every ${n} months` : 'Every month',
        YEARLY: n > 1 ? `Every ${n} years` : 'Every year',
        HOURLY: n > 1 ? `Every ${n} hours` : 'Every hour',
        MINUTELY: n > 1 ? `Every ${n} minutes` : 'Every minute'
      } as Record<string, string>)[freq] ?? `Recurrence ${freq.toLowerCase()}`,
    weekdaysOnly: 'Every weekday (Monday to Friday)',
    withDays: (text: string, days: string[]) => `${text} on ${days.join(', ').replace(/, ([^,]*)$/, ' and $1')}`,
    monthDay: (d: number) => {
      if (d === -1) return 'last day'
      const k = Math.abs(d)
      return `${k}${[11, 12, 13].includes(k % 100) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[k % 10] ?? 'th'}`
    },
    withMonthDays: (text: string, list: string[]) => `${text} on the ${list.join(', ')}`,
    withMonths: (text: string, list: string[]) => `${text} in ${list.join(', ')}`,
    withCount: (text: string, n: number) => `${text}, ${n} ${n === 1 ? 'time' : 'times'}`,
    withUntil: (text: string, day: number, month: string, year: number) =>
      `${text}, until ${day} ${month} ${year}`,
    inviteUnreadable: 'Unreadable invitation: the iCalendar content is invalid.',
    inviteNoVcalendar: 'Unreadable invitation: a VCALENDAR object was expected.',
    noEventUid: 'This iCalendar file contains no event (VEVENT with UID).',
    organizerMismatch: 'The organiser named in this message does not match the one of the stored event: action refused.',
    uidMismatchInvite: 'The stored event does not match this invitation (different UID).',
    uidMismatchReply: 'The stored event does not match this reply (different UID).',
    uidMismatchCancel: 'The stored event does not match this cancellation (different UID).',
    staleCancel: 'This cancellation is older than the stored version of the event (rescheduled since): nothing was removed.',
    noVevent: 'iCalendar object without a VEVENT.',
    untitled: '(untitled)',
    occurrenceNotFound: 'Occurrence not found.',
    onlyOccurrence: 'This is the only occurrence of this object: delete the whole event.',
    invalidDate: 'Invalid date.',
    noTodo: 'This object does not contain a task.',
    noDavUrl: (kind: 'caldav' | 'carddav') => `No ${kind === 'caldav' ? 'CalDAV' : 'CardDAV'} URL configured.`,
    calendarNotFound: 'Calendar not found.',
    eventNotFound: 'Event not found on the server.',
    eventModifiedElsewhere: 'This event was modified elsewhere. Refresh and try again.',
    calendarReadOnly: 'This calendar is read-only.',
    taskListNotFound: 'Task list not found.',
    taskNotFound: 'Task not found on the server.',
    taskModifiedElsewhere: 'This task was modified elsewhere. Refresh and try again.',
    listReadOnly: 'This list is read-only.',
    taskUnreadable: 'Task unreadable after saving.',
    addressBookNotFound: 'Address book not found.',
    contactModifiedElsewhere: 'This contact was modified elsewhere. Refresh and try again.',
    serverError: (status: number) => `Server error ${status}`,
    deleteRefused: (status: number) => `Deletion refused (${status})`,
    contactNotFound: 'Contact not found on the server. Refresh and try again.',
    bookReadOnly: 'This address book is read-only.',
    sameAddressBook: 'The contact is already in this address book.',
    otherAccountBook: 'A contact can only be moved or copied to an address book of the same account.',
    contactAlreadyInBook: 'This contact already exists in the destination address book.',
    /** Le déplacement a échoué et la copie n'a pas pu être retirée */
    contactReadFailed: 'Could not read the contact from the server. Check the connection and try again.',
    cannotRemoveFromBook: 'This address book does not allow contacts to be deleted: use “Copy to…” instead.',
    transferUncertain: 'The connection to the server was interrupted during the transfer. Check which address book the contact is in.',
    moveLeftCopy: (status: number) => `The original could not be deleted (${status}) and the copy could not be removed: the contact is now in both address books.`,
    refused: (action: DavAction, status: number) => `${{ create: 'Creation', update: 'Modification', delete: 'Deletion' }[action]} refused by the server (${status}).`
  }
})
