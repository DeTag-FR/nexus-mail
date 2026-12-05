// vCard : pliage/dépliage, échappement, lignes inchangées recopiées, PHOTO, groupes Apple, version 4.0
import { parseVCard, buildVCard } from '../../src/main/services/dav/vcard.ts'
import { check, known, done } from './h.mts'
const b64 = 'A'.repeat(200)
const v3 = ['BEGIN:VCARD', 'VERSION:3.0', 'PRODID:-//Apple Inc.//iOS 17//EN', 'N:Dupont;Jean;Marie;Dr;', 'FN:Jean Dupont', 'ORG:ACME SA;Ventes;',
  'item1.EMAIL;type=INTERNET;type=pref:jean@example.com', 'item1.X-ABLabel:_$!<Other>!$_', 'TEL;TYPE=CELL;TYPE=pref;TYPE=VOICE:+41 79 000 00 00',
  'ADR;TYPE=WORK:Case postale 12;Bât. B;Rue de l\\,Exemple 3;Genève;;1201;Suisse',
  'NOTE:Ligne 1\\nLigne 2 avec \; point-virgule\\, virgule et \\\\ barre — éèàü日本語 très long texte pour forcer le pliage de la ligne au-delà de soixante-quinze octets',
  'CATEGORIES:Amis,Travail', 'CATEGORIES:VIP',
  `PHOTO;ENCODING=b;TYPE=JPEG:${b64.slice(0, 60)}`, ` ${b64.slice(60, 130)}`, ` ${b64.slice(130)}`,
  'X-SOCIALPROFILE;type=twitter:x-apple:jdupont', 'IMPP;X-SERVICE-TYPE=Skype:skype:jdupont', 'UID:11111111-2222-3333-4444-555555555555', 'REV:2025-01-01T00:00:00Z', 'END:VCARD'].join('\r\n') + '\r\n'
const p = parseVCard(v3)
check('N/FN', p.lastName === 'Dupont' && p.firstName === 'Jean' && p.fullName === 'Jean Dupont')
check('note dépliée et déséchappée', p.note === 'Ligne 1\nLigne 2 avec ; point-virgule, virgule et \\ barre — éèàü日本語 très long texte pour forcer le pliage de la ligne au-delà de soixante-quinze octets', p.note)
check('catégories sur 2 lignes', JSON.stringify(p.categories) === '["Amis","Travail","VIP"]', p.categories)
check('photo base64 recollée', p.photo === `data:image/jpeg;base64,${b64}`, p.photo?.slice(0, 40))
check('adresse avec virgule échappée', p.addresses[0].street === 'Case postale 12\nBât. B\nRue de l,Exemple 3' && p.addresses[0].postalCode === '1201', p.addresses[0])
check('email type autre (pref/internet ignorés)', p.emails[0].value === 'jean@example.com', p.emails)
// réécriture sans changement
const out = buildVCard({ ...p, id: 'x', etag: undefined } as never, v3)
const unf = out.replace(/\r\n[ \t]/g, '')
for (const l of ['N:Dupont;Jean;Marie;Dr;', 'ORG:ACME SA;Ventes;', 'item1.EMAIL;type=INTERNET;type=pref:jean@example.com', 'item1.X-ABLabel:_$!<Other>!$_',
  'TEL;TYPE=CELL;TYPE=pref;TYPE=VOICE:+41 79 000 00 00', 'ADR;TYPE=WORK:Case postale 12;Bât. B;Rue de l\\,Exemple 3;Genève;;1201;Suisse', 'CATEGORIES:Amis,Travail', 'CATEGORIES:VIP',
  'X-SOCIALPROFILE;type=twitter:x-apple:jdupont', 'IMPP;X-SERVICE-TYPE=Skype:skype:jdupont', 'UID:11111111-2222-3333-4444-555555555555'])
  check(`ligne inchangée recopiée : ${l.slice(0, 40)}`, unf.includes(l + '\r\n'))
check('photo conservée', unf.includes(`PHOTO;ENCODING=b;TYPE=JPEG:${b64}`))
check('lignes ≤ 75 octets', out.split('\r\n').every(l => Buffer.byteLength(l) <= 75), out.split('\r\n').filter(l => Buffer.byteLength(l) > 75))
check('pas de caractère coupé', !out.includes('�') && Buffer.from(out).toString('utf8') === out)
check('note relue identique', parseVCard(out).note === p.note)
// modification de la note seulement
const out2 = buildVCard({ ...p, note: 'a;b,c\\d\ne' } as never, v3)
check('note réécrite et échappée', out2.replace(/\r\n[ \t]/g, '').includes('NOTE:a\\;b\\,c\\\\d\\ne\r\n'), out2.match(/NOTE.*/))
check('relue', parseVCard(out2).note === 'a;b,c\\d\ne')
// modification de la ville : case postale et complément ?
const out3 = buildVCard({ ...p, addresses: [{ ...p.addresses[0], city: 'Lausanne' }] } as never, v3)
const adr = out3.replace(/\r\n[ \t]/g, '').match(/^ADR.*$/m)![0]
known('ADR : case postale et complément restent dans leurs champs', adr === 'ADR;TYPE=WORK:Case postale 12;Bât. B;Rue de l\\,Exemple 3;Lausanne;;1201;Suisse', adr)
// suppression de l'email du groupe item1 : X-ABLabel orphelin retiré
const out4 = buildVCard({ ...p, emails: [] } as never, v3)
check('libellé Apple orphelin retiré', !out4.includes('item1.'), out4.match(/item1.*/g))
// vCard 4.0
const v4 = ['BEGIN:VCARD', 'VERSION:4.0', 'UID:urn:uuid:aaaa', 'FN:Ana', 'N:;Ana;;;', 'EMAIL;TYPE=work;PREF=1:ana@example.com', 'TEL;VALUE=uri;TYPE=cell:tel:+41-79-000-00-00', 'PHOTO:https://example.com/a.jpg', 'END:VCARD'].join('\r\n')
const q = parseVCard(v4)
check('v4 tel: retiré', q.phones[0].value === '+41-79-000-00-00', q.phones)
const o4 = buildVCard({ ...q, phones: [{ type: 'cell', value: '+41 79 111 11 11' }], photo: undefined } as never, v4)
check('v4 conservé, UID urn:uuid gardé, tel URI, photo URL gardée', /VERSION:4.0/.test(o4) && /UID:urn:uuid:aaaa/.test(o4) && /TEL;VALUE=uri;TYPE=cell:tel:\+41-79-111-11-11/.test(o4) && /PHOTO:https:\/\/example.com\/a.jpg/.test(o4), o4)
done()
