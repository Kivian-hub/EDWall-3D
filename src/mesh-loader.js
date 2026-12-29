import { textT as t } from './text-i18n.js';
import { normalizeElementMetaMap } from '../core/ifc/parent-metadata.mjs';
import { BufferAttribute, BufferGeometry, Matrix4 } from 'three';
import { apiFetch } from './transport.js';

export function computeCoordinationAlignment(refMatrix, modelMatrix) {
  if (!Array.isArray(refMatrix) || refMatrix.length !== 16 || !Array.isArray(modelMatrix) || modelMatrix.length !== 16) {
    return null;
  }
  const isPureTranslation = (m) => (
    m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 0 &&
    m[4] === 0 && m[5] === 1 && m[6] === 0 && m[7] === 0 &&
    m[8] === 0 && m[9] === 0 && m[10] === 1 && m[11] === 0 &&
    m[15] === 1
  );
  if (isPureTranslation(refMatrix) && isPureTranslation(modelMatrix)) {
    const dx = refMatrix[12] - modelMatrix[12];
    const dy = refMatrix[13] - modelMatrix[13];
    const dz = refMatrix[14] - modelMatrix[14];
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9 && Math.abs(dz) < 1e-9) return null;
    return new Matrix4().makeTranslation(dx, dy, dz);
  }
  const invModel = new Matrix4().fromArray(modelMatrix);
  if (Math.abs(invModel.determinant()) < 1e-12) return null;
  invModel.invert();
  const align = new Matrix4().fromArray(refMatrix).multiply(invModel);
  const e = align.elements;
  const isIdentity = Math.abs(e[0] - 1) < 1e-9 && Math.abs(e[5] - 1) < 1e-9 &&
    Math.abs(e[10] - 1) < 1e-9 && Math.abs(e[15] - 1) < 1e-9 &&
    Math.abs(e[1]) < 1e-9 && Math.abs(e[2]) < 1e-9 && Math.abs(e[3]) < 1e-9 &&
    Math.abs(e[4]) < 1e-9 && Math.abs(e[6]) < 1e-9 && Math.abs(e[7]) < 1e-9 &&
    Math.abs(e[8]) < 1e-9 && Math.abs(e[9]) < 1e-9 && Math.abs(e[11]) < 1e-9 &&
    Math.abs(e[12]) < 1e-9 && Math.abs(e[13]) < 1e-9 && Math.abs(e[14]) < 1e-9;
  return isIdentity ? null : align;
}

function check(ok) {
  if (!ok) throw new Error(t('meshLoader.corruptBlock'));
}

function unpackVertices(verts, positions, normals, dst) {
  for (let src = 0; src < verts.length; src += 6, dst += 3) {
    for (let j = 0; j < 3; j++) {
      positions[dst+j] = verts[src+j];
      if (normals) normals[dst+j] = Math.round(127 * Math.max(-1, Math.min(1, verts[src+j+3])));
    }
  }
}

function makeGeometry(positions, normals, indices, mode) {
  const geo = new BufferGeometry();
  if (mode) geo.userData.mode = mode;
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  if (normals) geo.setAttribute('normal', new BufferAttribute(normals, 3, true));
  geo.setIndex(new BufferAttribute(indices, 1));
  return geo;
}

export async function pullNwdGeometry(worker, target, assertCurrent) {
  const geometries = [];
  let received = 0;
  let result = await worker.call('nwLoad', target);
  for (;;) {
    assertCurrent();
    for (const {gIdx, geometry:{verts, inds, mode}} of result.batch) {
      check(!geometries[gIdx] && verts.length % 6 === 0);
      const positions = new Float32Array(verts.length / 2);
      const normals = mode ? null : new Int8Array(positions.length);
      unpackVertices(verts, positions, normals, 0);
      geometries[gIdx] = makeGeometry(positions, normals, inds, mode);
      received++;
    }
    if (result.model) {
      const {elements, extraMeta, parts, coordinationMatrix, stats} = result.model;
      check(received === stats.geometries && geometries.length === received);
      for (const p of parts) {
        check(elements[p.elemIdx] && geometries[p.gIdx]);
        p.matrix = new Matrix4().fromArray(p.matrix);
      }
      let renderedTriangles = 0;
      for (const p of parts) { const g = geometries[p.gIdx]; if (g && !g.userData.mode) renderedTriangles += g.index.count / 3; }
      // ids/lod/sourceTriangles identify the exact worker plan so the viewer
      // can persist the decoded branch under its validated branch-cache key.
      return {geometries, elements, parts, meta:extraMeta, coordinationMatrix, stats, renderedTriangles,
        ids: Array.isArray(result.ids) ? result.ids : null, lod: result.lod, sourceTriangles: result.sourceTriangles,
        sourceCosts: Array.isArray(result.sourceCosts) ? result.sourceCosts : null};
    }
    result = await worker.call('nwNext');
  }
}

