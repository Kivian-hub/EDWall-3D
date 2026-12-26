# @edwall-3d/nwd-parser

A zero-dependency, pure-JavaScript parser for **Autodesk Navisworks `.nwd` and `.nwc` DbCache** files. It runs in Node.js, browsers and Web Workers without Navisworks or native addons.

Requires Node.js 24 or newer when run on Node.js (the package is ESM only).

## Installation

Pack the workspace from the RC10 source root. Install the resulting local file in your application. This does not require a public npm registry entry.

```sh
npm pack ./packages/nwd-parser --offline --ignore-scripts

# Copy the generated .tgz files to your application and run there
npm install --offline --ignore-scripts --no-audit --no-fund ./edwall-3d-nwd-parser-1.3.0-rc.10.tgz
```

## Quick start

```js
import { readFileSync } from 'node:fs';
import { parseNwd } from '@edwall-3d/nwd-parser';

const model = parseNwd(readFileSync('plant.nwd'));
console.log(model.stats);
// { elements, geometries, parts, triangles, skippedNonTriangles }
```

`parseNwd` is an alias of `parseNwdToModelData`. The returned `geometries` are interleaved vertex buffers: six floats per vertex, `x, y, z, nx, ny, nz`.

### Rendering with Three.js

```js
import * as THREE from 'three';

const group = new THREE.Group();
for (const part of model.parts) {
  const g = model.geometries[part.gIdx];
  if (g.mode) continue; // 'lines', 'points' and 'text' need a matching Three.js object type
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(g.verts, 6, 0));
  geometry.setAttribute('normal', new THREE.BufferAttribute(g.verts, 6, 3));
  geometry.setIndex(new THREE.BufferAttribute(g.inds, 1));
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setHex(part.rgba >>> 8),
    transparent: (part.rgba & 0xff) !== 255,
    opacity: (part.rgba & 0xff) / 255
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.applyMatrix4(new THREE.Matrix4().fromArray(part.matrix));
  group.add(mesh);
}
```

`part.matrix` is a column-major 4x4 `Float32Array` (use `Matrix4.fromArray`); `part.rgba` is packed `0xRRGGBBAA`.

## Streaming input for large files

`ModelSource` reads a file through a sliding window, so a file larger than one buffer can be parsed without copying it into memory as a whole.

```js
import { readFileSync } from 'node:fs';
import { ModelSource, parseNwd } from '@edwall-3d/nwd-parser';

const bytes = readFileSync('plant.nwd');
const source = new ModelSource(bytes.length, (offset, length) => bytes.subarray(offset, offset + length), 1 << 20);
const model = parseNwd(source);
```

The `read` callback must return exactly `length` bytes at `offset`. A smaller window (for example 4096 bytes) works too; the reader reloads it whenever an access crosses the window boundary. In a Web Worker, `workerSource(file)` wraps a `Blob`/`File` using `FileReaderSync` (the helper is not available on the main thread or in Node.js).

## API Reference

All names below are exported from the package root. The typed `@edwall-3d/nwd-parser/model-source` and `@edwall-3d/nwd-parser/navisworks` subpaths export the `ModelSource` helpers and Navisworks helpers respectively.

### `parseNwd(input, options?)` / `parseNwdToModelData(input, options?)`

- `input`: `Uint8Array | ArrayBuffer | ModelSource`.
- `options`: `NwdParseOptions` plus `coordinateToOrigin` (default `true`).
- Returns `NwdModelData`.
- Throws `NwdLimitError` when a parse budget is exceeded, and a descriptive `Error` for malformed, truncated or non-DbCache input. A failed parse never returns a partial model.

| Option | Default | Meaning |
| --- | --- | --- |
| `maxOutputBytes` | `NWD_DEFAULT_MAX_OUTPUT_BYTES` (512 MiB) | Total inflated bytes across all streams of one parse. |
| `maxStreams` | `NWD_DEFAULT_MAX_STREAMS` (10,000) | Maximum number of zlib streams. |
| `maxDecodeSteps` | `NWD_DEFAULT_MAX_DECODE_STEPS` (200,000,000) | Maximum deflate decode-loop iterations. |
| `budget` | a new `NwdParseBudget` | Share one budget object across several calls. When given, the numeric options above are ignored. A budget is cumulative, so use a fresh one per file. |
| `coordinateToOrigin` | `true` | Shift the model centre to the origin and return `coordinationMatrix`; `false` keeps source coordinates. |

