# Portable project archive (`.edwall.zip`)

This document describes the user-facing Portable project archive. It is separate from a published snapshot: the archive is an editable project copy, while a snapshot is an immutable recipient view.

## Export and import

- In Portable, **Export .edwall.zip** downloads a ZIP named from the project. The extension is exactly `.edwall.zip`. Existing `.zip` backups and `.sqlite` files remain accepted by the import control.
- Import from the first screen or the project dialog validates the archive before replacing the current in-memory project. A valid archive becomes an editable in-memory project in the current browser profile; the original archive is not modified.
- The archive contains `project.sqlite`, `models/*` (including paired `.att`), `attachments/*`, `registry/*`, and the manifest `backup-info.json`. Geometry caches and browser profile state are not included.
- The limit is 1 GiB for the complete archive. The dialog warns before building when the known files exceed it, and `backup-info.json` is only written after file integrity checks pass.

## Manifest (`backup-info.json`)

```json
{
  "version": 1,
  "portable": true,
  "format": "tectum-project",
  "archiveVersion": 1,
  "projectName": "Pump station",
  "attachmentsCount": 2,
  "createdAt": "2026-12-17T12:00:00.000Z",
  "files": [{ "path": "project.sqlite", "original": "project.sqlite", "size": 352256, "sha256": "…64 lowercase hex…" }]
}
```

Every `files` entry has exactly the stored relative path, byte size, and SHA-256 over the stored bytes. Import recalculates every digest and rejects a missing, extra or changed file. New archives include `format: "tectum-project"` and `archiveVersion: 1`; legacy Portable backups without these fields remain readable when their `version: 1`, `portable: true`, full manifest and file checks are valid.

Archive paths are restricted to the existing Portable layout: `project.sqlite`, `models/*`, `attachments/*`, `registry/*` and `custom-models/*` (plus root project metadata). Traversal, backslashes, duplicate names and case-insensitive collisions are rejected.

## Browser storage boundaries

- On `file://`, Chromium can use a picked project folder (File System Access API); other browsers use `.edwall.zip` and browser memory. On `file://` the OPFS browser-storage action is not offered.
- OPFS is offered only on `http:`/`https:` pages (EDWall-3D Server or Desktop). This is enforced in the store (`isOpfsProtocolAllowed`), not only hidden in the UI.
- The start dialog shows the browser's current storage estimate before opening a project when the browser provides `navigator.storage.estimate()`. Missing estimate support leaves the controls unchanged rather than showing a misleading number.

## Verification

- `node --test test/project-archive.test.mjs` — `.edwall.zip` filename and OPFS protocol guard.
- `test/snapshot-browser.test.mjs` — real Portable browser export, fresh-profile `.edwall.zip` import, manifest values and snapshot series survival.
- `npm run test:portable` — existing Portable folder/OPFS/PDF/Excel/browser scenarios; `npm test` — backup/restore core tests.
