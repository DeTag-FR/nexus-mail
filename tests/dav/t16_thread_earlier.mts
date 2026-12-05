// Lecteur de conversation : messages précédents regroupés derrière une barre (modules/mail/threads.ts, earlierToFold).
import { check, done } from './h.mts'
import { MIN_EARLIER_FOLD, earlierToFold } from '../../src/renderer/src/modules/mail/threads.ts'

const msg = (uid: number, seen = true, folder = 'INBOX') => ({ accountId: 'a', folder, uid, seen })
const key = (uid: number, folder = 'INBOX') => `a|${folder}|${uid}`

{
  const thread = Array.from({ length: 17 }, (_, i) => msg(i + 1))
  const keys = earlierToFold(thread)
  check('long fil lu : les 16 précédents derrière la barre', keys.length === 16, keys.length)
  check('long fil lu : le dernier message reste affiché', !keys.includes(key(17)))
  check('long fil lu : ordre conservé', keys[0] === key(1) && keys[15] === key(16), keys)
}
{
  const keys = earlierToFold([msg(1), msg(2, false), msg(3), msg(4), msg(5)])
  check('non lu au milieu : reste affiché, seule la suite 3-4 est regroupée', JSON.stringify(keys) === JSON.stringify([key(3), key(4)]), keys)
}
{
  // Ancien non lu : la plus longue suite de lus est regroupée, le message 1 reste à sa place au-dessus du non lu
  const thread = [msg(1), msg(2, false), ...Array.from({ length: 14 }, (_, i) => msg(i + 3)), msg(17)]
  const keys = earlierToFold(thread)
  check('ancien non lu : suite 3-16 regroupée', keys.length === 14 && keys[0] === key(3) && keys[13] === key(16), keys)
}
check('deux suites égales : la plus ancienne', JSON.stringify(earlierToFold([msg(1), msg(2), msg(3, false), msg(4), msg(5), msg(6)])) === JSON.stringify([key(1), key(2)]))
check('suites d’un seul message : pas de barre', earlierToFold([msg(1), msg(2, false), msg(3), msg(4, false), msg(5)]).length === 0)
{
  // Le dernier message non lu ou lu : jamais derrière la barre
  check('dernier non lu : hors barre', !earlierToFold([msg(1), msg(2), msg(3, false)]).includes(key(3)))
}
check(`moins de ${MIN_EARLIER_FOLD} messages précédents : pas de barre`, earlierToFold([msg(1), msg(2)]).length === 0)
check('fil de 3 lus : barre pour 2', earlierToFold([msg(1), msg(2), msg(3)]).length === 2)
check('tous non lus : pas de barre', earlierToFold([msg(1, false), msg(2, false), msg(3, false)]).length === 0)
check('fil vide ou d’un message : pas de barre', earlierToFold([]).length === 0 && earlierToFold([msg(1)]).length === 0)
{
  // Même uid dans deux dossiers (copie dans Envoyés) : clés distinctes
  const keys = earlierToFold([msg(7, true, 'INBOX'), msg(7, true, 'Sent'), msg(8)])
  check('même uid dans deux dossiers : deux clés', keys.length === 2 && keys.includes(key(7)) && keys.includes(key(7, 'Sent')), keys)
}
done()
