# @cadlink/rvm-parser

Pure-JavaScript parser and primitive tessellator for **AVEVA PDMS / E3D `.rvm` (binary & ASCII) 3D models and `.att` attribute files** — runs in Node.js, browsers, and Web Workers without proprietary CAD converters.

## Installation

```sh
npm install @cadlink/rvm-parser
# `three` is only needed for the viewer example below
npm install three
```

## Quick Three.js Example (`.rvm` + `.att`)

```js
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseRvmToModelData } from '@cadlink/rvm-parser';

const model = parseRvmToModelData(readFileSync('plant.rvm'), {
  attInput: readFileSync('plant.att')
});

const group = new THREE.Group();
const meshes = model.geometries.map((g) => {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
  geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
  const [r, gCol, b, a] = g.color;
  return {
    geo,
    mat: new THREE.MeshStandardMaterial({
      color: new THREE.Color(r, gCol, b),
      transparent: a < 1,
      opacity: a
    })
  };
});

for (const part of model.parts) {
  const { geo, mat } = meshes[part.gIdx];
  const mesh = new THREE.Mesh(geo, mat);
  mesh.applyMatrix4(new THREE.Matrix4().fromArray(part.matrix));
  group.add(mesh);
}
```

## Supported Primitives & Features

- Binary and ASCII RVM container parsing + automatic UTF-8/UTF-16/CP1251 `.att` attribute pairing.
- Tessellation of AVEVA PDMS/E3D primitives (box, cylinder, cone, snout, dish, sphere, pyramid, tori, polyhedra, extrusions, solids of revolution).
- Streaming sliding-window input via `ModelSource` / `workerSource(blob)`.

## License

MIT — see [`LICENSE`](LICENSE). Extracted from [CadLink](../../README.md).
