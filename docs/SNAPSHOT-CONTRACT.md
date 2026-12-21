# Tectum 3D snapshot contract (schema 1)

Defines the immutable snapshot directory structure, manifest validation, and revision-pinned viewer links.

## Identity and immutability

- A snapshot is addressed by `(snapshotId, revision)`. `snapshotId` is 1–64 lowercase ASCII letters, digits or hyphens and starts/ends with a letter or digit. A new publication uses the existing snapshot id with the next positive integer `revision`. Earlier revisions remain unchanged.
- `snapshotId` may be produced from the project name plus six random lowercase hex characters, as in `pump-a1b2c3`. `createSnapshotId(name, seed)` is deterministic only when a test supplies the seed.
- No `latest` URL exists. A link always names one id and one revision. A missing id/revision is an explicit error and is never replaced by fresh project data.
- A project folder keeps a private copy under `snapshots/<snapshotId>/<revision>/`. The server has a separate snapshot store next to its own database. Only the report bundle goes into this store. The canonical route is `/r/<snapshotId>/<revision>/`. A project-prefixed URL cannot reuse a grant in the primary namespace.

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

`counts` contains non-negative safe integers from the frozen database. The `tags` field counts registry rows, `documents` counts the current document versions (distinct document names), and `objects` counts geometry objects (`tag_geometry` rows). `files` is sorted by path. Every path is a relative slash-separated path inside the snapshot, with no empty segment, `.`/`..`, backslash, control character or case-insensitive duplicate. `bytes` is the exact byte length and `sha256` is computed over the exact stored bytes. A snapshot manifest digest is `sha256(JSON.stringify(validatedManifest))`.

`createdAt` is a UTC ISO timestamp. `source` is a short non-empty description of the publishing edition (for example `Portable HTML`). Unknown schema versions are rejected.

### Private and hosted manifests

Both ZIPs use this schema and carry the same revision identity, timestamp and source counts. Each manifest describes the files in its own ZIP. Their digests differ.

| Output | Files covered by `snapshot.json` |
| --- | --- |
| Private `tectum-snapshot-…zip` | SQLite database, register sources, models, attachments and external document blobs |
| Hosted `tectum-report-bundle-…zip` | `viewer.html`, `viewer-data.json`, IFC/NWD/NWC/RVM models and paired ATT files |

The hosted ZIP contains exactly `snapshot.json` and the files listed in it under `r/<snapshotId>/<revision>/`. The viewer payload's nested `manifest.files` lists only the model assets to avoid a checksum cycle. The backup manifest and its digest stay private. Use the digest of the hosted manifest for BI checks. Verify stored bytes before installation. When an origin allowlist is configured, the server injects it into the HTML response in memory. Compare the stored HTML, since the response then differs.

See [Portable snapshot report](SNAPSHOT-REPORT.md) for the disclosed fields, deployment and upgrade steps.

## URL contract

```text
/r/<snapshotId>/<revision>/viewer.html#tag=V3_NE_HI&side=20&mode=context&view=iso&opacity=26
```

- Tag spelling is exact, including leading and trailing spaces, case, punctuation and leading zeros. Use `serializeViewerHash` to encode literal plus signs as `%2B`. The `tag` field is optional. It stays in the fragment so it does not appear in access logs. Without `tag` the viewer opens `mode=overview`. An unknown tag opens an explicit error.
- `side` is `10`, `20` or `40` (metres). `mode` is `context`, `isolate` or `overview`. `view` is `iso`, `top`, `front` or `right`. `opacity` is an integer from 6 to 80 (percent). Missing values use `side=20`, `view=iso`, `opacity=26`. Mode defaults to `context` when a tag is present, otherwise `overview`.
- A legacy hash such as `#V3_NE_HI` is an alias for the same tag with the defaults above. Changing the hash changes only the view.
- A snapshot URL never contains `latest`, access tokens, or mutable project paths.

