# Tectum 3D snapshot contract (schema 1)

Defines the immutable snapshot directory structure, manifest validation, and revision-pinned viewer links.

## Identity and immutability

- A snapshot is addressed by `(snapshotId, revision)`. `snapshotId` is 1–64 lowercase ASCII letters, digits or hyphens and starts/ends with a letter or digit. A new publication uses the existing snapshot id with the next positive integer `revision`; it never mutates an earlier revision.
- `snapshotId` may be produced from the project name plus six random lowercase hex characters: `pump-a1b2c3`. `createSnapshotId(name, seed)` is deterministic only when a test supplies the seed.
- No `latest` URL exists. A link always names one id and one revision. A missing id/revision is an explicit error and is never replaced by fresh project data.
- Snapshot files live at `snapshots/<snapshotId>/<revision>/` in a project folder, and the hosted equivalent is `/r/<snapshotId>/<revision>/`. `snapshot.json` is the manifest; `viewer.html` is the read-only report entry. Files are written only after integrity checks pass.

## Manifest schema 1

```json
{
  "schema": 1,
  "snapshotId": "pump-a1b2c3",
  "revision": 7,
  "createdAt": "2026-12-17T12:00:00.000Z",
  "source": "Portable HTML",
  "counts": { "tags": 130, "documents": 4, "objects": 128 },
  "files": [ { "path": "models/plant.nwd", "sha256": "…64 lowercase hex…", "bytes": 123456 } ]
}
```

`counts` are non-negative safe integers from the snapshot's own database: `tags` counts registry rows, `documents` counts the current document versions (distinct document names), and `objects` counts geometry objects (`tag_geometry` rows). `files` is sorted by path. Every path is a relative slash-separated path inside the snapshot, with no empty segment, `.`/`..`, backslash, control character or case-insensitive duplicate. `bytes` is the exact byte length and `sha256` is computed over the exact stored bytes. A snapshot manifest digest is `sha256(JSON.stringify(validatedManifest))`.

`createdAt` is a UTC ISO timestamp. `source` is a short non-empty description of the publishing edition (for example `Portable HTML`). Unknown schema versions are rejected rather than guessed.

## URL contract

```text
/r/<snapshotId>/<revision>/viewer.html#tag=V3_NE_HI&side=20&mode=context&view=iso&opacity=26
```

- `tag` is optional. It stays in the fragment so it does not appear in access logs. Without `tag` the viewer opens `mode=overview`; an unknown tag opens an explicit error.
- `side` is `10`, `20` or `40` (metres). `mode` is `context`, `isolate` or `overview`. `view` is `iso`, `top`, `front` or `right`. `opacity` is an integer from 6 to 80 (percent). Missing values use `side=20`, `view=iso`, `opacity=26`; mode defaults to `context` when a tag is present, otherwise `overview`.
- A legacy hash such as `#V3_NE_HI` is an alias for the same tag with the defaults above. Changing the hash changes only the view; it does not change the snapshot or its revision.
- A snapshot URL never contains `latest`, access tokens, or mutable project paths.

## postMessage contract

The dashboard embeds the pinned viewer in an iframe. The parent sends with a concrete viewer origin (never `*`):

```js
iframe.contentWindow.postMessage({ type: 'tectum:select', tag: 'V3_NE_HI', side: 40, mode: 'context' }, 'https://viewer.example');
```

The viewer accepts a message only when `event.source === window.parent` and `event.origin` is an explicitly allowed parent origin. It replies to that origin with:

- `{ type: 'tectum:ready' }` after the pinned snapshot is ready;
- `{ type: 'tectum:context', tag, neighbors, loaded, total }` when the visible context is known;
- `{ type: 'tectum:error', code }` for failures such as `SNAPSHOT_TAG_NOT_FOUND` or `SNAPSHOT_REVISION_UNAVAILABLE`.

`select` changes only the view state (`tag`, `side`, `mode`, `view`, `opacity`); it never changes snapshot data or the revision. Invalid field values are rejected with an error code, not coerced silently.

## Implementation entry points

`core/snapshot/manifest.mjs` contains the shared schema-1 validation, deterministic id generation, path construction, manifest digest, and `snapshotFilePath` / `snapshotViewerUrl`. Browser publication and report generation import this module; no second manifest format is allowed.

`snapshotViewerLink(snapshotId, revision, state)` returns the complete pinned BI link `/r/<snapshotId>/<revision>/viewer.html#<canonical-viewer-state>` using `serializeViewerHash`. Metabase, Superset and Airflow templates use this common link so a tag, side, mode, view and opacity never change the snapshot bytes or revision.

`core/snapshot/viewer-state.mjs` is the canonical parser/serializer for the fragment state. It accepts canonical hashes and the legacy `#TAG` alias, rejects out-of-range `side`/`mode`/`view`/`opacity` values instead of coercing them, and applies `tectum:select` messages as view-only state changes. `src/report-model.js` restores hash state into its controls, rewrites the hash when the user changes side/mode/view/opacity, and accepts `tectum:select` only when `event.source === window.parent` and `event.origin` is in `location.origin` or the host-provided `window.__TECTUM_VIEWER_PARENT_ORIGINS__` array (http/https origin strings only; no wildcards). It replies with `tectum:ready`, `tectum:context` and `tectum:error` to that validated parent origin.

## Hosted access guard (schema 1 policy)

Every hosted resource under `/r/<snapshotId>/<revision>/` (`viewer.html`, `snapshot.json`, `viewer-data.json`, `models/<file>`) is protected by `server/snapshot-access.mjs` when a local policy file is configured with `TECTUM_SNAPSHOT_ACCESS_FILE` (or `snapshot-access.json` exists next to the server database). The policy is re-read on every request so revocation and expiry take effect without a restart; a missing or malformed policy fails closed with `503 SNAPSHOT_ACCESS_UNAVAILABLE`.

```json
{
  "version": 1,
  "localOwner": "deny",
  "projects": { "pump-station": ["demo-pump-station-ba294b"] },
  "users": {
    "owner@example.invalid": {
      "grants": [
        { "project": "pump-station", "snapshotId": "demo-pump-station-ba294b", "revisions": [1, 2], "expiresAt": "2026-12-31T00:00:00.000Z" }
      ]
    }
  }
}
```

- A request must be authenticated as a principal present in `users`. With `localOwner: "deny"` (the default) a loopback or LAN session without a Metabase cookie is rejected (`401 SNAPSHOT_ACCESS_AUTH_REQUIRED`); `metabase.SESSION` is verified through the local-only gateway against `TECTUM_MB_URL/api/user/current` and matched to the Metabase user email. With `localOwner: "allow"` a direct loopback/LAN owner request maps to the reserved `local-owner` principal, which still needs explicit grants.
- Authorization checks the principal, the policy project that registers the snapshot id, the exact snapshot id, the requested revision and `expiresAt` (`now < expiresAt`, `null` means no expiry). Any mismatch returns `403 SNAPSHOT_ACCESS_DENIED` before a snapshot file is read. A valid session can read only its granted revision; another revision, another project, a second user or an expired/revoked grant are denied.
- The guard never places tokens in snapshot links. It uses the existing local BI session cookie or local owner session, keeps `frame-ancestors` limited to exact `TECTUM_VIEWER_PARENT_ORIGINS`, and preserves the asset allowlist (no `project.sqlite` or other snapshot files are routed).
- `core/snapshot/access.mjs` is the shared pure policy parser/authorizer; `test/snapshot-access.test.mjs` and `test/snapshot-access-server.test.mjs` cover schema rejection, user/project/revision/expiry checks, second user, foreign revision, revocation, malformed policy and restart.