// A single parser drives both the legacy ArrayBuffer API and streaming
// sources. Each yield requests exactly that many bytes, including padding.
function* parseP3DM() {
  const header = yield 24;
  const [magic, version, count, elementCount, partCount, metaLength] =
    new Uint32Array(header.buffer, header.byteOffset, 6);
  check(magic === 0x4d443350 && version === 1);
  const geometries = [], parts = [];
  for (let i = 0; i < count; i++) {
    const g = yield 12;
    const view = new DataView(g.buffer, g.byteOffset, 12);
    const floats = view.getUint32(0, true), n = view.getUint32(4, true);
    const width = g[8], mode = [null,'lines','points','text'][g[9]];
    check(floats % 6 === 0 && (width === 2 || width === 4) && mode !== undefined);
    const positions = new Float32Array(floats / 2);
    const normals = mode ? null : new Int8Array(positions.length);
    for (let start = 0; start < floats; start += 49152) {
      const data = yield 4 * Math.min(49152, floats - start);
      unpackVertices(new Float32Array(data.buffer, data.byteOffset, data.length/4), positions, normals, start/2);
    }
    const indices = width === 2 ? new Uint16Array(n) : new Uint32Array(n);
    const bytes = new Uint8Array(indices.buffer);
    for (let start = 0; start < bytes.length; start += 196608) {
      const size = Math.min(196608, bytes.length - start);
      const data = yield size + (size % 4);
      bytes.set(data.subarray(0, size), start);
    }
    geometries.push(makeGeometry(positions, normals, indices, mode));
  }
  for (let start = 0; start < partCount; start += 2048) {
    const data = yield 72 * Math.min(2048, partCount - start);
    const ids = new Uint32Array(data.buffer, data.byteOffset, data.length/4);
    const floats = new Float32Array(data.buffer, data.byteOffset, ids.length);
    for (let j = 0; j < ids.length; j += 18) {
      const elemIdx = ids[j], gIdx = ids[j+1];
      check(elemIdx < elementCount && gIdx < count);
      parts.push({elemIdx, gIdx, matrix:new Matrix4().fromArray(floats, j+2)});
    }
  }
  const decoder = new TextDecoder();
  // The first JSON line may contain hundreds of thousands of element IDs.
  // Split only the new text so long records are joined once, never rescanned.
  let fragments = [], elements, last = false;
  const properties = Object.create(null);
  for (let pos = 0; pos < metaLength; pos += 131072) {
    const data = yield Math.min(131072, metaLength-pos);
    const lines = decoder.decode(data, {stream:pos+data.length < metaLength}).split('\n');
    const tail = lines.pop();
    for (const chunk of lines) {
      const line = fragments.length ? fragments.join('') + chunk : chunk;
      fragments = [];
      if (!elements) {
        check(line.endsWith(',"meta":{'));
        elements = JSON.parse(line+'}}').elements;
      } else {
        check(!last);
        last = !line.endsWith(',');
        Object.assign(properties, JSON.parse('{' + (last ? line : line.slice(0,-1)) + '}'));
      }
    }
    if (tail) fragments.push(tail);
  }
  const pending = fragments.join('');
  // Old caches have a single JSON line.
  if (elements) check(last && pending.startsWith('},'));
  const meta = elements ? { ...JSON.parse('{'+pending.slice(2)), elements, meta:properties } : JSON.parse(pending);
  check(meta.elements.length === elementCount);
  if (meta.partRgba !== undefined) {
    check(Array.isArray(meta.partRgba) && meta.partRgba.length === partCount);
    for (let i = 0; i < partCount; i++) {
      const rgba = meta.partRgba[i];
      check(Number.isInteger(rgba) && rgba >= 0 && rgba <= 0xffffffff);
      parts[i].rgba = rgba;
    }
  }
  const m = meta.coordinationMatrix;
  const coordinationMatrix = Array.isArray(m) && m.length === 16 && m.every(Number.isFinite) ? m : null;
  return { geometries, parts, elements:meta.elements, meta:normalizeElementMetaMap(meta.meta || {}), coordinationMatrix, stats:meta.stats };
}

