# NWD loaded-branch descriptor and adopt-load

Status: implemented and committed.
Scope: `src/nwd-branch-cache.js`, `src/nwd-branch-adopt.js`, `src/ifc-worker.js`,
`src/mesh-loader.js`, `src/viewer.js`, `src/project-store.js`, tests and
documentation.

## What this adds

A warm reopen of an NWD model already restores the session index from
`cache/nwd/<contentHash>/` and can reuse cold vertex pages from
`cache/geometry/`. Those pages contain merged spatial-batch vertex arrays and
have no per-branch model descriptor or index buffers, so they cannot rebuild a
loaded branch on their own. Until this change the worker still decoded NWD
geometry records and ran LOD simplification whenever the engineer enabled a
branch again.

Now the viewer also persists the *decoded* branch that follows a successful
load. When the same branch is requested again after a reload, the viewer reads
that branch page (or its chunk pages), rebuilds the scene from it and asks the
worker to validate the exact selection plan and commit the loaded bookkeeping.
On this path the viewer does not issue `nwLoad`, and the worker does not
iterate NWD geometry records or run `simplifyNwdGeometry`.

The branch remains unloaded when the project opens. EDWall-3D requires
NWD branches to stay unloaded after reload; adopt-load only makes enabling a
previously loaded branch cheap.

Small branches keep the original single-page layout. Branches whose encoded
page would exceed the 96 MiB single-page bound — and any branch when chunking
is explicitly forced — are stored as independently compressed chunk pages plus
a manifest. The whole decoded branch may therefore be larger than 96 MiB,
while no single serialized page or decoded chunk is that large.

## What is persisted

### Layout

```
<project>/cache/nwd-branches/index.json                              manifest (commit point)
<project>/cache/nwd-branches/branch-<key>-<nonce>.bin.gz             single decoded branch page
<project>/cache/nwd-branches/branch-<key>-<nonce>-c0000.bin.gz       chunk 0 of a chunked branch
<project>/cache/nwd-branches/branch-<key>-<nonce>-c0001.bin.gz       chunk 1 ...
```

The directory is disposable like `cache/nwd/` and `cache/geometry/`. Memory
mode and Desktop sessions (no project folder handle) store the same records in
the IndexedDB database `tectum-nwd-branch-cache`:

- database version 2, object store `branches` — one record per manifest entry
  (the existing single-page records are unchanged; chunked entries are manifest
  records with `kind: "chunked"` and no blob);
- object store `branch-chunks` — one compressed chunk blob per record, keyed
  by entry key, chunk SHA-256 and index. Chunk records are written before the
  manifest record; the manifest put is the commit point.

No server or network resource is involved.

### Single page

One page holds everything needed to reconstruct one committed load:

- the ordered selected element ids and the element list (`guid`, class);
- parts (`elemIdx`, `gIdx`, 16-float matrix, RGBA);
- element metadata (`extraMeta` from the worker: path, class, GUID, psets);
- `stats`, `coordinationMatrix`, `sourceTriangles`, `effectiveTriangles` and
  the effective LOD;
- per geometry: mode (`null`, `lines`, `points`, `text`) and raw `Float32`
  positions, `Int8` normals and `Uint32` indices exactly as decoded (and, when
  LOD is below 1, exactly as simplified).

### Chunked pages

A chunked branch is the same whole-branch payload split into ordered chunks.
The payload still describes exactly one committed load: the same ordered ids,
elements, parts, matrices, metadata, stats, coordination matrix, source cost,
effective cost and effective LOD. Only the storage layout differs.

- **Element/byte budgets.** Chunks are filled in element order up to the
  configured chunk byte budget (default `NWD_BRANCH_CHUNK_BYTES`, 48 MiB). An
  element larger than the budget is divided across chunks; its element entry
  and metadata are carried only by the chunk that introduces it, and later
  continuation chunks reference the already-introduced element index. Plans
  and geometry order are never reordered.
- **Geometry ownership.** Every geometry array is stored exactly once, in the
  chunk holding its first referencing part. A later chunk references it by
  global geometry index in `chunk.geometryRefs` (mode and index count) and the
  reader verifies the reference against the already decoded geometry. Shared
  geometry is not duplicated between chunks.
