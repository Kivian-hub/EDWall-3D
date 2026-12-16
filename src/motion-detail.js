import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';

// The library's WASM is embedded locally. A disabled simplifier must not
// prevent a user from opening a model.
const available = Promise.resolve(MeshoptSimplifier.ready).then(
  () => MeshoptSimplifier.supported, () => false);

function simplify(geometry) {
  const indices = geometry.index.array;
  if (indices.length < 288 || indices.length > 720000) return null;
  const attr = geometry.attributes.position;
  const stride = attr.isInterleavedBufferAttribute ? attr.data.stride : 3;
  if (attr.offset || !(attr.array instanceof Float32Array) || attr.count > 240000) return null;
  const target = Math.max(36, Math.floor(indices.length / 12) * 3);
  const [reduced, error] = MeshoptSimplifier.simplify(indices, attr.array, stride, target, 0.015, ['Permissive']);
  if (reduced.length < 12 || reduced.length >= indices.length * 0.8 || !Number.isFinite(error)) return null;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(new Vector3());
  return { indices:reduced, error:Math.max(error,0.0001) * Math.max(size.x,size.y,size.z) };
}

// Simplify each solid separately. Never join components across element IDs.
// The temporary mesh shares exact vertex buffers and owns just one index.
export async function buildMotionDetail(batches, budget, yieldForPaint) {
  if (budget <= 0 || !batches.length || !await available) return 0;
  const cache = new Map();
  let bytes = 0;
  for (const batch of batches) {
    const { mesh, slots } = batch;
    if (!mesh.isMesh || batch.motion || mesh.geometry.index.count < 288) continue;
    const instanced = mesh.isInstancedMesh;
    const exact = mesh.geometry;
    const source = exact.index.array;
    const pieces = [];
    let count = 0, error = 0;
    for (const { part, vertexOffset, mirrored } of slots) {
      const geo = part.geometry;
      if (!cache.has(geo)) {
        try { cache.set(geo, simplify(geo)); }
        catch { cache.set(geo, null); }
      }
      const reduced = cache.get(geo);
      if (reduced) error = Math.max(error, reduced.error * part.matrix.getMaxScaleOnAxis());
      if (instanced && pieces.length) continue;
      const indices = reduced?.indices ?? geo.index.array;
      count += indices.length;
      pieces.push({ indices, vertexOffset, mirrored });
    }
    await yieldForPaint();
    if (count >= source.length * 0.75 || bytes + count * source.BYTES_PER_ELEMENT > budget) continue;
    const indices = instanced ? pieces[0].indices : new source.constructor(count);
    if (!instanced) {
      let at = 0;
      for (const { indices:src, vertexOffset:base, mirrored } of pieces) {
        for (let i=0;i<src.length;i+=3) {
          indices[at++] = base + src[i];
          indices[at++] = base + src[i + (mirrored ? 2 : 1)];
          indices[at++] = base + src[i + (mirrored ? 1 : 2)];
        }
      }
    }
    const geometry = new BufferGeometry();
    if (exact.attributes.position) {
      geometry.setAttribute('position',exact.attributes.position);
      geometry.setAttribute('normal',exact.attributes.normal);
    }
    geometry.setIndex(new BufferAttribute(indices,1));
    geometry.boundingSphere = exact.boundingSphere;
    batch.motion = {geometry,exact,error};
    batch.bytes += indices.byteLength;
    bytes += indices.byteLength;
  }
  return bytes;
}

export function disposeMotion(batch) {
  if (!batch.motion) return;
  const { geometry } = batch.motion;
  batch.bytes -= geometry.index.array.byteLength;
  geometry.deleteAttribute('position');
  geometry.deleteAttribute('normal');
  geometry.dispose();
  batch.motion = null;
}

export function renderMotion(layers, tolerance, render) {
  const swapped = [];
  try {
    for (const layer of layers) {
      if (!layer.visible) continue;
      for (const batch of layer.batches) {
        const {mesh,motion} = batch;
        if (!motion || !mesh.visible || motion.error > tolerance || mesh.material.transparent) continue;
        const base = batch.slots[0].part.userData.baseMaterial;
        if (base && mesh.material !== base) continue;
        // A filtered merged batch has different indices. Returning to its
        // exact draw range prevents temporarily revealing hidden objects.
        if (!mesh.isInstancedMesh && motion.exact.drawRange.count !== motion.exact.index.count) continue;
        mesh.geometry = motion.geometry;
        swapped.push(batch);
      }
    }
    render();
  } finally {
    for (const {mesh,motion} of swapped) mesh.geometry = motion.exact;
  }
}
