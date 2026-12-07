import { defineMessages } from '@/core/i18n'

/** Textes de la recherche par sens : Réglages › Assistant IA › Recherche par sens */
export const t = defineMessages({
  fr: {
    section: 'Recherche par sens',
    enable: 'Rechercher mes mails par le sens',
    enableHint: 'L’assistant retrouve un mail d’après son sujet (« le mail où on parlait du serveur ») même sans le mot exact. Rien n’est modifié ni envoyé.',
    needsOllama: 'Disponible avec Ollama seulement : choisissez-le ci-dessus. Un modèle d’embeddings est nécessaire (par exemple bge-m3).',
    accounts: 'Comptes indexés',
    status: (n: number, model?: string) => `${n} message${n > 1 ? 's' : ''} indexé${n > 1 ? 's' : ''}${model ? ` · ${model}` : ''}`,
    indexing: 'Indexation en cours…',
    runNow: 'Indexer maintenant',
    runNowHint: 'Indexe jusqu’à 1 000 messages récents de la boîte de réception de chaque compte. Les nouveaux messages sont ensuite ajoutés au fil de l’eau.',
    clear: 'Effacer l’index',
    cleared: 'Index effacé.',
    privacyTitle: 'Confidentialité',
    privacy:
      'L’objet, l’expéditeur et l’aperçu (500 caractères au plus, API Mail seulement) de chaque message sont envoyés au serveur Ollama pour calculer son vecteur. ' +
      'L’index, gardé en local sur ce poste, contient ces vecteurs, l’objet, l’expéditeur et la date — pas le corps des messages.',
    privacyLocal: 'Avec Ollama sur ce poste, rien ne le quitte.',
    privacyRemote: 'Avec un serveur Ollama distant, le texte part vers ce serveur (vérifiez qu’il est de confiance et protégé).'
  },
  de: {
    section: 'Bedeutungssuche',
    enable: 'Mails nach Bedeutung suchen',
    enableHint: 'Der Assistent findet eine Mail anhand ihres Themas («die Mail über den Server»), auch ohne das genaue Wort. Es wird nichts verändert oder gesendet.',
    needsOllama: 'Nur mit Ollama verfügbar: Wählen Sie es oben aus. Ein Embedding-Modell ist nötig (zum Beispiel bge-m3).',
    accounts: 'Indexierte Konten',
    status: (n: number, model?: string) => `${n} Nachricht${n > 1 ? 'en' : ''} indexiert${model ? ` · ${model}` : ''}`,
    indexing: 'Indexierung läuft…',
    runNow: 'Jetzt indexieren',
    runNowHint: 'Indexiert bis zu 1000 neuere Nachrichten des Posteingangs jedes Kontos. Neue Nachrichten werden danach laufend ergänzt.',
    clear: 'Index löschen',
    cleared: 'Index gelöscht.',
    privacyTitle: 'Datenschutz',
    privacy:
      'Betreff, Absender und Vorschau (höchstens 500 Zeichen, nur mit der Mail-API) jeder Nachricht gehen an den Ollama-Server, der ihren Vektor berechnet. ' +
      'Der lokal auf diesem Rechner gespeicherte Index enthält diese Vektoren, Betreff, Absender und Datum – nicht den Nachrichtentext.',
    privacyLocal: 'Mit Ollama auf diesem Rechner verlässt nichts den Rechner.',
    privacyRemote: 'Bei einem entfernten Ollama-Server geht der Text an diesen Server (prüfen Sie, ob er vertrauenswürdig und geschützt ist).'
  },
  it: {
    section: 'Ricerca per significato',
    enable: 'Cerca le mail per significato',
    enableHint: 'L’assistente ritrova una mail dal suo argomento («la mail dove si parlava del server») anche senza la parola esatta. Nulla viene modificato o inviato.',
    needsOllama: 'Disponibile solo con Ollama: sceglilo qui sopra. Serve un modello di embedding (per esempio bge-m3).',
    accounts: 'Account indicizzati',
    status: (n: number, model?: string) => `${n} messagg${n > 1 ? 'i indicizzati' : 'io indicizzato'}${model ? ` · ${model}` : ''}`,
    indexing: 'Indicizzazione in corso…',
    runNow: 'Indicizza ora',
    runNowHint: 'Indicizza fino a 1000 messaggi recenti della posta in arrivo di ogni account. I nuovi messaggi vengono poi aggiunti man mano.',
    clear: 'Cancella l’indice',
    cleared: 'Indice cancellato.',
    privacyTitle: 'Riservatezza',
    privacy:
      'L’oggetto, il mittente e l’anteprima (al massimo 500 caratteri, solo con l’API Mail) di ogni messaggio vengono inviati al server Ollama per calcolarne il vettore. ' +
      'L’indice, conservato in locale su questo computer, contiene questi vettori, l’oggetto, il mittente e la data — non il corpo dei messaggi.',
    privacyLocal: 'Con Ollama su questo computer, nulla lo lascia.',
    privacyRemote: 'Con un server Ollama remoto, il testo parte verso quel server (verifica che sia affidabile e protetto).'
  },
  en: {
    section: 'Meaning search',
    enable: 'Search my mail by meaning',
    enableHint: 'The assistant finds a mail from its topic (“the mail about the server”) even without the exact word. Nothing is changed or sent.',
    needsOllama: 'Available with Ollama only: choose it above. An embedding model is required (for example bge-m3).',
    accounts: 'Indexed accounts',
    status: (n: number, model?: string) => `${n} message${n === 1 ? '' : 's'} indexed${model ? ` · ${model}` : ''}`,
    indexing: 'Indexing…',
    runNow: 'Index now',
    runNowHint: 'Indexes up to 1,000 recent messages from each account’s inbox. New messages are then added as they arrive.',
    clear: 'Clear the index',
    cleared: 'Index cleared.',
    privacyTitle: 'Privacy',
    privacy:
      'The subject, sender and preview (500 characters at most, Mail API only) of each message are sent to the Ollama server to compute its vector. ' +
      'The index, kept locally on this computer, holds those vectors, the subject, sender and date — not the message bodies.',
    privacyLocal: 'With Ollama on this computer, nothing leaves it.',
    privacyRemote: 'With a remote Ollama server, the text is sent to that server (make sure it is trusted and protected).'
  }
})
