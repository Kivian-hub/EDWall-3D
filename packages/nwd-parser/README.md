# @cadlink/nwd-parser

Pure-JavaScript, zero-dependency parser for **Autodesk Navisworks `.nwd` and `.nwc` DbCache binary files** (Navisworks 2016–2026) — runs in Node.js, browsers, and Web Workers without Navisworks installed or any native addons.

## Installation

```sh
npm install @cadlink/nwd-parser
```

## Quick Three.js Example (Node.js or Browser)

```js
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseNwd } from '@cadlink/nwd-parser';

const model = parseNwd(readFileSync('plant.nwd'));
const group = new THREE.Group();

const meshes = model.geometries.map((g) => {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
  geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
  const [r, gCol, b, a] = g.color;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(r, gCol, b),
    transparent: a < 1,
    opacity: a
  });
  return { geo, mat };
});

for (const part of model.parts) {
  const { geo, mat } = meshes[part.gIdx];
  const mesh = new THREE.Mesh(geo, mat);
  mesh.applyMatrix4(new THREE.Matrix4().fromArray(part.matrix));
  group.add(mesh);
}
```

## Streaming / Web Worker Usage

Use `ModelSource` (or `workerSource(file)` in Web Workers with `FileReaderSync`) to read multi-hundred-MB NWD/NWC files in sliding windows without holding multiple copies in RAM.

## Supported Format Matrix

| Navisworks Version | `.nwd` (DbCache) | `.nwc` (Cache) | `.nwf` |
| --- | --- | --- | --- |
| 2016 – 2026 | Geometry, hierarchy, GUIDs, properties, materials, units | Geometry, hierarchy, materials, properties | Convert linked refs to NWD/IFC |

## Attribution & License

- **MIT License** — see [`LICENSE`](LICENSE).
- NWD/NWC DbCache binary format research informed by [NwcIO](https://github.com/IOExtend/NwcIO) (MIT, `NOTICE`). Extracted from [CadLink](../../README.md).