### `NwdModelData`

```ts
interface NwdModelData {
  geometries: NwdModelGeometry[];
  elements: Array<[guid: string, ifcClass: string]>;
  parts: Array<{ elemIdx: number; gIdx: number; matrix: Float32Array; rgba: number }>;
  totalTriangles: number;
  extraMeta: Record<string, NwdElementMeta>;
  coordinationMatrix: number[] | null;
  stats: { elements: number; geometries: number; parts: number; triangles: number; skippedNonTriangles: number };
}

interface NwdModelGeometry {
  verts: Float32Array;      // x, y, z, nx, ny, nz per vertex (Y-up)
  inds: Uint32Array;        // triangle indices, or line/point indices
  indexBytes: number;       // 4 for NWD geometry
  triangles: number;        // 0 for line, point and text batches
  mode?: 'lines' | 'points' | 'text';
}

interface NwdElementMeta {
  ifcClass: string; name: string; tag: string; objectType: string;
  description: string; storey: string; system: string;
  psets: Record<string, string>;
  nwdLabels?: string[];
}
```

- `geometries[].verts` is interleaved (`BufferAttribute(g.verts, 6, 0)` for position, offset 3 for normal).
- `parts[].matrix` is a column-major 4x4 `Float32Array` in Y-up coordinates; `parts[].rgba` is unsigned `0xRRGGBBAA`.
- `elements` holds `[IFC GlobalId, class]` pairs and `extraMeta` is keyed by that GUID.
- `stats.skippedNonTriangles` counts fragments that were skipped because their geometry record was missing or had no drawable content.
- `parseNwd` fills `extraMeta[guid].psets` with `NWD.Path`, `NWD.Class` and `NWD.Text` entries only. Full property tabs are available through `readHierarchy(..., { captureProperties: true, emit })` and `readNwdPropertyChunk`.
- `coordinationMatrix` is the column-major 4x4 translation applied when `coordinateToOrigin` is `true`, or `null`.

### Budget and limits

- `NWD_DEFAULT_MAX_OUTPUT_BYTES` = 512 MiB, `NWD_DEFAULT_MAX_STREAMS` = 10,000, `NWD_DEFAULT_MAX_DECODE_STEPS` = 200,000,000.
- `NwdParseBudget(options?)` exposes `maxOutputBytes`, `maxStreams`, `maxDecodeSteps`, `outputBytes`, `streams`, `decodeSteps` and the methods `beginStream()`, `completeStream(bytes)`, `assertOutput(start, end)`.
- `NwdLimitError extends RangeError` has `code === 'NWD_LIMIT_EXCEEDED'`, `limitName`, `limit` and `actual`. Limits are checked during deflate decoding, so a compressed bomb stops before it can allocate unbounded memory.
- `NWD_MAX_TRIANGLES` (5,000,000) and `NWD_MAX_RECORDS` (400,000) are the thresholds used by `nwdComplexityError(estimate)`.

### Streaming, inspection and extraction

- `ModelSource(size, read, windowSize?)` with `length`, `byteLength`, `windowSize`, `window(offset, length?)`, `getUint32(offset)`, `getFloat32(offset)`, `at(offset)`, `subarray(start, end)`.
- `isModelSource(value)` duck-types a `ModelSource`; `workerSource(blob)` wraps a Blob in a Web Worker.
- `isNavisworksBytes(input)`, `navisworksFormatFromName(filename)`, `NAVISWORKS_EXT_RE`, `NAVISWORKS_MESH_CACHE_VERSION` are format helpers.
- `estimateNwdComplexity(input, options?)` returns `{ records, geometryBytes, estTriangles, estFragments, hierarchyBytes } | null` without inflating geometry; `nwdComplexityError(estimate)` returns an `Error` for oversized models or `null`.
- `extractNwdRevisionElements(input, options?)` returns `Array<{ id, tag, name }>` for revision comparison.

