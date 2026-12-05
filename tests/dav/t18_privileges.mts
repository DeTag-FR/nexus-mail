// Droits sur une collection (DAV:current-user-privilege-set) : lecture seule, ajout, suppression
import { collectionRights } from '../../src/main/services/dav/privileges.ts'
import { check, done } from './h.mts'
const r = (...names: string[]) => collectionRights({ privilege: names.length === 1 ? { [names[0]]: {} } : names.map((n) => ({ [n]: {} })) })
const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), got)

eq('lecture seule', r('read', 'readCurrentUserPrivilegeSet'), { readOnly: true, canAdd: false, canRemove: false })
eq('write : tout', r('read', 'write'), { readOnly: false, canAdd: true, canRemove: true })
eq('all : tout (objet seul, pas de tableau)', r('all'), { readOnly: false, canAdd: true, canRemove: true })
eq('write-content + unbind sans bind : modifiable, pas d’ajout', r('read', 'writeContent', 'unbind'), { readOnly: false, canAdd: false, canRemove: true })
eq('bind sans unbind', r('read', 'bind'), { readOnly: false, canAdd: true, canRemove: false })
eq('write-properties seul (renommer le carnet) = lecture seule', r('read', 'writeProperties'), { readOnly: true, canAdd: false, canRemove: false })
eq('ensemble vide = lecture seule', collectionRights({}), { readOnly: true, canAdd: false, canRemove: false })
eq('propriété absente ou illisible', [collectionRights(undefined), collectionRights(''), collectionRights('x')], [undefined, undefined, undefined])
eq('privilège mal formé ignoré', collectionRights({ privilege: [null, 'texte', { write: {} }] }), { readOnly: false, canAdd: true, canRemove: true })
done()
