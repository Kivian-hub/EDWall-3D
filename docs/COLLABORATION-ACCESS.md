# Signing in and choosing project permissions

This document describes the opt-in training access layer for EDWall-3D Server. It is enabled by setting `TECTUM_ROLE_POLICY_FILE` or passing `rolePolicyFile` to `startPortal`. It is not a production identity provider.

On the host PC, open the local server address and sign in with a training account. Choose a project from the list. The project selector includes **Access, history and sign out**. Use it to check up to 50 refused model imports, spreadsheet exports and backup downloads in your current session. Revoked projects disappear from this list. A model import refused by role shows the same reference in the preview and history. Saving this note requires the original session and a current grant. Signing out ends the session. Previously downloaded files remain on the device.

Choose **Save refusal** to keep one reference for the project approver. Share its number with them. Under **Saved refusals**, the approver can enter that number and choose **Find refusal** while they still have project access. The local server keeps the latest 500 saved references across restarts, each with the time, action and project link. This record excludes names, files and sign-in details. It stays on that server and is separate from project backups.

Without a role policy the local server is for one trusted operator. An offline HTML copy has no server accounts. Its support notes stay in that tab until dismissed or replaced, unless you save a copy.

На компьютере с учебным сервером откройте его локальный адрес и войдите под учебной учётной записью. Выберите проект. В списке проектов выберите **Доступ, история и выход**. Там видны последние 50 отказов при открытии модели, выгрузке таблицы и скачивании резервной копии в текущем сеансе. При отзыве доступа к проекту его записи исчезают. Если модель не открылась из-за ограничений роли, сверьте номер обращения с историей. Перед сохранением текста сервер проверяет сеанс и доступ. При выходе сеанс завершается. Скачанные файлы остаются на устройстве.

Нажмите **Сохранить отказ** и передайте номер согласующему проекта. В разделе **Сохранённые отказы** согласующий вводит номер и нажимает **Найти отказ**. Для поиска нужен действующий доступ к проекту. После перезапуска на локальном сервере остаются последние 500 сохранённых номеров с указанием времени, действия и связи с проектом. Журнал не содержит имён, файлов и данных для входа. Он хранится отдельно от резервных копий проектов.

Без настройки ролей локальный сервер предназначен для одного доверенного пользователя. Автономная страница работает без учётных записей. Обращение остаётся во вкладке до закрытия сообщения или следующей попытки, если вы не сохранили его отдельно.

## Role policy v2

Legacy `ew05-3d-role-policy-1` actors remain server-wide. New `ew06-3d-role-policy-2` actors MUST include a non-empty `projects` array; the server refuses malformed policy with 503 ROLE_POLICY_INVALID.

```json
{
  "schema": "ew06-3d-role-policy-2",
  "trainingOnly": true,
  "actors": [
    {"id":"reader1","role":"reader","token":"replace-me","active":true,"projects":["primary"]},
    {"id":"editor1","role":"editor","token":"replace-me-2","active":true,"projects":["primary","<project-id>"]},
    {"id":"approver1","role":"approver","token":"replace-me-3","active":true,"projects":["primary"]}
  ]
}
```

Project grants: `primary` (or `/` alias) is the default project; a project id is the uuid shown in `/projects/<id>`; `*` grants every project including creation of new projects. Scoped actors cannot create projects unless they have `*`. `GET /api/projects` lists only accessible projects. Requests to an unlisted `/projects/<id>/api/...` return 403 PROJECT_FORBIDDEN. Actor policy is re-read on every request; `active:false` returns 403 ACTOR_REVOKED, including for sessions.

## Named sessions

- `POST /api/auth/login` body `{"actorId":"reader1","token":"<actor token>"}` — loopback host only. On success returns `{authenticated:true,actor,expiresAt}` and sets `Set-Cookie: tectum_actor_session=<opaque 256-bit token>; Path=/; HttpOnly; SameSite=Strict`. The actor token itself is never returned.
- `GET /api/auth/session` — returns `{mode:"session"|"bearer",actor,session?:{id,createdAt,expiresAt,lastSeenAt}}`.
- `POST /api/auth/logout` — requires the session cookie; revokes only that named session and sends Max-Age=0 to clear it. Static bearer tokens are not revoked by logout (use `active:false` for that).
- Sessions are in memory, expire after `collaborationSessionTtlMs` (default 8 hours), and become invalid on Server restart. Login again after restart. Logout or expiry affects only that session. Static `Authorization: Bearer <actor token>` remains supported and obeys the same role/project ACL.
- All paths through the role gate (including project `/projects/<id>/api/...`) use the same role rules. Approver decisions require `approver` both on primary and project routes.

