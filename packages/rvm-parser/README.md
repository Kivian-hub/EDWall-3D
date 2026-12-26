# @edwall-3d/rvm-parser

A zero-dependency, pure-JavaScript parser and primitive tessellator for **AVEVA PDMS / E3D `.rvm` (binary and ASCII) 3D models and `.att` attribute files**. It runs in Node.js, browsers and Web Workers without proprietary CAD converters.

Requires Node.js 24 or newer when run on Node.js (the package is ESM only).

## Installation

Pack the workspace from the RC10 source root. Install the resulting local file in your application. This does not require a public npm registry entry.

```sh
npm pack ./packages/rvm-parser --offline --ignore-scripts

# Copy the generated .tgz files to your application and run there
npm install --offline --ignore-scripts --no-audit --no-fund ./edwall-3d-rvm-parser-1.3.0-rc.10.tgz
```

## Quick start (`.rvm` + `.att`)

```js
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseRvmToModelData } from '@edwall-3d/rvm-parser';

const model = parseRvmToModelData(readFileSync('plant.rvm'), {
  attInput: readFileSync('plant.att')
});
console.log(model.stats); // { elements, geometries, parts, triangles, attNodes }

const group = new THREE.Group();
for (const part of model.parts) {
  const g = model.geometries[part.gIdx];
  if (g.mode) continue; // 'lines' and 'points' need a matching Three.js object type
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(g.verts, 6, 0));
  geometry.setAttribute('normal', new THREE.BufferAttribute(g.verts, 6, 3));
  geometry.setIndex(new THREE.BufferAttribute(g.inds, 1));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  mesh.applyMatrix4(new THREE.Matrix4().fromArray(part.matrix));
  group.add(mesh);
}
```

`geometries` contain interleaved vertex buffers with six floats per vertex: `x, y, z, nx, ny, nz` in Y-up space. `part.matrix` is a column-major 4x4 `Float32Array` (use `Matrix4.fromArray`).

## Streaming input for large files

`ModelSource` supplies the same sliding-window interface for `.rvm` and `.att` input; it is shared with `@edwall-3d/nwd-parser` (`isModelSource` duck-types it).

```js
import { readFileSync } from 'node:fs';
import { ModelSource, parseRvmToModelData } from '@edwall-3d/rvm-parser';

const bytes = readFileSync('plant.rvm');
const source = new ModelSource(bytes.length, (offset, length) => bytes.subarray(offset, offset + length), 1 << 20);
const model = parseRvmToModelData(source);
```

The `read` callback must return exactly `length` bytes at `offset`. In a Web Worker, `workerSource(file)` wraps a `Blob`/`File` using `FileReaderSync` (not available on the main thread or in Node.js).

## API Reference

All names below are exported from the package root. The typed `@edwall-3d/rvm-parser/model-source` subpath exports the `ModelSource` helpers.

### `parseRvmToModelData(rvmInput, options?)`

Parses an RVM file, optionally pairs `.att` attributes, tessellates primitives and returns a P3DM-ready `RvmModelData`.

| Option | Default | Meaning |
| --- | --- | --- |
| `attInput` | `null` | `.att` bytes, text, or `ModelSource` to pair with the model. |
| `coordinateToOrigin` | `true` | Shift the model centre to the origin and return `coordinationMatrix`. |
| `circleSegments` | `16` | Tessellation resolution for curved primitives. |
| `onProgress` | none | `(message: string, percent: number) => void` progress callback. |
| `emitGeometry` | none | `(geometry: RvmModelGeometry) => RvmModelGeometry` hook; receives every new batch before it is stored. |

```ts
interface RvmModelData {
  geometries: RvmModelGeometry[];
  elements: Array<[guid: string, ifcClass: string]>;
  parts: Array<{ elemIdx: number; gIdx: number; matrix: Float32Array }>;
  totalTriangles: number;
  extraMeta: Record<string, RvmElementMeta>;
  coordinationMatrix: number[] | null;
  stats: { elements: number; geometries: number; parts: number; triangles: number; attNodes: number };
}

interface RvmModelGeometry {
  verts: Float32Array;               // x, y, z, nx, ny, nz per vertex (Y-up)
  inds: Uint16Array | Uint32Array;
  indexBytes: number;                // 2 or 4
  triangles: number;                 // 0 for line and point batches
  mode?: 'lines' | 'points';
}

interface RvmElementMeta {
  ifcClass: string; name: string; tag: string; objectType: string;
  description: string; storey: string; system: string;
  psets: Record<string, string>;
}
```

- `elements` holds `[guid, ifcClass]` pairs; `extraMeta[guid]` holds the element metadata.
- Metadata `psets` include `RVM.Path`, `RVM.Project`, `RVM.Model`, `RVM.ColorId`, `RVM.Color`, `ATT.<key>`, `Parent.Name`, `Parent.<KEY>`, `Parent.ATT.<KEY>` and numbered ancestor keys (`ATT1 (<name>).<KEY>`).
- `stats.attNodes` is the number of parsed `.att` nodes (0 without attributes).
- `RvmModelGeometry.verts` is interleaved for `BufferAttribute(verts, 6, 0)` position and offset 3 normals. `indexBytes` is 2 for `Uint16Array` indices and 4 for `Uint32Array`.
- RVM colours are emitted as strings in `psets` (for example `RVM.Color: 'rgb(139,154,164)'`); geometry has no per-vertex colour or texture data.
- A file without displayable geometry throws `Error('No displayable geometry found in the RVM file.')`.