### Low-level format readers

These exports are part of the public runtime API for consumers that need record-level access; the TypeScript declarations describe every result.

| Export | Returns |
| --- | --- |
| `inflateZlib(bytes, pos?, options?)` | `{ data, consumed }` for one zlib stream |
| `readNwdContainer(input, options?)` | `{ streams }` with `{ data, fileOffset, compressedLength, sectionIndex }` |
| `readNwdDirectory(input, options?)`, `footerDirectory(bytes, options?)` | `{ entries }` or `null` |
| `parseDbCacheDirectory(data)` | `{ entries }` or `null` |
| `locateModelSegments(container)` | `{ directory, hierarchy, fragments, guidStore, sharedNodes, chunks, toc }` or `null` |
| `readGuidStore(data)` | `Uint8Array[]` (16-byte GUIDs) |
| `guidToIfcGlobalId(bytes)`, `syntheticIfcGuid(name, id?)` | 22-character IFC GlobalId |
| `readHierarchy(data, options?)` | hierarchy nodes, or the compact emit result |
| `readNwdPropertyChunk(data, count, indexes)` | `Map<number, { name, properties, appearance? }>` |
| `readFragments(data, sharedNodes?)` | fragment poses, bounds and RGBA values |
| `readNwdMaterial(reader)`, `readNwdAppearance(reader, readBody, sharedNodes?)` | packed `0xRRGGBBAA` |
| `readGeometrySegment(chunks, tocData)` | geometry records (entries may be `null` for unreadable records) |
| `parseGeometryRecord(record, normalBits, options?)` | a geometry record or a summary |
| `buildNwdRenderGeometry(record, mirroredPose?)` | `NwdModelGeometry` |
| `readNwdAffinePose`, `affinePoseToRowMajor`, `rowMajorDeterminant`, `quaternionMatrix`, `zupMatrixToYup` | pose and matrix helpers |
| `readPartitionHeader(data)`, `appendNwdText(meta, text)` | partition info, text metadata helper |
| `Cursor`, `LcObjectReader`, `SharedNodeTable` | binary cursor and object-graph readers |
| `decodeTokens`, `decodePacked`, `decodePaletteEntry`, `skipDoubles`, `readMaterialJson` | record decoding helpers |

## Supported features and known limitations

| Feature | Status |
| --- | --- |
| `.nwd` / `.nwc` strict DbCache container | Supported: `#LcUStream` sections, zlib streams, DbCache directory, hierarchy, GUIDs, fragments/poses, geometry, materials and Revit unit scaling. |
| Geometry | Triangles, line and point records, text placeholders (bounds only), parametric records (classes 103–105) and ReCap voxel bounds records (`rcs: true`, zero triangles). |
| Properties | Property tabs are available through the low-level `readHierarchy({ captureProperties: true, emit })` and `readNwdPropertyChunk` flow; `parseNwd` metadata holds path/class/text only. |
| Materials and colour | Fragment RGBA is exposed per part as `rgba`. UV slots and texture images are parsed only far enough to advance the record cursor and are not exposed. |
| Units | Partitions written by the Revit loader (`lcldrevit` / `nwexportrevit`) are scaled by 0.3048 (feet to metres); other loaders use the stored units. |
| `.nwf` | Format detection only. External references are not resolved: export a self-contained NWD or IFC instead. |
| Other layouts | Lenient writer-cache and non-DbCache streams are rejected with an error; they are not treated as an empty model. |
| Input validation | Truncated headers, bad zlib streams and malformed records throw; enforcing `maxOutputBytes`, `maxStreams` and `maxDecodeSteps` raises `NwdLimitError`. |
| Version coverage | The repository tests cover a native NWC fixture (Revit units, one element, 12 triangles) plus synthetic DbCache records. Coverage of every Navisworks release is not independently certified. |
| Write support | None; the package only reads files. |

## Attribution & License

- **Apache License 2.0** — see [`LICENSE`](LICENSE).
- NWD/NWC DbCache binary format research informed by [NwcIO](https://github.com/IOExtend/NwcIO) (MIT, `NOTICE`). Extracted from [EDWall-3D](https://github.com/Kivian-hub/EDWall-3D).