## Roles for publish/export/recover

- A `reader` can read data and datasets and download the published data mart. This role cannot change data, request exports or download project backups.
- `editor`: all reader abilities plus create/edit/import, dataset creation, POST `/api/export/tags.xlsx` and `/api/export/audit.xlsx`. Cannot publish a dataset.
- `approver`: editor abilities plus proposal decisions and `POST /api/datasets/<id>/publication?revision=<n>`. Publishing still checks dataset revision and facts.
- Only an approver with access to the project can download its backup. The server checks access again before sending the archive. In single-user mode, download the backup on the host computer.
- Keep the administrator's access settings separate from backups. A protected archive contains project data and an access requirement. To restore it, use `scripts/restore-project.mjs` with a new target folder, then provide trusted settings for that project through `TECTUM_ROLE_POLICY_FILE` before starting the server. Review accounts and grants, issue fresh credentials and sign in again. Previous sessions do not carry over.
- Protect older archives as confidential. They can contain credentials. Recovery discards embedded credentials and still requires separate access settings. Rotate any credentials distributed in earlier backups.

## Limits

Use sample data for testing. Sessions are ephemeral and server-local; cookies are not signed but are opaque high-entropy random tokens stored server-side. There is no password reset, SSO, durable session database or per-object ACL. The server still binds loopback by default; do not expose directly to the internet.

## Training transfer receipts / Квитанции учебного обмена

Start the local server with the training access policy. Use a named project whose name exactly matches the package project identifier. For example, the training pump station uses PS-01. The sample home page has no transfer registry. From the project menu select **Project transfers**, then **View receipt**. Check the package, revision and manifest checksum before a retry. Incoming material is registered for review. Preparing a package for Audit does not confirm receipt there or change the model.

Запустите локальный сервер с учебными учётными записями. Имя отдельного проекта должно точно совпадать с идентификатором проекта в пакете. Для учебной насосной станции это PS-01. В начальном примере журнала обмена нет. В меню проекта выберите **Обмен по проекту**, затем **Показать квитанцию**. Перед повтором сверьте пакет, редакцию и контрольную сумму описи. Входящие материалы регистрируются для проверки. Подготовка пакета для Audit не подтверждает получение в Audit и не меняет модель.

### Local API

In a named workspace append `/api/inbound` or `/api/outbound` to the project path. The local training policy and a project grant are required. Editors and approvers review and write. The project reader can inspect receipts and packages. The request limit is 16 MiB including base64 and JSON. Only complete synthetic packages are supported.

1. POST the packet to the corresponding endpoint with `/preview` appended. The JSON fields are `kind` ([package code for the transfer direction](../server/project-transfers.mjs)), `manifest` (base64 of exact bytes), `files` (manifest paths to base64), and optionally `parents` (array of manifest and files objects).
2. Check the summary and checksum. POST the same fields plus `expectedGeneration` and `previewId` from review to the endpoint without the suffix. An unused preview expires after 15 minutes or a restart. An exact retry with the accepted proof and same identity returns the saved receipt after a restart. If project data changed, review again. Changing the contents under a saved package ID and revision requires a new revision.
3. GET lists receipts. Supply `kind`, `packageId` and `revision` as query fields to retrieve the registered packet. Use the original paths as listed, without an additional folder prefix.

Register Audit observations before validated values and quality issues. The latter require the referenced standard supplied as a parent. A model return requires the baseline, handover set and released model. Prepare the supplied model facts before links. A scene finding can stand alone. When it references observations, include their package or register it first. An older fact may use a record ID without an element ID. Keep the original fields. Only explicit element IDs can be used in model links. These interfaces register existing packages. They do not generate facts from geometry or apply decisions automatically.
