# Geometry page cache in the project folder

Status: implemented and committed.
Scope: `src/geometry-page-cache.js`, `src/geometry-stream.js`, `src/viewer.js`,
`src/project-store.js`, tests and documentation.

## What this adds

`geometry-stream.js` already splits large spatial batches into pages: the
original (source) vertex arrays and the transformed display arrays are written
to a Blob, then the source arrays are detached from JS memory and read back from
the Blob when picking, measurement or display eviction needs them. That Blob
store was IndexedDB-only and disappeared with the tab.

With a picked folder or OPFS project the same pages now live beside the project:

```
<project>/cache/geometry/index.json        manifest and LRU metadata (commit point)
<project>/cache/geometry/page-<key>.bin    header + source/display vertex payload
```

The directory is disposable, like the rest of `cache/`. A memory-mode or Desktop
project keeps the existing IndexedDB page store unchanged.

Delivered:

- Same-session CPU release/restore for folded pages, now backed by files in the
  project folder. Within one session this covers original-vertex release after
  page creation and recovery for picking, measurement, occlusion heuristics,
  display-buffer eviction and partial NWD branch removal.
- Content-addressed pages. The key is a 128-bit hash of the exact payload plus
  its source/display split. After a reload, decoding the same page content again
  validates the existing file and reuses it instead of serializing and writing
  it again (a page-level warm hit).
- A bounded LRU manifest: 256 MiB of page files and 256 entries by default,
  structurally checked on write and prune and fully hash-verified on reuse.
  Corrupt, truncated, missing or
  path-tampered entries are discarded and rebuilt; an orphan window protects
  concurrently written files.
- IndexedDB fallback. If a folder page write fails (quota, read-only folder,
  unsupported platform), `storeGeometryPages` falls back to the old IndexedDB
  Blob path. If that also fails, the originals stay in memory as before.

## Follow-up: decoded branch adopt-load

At the time of this change a warm NWD reopen still opened the session index
from `cache/nwd/` and then decoded and simplified a branch in the NWD worker.
The page cache stores vertex pages produced *after* that step; it does not
persist the decoded branch descriptor (elements, parts, matrices, labels, LOD)
or the worker's loaded-element state.

That follow-up is now implemented in [NWD-BRANCH-ADOPT.md](NWD-BRANCH-ADOPT.md):
the viewer persists a validated decoded branch page under
`cache/nwd-branches/` (or bounded chunk pages plus a manifest when the encoded
page would exceed 96 MiB) and the worker adopts it through
`nwAdoptPlan`/`nwAdopt` without `nwLoad`, NWD record decode or simplification
when the exact planning identity matches. The vertex page cache described here
is unchanged and is still used when an adopted branch is mounted
(`appendModelData`). Page validation in this cache still reads the whole page
once; see the measurement below for the cost.

## Page format

Little-endian 48-byte header, then the payload bytes that used to go straight
into the IndexedDB Blob:

| offset | size | field |
| --- | --- | --- |
| 0 | 4 | magic `KGP1` |
| 4 | 4 | page format version (`1`) |
| 8 | 4 | header bytes (`48`) |
| 12 | 4 | source bytes (the old split point) |
| 16 | 4 | display bytes |
| 20 | 4 | flags / reserved (`0`) |
| 24 | 16 | 128-bit content key |
| 40 | 8 | reserved (`0`) |

File size is `48 + sourceBytes + displayBytes`. The filename is derived from
the key: `page-<32 hex>.bin`. `geometry-stream.js` only sees a Blob-like handle
whose `size` is the payload size and whose `slice()` adds the header offset, so
the existing `restoreSource` / `restoreDisplay` logic is unchanged.

## Manifest

`cache/geometry/index.json`:

```json
{
  "format": 1,
  "version": 1,
  "pages": {
    "<32 hex key>": {
      "file": "page-<key>.bin",
      "bytes": 2096,
      "sourceBytes": 1024,
      "displayBytes": 1024,
      "savedAt": 1770000000000,
      "usedAt": 1770000000000
    }
  }
}
```

`bytes` is the full file size including the header. `savedAt` is kept across
reuse; `usedAt` is the LRU stamp and is touched on every validated hit.

## Validation, atomicity and bounds

- **Write:** the deterministic page name plus a unique-content hash means a
  second writer of the same content overwrites the same bytes rather than
  creating a duplicate. `createWritable()`/`close()` commits a page file
  atomically (the File System Access API swaps the file on close). The page
  file is read back and its header, key and sizes are verified; the manifest
  entry is committed afterwards with the same atomic close. A failure before
  the manifest commit leaves an unreferenced page file (orphan), never a
  committed-but-partial entry.