- **Per-chunk validation facts.** Each chunk carries a `chunk` envelope:
  `index`, `count`, `totalElements`, `totalParts`, `geometryCount`,
  `firstElement`, `elementCount`, `firstPart`, `partCount`,
  `sourceTriangles`, `effectiveTriangles` and `geometryRefs`. The chunk's
  `ids`, `elements`, `meta` and `stats` cover only the elements it
  introduces; its `parts` reference global element and geometry indices.
  Chunk `sourceTriangles` is the sum of the source costs of the elements it
  introduces; chunk `effectiveTriangles` is the sum of the rendered triangle
  counts of its parts. The sums across all chunks are the whole-branch costs.
- **Manifest.** The manifest entry aggregates the whole branch
  (`sourceTriangles`, `effectiveTriangles`, `elementCount`, `geometryCount`,
  `partCount`, `stats`), the total `bytes` and `payloadBytes`, a whole-branch
  `sha256`, and an ordered `chunks` array. Each chunk descriptor stores its
  `file`, index, element/part range, owned-geometry count, compressed and
  decoded sizes, SHA-256 of the compressed chunk file, chunk source/effective
  costs, and SHA-256 digests of the chunk's ordered ids and ordered guids.
  The whole-branch `sha256` is the SHA-256 of the ordered chunk SHA-256 list.

Chunks use the same KNWB page grammar as single pages; their JSON descriptor
additionally contains `chunk` and a global `gIdx` on each owned geometry
spec. Single-page descriptors are byte-for-byte the same format as before.
`NWD_BRANCH_PAYLOAD_FORMAT`, `NWD_BRANCH_DESCRIPTOR_VERSION`,
`NWD_BRANCH_CACHE_FORMAT`, `NWD_BRANCH_CACHE_VERSION` and
`NWD_BRANCH_ALGORITHM` are not bumped: old single pages remain valid and
re-adoptable, and the decoder/simplifier rules did not change.

### Page format

Little-endian 12-byte header, then a JSON descriptor, then aligned raw arrays:

| offset | size | field |
| --- | --- | --- |
| 0 | 4 | magic `KNWB` |
| 4 | 4 | payload format (`1`) |
| 8 | 4 | JSON descriptor byte length |
| 12 | ... | JSON descriptor (UTF-8), padded to 4 bytes |
| ... | ... | for each geometry in descriptor order: positions (vertices × 12 B), optional normals (vertices × 3 B), indices (index count × 4 B); each array starts at a 4-byte boundary |

The JSON descriptor stores identity fields, element/part/meta/stats data and
geometry counts; geometry arrays are not repeated in JSON. The whole page (or
each chunk page) is stored as a gzip stream.

- **Single page bound:** `NWD_BRANCH_MAX_PAYLOAD_BYTES` = 96 MiB decoded.
- **Chunk page bound:** each encoded chunk is bounded by
  `min(chunkBytes, maxPayloadBytes)` (48 MiB by default); at most
  `NWD_BRANCH_MAX_CHUNKS` (64 by default) chunks are allowed.
- **Chunked whole bound:** `NWD_BRANCH_MAX_CHUNKED_PAYLOAD_BYTES` = 1 GiB of
  decoded chunk payload in total.
- A branch whose single encoded page fits 96 MiB uses the single-page layout.
  Otherwise `storeBranch` splits it into chunks; if it cannot be split under
  the configured budgets (for example one geometry alone exceeds a chunk
  budget) the store is skipped and the branch simply falls back to the normal
  worker decode on the next open.

### Manifest

Single-page `cache/nwd-branches/index.json` entries are unchanged:

```json
{
  "format": 1,
  "version": 1,
  "entries": {
    "<64 hex key>": {
      "file": "branch-<key>-<nonce>.bin.gz",
      "bytes": 12345,
      "payloadBytes": 45678,
      "sha256": "<sha256 of the compressed page file>",
      "contentHash": "<sha256 of the NWD/NWC bytes>",
      "algorithm": "nwd-branch-v1",
      "descriptorVersion": 1,
      "indexVersion": 6,
      "lod": 1,
      "sourceTriangles": 12,
      "effectiveTriangles": 12,
      "elementCount": 1,
      "savedAt": 1770000000000,
      "usedAt": 1770000000000
    }
  }
}
```

A chunked entry adds `kind: "chunked"`, `geometryCount`, `partCount`, the
whole `stats` object, `chunkCount`, and `chunks`:

```json
{
  "kind": "chunked",
  "bytes": 9100000,
  "payloadBytes": 38000000,
  "sha256": "<sha256 of newline-joined ordered chunk sha256 values>",
  "contentHash": "<sha256 of the NWD/NWC bytes>",
  "algorithm": "nwd-branch-v1",
  "descriptorVersion": 1,
  "indexVersion": 6,
  "lod": 1,
  "sourceTriangles": 10000000,
  "effectiveTriangles": 10000000,
  "elementCount": 420,
  "geometryCount": 510,
  "partCount": 610,
  "stats": { "elements": 420, "geometries": 510, "parts": 610, "triangles": 10000000 },
  "chunkCount": 2,
  "chunks": [
    {
      "file": "branch-<key>-<nonce>-c0000.bin.gz",
      "index": 0,
      "firstElement": 0,
      "elementCount": 210,
      "firstPart": 0,
      "partCount": 305,
      "ownedGeometries": 255,
      "bytes": 4550000,
      "payloadBytes": 19000000,
      "sha256": "<sha256 of this compressed chunk>",
      "sourceTriangles": 5000000,
      "effectiveTriangles": 5000000,
      "idsDigest": "<sha256 of chunk ordered ids>",
      "guidsDigest": "<sha256 of chunk ordered guids>"
    }
  ],
  "savedAt": 1770000000000,
  "usedAt": 1770000000000
}
```

IndexedDB branch records carry the same fields; single records add the
compressed `blob`, and chunked entries store each compressed chunk in the
`branch-chunks` store keyed by `<key>:<chunkSha256>:<padded index>` (no folder
file name is needed).

## Identity and invalidation

The cache key is a SHA-256 of the canonical identity:

