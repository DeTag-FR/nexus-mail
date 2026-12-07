import { defineMessages } from '@/core/i18n'

/** Textes du tri des mails : badges de la liste et Réglages › Assistant IA › Tri des mails */
export const t = defineMessages({
  fr: {
    action: 'À traiter',
    info: 'Info',
    newsletter: 'Newsletter',
    invoice: 'Facture',
    notification: 'Notification',
    personal: 'Personnel',
    urgent: 'Urgent',
    aiSummary: (s: string) => `Selon l’IA : « ${s} »`,
    section: 'Tri des mails',
    enable: 'Trier les mails avec l’IA',
    enableHint: 'Chaque nouveau message reçu reçoit une catégorie (à traiter, facture, newsletter…), une priorité et un résumé d’une ligne, affichés en badge dans la liste. Rien n’est déplacé ni supprimé.',
    needsProvider: 'Choisissez d’abord un fournisseur d’IA et un modèle ci-dessus.',
    accounts: 'Comptes triés',
    runNow: 'Trier maintenant',
    runNowHint: 'Examine les 30 derniers messages de la boîte de réception de chaque compte trié (les messages déjà triés sont ignorés).',
    queued: (n: number) => (n ? `${n} message${n > 1 ? 's' : ''} en cours de tri.` : 'Rien de nouveau à trier.'),
    privacyTitle: 'Confidentialité',
    privacyLocal: 'Avec Ollama sur ce poste, rien ne le quitte.',
    privacyRemote: 'Avec un serveur Ollama distant, le texte part vers ce serveur (vérifiez qu’il est de confiance et protégé).',
    privacy:
      'L’expéditeur, l’objet et le début (1 500 caractères au plus) des messages sont envoyés au fournisseur d’IA choisi. ' +
      'Tous les messages reçus sont envoyés, sauf les vôtres. Le résumé d’une ligne est conservé en local, sur ce poste.',
    markDone: 'Marquer comme traité',
    markDoneHint: (title?: string) => (title ? `${title} — cliquer pour marquer comme traité` : 'Cliquer pour marquer comme traité')
  },
  de: {
    action: 'Zu erledigen',
    info: 'Info',
    newsletter: 'Newsletter',
    invoice: 'Rechnung',
    notification: 'Benachrichtigung',
    personal: 'Persönlich',
    urgent: 'Dringend',
    aiSummary: (s: string) => `Laut KI: «${s}»`,
    section: 'E-Mail-Sortierung',
    enable: 'E-Mails mit KI sortieren',
    enableHint: 'Jede neue Nachricht erhält eine Kategorie (zu erledigen, Rechnung, Newsletter …), eine Priorität und eine einzeilige Zusammenfassung als Badge in der Liste. Es wird nichts verschoben oder gelöscht.',
    needsProvider: 'Wählen Sie zuerst oben einen KI-Anbieter und ein Modell.',
    accounts: 'Sortierte Konten',
    runNow: 'Jetzt sortieren',
    runNowHint: 'Prüft die letzten 30 Nachrichten im Posteingang jedes sortierten Kontos (bereits sortierte werden übersprungen).',
    queued: (n: number) => (n ? `${n} Nachricht${n > 1 ? 'en' : ''} werden sortiert.` : 'Nichts Neues zu sortieren.'),
    privacyTitle: 'Datenschutz',
    privacyLocal: 'Mit Ollama auf diesem Computer verlässt nichts das Gerät.',
    privacyRemote: 'Bei einem entfernten Ollama-Server geht der Text an diesen Server (prüfen Sie, ob er vertrauenswürdig und geschützt ist).',
    privacy:
      'Absender, Betreff und Anfang (höchstens 1 500 Zeichen) der Nachrichten gehen an den gewählten KI-Anbieter. ' +
      'Alle empfangenen Nachrichten werden gesendet, ausser Ihren eigenen. Die einzeilige Zusammenfassung bleibt lokal auf diesem Computer.',
    markDone: 'Als erledigt markieren',
    markDoneHint: (title?: string) => (title ? `${title} – klicken, um als erledigt zu markieren` : 'Klicken, um als erledigt zu markieren')
  },
  it: {
    action: 'Da fare',
    info: 'Info',
    newsletter: 'Newsletter',
    invoice: 'Fattura',
    notification: 'Notifica',
    personal: 'Personale',
    urgent: 'Urgente',
    aiSummary: (s: string) => `Secondo l’IA: «${s}»`,
    section: 'Smistamento delle e-mail',
    enable: 'Smista le e-mail con l’IA',
    enableHint: 'Ogni nuovo messaggio riceve una categoria (da fare, fattura, newsletter…), una priorità e un riassunto di una riga, mostrati come badge nell’elenco. Nulla viene spostato o eliminato.',
    needsProvider: 'Scegli prima un fornitore di IA e un modello qui sopra.',
    accounts: 'Account smistati',
    runNow: 'Smista ora',
    runNowHint: 'Esamina gli ultimi 30 messaggi della posta in arrivo di ogni account smistato (quelli già smistati vengono ignorati).',
    queued: (n: number) => (n ? `${n} messagg${n > 1 ? 'i' : 'io'} in corso di smistamento.` : 'Niente di nuovo da smistare.'),
    privacyTitle: 'Riservatezza',
    privacyLocal: 'Con Ollama su questo computer, nulla lo lascia.',
    privacyRemote: 'Con un server Ollama remoto, il testo va a quel server (verifica che sia affidabile e protetto).',
    privacy:
      'Mittente, oggetto e inizio (al massimo 1 500 caratteri) dei messaggi vengono inviati al fornitore di IA scelto. ' +
      'Tutti i messaggi ricevuti vengono inviati, tranne i tuoi. Il riassunto di una riga resta in locale su questo computer.',
    markDone: 'Segna come gestito',
    markDoneHint: (title?: string) => (title ? `${title} — clicca per segnarlo come gestito` : 'Clicca per segnarlo come gestito')
  },
  en: {
    action: 'To do',
    info: 'Info',
    newsletter: 'Newsletter',
    invoice: 'Invoice',
    notification: 'Notification',
    personal: 'Personal',
    urgent: 'Urgent',
    aiSummary: (s: string) => `According to the AI: “${s}”`,
    section: 'Mail sorting',
    enable: 'Sort mail with AI',
    enableHint: 'Each new message gets a category (to do, invoice, newsletter…), a priority and a one-line summary, shown as a badge in the list. Nothing is moved or deleted.',
    needsProvider: 'First choose an AI provider and a model above.',
    accounts: 'Accounts sorted',
    runNow: 'Sort now',
    runNowHint: 'Looks at the last 30 messages in the inbox of each sorted account (messages already sorted are skipped).',
    queued: (n: number) => (n ? `${n} message${n > 1 ? 's' : ''} being sorted.` : 'Nothing new to sort.'),
    privacyTitle: 'Privacy',
    privacyLocal: 'With Ollama on this computer, nothing leaves it.',
    privacyRemote: 'With a remote Ollama server, the text goes to that server (check that it is trusted and protected).',
    privacy:
      'The sender, subject and beginning (1,500 characters at most) of messages are sent to the chosen AI provider. ' +
      'All received messages are sent, except your own. The one-line summary is kept locally on this computer.',
    markDone: 'Mark as dealt with',
    markDoneHint: (title?: string) => (title ? `${title} — click to mark as dealt with` : 'Click to mark as dealt with')
  }
})