export function decodeP3DM(buffer) {
  const parser = parseP3DM();
  let next = parser.next(), pos = 0;
  while (!next.done) {
    const n = next.value;
    check(n <= buffer.byteLength - pos);
    next = parser.next(new Uint8Array(buffer, pos, n));
    pos += n;
  }
  check(pos === buffer.byteLength);
  return next.value;
}

export async function decodeMeshStream(source, {assertCurrent, onProgress} = {}) {
  if (source instanceof ArrayBuffer) return decodeP3DM(source);
  const reader = (source instanceof Blob ? source.stream() : source).getReader();
  const parser = parseP3DM();
  let chunk = new Uint8Array(), pos = 0, total = 0, report = 0;
  const scratch = new Uint8Array(196608);
  try {
    let next = parser.next();
    while (!next.done) {
      const size = next.value;
      if (chunk.length - pos >= size && (chunk.byteOffset + pos) % 4 === 0) {
        next = parser.next(chunk.subarray(pos, pos+size));
        pos += size;
        continue;
      }
      let copied = 0;
      while (copied < size) {
        if (pos === chunk.length) {
          const {value, done} = await reader.read();
          assertCurrent?.();
          check(!done);
          chunk = value;
          pos = 0;
          total += value.length;
          if (performance.now() - report > 200) {
            report = performance.now();
            onProgress?.(t('meshLoader.reading', { mb: Math.ceil(total / 1048576) }));
          }
        }
        const n = Math.min(size - copied, chunk.length - pos);
        scratch.set(chunk.subarray(pos, pos+n), copied);
        pos += n;
        copied += n;
      }
      next = parser.next(scratch.subarray(0, size));
    }
    check(pos === chunk.length && (await reader.read()).done);
    assertCurrent?.();
    return next.value;
  } catch (error) {
    await reader.cancel().catch(()=>{});
    throw error;
  } finally { reader.releaseLock(); }
}

export async function loadPreprocessedMesh(meshUrl, opts = {}) {
  // Desktop already owns a versioned gzip cache. Wait for its worker
  // instead of launching the same parse concurrently in the browser.
  const start = performance.now();
  for (;;) {
    opts.assertCurrent?.();
    const pollStart = performance.now();
    const response = await apiFetch(meshUrl, {signal:opts.signal, headers:{Prefer:'wait=1'}});
    if (response.status !== 202) {
      if (!response.ok) throw new Error(t('meshLoader.unavailable', { status: response.status }));
      const revision = response.headers.get('X-EDWall-IFC-Revision');
      if (opts.format === 'ifc' && !/^[0-9a-f]{64}$/.test(revision || '')) {
        await response.body?.cancel();
        return {processing:true};
      }
      const mesh = await decodeMeshStream(response.body || await response.blob(), opts);
      if (opts.format === 'ifc') mesh.ifcRevision = revision;
      return mesh;
    }
    const info = await response.json().catch(()=>({}));
    if (info.status !== 'processing' || info.meshStatus === 'error' || !/^(ifc|rvm)$/.test(opts.format)) {
      return {processing:true};
    }
    const elapsed = Math.round((performance.now() - start) / 1000);
    opts.onProgress?.(t('meshLoader.preparing', { seconds: elapsed }));
    // Older servers and embedded viewers may ignore Prefer. Avoid a busy loop.
    if (performance.now() - pollStart < 120) {
      await new Promise(resolve => setTimeout(resolve, elapsed < 3 ? 160 : 500));
    }
  }
}