- source content SHA-256 (`contentHash`);
- decoder/simplifier algorithm tag (`NWD_BRANCH_ALGORITHM`);
- page descriptor format (`NWD_BRANCH_DESCRIPTOR_VERSION`);
- NWD session index format (`INDEX_VERSION` from `nwd-session-cache.js`);
- effective LOD level (after the worker's `prepareNwdLod` fallback);
- the ordered selected element ids.

The persisted page is looked up by that key and is never trusted on its own.
The worker's `nwAdopt` re-derives the selection from the live session and also
requires the same content hash, algorithm, descriptor version, index version,
effective LOD, ordered ids, per-element GUIDs and source triangle total before
it calls `session.commitLoad(ids, effectiveTriangles)`. Budget and selection
settings are therefore covered by the exact plan: a different 5M/10M/20M/40M cap, a
different remaining budget, a changed loaded set or an overlapping load
produces a different selection and cannot adopt a stale descriptor.

Chunked entries are validated against the same live plan per chunk:

- identity fields, algorithm/descriptor/index versions and effective LOD must
  equal the plan manifest;
- the chunk's ordered `ids` must equal the plan id slice at its
  `firstElement`/`elementCount`; the chunk's ordered `guids` must equal the
  plan guids for that slice when the request carries them (the viewer does),
  and must match the manifest's `guidsDigest`; the id digest must match
  `idsDigest`;
- chunk source cost must match the manifest and the sum of the live plan's
  per-element source costs for its slice; chunk effective cost must match the
  manifest and the rendered triangle count computed from its parts and
  `geometryRefs`; the sums must equal the whole entry and, for source cost,
  the live plan total;
- chunk index/order, element and part ranges must tile the whole entry
  without gaps or overlap; owned geometry counts must sum to
  `geometryCount`; every geometry reference must resolve to an owned geometry
  in this or an earlier chunk; the merged whole payload must pass
  `validateNwdBranchPayload` (parts, indices, stats, metadata, rendered
  triangle total, coordination matrix);
- the manifest's whole `sha256` must equal the SHA-256 of the ordered chunk
  digests, and every chunk file/record must match its size and SHA-256.

A replacement model file gets a new content hash, so its branch keys do not
match old pages. When a page is stored for the new hash, entries for other
content hashes are dropped. Changing the LOD setting looks up a different key;
old LOD pages remain in the bounded cache and can be reused if the engineer
switches back. Bumping `NWD_BRANCH_ALGORITHM` (decode/simplify rules),
`NWD_BRANCH_DESCRIPTOR_VERSION` (page layout) or `INDEX_VERSION` (session
index rules) invalidates every affected page even for the same model bytes.

## Adopt-load protocol

`nwAdoptPlan` and `nwAdopt` are new worker commands next to `nwLoad`, `nwNext`
and `nwCommit`. Both use the same selection helper as `nwLoad`
(`planNwdLoad` in `src/nwd-branch-adopt.js`): compute the cap, remaining budget,
`subtreeElements`/`ids`/`selectInitial` list and `streamLoad` filter without
advancing any geometry record generator. `nwLoad` also uses this helper, so
cold and adopted selections cannot drift. `nwAdoptPlan` additionally returns
the plan's per-element `sourceCosts` and `guids`; they are not part of the
cache key but let the cache validate every chunk against the live plan.

1. `viewer.mountNwdGeometry` creates the branch cache for the current project
   folder, or the IndexedDB fallback. If the cache has no entry for the
   session content hash, it goes straight to the normal load.
2. `nwAdoptPlan` resolves the effective LOD (the worker may fall back to 1 if
   the simplifier is unavailable), runs the selection plan and returns a
   single-use ticket with `{ token, ids, lod, sourceTriangles, sourceCosts, guids }`.
3. The viewer derives the cache key from that plan identity, reads the entry
   and fully validates it. Single pages follow the original read; chunked
   entries are read chunk by chunk in order, and each decoded chunk is
   validated against the plan slice before the next one is read. The chunks
   are then merged into the whole payload and the normal whole-payload
   validator runs. The payload's ids must equal the plan ids and its
   `sourceTriangles` must equal the plan total.
4. The viewer builds `BufferGeometry`/`Matrix4` from the reconstructed
   payload and mounts it through the normal `appendModelData` path (so spatial
   batching, picking, measurements and geometry-stream vertex-page reuse keep
   working). The scene is mounted once from the reconstructed whole model data;
   the cache does not mount partial chunks into the scene.
5. `nwAdopt` repeats the plan from the live session, checks the ticket token,
   identity fields, ids, GUIDs, source cost and effective triangle cost, then
   commits with `session.commitLoad(ids, effectiveTriangles)`. If the ticket
   had a `preview` generation, the worker updates `nwPreviewGeometry` exactly
   like `nwCommit` does, so preview cleanup (`previewAfter`) still works.
6. The viewer updates `session.loadedTriangles`, `session.cap` for manual loads
   and the rendered-triangle bookkeeping from the returned `loadedTriangles`.

Any cache miss, corrupt/missing/stale chunk, identity mismatch or worker
rejection falls back to the ordinary `nwLoad`/`nwNext`/`nwCommit` path. If
adoption failed after mounting, the viewer removes the mounted elements and
sends `nwDiscard`. The session is only marked loaded by the validating
`nwAdopt` commit; a rejected ticket changes nothing. `nwDiscard`, `nwUnload`,
`nwLoad`, `nwOpen` and `nwCommit` clear a pending adopt ticket.

### Cold-load snapshot

`nwLoad`'s final result now also carries `sourceCosts` (the source triangle
cost of each selected element, from the same plan and taken before commit).
`mesh-loader.pullNwdGeometry` passes it to the viewer and the snapshot stores
it on the payload. Chunk splitting uses those costs to assign exact per-chunk
source totals. If a payload has no valid `sourceCosts` (for example an older
caller), chunked storage is refused and the branch is not cached; the single
page path does not require them. Single-page persistence still works exactly
as before.

## Triangle budget and LOD semantics

- Adoption is allowed only when the ordered `fresh` id list equals the list a
  cold `nwLoad` would select for the same target, cap and remaining budget. A
  partial branch, a `Load more` step, a search batch or a report-cube batch is
  therefore adopted only with the descriptor produced by that exact step; the
  same sequence of actions after a reopen can adopt each step.
- The effective cost is committed through the existing `commitLoad(ids,
  effectiveTriangles)` ratio logic: the original source cost total is validated
  against the live session and the per-element rounded effective costs are
  recomputed identically. `loadedTriangles` and the budget left for the next
  load match a cold load of the same descriptor. Unloading restores the
  original source costs through the unchanged `session.unload` path.
- LOD is part of the key, the ticket and the worker validation. When
  simplification is unavailable the effective LOD is 1 in both the cold and
  adopt planning paths, so a page saved at a different effective level is not
  adopted.
- Chunked storage does not change these rules: the whole effective cost is
  the sum of the chunk effective costs (recomputed from the merged parts and
  geometry), and the whole source cost is the sum of the plan's per-element
  source costs carried by the chunks.

