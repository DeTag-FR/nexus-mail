# API Infomaniak « PIM » non documentées : mail, calendrier, contacts

Référence pour migrer Nexus d'IMAP/SMTP/CalDAV/CardDAV vers les API à jeton. Ces routes ne figurent pas dans `docs/infomaniak_api_*.json` ; elles sont déduites du code des clients officiels et vérifiées en lecture seule.

**Légende des statuts**
- **[V]** vérifié en direct par un GET sur un vrai compte (formes de réponse, noms de champs, erreurs).
- **[A]** lu dans le code officiel (`android-kMail`, `multiplatform-calendar`) : non rejoué en direct.
- **[M]** lu dans les serveurs MCP officiels (`mcp-server-mail`, `-calendar`, `-contact`) : non rejoué en direct.
- **[?]** non confirmé. Aucune requête POST/PUT/PATCH/DELETE n'a été envoyée : **toute écriture est [A]/[M] au mieux**.

Sources : <https://github.com/Infomaniak/android-kMail> (`ApiRoutes.kt`, `ApiRepository.kt`, `OldKotlin/realm-models`), <https://github.com/Infomaniak/multiplatform-calendar> (modules Contacts, Meet, BookableResources), et les trois dépôts MCP. Les noms de champs JSON ci-dessous sont les noms réels du serveur.

---

## 0. Généralités

### Hôtes (équivalents confirmés [V])
| Domaine | Base | Alias équivalent |
|---|---|---|
| Mail | `https://mail.infomaniak.com/api` | |
| Calendrier | `https://api.infomaniak.com/1/calendar/pim` | `https://calendar.infomaniak.com/api/pim` |
| Contacts | `https://contacts.infomaniak.com/api/pim` | `https://mail.infomaniak.com/api/pim` (même contenu) |
| Hors PIM (signatures, profil) | `https://api.infomaniak.com/1/…`, `/2/…` | |

