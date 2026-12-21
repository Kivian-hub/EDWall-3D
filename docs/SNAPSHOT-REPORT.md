# Portable snapshot report

A published snapshot in Portable now has a one-file read-only 3D report. After **Publish snapshot**, the dialog's **Download 3D report (.html)** action saves `tectum-report-<snapshotId>-r<revision>.html`.

## What is in the report

- It is a copy of the same single-file Portable shell with the snapshot's manifest, tag geometry index and embedded models (IFC/NWD/RVM). It has no dependency on a server or network request.
- On load `window.__TECTUM_SNAPSHOT_REPORT__` switches the shell to report-only mode: the authoring UI and service-worker registration are not started. The report has a tag selector, cube side 10/20/40 m, mode (context, isolate, overview), view preset and neighbour opacity. The default camera frames the selected tag without the whole cube; **Show entire cube** frames the region as an explicit action. The status includes the cube size in metres.
- The URL fragment uses the shared viewer-state contract: `#tag=V3_NE_HI&side=40&mode=context&view=front&opacity=35`. The legacy `#TAG` alias also works. Both are validated by `core/snapshot/viewer-state.mjs`.
- It accepts `tectum:select` from an allowed parent (the same-origin parent or exact origins supplied through `window.__TECTUM_VIEWER_PARENT_ORIGINS__`) and sends `tectum:ready`, `tectum:context`, `tectum:error` back. Invalid field values are rejected, not coerced.

## Hosted report bundle

- The same publish dialog also offers **Download hosted report bundle (.zip)**. The ZIP is rooted at `r/<snapshotId>/<revision>/` and contains `viewer.html`, `viewer-data.json`, `snapshot.json`, `project.sqlite`, models and every snapshot file. Its viewer reads data and the model through relative paths; no data is duplicated inside the HTML.
- Unzip it into the document root of any static HTTP host; the pinned URL is then `/r/<snapshotId>/<revision>/viewer.html#tag=...`. The dialog shows this fixed path (never `latest`).
- `test/snapshot-browser.test.mjs` verifies the bundle entry paths and serves `viewer.html` through a loopback HTTP URL of that shape, restoring the tag context without network except that same-origin document.
- Tectum Server now serves the same pinned path. For a data directory it reads `snapshots/<snapshotId>/<revision>/viewer.html`, `viewer-data.json`, `snapshot.json` and `models/<file>` directly; SQLite and all other snapshot files are not publicly routed. The route accepts GET/HEAD, returns 405 otherwise, and uses the Portable CSP so the inline report is allowed. The URL is immutable-cached and has no `latest` alias.

## Limits of this slice

- For NWD context the report calls `viewer.reportNeighborhood` for the cube, loads only `plan.fresh` geometry (default 500k-triangle/2500-object neighborhood budget), and clears temporary neighbor ids on the next selection. When budget permits fewer than the total candidates, the status says how many were loaded of the total. In that state **Include all in cube** asks for confirmation, preflights every layer's branch-cap before loading anything, then loads all batches; an over-limit layer is refused with an explanatory message.
- Every `models/*.ifc` and `models/*.nwd` file in the snapshot manifest is embedded (or loaded by relative URL in hosted reports) and loaded into the shared viewer under its own model key. NWD branch tags use snapshot metadata (`nwdBranch`, `nwdName`, `nwdExpected`, category) through `viewer.registryNwdNodes`; matching geometry is loaded on demand with `viewer.loadNwdGeometry`. RVM models load together with a paired `.att` file (`attBase64` embedded / `attUrl` hosted); their 22-character stable RVM GUIDs use the same `geometryIds` lookup. A snapshot with no IFC/NWD/RVM opens with an explanatory message.
- E2E covers IFC+NWD loading (`Demo` + `native-sample.nwd`) and seeded NWD branch tag resolution (`NWD-REG-ALIAS` in branch TestPlant with on-demand geometry).
- The single-file report is limited to 24 MiB (UTF-8 bytes). Above that threshold the dialog shows a warning instead of a download button and directs the user to the hosted bundle; it never trims data silently. `core/snapshot/report-policy.mjs` owns the limit and boundary test.
- The report HTML is the same size as the Portable shell plus the embedded model, so it is not an optimisation; it is the offline read-only path.

## Verification

- `test/snapshot-browser.test.mjs` covers Demo → publish snapshot → download report → open from `file://` with `#tag=V3_NE_HI&side=40&mode=context&view=front&opacity=35` → controls restored, status includes the tag, no authoring DOM, no page errors.
- `npm test`, `npm run test:browser`, `npm run test:portable`, `npm run test:local`, `npm run verify:budget`.
- The hosted viewer loads `viewer-data.json` and the model with same-origin `apiFetch`; the single-file viewer uses embedded data. Both use the same `snapshot-report-mode` UI and URL contract.
- `test/snapshot-browser.test.mjs` also covers two IFC models (`review.ifc`), the NWD branch tag lookup through registryNwdNodes, and an RVM+ATT snapshot resolving tag `V-205`.