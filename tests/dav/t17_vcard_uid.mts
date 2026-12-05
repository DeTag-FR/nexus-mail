// vCard : copie sous un nouvel UID (withVCardUid, « Copier vers… » des contacts)
import { parseVCard, withVCardUid } from '../../src/main/services/dav/vcard.ts'
import { check, done } from './h.mts'
const crlf = (...l: string[]) => l.join('\r\n') + '\r\n'
const NEW = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

const v3 = crlf('BEGIN:VCARD', 'VERSION:3.0', 'FN:Jean Dupont', 'item1.EMAIL;type=INTERNET:jean@example.com', 'X-CUSTOM;X-P="a:b":valeur',
  'UID:11111111-2222-3333-4444-555555555555', 'NOTE:fin', 'END:VCARD')
const c3 = withVCardUid(v3, NEW)
check('UID remplacé', c3.includes(`\r\nUID:${NEW}\r\n`) && !c3.includes('11111111'), c3)
check('reste recopié octet pour octet', c3 === v3.replace('UID:11111111-2222-3333-4444-555555555555', `UID:${NEW}`))
check('UID relu', parseVCard(c3).uid === NEW, parseVCard(c3).uid)

const v4 = crlf('BEGIN:VCARD', 'VERSION:4.0', 'FN:A', 'UID;VALUE=uri:urn:uuid:0123', ' 4567-89ab', 'END:VCARD')
const c4 = withVCardUid(v4, NEW)
check('urn:uuid et paramètres conservés, continuation retirée', c4 === crlf('BEGIN:VCARD', 'VERSION:4.0', 'FN:A', `UID;VALUE=uri:urn:uuid:${NEW}`, 'END:VCARD'), c4)

const grp = crlf('BEGIN:VCARD', 'VERSION:3.0', 'item2.UID;X-Q="x:y":old', 'FN:B', 'END:VCARD')
check('groupe et paramètre entre guillemets contenant « : »', withVCardUid(grp, NEW).includes(`item2.UID;X-Q="x:y":${NEW}\r\n`), withVCardUid(grp, NEW))

const none = 'BEGIN:VCARD\nVERSION:3.0\nFN:Sans UID\nEND:VCARD\n'
check('sans UID : ajouté avant END:VCARD, fins de ligne LF conservées', withVCardUid(none, NEW) === `BEGIN:VCARD\nVERSION:3.0\nFN:Sans UID\nUID:${NEW}\nEND:VCARD\n`, withVCardUid(none, NEW))

const nested = crlf('BEGIN:VCARD', 'VERSION:2.1', 'FN:Chef', 'AGENT:', 'BEGIN:VCARD', 'VERSION:2.1', 'FN:Assistant', 'UID:agent-uid', 'END:VCARD', 'UID:chef-uid', 'END:VCARD')
const cn = withVCardUid(nested, NEW)
check('carte imbriquée intacte, UID externe remplacé', cn.includes('UID:agent-uid\r\n') && cn.includes(`UID:${NEW}\r\nEND:VCARD\r\n`) && !cn.includes('chef-uid'), cn)
check('pas d’UID ajouté en double', (cn.match(/UID:/g) ?? []).length === 2, cn)
check('ligne UID sans deux-points remplacée entièrement', withVCardUid(crlf('BEGIN:VCARD', 'UID;X="a:b"', 'END:VCARD'), NEW) === crlf('BEGIN:VCARD', `UID:${NEW}`, 'END:VCARD'))
check('pas de propriété « UIDX » confondue', withVCardUid(crlf('BEGIN:VCARD', 'X-UIDX:1', 'UID:2', 'END:VCARD'), NEW).includes('X-UIDX:1\r\n'))
done()