- **Reuse:** the content key is recomputed from the current arrays. If a file
  with that name exists, its header, size and full payload hash are verified
  again before reuse, so a same-size corruption or truncation is detected and
  the file is rebuilt. If the manifest was lost or damaged but the file is
  intact, the verified file is re-adopted into a fresh manifest.
- **Prune:** manifest entries with a bad file name, size, header or missing
  file are removed; unreferenced page files and other leftovers are removed only
  after the 24 h orphan window (the orphan window can be shortened for an
  explicit cleanup). Malformed manifests are reset from the remaining valid
  entries. Full payload hashing happens on reuse, not during every manifest
  scan, so pruning stays cheap.
- **Bounds:** default 256 MiB and 256 entries (`GEOMETRY_PAGE_BUDGET`,
  `GEOMETRY_PAGE_ENTRIES`). Entries sorted by `usedAt` are retained while they
  fit the remaining byte and entry budgets. Pages currently referenced by a live
  stream (`activePages`, keyed by the project folder handle object) are never
  evicted; while live pages exceed the budget the cache may temporarily hold
  them, and releases schedule a prune. A single page above 1 GiB is refused.
- **Cleanup:** every write/reuse prunes; `project-store.syncP3dmCache()` now
  also calls `pruneGeometryPageCache()`. Deleting `cache/` costs only a
  re-parse/re-store. A later store re-adopts intact page files even if the
  manifest was deleted.

Manifest updates and active-page protection are serialized per browser realm,
which matches the single-user project model. Two tabs writing the same folder at
once can drop each other's manifest entries; the page files then become orphans
and are either re-adopted or removed after the orphan window, so geometry
remains valid and the cache stays bounded.

## Integration

- `src/geometry-page-cache.js`: new dependency-free helper.
  `createGeometryPageCache({ folder })` returns `store(blob, { split,
  sourceArrays, displayArrays })`, `prune()`, `stats()` and mutable `metrics`.
  `pruneGeometryPageCache(folder, options)` is the standalone cleanup entry point.
- `src/geometry-stream.js`: `storeGeometryPages` accepts a store that receives
  `(blob, { split, sourceArrays, displayArrays })`, checks the returned handle,
  releases a handle in `page.detach()`, and supports `fallback: true` to the old
  IndexedDB path when a custom store fails.
- `src/viewer.js`: `mountDecodedP3DM` resolves the project folder through the
  project store (`getFolderHandle()`), creates the cache there and passes
  `store: pageCache.store, fallback: true` to `storeGeometryPages`. With no
  folder handle nothing changes: the default IndexedDB path runs.
- `src/project-store.js`: `syncP3dmCache()` prunes the geometry cache.
- The P3DM cache, NWD session-index cache and backup format are unchanged.

## Tests

- `node --test test/geometry-page-cache.test.mjs` — 8 tests: content-key and
  metadata validation, CPU release and
  exact restore, warm reuse without page rewrites, changed geometry under a new
  key, corruption/truncation/manifest-loss recovery, page/manifest write
  failures keeping originals and the previous manifest, byte/entry LRU budgets,
  live-page protection, orphan cleanup, standalone prune and the
  `project-store.syncP3dmCache()` wiring, GPU eviction followed by display and
  source restore from folder pages.
- `test/portable.test.mjs` — one OPFS browser test: stores an 8 MiB and a 4 MiB
  page through the helper, reloads the page, validates and reuses the 8 MiB
  page with zero writes, corrupts it at the same size and checks the rebuild,
  then prunes to one entry and checks the LRU file was removed. The single-file
  CSP allows only inline/blob scripts, so the dependency-free helper source is
  imported from a blob URL for this test; it is not a network import.

## Measurement

Node benchmark (in-memory folder contract, scratch script outside the repo;
48 boxes with 32 segments, 313,632 vertices, 16 batches):

| step | result |
| --- | --- |
| source attribute bytes held by geometry | 7,527,168 B (7.18 MiB) before → 0 B after `storeGeometryPages` |
| page files | 16 files, 12,232,416 B total (11.67 MiB, includes 48 B headers), plus `index.json` |
| cold store | 58 ms |
| `withOriginals` restore after CPU release | 5 ms, exact lengths, arrays detached again afterwards |
| warm store of identical geometry | 69 ms, 16/16 validated hits, 0 page-file writes, 11.67 MiB reused |

OPFS (real browser/OPFS, two runs, millisecond resolution, can vary): cold
8 MiB page 113–145 ms, cold 4 MiB page 55–62 ms; warm validated 8 MiB hit
156–158 ms; same-size corrupt repair 90–113 ms; prune 4–7 ms. Validation
re-reads the page, so a warm page-level hit is not faster than a cold write
here; its saving is the avoided page rewrite and duplicate storage. The
CPU/disk/browser cost of a real large NWD branch load was not measured in this
change.