## postMessage contract

The dashboard embeds the pinned viewer in an iframe. Send to the exact viewer origin.

```js
iframe.contentWindow.postMessage({ type: 'tectum:select', tag: 'V3_NE_HI', side: 40, mode: 'context' }, 'https://viewer.example');
```

Both `tectum:select` and the legacy input `kladis:select` require `event.source === window.parent` and an explicitly allowed HTTP(S) origin. Each message may set only `tag`, `side`, `mode`, `view` and `opacity`. Exact tag spelling is preserved. Invalid states produce an error and leave the current view unchanged. Selection cannot switch revisions.

Replies use the current message names and target the validated parent origin.

- `tectum:ready` indicates that the viewer is ready.
- `tectum:context` includes the selected tag and context counts.
- `tectum:error` reports a code such as `SNAPSHOT_TAG_NOT_FOUND` or `SNAPSHOT_REVISION_UNAVAILABLE`.

## Implementation entry points

`core/snapshot/manifest.mjs` contains the shared schema-1 validation, deterministic id generation, path construction, manifest digest, and `snapshotFilePath` / `snapshotViewerUrl`. Browser publication and report generation share this module.

`snapshotViewerLink(snapshotId, revision, state)` returns the complete pinned BI link `/r/<snapshotId>/<revision>/viewer.html#<canonical-viewer-state>` using `serializeViewerHash`. Metabase, Superset and Airflow templates use this common link so a tag, side, mode, view and opacity never change the snapshot bytes or revision.

`core/snapshot/viewer-state.mjs` parses and serializes URL fragments and applies validated selections. Both `src/report-model.js` and `src/snapshot-report-mode.js` accept their own origin and the exact HTTP(S) origins in `window.__TECTUM_VIEWER_PARENT_ORIGINS__`. Wildcards are rejected.

## Hosted access guard (schema 1 policy)

Every GET and HEAD under `/r/<snapshotId>/<revision>/` requires authorization through `server/snapshot-access.mjs`. The default policy file is `snapshot-access.json` next to the primary server database. Set `TECTUM_SNAPSHOT_ACCESS_FILE` to override the path. Missing or malformed policy returns `503 SNAPSHOT_ACCESS_UNAVAILABLE` even on the first request after startup. Each request reads the policy again so expiry and revocation take effect without a restart. Successful responses carry `Cache-Control: private, no-store` and the service worker leaves these requests to the server.

The following example grants one local Metabase identity access to two revisions. Replace the example address, IDs and expiry with the approved values.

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

- A request must be authenticated as a principal present in `users`. With `localOwner: "deny"` (the default) a loopback or LAN session without a Metabase cookie is rejected (`401 SNAPSHOT_ACCESS_AUTH_REQUIRED`). The `metabase.SESSION` cookie is verified through the local-only gateway against `TECTUM_MB_URL/api/user/current` and matched to the Metabase user email. With `localOwner: "allow"` a direct loopback/LAN owner request maps to the reserved `local-owner` principal, which still needs explicit grants.
- Authorization checks the principal, the policy project that registers the snapshot id, the exact snapshot id, the requested revision and `expiresAt` (`now < expiresAt`, `null` means no expiry). Any mismatch returns `403 SNAPSHOT_ACCESS_DENIED` before a snapshot file is read. A valid session can read only its granted revisions.
- The guard never places tokens in snapshot links. It uses the existing local BI session cookie or local owner session, keeps `frame-ancestors` limited to exact `TECTUM_VIEWER_PARENT_ORIGINS`, and preserves the asset allowlist (no `project.sqlite` or other snapshot files are routed).
- `core/snapshot/access.mjs` is the shared pure policy parser and authorizer. The tests in `test/snapshot-access.test.mjs` and `test/snapshot-access-server.test.mjs` cover schema rejection, user/project/revision/expiry checks, second user, foreign revision, revocation, malformed policy and restart.
