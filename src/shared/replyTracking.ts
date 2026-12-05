/**
 * Suivi des réponses : identifiants des deux vues intelligentes du volet des dossiers. Ce sont des « dossiers »
 * fictifs de l'interface (jamais envoyés au serveur) ; chaque message listé garde son vrai dossier.
 */
export const REPLY_VIEW = { toReply: '@reply:toReply', awaiting: '@reply:awaiting' } as const

export const isReplyView = (folder: string | undefined): boolean => folder === REPLY_VIEW.toReply || folder === REPLY_VIEW.awaiting
