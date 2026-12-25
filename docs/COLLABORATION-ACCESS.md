# EW-06 training access: named login sessions and per-project ACL

This document describes the opt-in training access layer for EDWall-3D Server. It is enabled by setting `TECTUM_ROLE_POLICY_FILE` or passing `rolePolicyFile` to `startPortal`. It is not a production identity provider.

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

- `reader`: GET/HEAD data, datasets, backup download and mart.sqlite export; cannot mutate or POST exports.
- `editor`: all reader abilities plus create/edit/import, dataset creation, POST `/api/export/tags.xlsx` and `/api/export/audit.xlsx`. Cannot publish a dataset.
- `approver`: editor abilities plus proposal decisions and `POST /api/datasets/<id>/publication?revision=<n>`. Publishing still checks dataset revision and facts.
- Backup download requires only reader; restore is a filesystem recovery (`scripts/restore-project.mjs`) and returns a server with the backed-up policy. Restored sessions are new; log in again. Restored backups preserve tags, proposals, decisions, generation id and ACL.

## Limits

Training-structural only. Sessions are ephemeral and server-local; cookies are not signed but are opaque high-entropy random tokens stored server-side. There is no password reset, SSO, durable session database or per-object ACL. The server still binds loopback by default; do not expose directly to the internet.