### Authentification et enveloppe
- En-tête `Authorization: Bearer <jeton>` (jeton d'API personnel ou jeton OAuth, même traitement [V]). `User-Agent` quelconque accepté.
- Succès : `{"result":"success","data":…}`. Erreur : `{"result":"error","error":{"code","description","errors":[{code,description,context}]}}`.
- Le POST de brouillon renvoie le même format ; les listes de threads sont dans `data.threads`.
- **Scopes** (README des MCP) : mail = `workspace:mail` ; calendrier = `workspace:calendar` + `user_info` (le profil `GET /2/profile` sert au fuseau et à l'organisateur) ; contacts = `contacts`. Le jeton de test donnait accès aux trois API, aux signatures (`/1/mail_hostings/…`) et à `/2/profile` : il portait donc au moins ces scopes. **[?]** Le jeu minimal exact par route n'a pas pu être testé (un seul jeton).
- Erreurs observées [V] :
  - `401 {"result":"error","error":{"code":"not_authorized"}}` : jeton invalide.
  - **`401 {"message":"Unauthenticated."}` : route inexistante pour cette méthode.** Piège majeur : un GET sur une route réservée au POST répond aussi 401, pas 404/405. On ne peut donc pas sonder l'existence d'une route par GET.
  - `500 unexpected_error` : en-tête `Authorization` absent.
  - `403 access_denied` : UUID de boîte inconnu ou non autorisé.
  - `422 validation_failed` : détails dans `error.errors[]` (ex. `validation_rule_max`, `validation_rule_date_format`).
  - `404 folder__not_exists`, `mail__message_not_found`, `object_not_found`.
  - D'autres codes sont connus [A] : `invalid_credentials`, `mailbox_locked`, `identity__not_found`, `draft__not_found`, `draft__need_at_least_one_recipient_to_be_sent`, `draft__max_attachments_size_reached`, `draft__cannot_modify_scheduled_or_already_sent_message`, `send__server_rate_limit_exceeded`, `send__server_daily_limit_reached`, `send__server_refused_from`, `send__server_refused_all_recipients`, `attachment__not_valid`, `attachment__incorrect_disposition`, `mail__move_destination_folder_not_found`, `folder__destination_already_exists`, `too_many_request`.
- **Limites de débit** : aucun en-tête `X-RateLimit-*` ni `Retry-After` observé [V] (seuls `x-request-id`, `cache-control`, `vary`). Limites d'envoi côté mailbox : `daily_limit` dans `GET /mailbox/permissions` (voir §1.1) et codes `send__*`. Le client Android regroupe les requêtes par paquets de ≤ 1000 uids.

---

## 1. Mail (`https://mail.infomaniak.com/api`)

Notation : `{U}` = `uuid` de la boîte, `{F}` = `id` de dossier, `{n}` = uid court (entier) d'un message.

### 1.1 Boîtes
- `GET /mailbox?with=aliases,unseen` [V] (le MCP ajoute `permissions,accountId,count_users`). Réponse : `data[]` de
  `uuid, email, email_idn, mailbox` (partie locale), `real_mailbox, access_id, link_id, mailbox_id, hosting_id, ksuite_id, is_primary, password_status, webmail_access_status, is_password_valid, is_valid, is_locked, is_spam_filter, use_external_mail_gateway, is_limited, is_free, is_part_of_ksuite, is_ksuite_essential, ksuite_offer, daily_limit, last_webmail_access, owner_or_admin, max_storage, access_type, unseen_messages, aliases[]` (+ `permissions{…}`, `account_id`, `count_user_accesses` selon `with`).
- `GET /mailbox/permissions?access_id={access_id}&product_id={hosting_id}` [V] : booléens `can_send_emails, can_manage_signatures…` + `is_limited, is_free, daily_limit`.
- `GET /mailbox/quotas?mailbox={mailbox}&product_id={hosting_id}&unit=B` [V] : `data.size` (octets utilisés) ; taille max = `max_storage` de la boîte (0 = illimité) [A].
- `GET /ping-with-auth` [V] : test de jeton (`data` = chaîne).
- Signatures / identités : `GET https://api.infomaniak.com/1/mail_hostings/{hosting_id}/mailboxes/{mailbox}/signatures` [V] → `data.signatures[]` : `id, name, full_name, content` (HTML), `is_default, sender, sender_idn, sender_id, reply_to, reply_to_id, position, template…` ; aussi `data.aliases[]`. **`id` de signature = `identity_id` du brouillon.** `POST …/signatures/set_defaults` `{"default_signature_id":<id|null>}` [A].

### 1.2 Dossiers
- `GET /mail/{U}/folder?with=ik-static` [V]. `data[]` arborescent (`children[]` récursif, profondeur > 5 possible) : `id, name, path, role, separator ("/"), is_favorite, is_collapsed, is_fake, unread_count, total_count, thread_count, children`.
- **Rôles** (`role`, MAJUSCULES, `null` pour un dossier perso) : `INBOX, COMMERCIAL, SOCIALNETWORKS, SENT, DRAFT, SPAM, TRASH, ARCHIVE`, plus `SNOOZED` et `SCHEDULED_DRAFTS` (dossiers virtuels, imbriqués sous un dossier parent sans rôle) [V]. Le MCP compare sans casse.
- **Piège** : les dossiers « Commercial » et « Réseaux sociaux » sont des dossiers réels à rôle propre, pas des sous-dossiers d'INBOX.
- **Observation [V]** : `id` = base64 (alphabet URL, `-` en guise de `=`) du `zlib` du chemin IMAP (`INBOX` → `eJzz9HPyjwAABGYBgQ--`). L'id est stable et dérivable du chemin, mais il faut le traiter comme opaque et le lire depuis l'arbre.
- Créer : `POST /mail/{U}/folder` ; deux variantes de corps selon la source : `{"name":"X","path":"<chemin du parent>"}` (Android [A]) ou `{"name":"X","parent":"<id parent>"}` (MCP [M]). **[?]** laquelle est canonique ; réponse `data` = dossier créé (`id`, `name`, …).
- Renommer : `POST /mail/{U}/folder/{F}/rename` `{"name":"Y"}` [A][M]. Supprimer : `DELETE /mail/{U}/folder/{F}` [A][M]. Vider (corbeille/spam) : `POST /mail/{U}/folder/{F}/flush` [A].
- Aucune route « tout marquer comme lu » n'a été identifiée **[?]** : utiliser `seen` avec la liste des uids.

### 1.3 Liste des messages et conversations
`GET /mail/{U}/folder/{F}/message` [V]

| Paramètre | Valeur / effet |
|---|---|
| `offset` | décalage en **threads** (mode `thread=on`) ou en messages (`off`) |
| `limit` | défaut 50, **max 200** (422 `validation_rule_max` au-delà) |
| `thread` | `on` (conversations) ou `off` (messages isolés) |
| `severywhere` | `0` = dossier courant ; `1` = tous les dossiers (recherche) |
| `filters` | un seul à la fois : `seen`, `unseen`, `starred` |
| `sattachments=yes` | seulement les messages avec pièce jointe |
| `scontains`, `sfrom`, `sto`, `ssubject` | recherche (voir §1.9) |
| `sfromdate`, `stodate` | format strict `Y-m-d H:i:s` (`2020-01-01` seul → 422) |
| `with=emoji_reactions_per_message` | optionnel (Android) |

- Le tri est **toujours date décroissante** : `sort`, `order_by`… sont ignorés sans erreur [V]. Pas de paramètre de tri.
- Réponse `data` : `threads[]`, `total_messages_count`, `messages_count`, `current_offset`, `thread_mode` (`on`/`off`), `folder_unseen_messages`, `resource_previous`, `resource_next`.
- `resource_next` = chemin relatif prêt à rappeler : `/api/mail/{U}/folder/{F}/message?thread=on&offset=2` (à préfixer par `https://mail.infomaniak.com`) ; **il ne contient pas** les filtres de recherche : l'app Android y rajoute `&<filtres>`. `null` à la fin.
- Un thread : `uid` (chaîne de 64 car., **identifiant de conversation**), `messages_count, unique_messages_count, reactions_count, deleted_messages_count, unseen_messages, from[], to[], cc[], bcc[], subject, date, internal_date, has_attachments, has_st_attachments, has_drafts, flagged, answered, forwarded, size, mentions[], bimi{svg_content,is_certified}, messages[]`.
- Un message résumé (dans `messages[]`, aussi en `thread=off`) : `uid` (**`"{n}@{folder_id}"`**, ex. `123@<id dossier>`), `msg_id` (Message-ID), `date` (en-tête Date), `internal_date` (réception), `subject, from[], to[], cc[], bcc[], reply_to[], references, in_reply_to, priority, dkim_status, folder_id, folder, st_uuid, resource` (`/api/mail/{U}/folder/{F}/message/{n}`), `download_resource, is_draft, draft_resource` (brouillons), `is_reaction, has_attachments, seen, forwarded, answered, flagged, scheduled, acknowledged, has_reminder, preview, size, duplicates[], is_duplicate, bimi, mentions[]`.
- Destinataire : `{email, name, user_id|null}`. Dates : ISO 8601 avec décalage (`2026-01-02T03:04:05+0100`, **sans deux-points** dans le décalage [V]).
- **Pièges threads** : un thread peut contenir des messages d'autres dossiers (Envoyés, Corbeille) ; chaque message porte son `folder_id`, à utiliser pour toute action. En `thread=on`, `limit` compte des threads. `total_messages_count` plafonne à 1000 lors d'une recherche `scontains` [V].

### 1.4 Rafraîchissement incrémental / nouveaux messages
Méthode de l'app Android [A], endpoints testés en GET [V] :

1. **Amorçage** (première ouverture du dossier) : `GET /mail/{U}/folder/{F}/mobile/date-ordered-messages-uids?messages=10000&direction=desc` → `data: { messages_uids: [<uid court int>…], signature: "<curseur>" }`. Les uids sont triés par date (pas par uid). Curseur observé : `"{uidnext}:{highestmodseq}:{uidvalidity}"` (forme `123:4567:1700000000`) : donc IMAP UIDNEXT/MODSEQ/UIDVALIDITY.
2. **Récupérer les messages** : `GET /mail/{U}/folder/{F}/mobile/messages?uids=1,2,3` → `data.messages[]` (même forme que le résumé de §1.3, **sans `body`**, avec `preview`). Android lit par pages de 50 (max accepté ≤ 200).
3. **Delta** : `GET /mail/{U}/folder/{F}/mobile/activities?signature={curseur}` → `data: { signature (nouveau curseur), deleted: ["<uid court>"…] (chaînes), added: [<uid court int>…], updated: [{uid,seen,flagged,answered,forwarded,scheduled,acknowledged}…], unread_count }`. Constaté [V] : curseur identique → listes vides ; curseur ancien (uidnext décalé) → `added` rempli.
4. **Variante avec drapeaux** : `POST …/mobile/activities?signature={curseur}` corps `{"uids":"1:5,7,9:12"}` (plages des uids connus localement) pour que `updated` contienne les changements de drapeaux de ces uids [A]. Sans `uids` (GET), seuls `deleted`/`added` sont fiables **[?]**. À reproduire avec les uids connus.
5. Si une liste dépasse 1500 entrées, Android vide le dossier local et repart de l'étape 1.
6. **Pièges** : un curseur invalide (`1:1:1`) ne génère **aucune erreur** (listes vides) [V] ; changement d'`uidvalidity` non signalé explicitement : comparer le 3ᵉ champ du curseur. Les notifications Android passent par FCM, **il n'existe ni WebSocket ni SSE** dans le code : il faut interroger périodiquement `activities` (par dossier ; INBOX en priorité), éventuellement `GET /mailbox` (`unseen_messages`) comme sonde légère.

### 1.5 Détail d'un message
`GET /mail/{U}/folder/{F}/message/{n}?prefered_format=html&with=auto_uncrypt,thread_context` [V]
(forme Android équivalente : `?name=prefered_format&value=html&with=auto_uncrypt,recipient_provider_source,emoji_reactions_per_message` [V]).
- `prefered_format` : `html` ou `plain` [V] ; autre valeur (ex. `raw`) → 422.
- Champs en plus du résumé : `body {value, type ("text/html"|"text/plain"), subBody|null}`, `headers{}` (clés en minuscules ; valeurs chaîne ou **tableau** pour les en-têtes répétés : `received`, `dkim-signature`, `authentication-results`), `raw_headers` (texte brut des en-têtes), `attachments[]`, `attachments_resources` (URL de l'archive zip), `drive_url`, `safe_display`, `acknowledge`, `thread_context {is_part_of_thread, is_last_message_of_thread, last_thread_message_resource}`.
- **En-têtes sans le corps** [V 2026-12-05] : ni la liste ni aucune route connue ne donnent les en-têtes seuls (`List-Unsubscribe`, `Auto-Submitted`…) ; `GET …/message/{n}/download` **ignore `Range`** (200, `.eml` entier, jusqu'à plusieurs Mo) mais se lit en flux : couper la connexion après la ligne vide ne transfère que 5 à 30 Ko. Cette lecture n'a pas modifié le drapeau `seen` (messages non lus restés non lus).
- **Threading** : `msg_id`, `references` (chaîne d'IDs séparés par espace, formats variés : avec/sans `<>`), `in_reply_to` ; voir `Message.parseMessagesIds` d'Android. Pour répondre, utiliser `headers.references` si présent.
- **Images inline** : `attachments[]` contient les parties `disposition:"inline"` avec `content_id` (ex. `image001.png@01D9`, sans `cid:` ni `<>`) ; remplacer `cid:…` du HTML par le téléchargement de la pièce.
- Pièce jointe : `{part_id (int), mime_type, encoding, size (taille encodée, ≠ taille téléchargée), name, disposition ("attachment"|"inline"), content_id, resource, drive_url}`.
- `thread_context` est utile pour savoir si on affiche le dernier message du fil.
- Le brouillon d'un message `is_draft` se lit via `GET {draft_resource}` (voir §1.8).

### 1.6 Pièces jointes et source brute
- Pièce : `GET /mail/{U}/folder/{F}/message/{n}/attachment/{part_id}` [V] (le chemin complet est dans `attachments[].resource`). Réponse binaire, `Content-Type` réel, `Content-Disposition: attachment; filename=…` (`filename*=` RFC 5987 possible). **Authentifier la requête** ; le MCP limite à 25 Mo.
- Toutes les pièces en zip : `GET …/message/{n}/attachmentsArchive` [V] (`application/zip`).
- **Source brute .eml** : `GET …/message/{n}/download` [V] → `message/rfc822`, commence par `Return-Path:`. (= `download_resource`.)

### 1.7 Actions sur les messages
Tous les identifiants sont des **uids longs `"{n}@{folder_id}"`** (la fonction `formatUids` du MCP ajoute `@folder` si absent). Maximum **1000 uids par appel** (Android découpe). Corps JSON, `Content-Type: application/json`. Réponse `{"result":"success","data":true|…}`.

| Action | Requête [A][M] |
|---|---|
| Lu | `POST /mail/{U}/message/seen` `{"uids":[…]}` |
| Non lu | `POST /mail/{U}/message/unseen` `{"uids":[…]}` |
| Suivi (étoile) | `POST /mail/{U}/message/star` / `unstar` `{"uids":[…]}` |
| Déplacer | `POST /mail/{U}/message/move` `{"uids":[…],"to":"<id dossier>"}` (+ `move_reactions:false` dans le corps pour le MCP, ou `?move_reactions=1` pour Android). Réponse `data.undo_resource` (chemin à `POST` pour annuler) |
| Archiver | `move` vers le dossier de rôle `ARCHIVE` (pas de route dédiée) |
| Spam | `move` vers le dossier de rôle `SPAM` ; signalement d'hameçonnage : `POST /mail/{U}/message/report` `{"type":"phishing","uids":[…]}` ; bloquer l'expéditeur : `POST …/folder/{F}/message/{n}/blacklist` |
| Corbeille | `move` vers `TRASH` |
| Suppression définitive | `POST /mail/{U}/message/delete` `{"uids":[…]}` (+ `?move_reactions=1` Android). Android l'utilise uniquement depuis `TRASH`, `SPAM`, `DRAFT`, `SCHEDULED_DRAFTS` |
| Annuler (undo) | `POST {undo_resource}` |
| Report (snooze) | `POST /mail/{U}/snoozes` `{"uids":[…],"end_date":"<ISO 8601>"}` ; `PUT/DELETE …/snoozes/{uuid}` [A] |

- Un identifiant sans `@dossier` est mal interprété : toujours envoyer la forme longue.
- Pas de route « copier » ni de modification de libellés/étiquettes identifiée **[?]**.

### 1.8 Brouillons et envoi
**Création** `POST /mail/{U}/draft` ; **mise à jour** `PUT /mail/{U}/draft/{draft_uuid}` ; **suppression** `DELETE /mail/{U}/draft/{draft_uuid}` ; **lecture** `GET /mail/{U}/draft/{draft_uuid}` [V] (= `draft_resource` d'un message de brouillon).

Corps (clients officiels) [A][M] :
```json
{
  "uuid": null,               // uuid du brouillon (null à la création, présent en PUT)
  "subject": "…", "body": "<html>…</html>", "quote": null,
  "mime_type": "text/html",   // ou "text/plain"
  "identity_id": "12345",     // id de signature (chaîne) ; null = identité par défaut
  "to": [{"name":"","email":"a@b.c"}], "cc": null, "bcc": null,  // null (pas []) si vide
  "references": "<id1> <id2>", "in_reply_to": "<id2>",
  "in_reply_to_uid": "123@<folder_id>",   // réponse
  "forwarded_uid": "123@<folder_id>",     // transfert
  "attachments": ["<uuid pièce>", …],     // uuids retournés par l'upload
  "ack_request": false, "priority": "normal", "encrypted": false, "encryption_password": "",
  "st_uuid": null, "uid": null, "resource": null, "event_poll_uuid": null,
  "action": "save",           // "save" | "send" | "schedule" (| "send_reaction")
  "delay": 0                  // délai d'annulation en s ; incompatible avec schedule_date
  // "schedule_date": "<ISO 8601>"  uniquement pour action "schedule"
}
```
- Le client Android n'envoie **pas** `from` : l'expéditeur vient de `identity_id` (signature). Le MCP envoie `from {id,name,email}` et `reply_to`, mais confirme que **`from.name` est ignoré** : le nom affiché = `full_name` de la signature (ou nom du profil si `identity_id` null) ; une adresse non liée à une identité retombe sur l'identité par défaut.
- **Les listes vides doivent être `null`** (Android remplace `[]` par `null` dans le JSON : « the API doesn't support empty lists »). `attachments` vide : `[]` toléré par le MCP **[?]**.
- Les champs `delay` et `schedule_date` sont mutuellement exclusifs ; `schedule_date` doit être absent hors planification ; `delay` doit valoir 0 (et non être absent) pour recevoir l'`etop`.
- Réponse à `action:"save"` : `data {uuid, uid}` (`uid` = `"{n}@{folder_id}"` du message brouillon). À chaque nouvelle sauvegarde, renvoyer `uuid` et `resource:"/api/mail/{U}/draft/{uuid}"`.
- Réponse à `action:"send"` : `data {etop, cancel_resource|null}`. `PUT {cancel_resource}` annule pendant le délai (`/api/mail/{U}/…`).
- Réponse à `action:"schedule"` : `data {schedule_action}` ; `DELETE {schedule_action}` annule, `PUT {draft.resource}/schedule?schedule_date=<ISO URL-encodé>` reprogramme.
- **Citation / signature** : le client assemble lui-même le HTML (corps + signature + citation de la réponse) ; le champ `quote` n'est pas utilisé par Android. Le contenu de la signature se récupère dans `signatures[].content`.
- **Réponse** : `in_reply_to` = `msg_id` du message source ; `references` = `references` du message + ` ` + `msg_id` ; `in_reply_to_uid` = `uid` long. **Transfert** : `forwarded_uid` = `uid` long ; pour inclure les pièces jointes : `POST /mail/{U}/draft/attachmentsToForward` `{"to_forward_uids":["<uid long>"],"mode":"inline"}` → `data.attachments[]` (objets pièce avec `uuid`) à mettre (leur `uuid`) dans `attachments`.
- **Pièces jointes (upload)** : `POST /mail/{U}/draft/attachment` avec le **fichier binaire en corps** et les en-têtes `x-ws-attachment-filename`, `x-ws-attachment-mime-type`, `x-ws-attachment-disposition` (`attachment` | `inline`), et `x-ws-attachment-content-id` (pour inline : le `cid` à référencer dans le HTML). Réponse `data {uuid, name, size, mime_type, disposition, content_id, resource…}`. Le MCP envoie `Content-Type: application/x-www-form-urlencoded`, Android le vrai type : les deux passent [A]. Un nom de fichier non ASCII exige un encodage prudent (Android force `toSafeFileName` + `addUnsafeNonAscii`).
- **Copie dans Envoyés** : aucun appel explicite dans les clients ; le serveur dépose le message envoyé dans `SENT` (le MCP et Android n'écrivent jamais dans Envoyés). **[?]** non vérifié (aucun envoi autorisé). Après `send`, le brouillon est supprimé côté serveur.
- Destinataires Cci : champ `bcc` (même forme que `to`).
- Limites : `draft__max_attachments_size_reached` (la taille limite n'est pas documentée ; le MCP bride à 25 Mo en téléchargement), `draft__to_many_recipients`.
- Autre bloc : `event_poll_uuid` (sondage de date), `st_uuid` (SwissTransfer) : ignorer (`null`).

### 1.9 Recherche
`GET /mail/{U}/folder/{F}/message?…` avec les paramètres de §1.3 [V] :
- `scontains=<texte>` : texte libre (sujet, expéditeur, corps) ; `ssubject`, `sfrom`, `sto` : filtres ciblés (sous-chaîne, adresse complète ou domaine OK).
- Combinables entre eux et avec `filters=` ; `severywhere=1` cherche dans tous les dossiers, mais l'URL doit quand même nommer un dossier (le MCP utilise INBOX comme base).
- `sfromdate=Y-m-d H:i:s`, `stodate=Y-m-d H:i:s` (le MCP ajoute `00:00:00`).
- En recherche, le MCP force `thread=off` ; `thread=on` fonctionne aussi [V].
- Pas de pagination par curseur : utiliser `resource_next`/`offset` ; le total recherché plafonne à 1000.

---

## 2. Calendrier (`https://api.infomaniak.com/1/calendar/pim`)

**Important** : l'app officielle (Android/iOS, `multiplatform-calendar`) **ne lit ni n'écrit les événements par cette API REST** : elle synchronise par **CalDAV** (`sync.infomaniak.com`, auth Basic) et n'utilise l'API REST que pour la salle kMeet (`meet-room`), les ressources réservables et les organisations. La REST « event » ci-dessous est celle du web et du MCP calendrier : lecture [V], écriture seulement [M].

### 2.1 Calendriers
`GET /calendar` [V] → `data { calendars[], defaultSyncedCalendar (null) }`. Un calendrier : `id` (int, à utiliser comme `calendar_id`), `uuid, user_id, account_id, principal_uri, name, color ("#RRGGBB"), description, ctag, special_type, is_shared, default (bool), permission ("owner" | "read" | autres [?]), is_leavable, displayed, activated, subscribed_uri, is_subscribed, is_pending, is_public, public_uri, created_at, resource, bookable_resource_id, is_subscribe_limit_increased`.
- Droits d'écriture : pas de booléen `can_write` ; déduire de `permission` (`owner` = écriture ; `read` = lecture seule ; valeurs d'écriture partagée **[?]**).
- **Piège [V]** : `GET /event` sur un calendrier `permission:"read"` a répondu **500 `unexpected_error`** (4 plages différentes). Prévoir un repli (ignorer le calendrier ou passer par CalDAV).

### 2.2 Événements par plage
`GET /event?calendar_id={id}&from={Y-m-d H:i:s}&to={Y-m-d H:i:s}` [V]
- `from`/`to` : format strict `Y-m-d H:i:s` (heure murale ; le MCP convertit l'instant demandé dans le **fuseau du profil** `GET /2/profile → data.preferences.timezone.name`). Un format ISO → 422. `from` doit précéder `to`.
- **Plage maximale : 3 mois calendaires** (`from=2026-01-01` → `to` ≤ `2026-04-01` OK, `2026-04-02` → 422 ; `2026-02-01` → `2026-05-01` OK, `2026-05-02` KO). Il faut découper en fenêtres de ≤ 3 mois.
- Un seul `calendar_id` par appel ; pas de filtre de texte.
- Réponse `data[]` d'événements : `id (int), calendar_id, type ("event"), title, description, location (chaîne|null), timezone, timezone_start, timezone_end, start, end, fullday, private, freebusy ("busy"), status, sequence, color, done, progress, alarms[], attachments[], has_attachments, meet_room_url, has_video_conference_link, external_meet_room_urls[], rrule, rrule_hr, recurrence_exceptions[], recurrence_id, recurrence_original_start_date, specific_oc, parent_id, parent_updated, origin_attendee_email, imip_request, bookable_resource_id, event_poll_id, scheduled_absence_uuid, raw, created_at, updated_at`.
- Dates de sortie : `2026-12-01T09:00:00+01:00` (avec **deux-points**, contrairement au mail). `timezone_start`/`timezone_end` = noms IANA (`Europe/Zurich`).
- **La liste ne contient pas `attendees` ni `organizer`** : il faut `GET /event/{id}` (ajoute `attendees[]` : `{address, name|null, state, organizer, optional, user_id}` et `organizer` (chaîne)). `state` : `NEEDS-ACTION | ACCEPTED | DECLINED | TENTATIVE | DELEGATED`. Coût N+1.
- `GET /event/{id}` fonctionne sans `calendar_id` [V].

### 2.3 Récurrences, journée entière, alarmes
**Aucun événement récurrent, journée entière ou avec alarme n'existait dans le compte de test** (9 événements sur 2019–2027) : tout ce paragraphe est **[?]/[M]**.
- `rrule` : chaîne RFC 5545 **sans préfixe `RRULE:`** (ex. `FREQ=WEEKLY;INTERVAL=1;BYDAY=MO`), `null` ou `""` si absent ; `rrule_hr` = texte lisible. Écrire `""` supprime la récurrence (MCP).
- Champs d'occurrence : `specific_oc` (bool : exception de série), `recurrence_id`, `recurrence_original_start_date`, `parent_id` (événement maître), `parent_updated`, `recurrence_exceptions[]`. Le MCP ne gère pas l'édition d'une seule occurrence.
- **[?] Le serveur développe-t-il les occurrences dans `GET /event` ?** Non confirmé. Le schéma (présence de `specific_oc`/`recurrence_id`) laisse penser que la liste renvoie des occurrences, ce qui est à vérifier avant toute migration.
- **[?]** Modifier/supprimer une occurrence ou « cette occurrence et les suivantes » : aucun paramètre connu. L'app officielle le fait en CalDAV (override `RECURRENCE-ID`).
- Journée entière : `fullday: true` ; fin exclusive ou inclusive **[?]**. Écrire `start`/`end` en `Y-m-d H:i:s` (le MCP envoie `fullday:false` seulement).
- `alarms[]` : forme **[?]** (le MCP les recopie telles quelles en PUT).

### 2.4 Création / modification / suppression [M]
Création `POST /event` (corps JSON, **dates en `Y-m-d H:i:s`** dans le fuseau donné) :
```json
{ "title":"…", "description":"…", "start":"2026-12-01 09:00:00", "end":"2026-12-01 10:00:00",
  "timezone_start":"Europe/Zurich", "timezone_end":"Europe/Zurich", "fullday":false,
  "freebusy":"busy", "type":"event", "calendar_id":123,
  "attendees":[{"className":"Attendee","address":"a@b.c","name":"…","state":"NEEDS-ACTION","organizer":false,"contactId":456}],
  "notifyAttendees":true, "rrule":"FREQ=DAILY" }
```
- Le MCP ajoute l'organisateur (adresse du profil, `state:"ACCEPTED"`, `organizer:true`) à la liste. `notifyAttendees:true` envoie l'invitation iMIP.
- Modification `PUT /event/{id}` : **corps complet** (relecture puis renvoi) : `id (int), calendar_id, title, description, start, end, timezone_start, timezone_end, freebusy, type, fullday, private, location (si présent), color, attendees, alarms, attachments, rrule, meet_room_url, bookable_resource_id, notifyAttendees, parent_updated:false, imip_request:false`. Un PUT partiel risque d'effacer des champs.
- Suppression `DELETE /event/{id}?calendar_id={id}` ; corps optionnel `{"notifyAttendees":true,"imip_request":true}` pour notifier l'annulation.
- Réponse : même enveloppe, `data` = événement.
- Réponse à une invitation reçue (depuis le mail) : `POST https://mail.infomaniak.com/api/pim/event/{id}/reply` `{"reply":"ACCEPTED"|"DECLINED"|"TENTATIVE"}` (événement Infomaniak) ou `POST {resource_pièce_ics}/reply` (ICS en pièce jointe) [A]. Contenu d'un `.ics` attaché : `GET {resource}?format=render` → `{user_stored_event, user_stored_event_deleted, attachment_event, attachment_event_method (PUBLISH|REQUEST|REPLY|CANCEL)}` [A].
- **Nexus n'utilise pas ces routes** pour les invitations reçues (`services/invites.ts`, 2026-12-04) : l'événement est écrit en CalDAV et la réponse iTIP `METHOD:REPLY` part par mail. Pour éviter une **double réponse** si `sync.infomaniak.com` fait de la planification côté serveur (RFC 6638 : un serveur de type SabreDAV envoie lui-même un REPLY quand un participant change son PARTSTAT ou supprime sa copie), toutes ces écritures portent l'en-tête `Schedule-Reply: F` (RFC 6638 §8.1 le définit pour DELETE ; SabreDAV l'applique aussi aux PUT) **[?] non vérifié sur Infomaniak**. Avec l'API Mail, la réponse est une pièce `invite.ics` en `text/calendar` (pas de partie alternative ni de paramètre `method` possibles via les brouillons) **[?] reconnaissance par Outlook/Google non vérifiée**. Pistes si l'essai réel montre un doublon ou une réponse ignorée : `POST {resource_pièce_ics}/reply` ci-dessus, ou laisser le serveur répondre (sans `Schedule-Reply`).

### 2.5 Participants, visio, salles
- Participants : voir §2.2/2.4. Les contacts du carnet sont proposés par `GET /contact/all?with=emails` [V] (même base calendrier) pour fournir `contactId`.
- **kMeet** :
  - `GET https://calendar.infomaniak.com/api/pim/calendar/meet-room` → `{meetRoomUrl}` : **crée une salle à chaque appel** [A] ; **non appelé** (GET à effet de bord). L'URL se met dans `meet_room_url` de l'événement.
  - On peut aussi fabriquer soi-même `https://kmeet.infomaniak.com/<identifiant aléatoire>` (la spec le déclare valable). Les événements existants ont `meet_room_url` de cette forme [V].
  - `POST https://api.infomaniak.com/1/kmeet/rooms` (spec locale `docs/infomaniak_api_1796354695.json`) : « Plan a conference » : corps obligatoire `calendar_id` (int, = `id` de `GET /calendar`), `starting_at`/`ending_at` (`Y-m-d H:i:s`), `timezone`, `hostname` (`kmeet.infomaniak.com`), `title` (≤ 150), `options{subject,start_audio_muted,enable_recording,enable_moderator_video,start_audio_only,lobby_enabled,password_enabled,e2ee_enabled}`, optionnels `description`, `attendees[]` (≤ 100 : `{address,state,organizer,name}`). **Elle crée aussi l'événement dans le calendrier** : à n'utiliser que pour « nouvelle visio + événement » ; sinon préférer `meet-room` ou un lien local. Pas testé [?].
- **Salles réservables** : `GET /bookable-resources/all?with[]=permission` [V] → `data[]` (vide dans le compte de test) ; objets : `uuid, name, color, category ("meeting_room"…), description, location, floor, capacity, equipments[{name,category}]`. Disponibilité : `POST /bookable-resources/availability` `{start,end,timezoneStart,timezoneEnd,rrule}` et `POST /bookable-resources/{uuid}/availability`, `POST /event/bookable-availability` `{bookableResourceUuids,from,to}` (périodes occupées) [A]. Réservation = propriété `bookable_resource_id` de l'événement (CalDAV : `X-INFOMANIAK-BOOKABLE`).

---

## 3. Contacts (`https://contacts.infomaniak.com/api/pim`)

### 3.1 Carnets
`GET /addressbook?with=categories,account_name` [V] → `data { addressbooks[], default (null) }`. Carnet : `id (int), uuid, user_id, account_id, principal_uri, name, color, description, ctag, is_shared, default (bool), permission ("owner"|"admin"…), is_leavable, is_activated, is_hidden, is_pending, created_at, resource, is_dynamic_organisation_member_directory (annuaire d'organisation, probablement lecture seule), categories[] (groupes : {id, name}), account_name`.
- `GET /addressbook/{id}` [V] → `data.addressbook{…}`.
- `GET /addressbook/{id}/contact?with=emails,phones` [V] : contacts d'un carnet.

### 3.2 Liste et détail
- `GET /contact/all?with=…&filters=has_email` [V]. `with` n'accepte que : `phones, emails, addresses, others, contacted_times, details, user_id` (tout autre → 422). **`contacted_times` seul → 500 [V]** ; avec `emails` ça passe.
- Résumé : `id, uuid, name, firstname, lastname, nickname, note, addressbook_id, categories[] (ids de groupes), color, organization, other (bool), avatar, favorite, hidden` ; `emails` = **tableau de chaînes**, `phones` = tableau de chaînes, `addresses` (tableau, forme **[?]**), `contacted_times`, `user_id`.
- **`other:true`** = adresses collectées automatiquement (correspondants), pas dans un carnet : `id` **chaîne** (pas un entier), pas d'`uuid`/`addressbook_id`/`avatar`, **`GET /contact/{id}` → 404** [V]. `with=others` les inclut (25 résultats contre 3 sans) : c'est la source d'autocomplétion.
- Avatar : `avatar` = chemin relatif (`/api/pim/contact/{id}/<hash>?h=<hash>`), à lire en GET authentifié sur le même hôte → JPEG [V].
- ETag : `GET /contact/all` renvoie `ETag` ; `If-None-Match` → **304** [V] (sync incrémentale économique).
- Détail : `GET /contact/{id}` [V] → `data` : `id, uuid, name, firstname, lastname, nickname, note, addressbook_id, categories[], color, organization, title, other, avatar, birth (null ou date, format **[?]**), emails[{type,value}], phones[{type,value}], uris (null|[…]), chats[], addresses (null|[…] forme **[?]**), favorite, hidden`. `type` = `HOME`/`WORK`… (valeurs vCard) ; un seul type par entrée.
- Pas de pagination ; pas de recherche serveur (le MCP filtre localement). Pas de `sync-token`/delta : relire en entier (avec ETag).

### 3.3 Écriture
- **Création** [A] : `POST /contact` (via `https://mail.infomaniak.com/api/pim/contact` dans l'app Android ; même base) corps `{"addressbookId":<int>,"firstname":"…","lastname":"…","emails":[{"value":"a@b.c","type":"HOME"}]}` → `data` = id (entier) du contact créé. Le nom de clé est **`addressbookId`** (camelCase) à la création, `addressbook_id` en lecture. Les clés pour téléphones/adresses/organisation/anniversaire/notes/photo en écriture ne sont **pas connues** : à déduire de la forme du détail (`phones[{type,value}]`, `organization`, `note`, `birth`) **[?]**.
- **Modification et suppression : aucun code client ne les appelle** (ni Android, ni multiplatform, ni MCP : lecture seule). Existence de `PUT/PATCH/DELETE /contact/{id}` **[?]**, non vérifiable par GET (les routes absentes et les méthodes non permises répondent identiquement `401 Unauthenticated`).
- Groupes/catégories : lecture via `addressbooks[].categories` (`{id,name}`) et `contacts[].categories` (ids). Écriture **[?]**.

---

## 4. Lacunes et risques

### 4.1 Ce qui n'a pas pu être confirmé
1. **Toute écriture** (envoi, brouillons, marquages, déplacements, suppression, création/modif d'événements ou de contacts) : lue dans les clients officiels uniquement, jamais exécutée. Les corps ci-dessus sont ceux des clients, pas des essais.
2. **Envoi** : copie automatique dans Envoyés, comportement de `delay`, réponse `etop`, taille maximale d'envoi/pièces, rôle exact de `quote` et validité de `attachments: []`.
3. **Récurrences** : expansion côté serveur dans `GET /event`, édition d'une occurrence/« et suivantes », exceptions (`recurrence_exceptions`), forme des alarmes, journée entière (fin exclusive ?). Aucun événement de ce type dans le compte de test.
4. **Calendriers en lecture seule/partagés/abonnés** : `GET /event` renvoie 500 sur un calendrier `permission:"read"`.
5. **Contacts** : modification, suppression, groupes, clés d'écriture des champs (téléphones, adresses, organisation, anniversaire, photo), format de `birth` et `addresses`.
6. **Scopes minimaux par route** et éventuelles limites de débit (aucun en-tête).
7. `POST …/mobile/activities` avec `uids` (drapeaux mis à jour) ; comportement quand l'`uidvalidity` change ; création de dossier (`path` vs `parent`) ; `GET …/snoozes` (401 : route probablement POST/PUT/DELETE seulement).
8. Stabilité : ces routes sont internes (utilisées par les apps/webmail), sans contrat public ni versionnage. Elles peuvent changer sans préavis ; le MCP et Android sont les seuls garde-fous.

### 4.2 Couverture des fonctions actuelles de Nexus

| Fonction Nexus | Couverte ? | Endpoint(s) principal(aux) |
|---|---|---|
| Lister boîtes / dossiers / compteurs | **Oui** [V] | `GET /mailbox`, `GET /mail/{U}/folder?with=ik-static` |
| Lister messages (conversations ou non, filtres non lus/suivis) | **Oui** [V] | `GET …/folder/{F}/message?thread=on|off&filters=…` (pas de tri, limit ≤ 200) |
| Lire un message (HTML/texte, en-têtes, pièces, inline, .eml) | **Oui** [V] | `GET …/message/{n}?prefered_format=…`, `/attachment/{part}`, `/download` |
| Rechercher | **Oui** [V] | `scontains, sfrom, sto, ssubject, sfromdate, stodate, severywhere` |
| Marquer lu/non lu, suivi | **Oui** [A] | `POST /mail/{U}/message/seen|unseen|star|unstar` `{uids}` |
| Déplacer / archiver / spam / corbeille / supprimer | **Oui** [A] | `POST …/message/move` `{uids,to}`, `…/delete`, `…/report` ; archive et spam = déplacement vers le rôle |
| Brouillons (créer, éditer, supprimer) | **Oui** [A] | `POST/PUT/DELETE /mail/{U}/draft[/{uuid}]` |
| Envoyer avec pièces jointes et Cci | **Oui, non testé** [A] | `PUT/POST …/draft` `action:"send"`, upload `POST …/draft/attachment` (en-têtes `x-ws-attachment-*`), `bcc` ; copie dans Envoyés **[?]** |
| Notifications de nouveaux messages | **Partiellement** [V] | polling `…/folder/{F}/mobile/activities?signature=` (pas de push/WebSocket pour un client desktop) |
| Dossiers : créer/renommer/supprimer/vider | **Oui** [A] | `POST /folder`, `/rename`, `DELETE /folder/{F}`, `POST /flush` (corps de création **[?]**) |
| Signatures / identités d'envoi | **Oui** [V] | `GET api.infomaniak.com/1/mail_hostings/…/signatures` |
| Calendriers (liste, couleur, droits) | **Oui** [V] | `GET /calendar` (droit = `permission`) ; calendrier `read` en 500 |
| Événements par plage, détail, participants | **Partiellement** [V] | `GET /event` (≤ 3 mois, sans participants), `GET /event/{id}` (avec participants) |
| Créer / modifier / supprimer un événement simple | **Oui, non testé** [M] | `POST /event`, `PUT /event/{id}` (corps complet), `DELETE /event/{id}?calendar_id=` |
| Événements récurrents (lecture, modif d'occurrence, EXDATE) | **Non confirmé** [?] | `rrule` + `specific_oc`/`recurrence_id` ; l'app officielle passe par CalDAV |
| Alarmes, journée entière | **Non confirmé** [?] | `alarms[]`, `fullday` |
| Visio kMeet | **Oui** | `GET calendar.infomaniak.com/api/pim/calendar/meet-room` ou lien local ; `POST /1/kmeet/rooms` crée aussi l'événement |
| Contacts : lecture, recherche, avatar | **Oui** [V] | `GET /contact/all?with=emails,phones,addresses,others` (+ `ETag`), `GET /contact/{id}`, avatar |
| Contacts : création | **Partiellement** [A] | `POST /contact` `{addressbookId,firstname,lastname,emails[{value,type}]}` ; autres champs **[?]** |
| Contacts : modification / suppression / groupes | **Non confirmé** [?] | aucune route connue |

### 4.3 Les cinq risques principaux
1. **Écritures jamais éprouvées** : envoi, brouillons, déplacements et événements reposent uniquement sur la lecture du code des clients officiels ; un corps légèrement différent (listes vides, `delay`/`schedule_date`, `identity_id`, pièces `uuid`) donne 422. Prévoir un essai guidé sur un compte jetable avant la bascule, et conserver IMAP/SMTP/CalDAV en repli.
2. **Récurrences et calendriers partagés** : aucune preuve que l'API REST développe, modifie ou supprime proprement les occurrences ; l'app officielle utilise CalDAV pour cela. `GET /event` plafonné à 3 mois, sans participants (N+1) et en 500 sur un calendrier en lecture seule. Le CalDAV actuel de Nexus est probablement à garder pour le calendrier.
3. **Contacts en écriture** : seule la création est documentée par un client (champs limités) ; modification et suppression n'ont aucune trace. Sans CardDAV, Nexus perd l'édition complète des contacts.
4. **Pas de temps réel** : aucun push/WebSocket ; les nouveaux messages demandent un polling de `activities` par dossier, avec un curseur à gérer (changement d'`uidvalidity` silencieux, curseur invalide sans erreur, > 1500 changements = resynchronisation complète).
5. **API internes non contractuelles** : routes sans documentation ni versionnage, `401` trompeur pour une route inconnue, comportements inattendus (500 sur `contacted_times` seul, tri impossible, `limit` ≤ 200, dates `Y-m-d H:i:s` strictes, `resource_next` sans filtres). Elles peuvent changer avec les mises à jour des apps Infomaniak ; il faut des tests de contrat automatisés et un repli sur les protocoles standard.
