import { defineMessages } from '@/core/i18n'

/** Textes du diagnostic d'Infomaniak AI Tools (Réglages › Assistant IA › Diagnostic) */
export const t = defineMessages({
  fr: {
    title: 'Diagnostic',
    hint: 'Teste ce que votre produit AI Tools et votre modèle savent faire (appel d’outils, JSON imposé, embeddings, reclassement, recherche kDrive). Quelques jetons sont consommés ; aucune donnée personnelle n’est envoyée.',
    run: 'Lancer le diagnostic',
    models: (chat: number, emb: number, rr: number) => `Modèles : ${chat} de chat, ${emb} d’embeddings, ${rr} de reclassement`,
    tools: 'Appel d’outils',
    jsonSchema: 'Sortie JSON imposée',
    embeddings: 'Embeddings',
    rerank: 'Reclassement (rerank)',
    contentSearch: 'Recherche kDrive dans le contenu',
    ok: 'Pris en charge',
    warn: 'Réponse inattendue',
    ko: 'Refusé',
    skip: 'Aucun modèle disponible',
    copy: 'Copier le rapport',
    copied: 'Rapport copié.'
  },
  de: {
    title: 'Diagnose',
    hint: 'Testet, was Ihr AI-Tools-Produkt und Ihr Modell können (Tool-Aufrufe, erzwungenes JSON, Embeddings, Reranking, kDrive-Suche). Es werden einige Tokens verbraucht; es werden keine persönlichen Daten gesendet.',
    run: 'Diagnose starten',
    models: (chat: number, emb: number, rr: number) => `Modelle: ${chat} Chat, ${emb} Embeddings, ${rr} Reranking`,
    tools: 'Tool-Aufrufe',
    jsonSchema: 'Erzwungene JSON-Ausgabe',
    embeddings: 'Embeddings',
    rerank: 'Reranking',
    contentSearch: 'kDrive-Suche im Inhalt',
    ok: 'Unterstützt',
    warn: 'Unerwartete Antwort',
    ko: 'Abgelehnt',
    skip: 'Kein Modell verfügbar',
    copy: 'Bericht kopieren',
    copied: 'Bericht kopiert.'
  },
  it: {
    title: 'Diagnostica',
    hint: 'Verifica cosa sanno fare il tuo prodotto AI Tools e il tuo modello (chiamata di strumenti, JSON imposto, embedding, riclassificazione, ricerca kDrive). Vengono consumati pochi token; nessun dato personale viene inviato.',
    run: 'Avvia la diagnostica',
    models: (chat: number, emb: number, rr: number) => `Modelli: ${chat} di chat, ${emb} di embedding, ${rr} di riclassificazione`,
    tools: 'Chiamata di strumenti',
    jsonSchema: 'Output JSON imposto',
    embeddings: 'Embedding',
    rerank: 'Riclassificazione (rerank)',
    contentSearch: 'Ricerca kDrive nel contenuto',
    ok: 'Supportato',
    warn: 'Risposta inattesa',
    ko: 'Rifiutato',
    skip: 'Nessun modello disponibile',
    copy: 'Copia il rapporto',
    copied: 'Rapporto copiato.'
  },
  en: {
    title: 'Diagnostic',
    hint: 'Tests what your AI Tools product and model can do (tool calling, enforced JSON, embeddings, reranking, kDrive search). A few tokens are used; no personal data is sent.',
    run: 'Run the diagnostic',
    models: (chat: number, emb: number, rr: number) => `Models: ${chat} chat, ${emb} embeddings, ${rr} reranking`,
    tools: 'Tool calling',
    jsonSchema: 'Enforced JSON output',
    embeddings: 'Embeddings',
    rerank: 'Reranking',
    contentSearch: 'kDrive content search',
    ok: 'Supported',
    warn: 'Unexpected reply',
    ko: 'Refused',
    skip: 'No model available',
    copy: 'Copy the report',
    copied: 'Report copied.'
  }
})