## Bounds, atomicity and cleanup

- **Bounds:** 128 MiB and 16 entries by default (`NWD_BRANCH_CACHE_BUDGET`,
  `NWD_BRANCH_CACHE_ENTRIES`), LRU by `usedAt`. A chunked entry counts as
  one entry and its `bytes` are the sum of its compressed chunk files. A
  single decoded page above 96 MiB (`NWD_BRANCH_MAX_PAYLOAD_BYTES`) is still
  not stored as a single page. Chunks default to 48 MiB encoded
  (`NWD_BRANCH_CHUNK_BYTES`), at most 64 chunks (`NWD_BRANCH_MAX_CHUNKS`),
  and at most 1 GiB of decoded chunk payload in total
  (`NWD_BRANCH_MAX_CHUNKED_PAYLOAD_BYTES`). Entries for another content hash
  are dropped when a new hash stores a page. Keeping LOD and id variants of
  the current content hash is intentional.
- **Write (folder):** chunks are encoded, gzip-compressed, size-checked and
  written one at a time under unique file names; only after every chunk is
  written and validated is the manifest entry (with per-chunk size/SHA-256 and
  the whole-branch digest) committed. A failed chunk write or manifest commit
  removes the newly written chunk files and leaves the previous manifest and
  its page/chunk files intact. `createWritable()`/`close()` commits each file
  atomically; old files for the same key are removed only after the new
  manifest commit.
- **Write (IndexedDB):** chunks are put one at a time into `branch-chunks`
  under fresh digest-keyed keys, then one manifest record is put in
  `branches`. A failed chunk or manifest put removes the new chunk records;
  the previous manifest and its chunk records remain valid. Old chunk records
  for the same key are removed only after the manifest commit. A single-page
  store deletes the key's old chunk records in the same transaction that puts
  the single record.
- **Read:** the manifest identity, entry shape, file names, per-chunk sizes,
  full SHA-256 of each compressed chunk, gzip stream, decoded size, chunk page
  format, per-chunk plan facts, geometry ownership/reference order, merged
  whole payload and whole digest are checked. Any mismatch removes the entry
  and all of its chunk files/records (a missing chunk also removes the rest);
  the viewer then falls back to `nwLoad`. A missing, truncated or malformed
  manifest is treated as an empty cache; intact page files become orphans and
  are removed only after the 24 h orphan window.
- **Prune:** LRU byte/entry limits, invalid/missing entries, stale content
  hashes on store and old unreferenced `branch-*.bin.gz` files (single pages
  and chunks both use this safe name pattern). Only files matching the cache's
  own safe name pattern are touched. A chunked entry with any missing chunk
  file is dropped together with its remaining chunks. IndexedDB prune also
  removes orphan chunk records that no kept manifest references.
- **Cleanup:** every store prunes; `project-store.syncP3dmCache()` also calls
  `pruneNwdBranchCache()`. Deleting `cache/` only costs a normal cold load.

## Relationship to the geometry page cache

The caches are complementary: `cache/geometry/` keeps cold *vertex* pages for
spatial batches that have already been built (and remains the place where
source arrays are released after batching); `cache/nwd-branches/` keeps the
decoded branch descriptor and index buffers needed to avoid NWD record decode.
Adopted geometry still goes through `appendModelData`, so it may reuse
`cache/geometry/` pages or create them as usual. Neither cache stores the
loaded-element state of the worker as live state: adoption recomputes and
validates it. The P3DM cache and `cache/nwd/` session-index format are
unchanged.

The IndexedDB branch database was upgraded from version 1 to version 2 only
to add the `branch-chunks` store; existing single-page records in `branches`
are untouched and still readable after the upgrade.

## What is not delivered / limitations

- Adoption is exact-plan matching, not a general resume of partial state. If
  the engineer loads branches in a different order or with a different budget
  than a previous session, the new selection has no matching page and is
  decoded normally (then cached for that plan).
- Branches are still unloaded at open; adopt-load triggers when the branch is
  enabled again from the tree, a search, a link or a report cube.
- **Chunking bounds the serialized page, not the decoded model.** Reading a
  chunked branch still reconstructs the whole validated payload in memory and
  mounts it once through `appendModelData`; the geometry arrays the renderer
  needs are of course held in memory, just as on a cold load. What is avoided
  is one giant encoded page buffer and the old 96 MiB page cap. Incremental
  scene mounting of chunks is not implemented.
