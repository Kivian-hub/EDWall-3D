import { Box3, BufferAttribute, Frustum, Matrix3, Matrix4, Vector3 } from 'three';

// Split on the longest axis of the transformed centres. Balance by geometry
// cost so a large solid cannot force thousands of small ones into a huge leaf.
export function partition(items, capacity, cost) {
  const records = items.map(item => {
    const part = item.part ?? item;
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    const center = part.geometry.boundingBox.getCenter(new Vector3()).applyMatrix4(part.matrix);
    return { item, center, weight:cost(item) };
  });
  const leaves = [];
  function split(nodes) {
    const box = new Box3();
    let total = 0;
    for (const node of nodes) {
      box.expandByPoint(node.center);
      total += node.weight;
    }
    if (total <= capacity || nodes.length < 2) {
      leaves.push(nodes.map(node => node.item));
      return;
    }
    const size = box.getSize(new Vector3());
    const axis = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z';
    nodes.sort((a,b) => a.center[axis] - b.center[axis]);
    let cut = 0, sum = 0;
    while (cut < nodes.length-1 && sum < total/2) sum += nodes[cut++].weight;
    split(nodes.slice(0,cut));
    split(nodes.slice(cut));
  }
  split(records);
  return leaves;
}

// Bounds include every slot even while filtered. Model groups are identity
// transforms: coordination and alignment are already in each part's matrix.
export function pageBounds(slots) {
  const bounds = new Box3(), box = new Box3();
  for (const {part} of slots) {
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    bounds.union(box.copy(part.geometry.boundingBox).applyMatrix4(part.matrix));
  }
  // Render buffers (including instance transforms) use float32.
  const magnitude = Math.max(1,bounds.min.length(),bounds.max.length());
  return bounds.expandByScalar(magnitude * 1e-6);
}

// Build the display copy before handing original vertices to local storage.
// Visibility edits update indices even while the vertex buffers are cold.
export function populateVertices(batch) {
  const {mesh, slots, vertexCount, motion} = batch;
  const data = new Float32Array(vertexCount * 3);
  const lighting = mesh.isLineSegments ? null : new BufferAttribute(new Int8Array(vertexCount * 3),3,true);
  const position = new Vector3(), normal = new Vector3(), normalMatrix = new Matrix3();
  for (const {part, vertexOffset} of slots) {
    const {position:positions,normal:normals} = part.geometry.attributes;
    if (lighting) normalMatrix.getNormalMatrix(part.matrix);
    for (let i=0; i<positions.count; i++) {
      position.fromBufferAttribute(positions,i).applyMatrix4(part.matrix);
      position.toArray(data,(vertexOffset+i)*3);
      if (lighting) {
        normal.fromBufferAttribute(normals,i).applyNormalMatrix(normalMatrix);
        lighting.setXYZ(vertexOffset+i,normal.x,normal.y,normal.z);
      }
    }
  }
  const vertices = new BufferAttribute(data,3);
  for (const geometry of motion ? [mesh.geometry,motion.geometry] : [mesh.geometry]) {
    geometry.setAttribute('position',vertices);
    if (lighting) geometry.setAttribute('normal',lighting);
  }
}

function vertexBytes(batch) {
  return batch.mesh.isInstancedMesh ? 0 : batch.vertexCount * (batch.mesh.isLineSegments ? 12 : 15);
}

function releaseBuffers(batch) {
  const {mesh,motion} = batch;
  if (mesh.isInstancedMesh) {
    // Another page or a selected part may still use the base geometry.
    mesh.dispose();
    batch.lastFrame = 0;
  } else {
    mesh.geometry.dispose();
    motion?.geometry.dispose();
  }
  batch.resident = false;
}

function releaseVertices(batch) {
  const {mesh,motion} = batch;
  for (const geometry of motion ? [mesh.geometry,motion.geometry] : [mesh.geometry]) {
    geometry.deleteAttribute('position');
    geometry.deleteAttribute('normal');
  }
  batch.lastFrame = 0;
}

// Three uploads the visible pages on demand. Evict off-screen GPU buffers
// first. A second LRU retains recent transformed vertices for fast zoom-out.
// Neither limit restricts the geometry within the frustum.
export function createSpatialRenderer(cacheBytes, vertexCacheBytes = cacheBytes) {
  const frustum = new Frustum(), projection = new Matrix4();
  let frame = 0;
  return function drawPages(layers, camera, moving, render, reads = []) {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const hidden = [], cold = [];
    let bytes = 0, vertices = 0;
    frame++;
    try {
      for (const layer of layers) {
        for (const batch of layer.batches) {
          const {mesh,bounds} = batch;
          if (!bounds) continue;
          const inView = layer.visible && mesh.visible && frustum.intersectsBox(bounds);
          const page = batch.stream;
          if (page) {
            page.release();
            if (batch.breakout && page.cold) {
              if (inView) reads.push(() => page.restoreSource());
              // Selected or recoloured parts can be direct group children.
              for (const {part} of batch.slots) {
                if (!part.parent || !part.visible || part.geometry.attributes.position.array) continue;
                part.visible = false;
                hidden.push(part);
              }
            }
            if (inView && !mesh.geometry.attributes.position) {
              reads.push(async () => {
                await page.restoreDisplay();
                batch.lastFrame = frame;
              });
              mesh.visible = false;
              hidden.push(mesh);
              continue;
            }
          }
          if (inView) {
            if (!mesh.geometry.attributes.position) populateVertices(batch);
            batch.lastFrame = frame;
            batch.resident = true;
          } else {
            if (layer.visible && mesh.visible) {
              mesh.visible = false;
              hidden.push(mesh);
            }
            if ((batch.lastFrame || (page && mesh.geometry.attributes.position)) && (!moving || frame-batch.lastFrame>30)) {
              cold.push(batch);
              if (batch.resident) bytes += batch.bytes;
              vertices += vertexBytes(batch);
            }
          }
        }
      }
      if (bytes > cacheBytes || vertices > vertexCacheBytes) {
        cold.sort((a,b)=>a.lastFrame-b.lastFrame);
        for (const batch of cold) {
          const size = vertexBytes(batch);
          const discard = size > 0 && vertices > vertexCacheBytes;
          if (batch.resident && (discard || bytes > cacheBytes)) {
            releaseBuffers(batch);
            bytes -= batch.bytes;
          }
          if (discard) {
            releaseVertices(batch);
            vertices -= size;
          }
          if (bytes <= cacheBytes && vertices <= vertexCacheBytes) break;
        }
      }
      return render(reads);
    } finally {
      for (const mesh of hidden) mesh.visible = true;
    }
  };
}