### `parseRvm(input, deferFacets?)`

Low-level container parse. Returns `{ header, model, colors, rootGroups }`:

```ts
interface RvmParsedFile {
  header: { info: string; note: string; date: string; user: string; encoding: string };
  model: { project: string; name: string };
  colors: Map<number, { r: number; g: number; b: number }>;
  rootGroups: RvmGroup[];
}

interface RvmGroup {
  rawName: string; cleanName: string; path: string; parentName: string;
  parent: RvmGroup | null; translation: number[]; materialId: number;
  primitives: RvmPrimitive[]; children: RvmGroup[];
}

interface RvmPrimitive {
  kind: number; matrix: Float32Array; bbox: Float32Array;
  params: number[] | Float32Array[][] | (() => Float32Array[][]);
}
```

With `deferFacets = true`, binary facet-group parameters are returned as a thunk (`() => polygons`) so the file can be parsed without expanding them. Call the thunk once to obtain the polygons.

### Primitive parameter order

| Kind | Primitive | `params` |
| --- | --- | --- |
| 1 | pyramid | bottomX, bottomY, topX, topY, offsetX, offsetY, height |
| 2 | box | lx, ly, lz |
| 3 | rectangular torus | innerRadius, outerRadius, height, angle |
| 4 | circular torus | offset (major radius), radius (minor radius), angle |
| 5 | elliptical dish | baseRadius, height |
| 6 | spherical dish | baseRadius, height |
| 7 | snout | bottomR, topR, height, offsetX, offsetY, bottomShearX, bottomShearY, topShearX, topShearY |
| 8 | cylinder | radius, height |
| 9 | sphere | radius |
| 10 | line | start, end |
| 11 | facet group | `Float32Array[][]`: polygons, each a list of contours, each contour an array of `[x, y, z, nx, ny, nz]` floats |

### Attributes and helpers

- `parseAtt(input)` returns `{ nodes, byPath, byName, count }`. A node is `{ rawName, cleanName, path, parentPath, parentName, indent, attrs: Record<string, string> }`; `byPath` maps lower-case paths to a node and `byName` maps names to node arrays.
- `isBinaryRvm(input)`, `isTextRvm(input)`, `isRvmBytes(input)`, `isAttBytes(input)` detect file kinds.
- `decodeTextAuto(input)` decodes UTF-8, UTF-16 LE/BE with BOM, and falls back to Windows-1251.
- `stableRvmGuid(path, occurrence?)` returns a deterministic 22-character IFC-style GlobalId for an RVM path.
- `extractRvmRevisionElements(rvmInput, attInput?)` returns `Array<{ id, tag, name }>` without tessellating geometry.
- `ModelSource`, `isModelSource(value)`, `workerSource(blob)` provide streaming input as described above.

## Supported features and known limitations

| Feature | Status |
| --- | --- |
| Binary and ASCII RVM | Supported (`HEAD`, `MODL`, `COLR`, `CNTB`, `PRIM`, `CNTE`, `END:` records). |
| `.att` encodings | UTF-8 (with or without BOM), UTF-16 LE/BE with BOM and Windows-1251 fallback. |
| Attribute pairing | Full path, path suffix, then name lookup; `Parent.*` keys are emitted in English. |
| Primitives | All 11 kinds: pyramid, box, rectangular/circular torus, elliptical/spherical dish, snout, cylinder, sphere, line and facet group. |
| Facet groups | Holes supported; triangulated with the vendored Mapbox Earcut (ISC, see `NOTICE`). |
| Degenerate primitives | Zero-area shapes produce `mode: 'lines'` or `'points'` batches with zero triangles. |
| Colour | RVM palette values are metadata strings in `psets`; no per-vertex colour is produced. |
| Tessellation | All curved shapes are approximations controlled by `circleSegments` (default 16); no B-rep or exact surfaces. |
| Textures and external references | Not read, not resolved, not written. PDMS/E3D database lookups are not supported. |
| Unsupported input | Anything that is not a valid RVM file is rejected with an error; it is not returned as an empty model. |
| Version coverage | Repository tests cover synthetic binary and ASCII fixtures, all 11 primitive kinds and the ATT encodings above. PDMS/E3D release coverage is not independently certified. |
| Write support | None; the package only reads files. |

## License

Apache-2.0 — see [`LICENSE`](LICENSE). Includes the ISC-licensed Earcut implementation in `earcut.mjs` (see [`NOTICE`](NOTICE)). Extracted from [EDWall-3D](https://github.com/Kivian-hub/EDWall-3D).