- A single geometry entry that alone exceeds the chunk byte budget (after
  allowing for its descriptor) cannot be split further, because positions,
  normals and indices for one geometry are one unit. Such a branch is not
  chunk-cached and falls back to the normal worker decode on each open.
- A branch whose compressed chunks exceed the 128 MiB cache budget, or that
  needs more chunks than the limit, is not persisted; the normal worker decode
  remains the fallback. The decoded branch is also stored separately from the
  spatial vertex pages, so storage use is higher when both caches hold the
  same branch.
- The loaded page/chunks are validated on the main thread; this adds gzip,
  SHA-256 and validation passes for each chunk. It does not run the NWD
  geometry decoder or the LOD simplifier, but it is not free and no production
  model timing claim is made here.
- Single-realm serialization matches the single-user project model. Two tabs
  writing the same folder can drop each other's manifest entries; the unique
  page/chunk files then become orphans, and a later store re-creates the entry.
- This change covers the NWD session path (`loadViaNwdSession`). Small `.nwc`
  files parsed through the P3DM path keep their existing cache unchanged.
- Browser test-only tuning: `viewer.setNwdBranchCacheOptions({ forceChunked, chunkBytes, maxChunks })`
  lets the small 12-triangle fixture exercise the chunk path. Production code
  passes no override and uses the defaults above.

## Tests and evidence

- `node --test test/nwd-branch-cache.test.mjs` — 13 tests: the original 9
  (identity/key coverage, exact binary round-trip, payload validation, folder
  store and warm reuse without page rewrite, corruption/truncation/tamper/path
  rejection, lost manifest, failed writes, LRU bounds, stale hash invalidation,
  orphan window) plus 4 chunked tests: byte-budget split with a shared geometry
  stored once and exact merge equality, oversized-element continuation chunks,
  chunked folder atomic commit/per-chunk guid+source validation/corruption/
  missed chunk/whole digest/LRU/budget-skip, and coexistence with single pages
  plus pruning of missing-chunk entries and chunk-shaped orphans.
- `node --test test/nwd-branch-adopt.test.mjs` — 7 tests: selection arithmetic,
  budget-limited multi-step sequences, effective LOD rounding, cold-vs-adopt
  equivalence and unload, identity/LOD rejections with no state change, stale
  tickets, real `openNwdSession` fixture adoption.
- `test/portable.test.mjs` — the existing two branch tests still pass (an OPFS
  project stores a 737-byte single page for the 12-triangle fixture, adopts on
  warm reopen without `nwLoad`, repairs corruption and keys LOD; memory-mode
  IndexedDB adoption works in a second page). Two new browser tests force
  chunked storage on the same fixture: one stores a chunked OPFS entry,
  re-adopts it without `nwLoad`/`nwNext`/`nwCommit`, then corrupts or deletes
  its chunk and verifies clean `nwLoad` fallback plus replacement chunk sets;
  the other stores/reads chunk records in IndexedDB across pages, adopts
  without worker decode, corrupts a chunk blob and verifies fallback removes
  the chunk records and stores a normal page.
- Focused runs: `nwd-branch-cache.test.mjs`, `nwd-branch-adopt.test.mjs`,
  `nwd-session.test.mjs`, `geometry-page-cache.test.mjs`,
  `geometry-stream.test.mjs`, `navisworks-worker.test.mjs` and
  `navisworks-api.test.mjs` passed together (72 passed, 1 skipped) on
  Node 24; the four branch browser tests and the two chunked browser tests
  passed against the rebuilt Portable HTML. The full Portable suite passed
  41/41, `nwd-review-browser.test.mjs` passed 4/4, and the full base suite
  passed 324 tests with 1 skipped.
- Existing `nwd-session`, `geometry-page-cache`, `geometry-stream` and
  `nwd-review-browser` tests remain green. Desktop uses the same no-folder
  IndexedDB path.

No production-scale NWD timing or memory measurement was made for this
change. The protocol-level evidence above uses small synthetic fixtures and
shows that chunked pages validate per plan and are adopted without worker
record-decode/simplify commands; it is not a benchmark of a real 10M-triangle
branch. Memory benefit is architectural (bounded chunk buffers, no giant
serialized page) rather than a measured model-scale number.
