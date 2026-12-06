import { defineMessages } from '@/core/i18n'

/** Textes du repérage des spams : badge, boutons, annulation et Réglages › IA › Repérage des spams */
export const t = defineMessages({
  fr: {
    likelySpam: 'Spam probable',
    suspicious: 'Suspect',
    aiOpinion: 'Avis de l’IA — vérifiez avant d’agir.',
    moveToSpam: 'Déplacer dans le spam',
    notSpam: 'Ce n’est pas un spam',
    notSpamDone: 'Message marqué comme légitime.',
    movedToSpam: (subject: string) => `Spam probable déplacé dans le spam : « ${subject} »`,
    undo: 'Annuler',
    undone: 'Message remis dans la boîte de réception.',
    undoFailed: 'Impossible de retrouver le message dans le dossier spam.',
    section: 'Repérage des spams',
    enable: 'Repérer les spams avec l’IA',
    enableHint: 'Chaque nouveau message reçu est examiné ; un badge signale ceux qui semblent indésirables. Rien n’est déplacé ni supprimé sans votre action.',
    needsProvider: 'Choisissez d’abord un fournisseur d’IA et un modèle ci-dessus.',
    accounts: 'Comptes examinés',
    autoMove: 'Déplacer automatiquement les spams sûrs',
    autoMoveHint: 'Seulement les messages jugés « spam » (pas les « suspects »), avec un bouton Annuler.',
    privacyTitle: 'Confidentialité',
    privacyLocal: 'Avec Ollama sur ce poste, rien ne le quitte.',
    privacyRemote: 'Avec un serveur Ollama distant, le texte part vers ce serveur (vérifiez qu’il est de confiance et protégé).',
    reasonQuote: (r: string) => `Selon l’IA : « ${r} »`,
    privacy:
      'L’expéditeur, l’objet et le début (1 500 caractères au plus) de chaque nouveau message sont envoyés au fournisseur d’IA choisi. ' +
      'Vos contacts, vos propres adresses et les expéditeurs bloqués sont traités sans IA.'
  },
  de: {
    likelySpam: 'Wahrscheinlich Spam',
    suspicious: 'Verdächtig',
    aiOpinion: 'Einschätzung der KI – prüfen Sie, bevor Sie handeln.',
    moveToSpam: 'In den Spam verschieben',
    notSpam: 'Das ist kein Spam',
    notSpamDone: 'Nachricht als legitim markiert.',
    movedToSpam: (subject: string) => `Wahrscheinlicher Spam in den Spam-Ordner verschoben: «${subject}»`,
    undo: 'Rückgängig',
    undone: 'Nachricht zurück in den Posteingang verschoben.',
    undoFailed: 'Die Nachricht wurde im Spam-Ordner nicht gefunden.',
    section: 'Spam-Erkennung',
    enable: 'Spam mit der KI erkennen',
    enableHint: 'Jede neu eingegangene Nachricht wird geprüft; ein Abzeichen markiert verdächtige. Ohne Ihr Zutun wird nichts verschoben oder gelöscht.',
    needsProvider: 'Wählen Sie oben zuerst einen KI-Anbieter und ein Modell.',
    accounts: 'Geprüfte Konten',
    autoMove: 'Sicheren Spam automatisch verschieben',
    autoMoveHint: 'Nur als «Spam» eingestufte Nachrichten (nicht die «verdächtigen»), mit Rückgängig-Schaltfläche.',
    privacyTitle: 'Datenschutz',
    privacyLocal: 'Mit Ollama auf diesem Rechner verlässt nichts den Rechner.',
    privacyRemote: 'Mit einem entfernten Ollama-Server gelangt der Text auf diesen Server (prüfen Sie, ob er vertrauenswürdig und geschützt ist).',
    reasonQuote: (r: string) => `Laut KI: «${r}»`,
    privacy:
      'Absender, Betreff und Anfang (höchstens 1 500 Zeichen) jeder neuen Nachricht werden an den gewählten KI-Anbieter gesendet. ' +
      'Ihre Kontakte, Ihre eigenen Adressen und gesperrte Absender werden ohne KI behandelt.'
  },
  it: {
    likelySpam: 'Probabile spam',
    suspicious: 'Sospetto',
    aiOpinion: 'Parere dell’IA: verifica prima di agire.',
    moveToSpam: 'Sposta nello spam',
    notSpam: 'Non è spam',
    notSpamDone: 'Messaggio segnato come legittimo.',
    movedToSpam: (subject: string) => `Probabile spam spostato nello spam: «${subject}»`,
    undo: 'Annulla',
    undone: 'Messaggio rimesso nella posta in arrivo.',
    undoFailed: 'Impossibile ritrovare il messaggio nella cartella spam.',
    section: 'Rilevamento dello spam',
    enable: 'Rileva lo spam con l’IA',
    enableHint: 'Ogni nuovo messaggio ricevuto viene esaminato; un’etichetta segnala quelli indesiderati. Nulla viene spostato o eliminato senza una tua azione.',
    needsProvider: 'Scegli prima un fornitore di IA e un modello qui sopra.',
    accounts: 'Account esaminati',
    autoMove: 'Sposta automaticamente lo spam sicuro',
    autoMoveHint: 'Solo i messaggi giudicati «spam» (non i «sospetti»), con un pulsante Annulla.',
    privacyTitle: 'Privacy',
    privacyLocal: 'Con Ollama su questo computer nulla lo lascia.',
    privacyRemote: 'Con un server Ollama remoto il testo viene inviato a quel server (verifica che sia affidabile e protetto).',
    reasonQuote: (r: string) => `Secondo l’IA: «${r}»`,
    privacy:
      'Il mittente, l’oggetto e l’inizio (al massimo 1 500 caratteri) di ogni nuovo messaggio vengono inviati al fornitore di IA scelto. ' +
      'I tuoi contatti, i tuoi indirizzi e i mittenti bloccati sono trattati senza IA.'
  },
  en: {
    likelySpam: 'Likely spam',
    suspicious: 'Suspicious',
    aiOpinion: 'AI opinion — check before acting.',
    moveToSpam: 'Move to spam',
    notSpam: 'Not spam',
    notSpamDone: 'Message marked as legitimate.',
    movedToSpam: (subject: string) => `Likely spam moved to the spam folder: “${subject}”`,
    undo: 'Undo',
    undone: 'Message put back in the inbox.',
    undoFailed: 'Could not find the message in the spam folder.',
    section: 'Spam detection',
    enable: 'Spot spam with AI',
    enableHint: 'Every new message that arrives is examined; a badge flags the ones that look unwanted. Nothing is moved or deleted unless you act.',
    needsProvider: 'Choose an AI provider and a model above first.',
    accounts: 'Accounts examined',
    autoMove: 'Automatically move sure spam',
    autoMoveHint: 'Only messages judged “spam” (not “suspicious”), with an Undo button.',
    privacyTitle: 'Privacy',
    privacyLocal: 'With Ollama on this computer, nothing leaves it.',
    privacyRemote: 'With a remote Ollama server, the text is sent to that server (make sure it is trusted and protected).',
    reasonQuote: (r: string) => `According to the AI: “${r}”`,
    privacy:
      'The sender, subject and beginning (at most 1,500 characters) of each new message are sent to the chosen AI provider. ' +
      'Your contacts, your own addresses and blocked senders are handled without AI.'
  }
})
