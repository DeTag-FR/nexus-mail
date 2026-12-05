/**
 * Droits de l'utilisateur sur une collection WebDAV, d'après DAV:current-user-privilege-set (RFC 3744)
 * tel que tsdav le rend (`{ privilege: { write: {} } | [{ read: {} }, { bind: {} }] }`, noms en camelCase).
 * Module pur (testé par Node) : aucun import.
 */
export interface CollectionRights {
  /** Aucun privilège d'écriture : ni ajout, ni modification, ni suppression */
  readOnly: boolean
  /** Ajouter une ressource (DAV:bind, compris dans DAV:write et DAV:all) */
  canAdd: boolean
  /** Supprimer une ressource (DAV:unbind, compris dans DAV:write et DAV:all) */
  canRemove: boolean
}

/**
 * Privilèges qui permettent de changer les contacts (noms convertis en camelCase par tsdav). Pas write-properties :
 * il ne sert qu'à renommer la collection, modifier une vCard exige write-content.
 */
const WRITE_FAMILY = new Set(['all', 'write', 'writeContent', 'bind', 'unbind'])

/** `undefined` si la valeur n'est pas un ensemble de privilèges exploitable */
export function collectionRights(privilegeSet: unknown): CollectionRights | undefined {
  if (!privilegeSet || typeof privilegeSet !== 'object') return undefined
  const privileges = ([] as unknown[]).concat((privilegeSet as { privilege?: unknown }).privilege ?? [])
  const names = new Set(privileges.flatMap((p) => (p && typeof p === 'object' ? Object.keys(p) : [])))
  const has = (...list: string[]): boolean => list.some((n) => names.has(n))
  return {
    readOnly: ![...names].some((n) => WRITE_FAMILY.has(n)),
    canAdd: has('all', 'write', 'bind'),
    canRemove: has('all', 'write', 'unbind')
  }
}
