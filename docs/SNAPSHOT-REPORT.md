# Portable snapshot report

**Publish snapshot** freezes the current project as a new revision, downloads a verified private ZIP and prepares read-only reports locally. No upload takes place.

| Output | Use |
| --- | --- |
| `edwall-snapshot-<id>-r<revision>.zip` | Keep this full backup private. It includes the database, source registers, attachments, models and document blobs. Keep the snapshot directory inside the authoring project private too. |
| `edwall-report-<id>-r<revision>.html` | Open from disk for offline viewing without a server. The limit is 24 MiB measured in UTF-8 bytes. Larger reports require the hosted bundle. |
| `edwall-report-bundle-<id>-r<revision>.zip` | Install this bundle on an approved access-controlled server for pinned dashboard links. |

## Information visible to readers

Both reports share the full model files, including embedded properties and paired ATT data. They also expose a project-derived snapshot ID, revision, date, source counts, exact tag codes, display names, geometry IDs, branch matching information and linked document anchors (ID, name, revision and page when available). A report includes the whole model even when a dashboard link highlights one tag. Review these fields and the original model contents before granting access.

The reports omit the project database, register files, attachments, document bodies, free-text excerpts, locations and link notes. The embedded model index excludes the backup file list. The standalone HTML works without a network connection. Its recipients can keep a copy.

## Install a hosted report bundle

1. Select **Download hosted report bundle (.zip)** and inspect the archive in a private staging directory. Its only directory tree is `r/<snapshotId>/<revision>/`. Expect `snapshot.json`, `viewer.html`, `viewer-data.json` and any required `models/` assets. Reject unexpected files and verify the byte sizes and SHA-256 values against the [manifest](SNAPSHOT-CONTRACT.md). Confirm the source of the bundle independently.
2. Configure the server's `snapshot-access.json` next to the primary database or set `TECTUM_SNAPSHOT_ACCESS_FILE`. Grant the intended identity only the approved project, snapshot ID, revisions and expiry. See the [access policy example](SNAPSHOT-CONTRACT.md#hosted-access-guard-schema-1-policy). A missing policy returns 503, including on loopback. For a local owner, set `localOwner` to `allow` and include an explicit `local-owner` grant.
3. Copy the **contents** of the verified revision directory into a fresh `snapshots/<snapshotId>/<revision>/` next to the server database. Keep this directory outside static web roots. Never overwrite an earlier revision or copy the private project directory.
4. Use `/r/<snapshotId>/<revision>/viewer.html#tag=V3_NE_HI&side=20&mode=context`. Check an authorized request and a denied request to each resource, including the model files. Set `TECTUM_VIEWER_PARENT_ORIGINS` to exact dashboard origins if cross-origin framing is required. Keep access tokens out of links.
5. Preserve `Cache-Control: private, no-store` through any approved proxy. The service worker bypasses this route. The snapshot viewer keeps decoded geometry, branch data and model indexes in memory, which can increase memory use for large models. Authoring projects retain their existing cache settings.

### Upgrading older deployments

Older hosted bundles can contain private project files and earlier responses may have been cached. Restrict access to old directories, review readers and cached copies, and remove any direct static exposure. Stage new report bundles under new revision numbers, verify the grants, then update dashboard links. Retain any required historical revisions in controlled storage. Revoking access blocks future server reads. It cannot erase bytes already downloaded or displayed.

## Viewer controls and integration

The viewer supports tag selection, cube sides of 10, 20 or 40 metres, context, isolation, overview, camera presets and neighbour opacity. **Show entire cube** fits the full region. The default frames the selected object. For canonical and legacy links, exact tag spelling and the `tectum:select` and `kladis:select` messages, see the [viewer contract](SNAPSHOT-CONTRACT.md).

IFC, NWD, NWC and RVM models have separate keys. RVM loads the matching ATT file when present. NWD branch geometry is resolved on demand. Neighbourhood loading defaults to 500,000 triangles and 2,500 objects. **Include all in cube** asks for confirmation and checks each layer's branch limit before loading further batches. If a layer exceeds its limit the viewer explains why the request was refused.

## Verification

- `test/snapshot-report-policy.test.mjs` compares private and hosted ZIP contents and independently checks every hosted payload hash. It also exercises paired ATT data, discarded private metadata and the single-file size limit.
- `test/snapshot-access-server.test.mjs` covers authenticated GET and HEAD requests, missing or revoked policy, restart, expiry, cache headers and service worker behaviour.
- `test/snapshot-browser.test.mjs` and `test/td02-browser.test.mjs` cover the offline HTML, the loopback server, model loading, hash and parent selections, document anchors, language switches and revision handling.
