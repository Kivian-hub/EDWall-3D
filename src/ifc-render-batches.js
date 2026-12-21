import { pageBounds, partition, populateVertices } from './spatial-pages.js';
import { disposeMotion } from './motion-detail.js';
import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, InstancedMesh,
  LineSegments, Mesh, Sphere
} from 'three';

const vertexLimit = 240000;
const indexLimit = 720000;

function mergeParts(parts, vertexCount, indexCount, group, spatial) {
  const lines = parts[0].isLineSegments;
  const IndexArray = vertexCount <= 65535 ? Uint16Array : Uint32Array;
  const index = new BufferAttribute(new IndexArray(indexCount), 1).setUsage(DynamicDrawUsage);
  const slots = [];
  let vertexOffset = 0;

  for (const part of parts) {
    const geometry = part.geometry;
    const positions = geometry.attributes.position;
    const sourceIndices = geometry.index.array;
    const mirrored = !lines && part.matrix.determinant() < 0;
    const slot = { part, vertexOffset, indexOffset: -1, sourceIndices, mirrored };
    slots.push(slot);
    vertexOffset += positions.count;
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(index);
  const mesh = lines ? new LineSegments(geometry, parts[0].material) : new Mesh(geometry, parts[0].material);
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
  const batch = { mesh, slots, index, vertexCount, bytes: vertexCount * (lines ? 12 : 15) + index.array.byteLength };
  if (spatial) {
    batch.bounds = pageBounds(slots);
    geometry.boundingBox = batch.bounds;
    geometry.boundingSphere = batch.bounds.getBoundingSphere(new Sphere());
  } else {
    populateVertices(batch);
    geometry.computeBoundingSphere();
  }
  updateBatch(batch, group);
  return batch;
}

function instanceParts(parts, group, spatial) {
  const mesh = new InstancedMesh(parts[0].geometry, parts[0].material, parts.length);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.matrixAutoUpdate = false;
  for (const [i, part] of parts.entries()) mesh.setMatrixAt(i, part.matrix);
  // The bound covers the entire batch even when part of it is hidden.
  mesh.computeBoundingSphere();
  group.add(mesh);
  const batch = { mesh, slots: parts.map((part) => ({ part, instanceIndex: -1 })), bytes: mesh.instanceMatrix.array.byteLength };
  if (spatial) batch.bounds = pageBounds(batch.slots);
  updateBatch(batch, group);
  return batch;
}

function updateBatch(batch, group) {
  const counts = new Map();
  let material;
  let max = 0;
  for (const { part } of batch.slots) {
    if (!part.visible) continue;
    const count = (counts.get(part.material) || 0) + 1;
    counts.set(part.material, count);
    if (count > max) {
      max = count;
      material = part.material;
    }
  }
  batch.mesh.visible = Boolean(material);
  if (material) {
    batch.mesh.material = material;
    batch.mesh.renderOrder = material.userData?.reportHighlight ? 1 : 0;
  }
  let instanceCount = 0, used = 0;
  batch.breakout = false;
  for (const slot of batch.slots) {
    const { part, vertexOffset, indexOffset, sourceIndices, mirrored } = slot;
    const batched = part.visible && part.material === material;
    if (part.visible && !batched) {
      batch.breakout = true;
      if (!part.parent) group.add(part);
    } else if (part.parent) {
      group.remove(part);
    }
    if (batch.mesh.isInstancedMesh) {
      const instanceIndex = batched ? instanceCount++ : -1;
      if (batched && slot.instanceIndex !== instanceIndex) {
        batch.mesh.setMatrixAt(instanceIndex, part.matrix);
        batch.mesh.instanceMatrix.needsUpdate = true;
      }
      slot.instanceIndex = instanceIndex;
      continue;
    }
    // Pack only visible indices, so hiding objects reduces GPU work too.
    if (!batched) {
      slot.indexOffset = -1;
      continue;
    }
    const offset = used;
    used += sourceIndices.length;
    if (indexOffset === offset) continue;
    slot.indexOffset = offset;
    const target = batch.index.array;
    if (mirrored) {
      for (let i = 0; i < sourceIndices.length; i += 3) {
        target[offset+i] = vertexOffset + sourceIndices[i];
        target[offset+i+1] = vertexOffset + sourceIndices[i+2];
        target[offset+i+2] = vertexOffset + sourceIndices[i+1];
      }
    } else {
      for (let i = 0; i < sourceIndices.length; i++) target[offset+i] = vertexOffset + sourceIndices[i];
    }
    batch.index.needsUpdate = true;
  }
  if (batch.mesh.isInstancedMesh) batch.mesh.count = instanceCount;
  else batch.mesh.geometry.setDrawRange(0, used);
}

export function updateIfcBatches(batches, group) {
  for (const batch of batches) updateBatch(batch, group);
}

export function disposeIfcBatch(batch) {
  batch.stream?.detach();
  disposeMotion(batch);
  const { mesh } = batch;
  mesh.removeFromParent();
  if (mesh.isInstancedMesh) mesh.dispose();
  else mesh.geometry.dispose();
}

export function pruneIfcBatches(batches, removedParts, group) {
  const remaining = [];
  for (const batch of batches) {
    const parts = batch.slots.map(({ part }) => part).filter((part) => !removedParts.has(part));
    if (parts.length === batch.slots.length) {
      remaining.push(batch);
      continue;
    }
    disposeIfcBatch(batch);
    if (parts.length === 1) {
      group.add(parts[0]);
    } else if (parts.length > 1) {
      if (batch.mesh.isInstancedMesh) {
        remaining.push(instanceParts(parts, group, !!batch.bounds));
      } else {
        const vertices = parts.reduce((sum, part) => sum + part.geometry.attributes.position.count, 0);
        const indices = parts.reduce((sum, part) => sum + part.geometry.index.count, 0);
        remaining.push(mergeParts(parts, vertices, indices, group, !!batch.bounds));
      }
    }
  }
  return remaining;
}

export async function buildIfcBatches(entries, group, budget, yieldForPaint, { spatial = false } = {}) {
  const batches = [];
  const batched = new Set();
  let bytes = 0;
  const byGeometry = new Map();
  for (const { parts } of entries) {
    for (const part of parts) {
      if (!part.isMesh) continue;
      const key = part.geometry.id + '/' + part.material.id;
      if (!byGeometry.has(key)) byGeometry.set(key, []);
      byGeometry.get(key).push(part);
    }
  }
  for (const copies of byGeometry.values()) {
    const vertCount = copies[0].geometry.attributes.position.count;
    const minCopies = vertCount >= 120 ? 2 : 3;
    if (copies.length < minCopies) continue;
    const parts = copies.filter((part) => part.matrix.determinant() >= 0);
    const size = parts.length * 64;
    if (parts.length < minCopies || bytes + size > budget) continue;
    const pages = spatial && parts.length > 512 ? partition(parts,512,()=>1) : [parts];
    for (const page of pages) batches.push(instanceParts(page, group, spatial));
    bytes += size;
    for (const part of parts) batched.add(part);
    await yieldForPaint();
  }
  const byMaterial = new Map();
  for (const entry of entries) {
    for (const part of entry.parts) {
      if ((!part.isMesh && !part.isLineSegments) || batched.has(part)) continue;
      const vertices = part.geometry.attributes.position.count;
      const indices = part.geometry.index.count;
      if (vertices > vertexLimit || indices > indexLimit) continue;
      if (!byMaterial.has(part.material)) byMaterial.set(part.material, []);
      byMaterial.get(part.material).push({ part, vertices, indices });
    }
  }
  async function flush(bucket) {
    const indexBytes = bucket.vertices <= 65535 ? 2 : 4;
    const size = bucket.vertices * bucket.stride + bucket.indices * indexBytes;
    if (bucket.parts.length >= 2 && bytes + size <= budget) {
      batches.push(mergeParts(bucket.parts, bucket.vertices, bucket.indices, group, spatial));
      bytes += size;
      for (const part of bucket.parts) batched.add(part);
      await yieldForPaint();
    }
    bucket.parts = [];
    bucket.vertices = bucket.indices = 0;
  }

  for (const list of byMaterial.values()) {
    if (bytes >= budget) break;
    const bucket = { parts: [], vertices: 0, indices: 0, stride: list[0].part.isLineSegments ? 12 : 15 };
    const estimate = list.reduce((sum,item)=>sum + item.vertices*bucket.stride + item.indices*4,0);
    // Preserve small-part priority if the layer cannot fit its full budget.
    const subdivide = spatial && estimate > 512*1024 && estimate <= budget-bytes;
    if (!subdivide) list.sort((a,b)=>a.vertices-b.vertices);
    const pages = subdivide ? partition(list,65535,item=>Math.max(item.vertices,item.indices/3)) : [list];
    for (const page of pages) {
      if (bytes >= budget) break;
      for (const { part, vertices, indices } of page) {
        if (bytes >= budget) break;
        const nextVerts = bucket.vertices + vertices;
        const nextInds = bucket.indices + indices;
        const nextBytes = nextVerts * bucket.stride + nextInds * (nextVerts <= 65535 ? 2 : 4);
        if (bucket.parts.length > 0 && (nextVerts > vertexLimit || nextInds > indexLimit || bytes + nextBytes > budget)) {
          await flush(bucket);
          if (bytes >= budget) break;
        }
        const singleBytes = vertices * bucket.stride + indices * (vertices <= 65535 ? 2 : 4);
        if (bytes + singleBytes > budget) break;
        bucket.parts.push(part);
        bucket.vertices += vertices;
        bucket.indices += indices;
      }
      await flush(bucket);
    }
  }
  return { batches, bytes, batched };
}
