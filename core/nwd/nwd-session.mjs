import { altCode, assemblyFor, sameAssembly } from './nwd-assembly.mjs';
/**
 * Память-эффективная сессия над огромными NWD/NWC: компактные индексы вместо
 * полной материализации модели. Геометрия читается только для выбранных
 * элементов (бюджет), остальные включаются вручную из дерева структуры.
 */

import {
  ModelSource,
  footerDirectory, inflateZlib, parseDbCacheDirectory, parseGeometryRecord, readGuidStore, readHierarchy, readNwdPropertyChunk, readNwdDirectory,
  LcObjectReader, skipDoubles, readMaterialJson, quaternionMatrix,
  rowMajorDeterminant, zupMatrixToYup, syntheticIfcGuid, guidToIfcGlobalId, SharedNodeTable, appendNwdText, buildNwdRenderGeometry,
  readNwdMaterial, readNwdAppearance, readNwdAffinePose, affinePoseToRowMajor
} from '@edwall-3d/nwd-parser';

import { exactTagKey } from '../catalog/tag-identity.mjs';
import { mergeNwdTagMatches, nwdIdentityProperty, nwdPropertyCodeKey, nwdTagMatcher } from './nwd-tag-matcher.mjs';
import { fitsReportCube } from '../dataset/report-cube.mjs';

const DROP = { dropped: true };
// ---------------------------------------------------------------------------
// Growable helpers
// ---------------------------------------------------------------------------

class Vec {
  constructor(Type, cap = 1024) {
    this.Type = Type;
    this.a = new Type(cap);
    this.n = 0;
  }
  push(v) {
    if (this.n === this.a.length) {
      const next = new this.Type(this.a.length * 2);
      next.set(this.a);
      this.a = next;
    }
    this.a[this.n++] = v;
  }
  view() {
    return this.a.subarray(0, this.n);
  }
}

class Blob {
  constructor(cap = 65536) {
    this.a = new Uint8Array(cap);
    this.n = 0;
    this.enc = new TextEncoder();
  }
  append(bytes) {
    if (this.n + bytes.length > this.a.length) {
      let cap = this.a.length;
      while (cap < this.n + bytes.length) cap *= 2;
      const next = new Uint8Array(cap);
      next.set(this.a.subarray(0, this.n));
      this.a = next;
    }
    this.a.set(bytes, this.n);
    const off = this.n;
    this.n += bytes.length;
    return off;
  }
  appendStr(s) {
    return this.append(this.enc.encode(s));
  }
  view() {
    return this.a.subarray(0, this.n);
  }
}

const dec = new TextDecoder('utf-8');

// ---------------------------------------------------------------------------
// ??????? ???? ??????????: ?????????? ??????? ??? ????????? ????????????? ??????.
// ---------------------------------------------------------------------------

const LC = [0x23, 0x4c, 0x63, 0x55, 0x53, 0x74, 0x72, 0x65, 0x61, 0x6d];

export function scanNwdStreams(bytes, options = {}) {
  // Uncompressed ReCap payloads are opaque. They participate in the
  // revision hash, but probing every byte for zlib streams is unnecessary.
  const opaque = footerDirectory(bytes)?.entries
    .filter(e => !e.flags && e.length && /\.rcs$/i.test(e.name))
    .sort((a,b) => b.offset - a.offset) || [];
  const metas = [];
  let sectionIndex = -1;
  let pos = 0;
  let sawHeader = false;
  while (pos < bytes.length) {
    if (opaque.length && pos === opaque.at(-1).offset) {
      pos += opaque.pop().length;
      continue;
    }
    if (bytes.at(pos) === 0x23) {
      let match = true;
      for (let i = 1; i < LC.length; i++) {
        if (bytes.at(pos + i) !== LC[i]) { match = false; break; }
      }
      if (match) {
        let end = pos;
        while (end < bytes.length && bytes.at(end) !== 0x0a) end++;
        if (end >= bytes.length) break;
        sectionIndex++;
        sawHeader = true;
        pos = end + 1;
        continue;
      }
    }
    if (bytes.at(pos) === 0x78 && pos + 2 <= bytes.length && (((bytes.at(pos) << 8) | bytes.at(pos + 1)) % 31 === 0)) {
      try {
        const { consumed, data } = inflateZlib(bytes, pos, options);
        const hasUnitHeader = data.length >= 12 && data[0] === 7
          && new DataView(data.buffer, data.byteOffset, 8).getBigInt64(0, true) === 7n;
        metas.push({ offset: pos, compressedLength: consumed, length: data.length, sectionIndex, hasUnitHeader });
        pos += consumed;
        continue;
      } catch {}
    }
    pos++;
  }
  if (!sawHeader) throw new Error('Не найден заголовок контейнера #LcUStream (формат Navisworks).');
  return metas;
}

function inflateAt(bytes, meta, options) {
  return inflateZlib(bytes, meta.offset, options).data;
}

function locateSessionSegments(bytes, metas, options) {
  const section1 = metas.filter((m) => m.sectionIndex === 1);
  if (section1.length !== 1) return null;
  const directory = parseDbCacheDirectory(inflateAt(bytes, section1[0], options));
  if (!directory) return null;
  const found = {};
  for (const e of directory.entries) {
    const seg = e.name.slice(e.name.lastIndexOf('\\') + 1);
    if (['LcOpNwdLogicalHierarchy', 'LcOpNwdFragments', 'LcOpNwdGeometry', 'LcOpGuidStore', 'LcOpSharedNodes', 'LcOaPartitionProps'].includes(seg)) {
      found[seg] = e;
    }
  }
  if (!found.LcOpNwdGeometry || !found.LcOpNwdFragments) return null;
  const geo = found.LcOpNwdGeometry;
  if (geo.flags !== 1 || geo.a !== 4) return null;
  const first = metas.findIndex((m) => m.offset === geo.offset + 4);
  if (first < 0) return null;
  const end = geo.offset + geo.length;
  let last = first;
  while (metas[last].offset + metas[last].compressedLength < end) {
    if (last + 1 === metas.length || metas[last + 1].offset !== metas[last].offset + metas[last].compressedLength) return null;
    last++;
  }
  const chunks = metas.slice(first, last);
  const toc = metas[last];
  const single = (e) => {
    if (!e) return null;
    const m = metas.find((x) => x.offset === e.offset);
    return m && m.compressedLength === e.length ? m : null;
  };
  return {
    directory,
    hierarchy: single(found.LcOpNwdLogicalHierarchy),
    fragments: single(found.LcOpNwdFragments),
    guidStore: single(found.LcOpGuidStore),
    sharedNodes: single(found.LcOpSharedNodes),
    properties: found.LcOaPartitionProps,
    chunks,
    toc
  };
}

// ---------------------------------------------------------------------------
// ?????????? ???????? ?????? ???????????? readHierarchy ? emit-?????.
// ---------------------------------------------------------------------------

export function readHierarchyCompact(data, guids) {
  const nameBlob = new Blob();
  const classBlob = new Blob();
  const guidBlob = new Blob();
  const classIntern = new Map();
  const internClass = (s) => {
    const key = s || '';
    if (classIntern.has(key)) return classIntern.get(key);
    const off = classBlob.appendStr(key);
    classBlob.append(new Uint8Array([0]));
    classIntern.set(key, off);
    return off;
  };

  const oNameOff = new Vec(Uint32Array);
  const oNameLen = new Vec(Uint32Array);
  const oClassOff = new Vec(Uint32Array);
  const oParent = new Vec(Int32Array);
  const oDepth = new Vec(Uint32Array);
  const oGuidOff = new Vec(Int32Array);
  const oTag = new Vec(Uint8Array);
  const oX = new Vec(Int32Array);
  const elementOcc = new Vec(Int32Array);
  const propertyNodes = new Vec(Uint32Array);
  const propertyOffsets = new Vec(Uint32Array);
  const propertyRefs = new Vec(Int32Array);

  const result = readHierarchy(data, {
    guids,
    captureProperties: true,
    emit: (occ) => {
      const id = oParent.n;
      const off = nameBlob.appendStr(occ.name || '');
      oNameOff.push(off);
      oNameLen.push(nameBlob.n - off);
      oClassOff.push(internClass(occ.class));
      oParent.push(occ.parent);
      oDepth.push(occ.depth);
      oTag.push(occ.tag);
      oX.push(occ.x);
      if (occ.propertyRefs !== undefined) {
        propertyNodes.push(id);
        propertyOffsets.push(propertyRefs.n);
        if (typeof occ.propertyRefs === 'number') propertyRefs.push(occ.propertyRefs);
        else for (const ref of occ.propertyRefs) propertyRefs.push(ref);
      }
      if (occ.firstX) {
        oGuidOff.push(guidBlob.appendStr(occ.guid || syntheticIfcGuid(occ.name || '', id)));
        elementOcc.push(id);
      } else {
        oGuidOff.push(-1);
      }
    }
  });
  propertyOffsets.push(propertyRefs.n);

  const op = oParent.view();
  const childStart = new Int32Array(op.length + 1);
  for (let i = 1; i < op.length; i++) childStart[op[i] + 1]++;
  for (let i = 1; i < childStart.length; i++) childStart[i] += childStart[i - 1];
  const children = new Int32Array(op.length - 1);
  const cursor = childStart.slice(0, -1);
  for (let i = 1; i < op.length; i++) children[cursor[op[i]]++] = i;

  return {
    count: result.count,
    occ: {
      parent: op, depth: oDepth.view(), tag: oTag.view(),
      childStart, children, guidOff: oGuidOff.view(),
      nameOff: oNameOff.view(), nameLen: oNameLen.view(), classOff: oClassOff.view(),
      x: oX.view()
    },
    elementOcc: elementOcc.view(),
    nameBlob: nameBlob.view(),
    classBlob: classBlob.view(),
    guidBlob: guidBlob.view(),
    properties: {
      nodes: propertyNodes.view(), offsets: propertyOffsets.view(), refs: propertyRefs.view(),
      counts: result.propertyCounts, externalSlots: result.externalSlots, inline: result.inlineTabs
    }
  };
}

function propertyBlocks(input, entry, counts, externalSlots) {
  if (!entry || entry.flags !== 1 || entry.a !== 4 || !entry.b || entry.b >= entry.length - 4) {
    throw new Error('В NWD не найдена таблица блоков свойств.');
  }
  const end = entry.offset + entry.length - entry.b;
  const { data, consumed } = inflateZlib(input, end);
  if (consumed !== entry.b || data.length !== Math.ceil((4 + 4 * counts.length) / 8) * 8) {
    throw new Error('Размер таблицы блоков свойств NWD не совпадает с каталогом.');
  }
  const table = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (table.getUint32(0, true) !== counts.length) throw new Error('Число блоков свойств NWD не совпадает с деревом.');
  let offset = entry.offset + 4;
  let first = 0;
  const blocks = counts.map((count, index) => {
    const length = table.getUint32(4 + 4 * index, true);
    const block = { offset, length, first, count };
    offset += length;
    first += count;
    return block;
  });
  if (offset !== end || first !== externalSlots) throw new Error('Привязки свойств NWD не совпадают с деревом.');
  return blocks;
}

function nwdPropertyReader(input, entry, index) {
  let blocks;
  let cached;
  function lowerBound(id) {
    let first = 0;
    let end = index.nodes.length;
    while (first < end) {
      const mid = (first + end) >>> 1;
      if (index.nodes[mid] < id) first = mid + 1;
      else end = mid;
    }
    return first;
  }
  function directRefs(id) {
    const at = lowerBound(id);
    if (index.nodes[at] === id) return index.refs.subarray(index.offsets[at], index.offsets[at + 1]);
    return [];
  }
  function blockData(block) {
    if (cached?.block !== block) {
      const { data, consumed } = inflateZlib(input, block.offset);
      if (consumed !== block.length) throw new Error('Размер блока свойств NWD не совпадает с таблицей.');
      cached = { block, data };
    }
    return cached.data;
  }
  function read(ids) {
    const refsByNode = new Map(Array.from(ids, id => [id, directRefs(id)]));
    const requested = new Map();
    for (const refs of refsByNode.values()) {
      for (const ref of refs) {
        if (ref >= 0) continue;
        blocks ??= propertyBlocks(input, entry, index.counts, index.externalSlots);
        const ordinal = -ref - 1;
        const block = blocks.find(({ first, count }) => ordinal >= first && ordinal < first + count);
        if (!block) throw new Error('Свойство NWD ссылается на отсутствующий блок.');
        if (!requested.has(block)) requested.set(block, []);
        requested.get(block).push(ordinal - block.first);
      }
    }
    const external = new Map();
    for (const [block, indexes] of requested) {
      for (const [at, group] of readNwdPropertyChunk(blockData(block), block.count, indexes)) {
        external.set(-(block.first + at + 1), group);
      }
    }
    return new Map(Array.from(refsByNode, ([id, refs]) => [
      id, Array.from(refs, (ref) => ref > 0 ? index.inline[ref - 1] : external.get(ref)).filter(Boolean)
    ]));
  }

  function scan(ranges, visit) {
    let owners;
    const aliases = new Map();
    for (const { start, end } of ranges) {
      for (let at = lowerBound(start); at < index.nodes.length && index.nodes[at] <= end; at++) {
        const owner = index.nodes[at];
        for (let i = index.offsets[at]; i < index.offsets[at + 1]; i++) {
          const ref = index.refs[i];
          if (ref > 0) {
            const group = index.inline[ref - 1];
            if (group) visit(owner, group);
          } else if (ref < 0) {
            owners ??= new Uint32Array(index.externalSlots);
            const ordinal = -ref - 1;
            // A shared hierarchy node can attach the same property root to multiple occurrences.
            if (owners[ordinal]) {
              if (!aliases.has(ordinal)) aliases.set(ordinal, []);
              aliases.get(ordinal).push(owner);
            } else owners[ordinal] = owner;
          }
        }
      }
    }
    if (!owners) return;
    blocks ??= propertyBlocks(input, entry, index.counts, index.externalSlots);
    for (const block of blocks) {
      const requested = [];
      for (let at = 0; at < block.count; at++) if (owners[block.first + at]) requested.push(at);
      if (!requested.length) continue;
      for (const [at, group] of readNwdPropertyChunk(blockData(block), block.count, requested)) {
        const ordinal = block.first + at;
        visit(owners[ordinal], group);
        for (const owner of aliases.get(ordinal) ?? []) visit(owner, group);
      }
    }
  }
  return { read, scan };
}

// For project search only the directory, logical hierarchy, GUID and property
// sections are relevant. Geometry records, transforms and fragments stay compressed.
export function visitSearchableNwdMetadata(input,{node,property,progress,maxHierarchyBytes}) {
  if (maxHierarchyBytes !== undefined && (!Number.isSafeInteger(maxHierarchyBytes) || maxHierarchyBytes < 1)) {
    throw new RangeError('maxHierarchyBytes must be a positive integer');
  }
  const directory=readNwdDirectory(input);
  if (!directory) throw new Error('Не найден каталог DbCache NWD.');
  const entries=new Map(directory.entries.map(e=>[e.name.split('\\').at(-1),e]));
  const section=key=>{
    const entry=entries.get(key);
    if (!entry) return null;
    // Only explicit, trusted local import jobs may override the hierarchy budget.
    const opts = key === 'LcOpNwdLogicalHierarchy' && maxHierarchyBytes !== undefined
      ? {maxOutputBytes: Math.min(maxHierarchyBytes, 1536 * 1024 * 1024)} : {};
    const {data,consumed}=inflateZlib(input,entry.offset,opts);
    if (consumed!==entry.length) throw new Error('Некорректный размер секции '+key);
    return data;
  };
  const guidBytes=section('LcOpGuidStore');
  const guids=guidBytes ? readGuidStore(guidBytes) : [];
  const encodedGuids=guids.map(guidToIfcGlobalId);
  const hierarchy=section('LcOpNwdLogicalHierarchy');
  if (!hierarchy) throw new Error('В модели отсутствует логическая иерархия NWD.');
  const nodes=new Vec(Uint32Array), offsets=new Vec(Uint32Array), refs=new Vec(Int32Array);
  let id=0;
  progress(20);
  const result=readHierarchy(hierarchy,{guids,captureProperties:true,emit(occ){
    node(id,occ.parent,occ.name || '',encodedGuids[occ.x-1] || '');
    if (occ.propertyRefs!==undefined) {
      nodes.push(id); offsets.push(refs.n);
      if (typeof occ.propertyRefs==='number') refs.push(occ.propertyRefs);
      else for (const ref of occ.propertyRefs) refs.push(ref);
    }
    id++;
  }});
  offsets.push(refs.n);
  progress(58);
  nwdPropertyReader(input,entries.get('LcOaPartitionProps'),{
    nodes:nodes.view(),offsets:offsets.view(),refs:refs.view(),counts:result.propertyCounts,
    externalSlots:result.externalSlots,inline:result.inlineTabs
  }).scan([{start:1,end:id-1}],property);
}

// ---------------------------------------------------------------------------
// ?????????? ?????????: ???? ? row-major 3x4 (Z-up), ???? ??????????????.
// ---------------------------------------------------------------------------

function readFragmentsCompact(data, sharedNodes) {
  const b = data;
  const reader = new LcObjectReader(b, 'LcOpNwdFragments');
  const seq = new Vec(Int32Array);
  const record = new Vec(Int32Array);
  const rgba = new Vec(Uint32Array);
  const pose = new Vec(Float32Array, 1024 * 12);
  const mirror = new Vec(Uint8Array);

  const finite = () => {
    const v = reader.f64();
    if (!Number.isFinite(v)) throw reader.fail('pose value is not finite');
    return v;
  };
  const translation = () => [finite(), finite(), finite()];
  const emitPose = (m) => {
    for (let i = 0; i < 12; i++) pose.push(m[i]);
    mirror.push(rowMajorDeterminant(m) < 0 ? 1 : 0);
  };
  const trs = (t, q, s) => {
    const r = quaternionMatrix(q);
    return [r[0] * s, r[1] * s, r[2] * s, t[0], r[3] * s, r[4] * s, r[5] * s, t[1], r[6] * s, r[7] * s, r[8] * s, t[2]];
  };

  const readBody = (classId) => {
    switch (classId) {
      case 13: {
        reader.f64();
        reader.i32(); reader.i32(); reader.i32();
        const s = reader.i32();
        let p = reader.pointer([14, 15, 16, 17], readBody);
        rgba.push(reader.pointer([55], readBody, { allowNull: false }));
        const geometry = reader.pointer([93], readBody, { allowNull: false });
        if (!p) p = { m: trs(geometry.centre, [0, 0, 0, 1], 1) };
        seq.push(s);
        record.push(geometry.record);
        emitPose(p.m);
        return DROP;
      }
      case 14: return { m: trs(translation(), [0, 0, 0, 1], 1) };
      case 15: {
        const t = translation();
        const q = [finite(), finite(), finite(), finite()];
        return { m: trs(t, q, 1) };
      }
      case 16: {
        const t = translation();
        const q = [finite(), finite(), finite(), finite()];
        const s = finite();
        if (s === 0) throw reader.fail('pose scale is 0');
        return { m: trs(t, q, s) };
      }
      case 17: {
        const { basis, translation: origin } = readNwdAffinePose(reader, translation);
        return { m: affinePoseToRowMajor(basis, origin) };
      }
      case 55: return readNwdAppearance(reader, readBody, sharedNodes);
      case 54: return readNwdMaterial(reader);
      case 93: {
        const box = () => {
          const v = reader.f32();
          if (!Number.isFinite(v)) throw reader.fail('geometry box value is not finite');
          return v;
        };
        box(); box(); box(); box(); box(); box();
        const centre = [finite(), finite(), finite()];
        reader.f32(); reader.i32();
        const rec = reader.i32();
        return { centre, record: rec };
      }
      case 185: return readMaterialJson(reader);
      default: throw reader.fail(`class ${classId} has no body reader`);
    }
  };

  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const paddedCount = b.length >= 16 && dv.getInt32(4, true) === 0 && dv.getInt32(8, true) === 100 && dv.getInt32(12, true) === 13;
  const count = reader.count(52);
  if (paddedCount) reader.i32();
  for (let i = 0; i < count; i++) reader.pointer([13], readBody, { allowNull: false, allowBackReference: false });
  reader.end();
  return { seq: seq.view(), record: record.view(), rgba: rgba.view(), pose: pose.view(), mirror: mirror.view() };
}

// ---------------------------------------------------------------------------
// ??????
// ---------------------------------------------------------------------------

function geometryRecordReader(input, chunks, chunkStart, options) {
  let current = -1;
  let block;
  return (offset, length) => {
    const end = offset + length;
    if (current < 0 || offset < chunkStart[current] || offset >= chunkStart[current + 1]) {
      let lo = 0;
      let hi = chunks.length;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >>> 1;
        if (chunkStart[mid] <= offset) lo = mid;
        else hi = mid;
      }
      current = lo;
      block = inflateAt(input, chunks[current], options);
    }
    const local = offset - chunkStart[current];
    if (end <= chunkStart[current + 1]) return block.subarray(local, local + length);
    const result = new Uint8Array(length);
    result.set(block.subarray(local));
    let written = block.length - local;
    while (written < length) {
      block = inflateAt(input, chunks[++current], options);
      const take = Math.min(block.length, length - written);
      result.set(block.subarray(0, take), written);
      written += take;
    }
    return result;
  };
}

function readSessionContainer(input, onProgress, options) {
  onProgress('Скан контейнера…', 5);
  const metas = scanNwdStreams(input, options);
  const seg = locateSessionSegments(input, metas, options);
  if (!seg) throw new Error('Файл Navisworks не содержит модели в строгом формате DbCache.');

  onProgress('Единицы измерения…', 10);
  let unitScale = 1;
  for (const m of metas) {
    if (!m.hasUnitHeader) continue;
    const data = inflateAt(input, m, options);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 8;
    const rdStr = () => {
      if (pos + 4 > data.length) return null;
      const len = dv.getInt32(pos, true);
      if (len === -1) { pos += 4; return null; }
      if (len <= 0 || len > 8192 || pos + 4 + len > data.length) return null;
      const s = dec.decode(data.subarray(pos + 4, pos + 4 + len));
      pos += 4 + ((len + 3) & ~3);
      return s;
    };
    if (dv.getInt32(pos, true) === -1) pos += 4;
    else if (rdStr() === null && dv.getInt32(pos - 4, true) !== -1) continue;
    if (pos + 4 <= data.length && dv.getInt32(pos, true) === -1) {
      pos += 4;
      if (pos % 8 === 4) pos += 4;
      pos += 16;
      const plugin = (rdStr() || '').replace(/\0+$/, '');
      if (/lcldrevit|nwexportrevit/i.test(plugin)) unitScale = 0.3048;
    }
    break;
  }

  return { seg, unitScale };
}

function parseGeometryAuto(record, options) {
  try {
    return parseGeometryRecord(record, 16, options);
  } catch {
    return parseGeometryRecord(record, 8, options);
  }
}

function readGeometryIndex(input, seg, inflateOptions) {
  const tocData = inflateAt(input, seg.toc, inflateOptions);
  const tdv = new DataView(tocData.buffer, tocData.byteOffset, tocData.byteLength);
  const recordCount = tdv.getInt32(0, true);
  const chunkCount = tdv.getInt32(4, true);
  const recLen = new Int32Array(recordCount);
  for (let k = 0; k < recordCount; k++) {
    recLen[k] = tdv.getInt32(8 + 4 * chunkCount + 4 * k, true);
  }
  // ?????? ???? ??????: ?????? ????? ?????????? ??????? ?????? ?????? ?????
  // ????? ?????, ??????? ????? ??????????????? ?? ????????? ??????.
  const chunkStart = new Float64Array(chunkCount + 1);
  if (chunkCount !== seg.chunks.length) throw new Error('Некорректная таблица геометрии NWD.');
  for (let c = 0; c < chunkCount; c++) chunkStart[c + 1] = chunkStart[c] + seg.chunks[c].length;
  if (chunkStart[chunkCount] !== recLen.reduce((sum, len) => sum + len, 0)) {
    throw new Error('Размер блоков геометрии NWD расходится с таблицей записей.');
  }
  const recOff = new Float64Array(recordCount);
  const recTris = new Int32Array(recordCount);
  const recBounds = new Float32Array(recordCount * 6);
  const readRecord = geometryRecordReader(input, seg.chunks, chunkStart, inflateOptions);
  const options = { summary: true };
  let rcsTiles = 0;
  let off = 0;
  for (let k = 0; k < recordCount; k++) {
    recOff[k] = off;
    const r = parseGeometryAuto(readRecord(off, recLen[k]), options);
    if (r.rcs) rcsTiles++;
    recTris[k] = r.nonSolid ? -1 : r.triangles; // -1 is drawable without triangles
    recBounds.set(r.bounds.min, k * 6);
    recBounds.set(r.bounds.max, k * 6 + 3);
    off += recLen[k];
  }
  return { recLen, recOff, recTris, recBounds, chunkStart, rcsTiles };
}

export function openNwdSession(bytes, { onProgress = () => {}, spatialIndex = false, cachedIndex, onIndex, largeMetadataBudget = false } = {}) {
  // Large real-world NWDs can have a >512 MiB metadata stream (for example 3.3M fragments).
  // The caller opts into this larger metadata-only budget before loading geometry by budget.
  const decodeBudget = largeMetadataBudget
    ? { maxOutputBytes: 2000000000, maxStreams: 10000, maxDecodeSteps: 1000000000 }
    : undefined;
  const input = bytes instanceof ModelSource || bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (cachedIndex) onProgress('Сохранённый индекс Navisworks загружен.', 20);
  const { seg, unitScale } = cachedIndex ?? readSessionContainer(input, onProgress, decodeBudget);

  onProgress('GUID…', 25);
  const guids = seg.guidStore ? readGuidStore(inflateAt(input, seg.guidStore, decodeBudget)) : [];

  let hier = cachedIndex?.hier;
  if (!hier) {
    onProgress('Иерархия (компактный индекс)…', 30);
    if (!seg.hierarchy) throw new Error('В файле Navisworks отсутствует иерархия объектов.');
    hier = readHierarchyCompact(inflateAt(input, seg.hierarchy, decodeBudget), guids);
  }

  onProgress('Фрагменты…', 45);
  const { read: readNodeProperties, scan: scanNodeProperties } = nwdPropertyReader(input, seg.properties, hier.properties);
  const shared = seg.sharedNodes ? new SharedNodeTable(inflateAt(input, seg.sharedNodes, decodeBudget)) : null;
  const frags = readFragmentsCompact(inflateAt(input, seg.fragments, decodeBudget), shared);

  let geometry = cachedIndex?.geometry;
  if (!geometry) {
    onProgress('Записи геометрии (счётчики)…', 60);
    geometry = readGeometryIndex(input, seg, decodeBudget);
    onIndex?.({ seg, unitScale, hier, geometry });
  }
  const { recLen, recOff, recTris, recBounds, chunkStart } = geometry;
  const recordCount = recLen.length;

  onProgress('Индекс элементов…', 80);
  const occ = hier.occ;
  // Элемент = лист иерархии, на который ссылается хотя бы один фрагмент.
  // Так дерево повторяет иерархию NWD, а графику можно включать поэлементно.
  const isElementOcc = new Uint8Array(occ.parent.length);
  for (let f = 0; f < frags.seq.length; f++) {
    const o = frags.seq[f];
    if (o >= 0 && o < isElementOcc.length) isElementOcc[o] = 1;
  }
  const elementOccList = [];
  for (let i = 0; i < isElementOcc.length; i++) if (isElementOcc[i]) elementOccList.push(i);
  const elementOcc = Int32Array.from(elementOccList);
  const elemCount = elementOcc.length;
  const elemFragStart = new Int32Array(elemCount + 1);
  const fragElem = new Int32Array(frags.seq.length);
  const occToElem = new Int32Array(occ.parent.length).fill(-1);
  for (let e = 0; e < elemCount; e++) occToElem[elementOcc[e]] = e;
  for (let f = 0; f < frags.seq.length; f++) {
    const occIdx = frags.seq[f];
    const e = occIdx >= 0 && occIdx < occToElem.length ? occToElem[occIdx] : -1;
    fragElem[f] = e;
    if (e >= 0) elemFragStart[e + 1]++;
  }
  for (let e = 0; e < elemCount; e++) elemFragStart[e + 1] += elemFragStart[e];
  const elemFrags = new Int32Array(frags.seq.length);
  const cursor = elemFragStart.slice(0, elemCount);
  for (let f = 0; f < frags.seq.length; f++) {
    const e = fragElem[f];
    if (e >= 0) elemFrags[cursor[e]++] = f;
  }

  const elemTris = new Int32Array(elemCount);
  const drawable = new Uint8Array(elemCount);
  // Store metre bounds relative to a local origin to retain float precision on survey coordinates.
  const spatial = spatialIndex ? new Float32Array(elemCount * 6) : null;
  let spatialOrigin;
  const smin = [Infinity, Infinity, Infinity];
  const smax = [-Infinity, -Infinity, -Infinity];
  for (let e = 0; e < elemCount; e++) {
    let tris = 0;
    const bmin = [Infinity, Infinity, Infinity];
    const bmax = [-Infinity, -Infinity, -Infinity];
    for (let i = elemFragStart[e]; i < elemFragStart[e + 1]; i++) {
      const f = elemFrags[i];
      const rec = frags.record[f] - 1;
      if (rec < 0 || rec >= recordCount) continue;
      if (recTris[rec]) drawable[e] = 1;
      tris += Math.max(0, recTris[rec]);
      const p = frags.pose.subarray(f * 12, f * 12 + 12);
      const rb = recBounds.subarray(rec * 6, rec * 6 + 6);
      for (let corner = 0; corner < 8; corner++) {
        const px = corner & 1 ? rb[3] : rb[0];
        const py = corner & 2 ? rb[4] : rb[1];
        const pz = corner & 4 ? rb[5] : rb[2];
        const wx = (p[0] * px + p[1] * py + p[2] * pz + p[3]) * unitScale;
        const wy = (p[4] * px + p[5] * py + p[6] * pz + p[7]) * unitScale;
        const wz = (p[8] * px + p[9] * py + p[10] * pz + p[11]) * unitScale;
        const yx = wx, yy = wz, yz = -wy;
        if (yx < bmin[0]) bmin[0] = yx;
        if (yy < bmin[1]) bmin[1] = yy;
        if (yz < bmin[2]) bmin[2] = yz;
        if (yx > bmax[0]) bmax[0] = yx;
        if (yy > bmax[1]) bmax[1] = yy;
        if (yz > bmax[2]) bmax[2] = yz;
      }
    }
    elemTris[e] = tris;
    if (drawable[e]) {
      if (spatial && Number.isFinite(bmin[0])) {
        spatialOrigin ??= [...bmin];
        for (let i = 0; i < 3; i++) {
          spatial[e * 6 + i] = bmin[i] - spatialOrigin[i];
          spatial[e * 6 + 3 + i] = bmax[i] - spatialOrigin[i];
        }
      }
      for (let i = 0; i < 3; i++) {
        smin[i] = Math.min(smin[i], bmin[i]);
        smax[i] = Math.max(smax[i], bmax[i]);
      }
    }
  }

  const loaded = new Uint8Array(elemCount);
  let loadedTriangles = 0;
  const totalCount = new Uint32Array(occ.parent.length);
  const loadedCount = new Uint32Array(occ.parent.length);
  for (let i = occ.parent.length - 1; i >= 0; i--) {
    if (drawable[occToElem[i]]) totalCount[i]++;
    if (i > 0) totalCount[occ.parent[i]] += totalCount[i];
  }
  function flagLoaded(e, value) {
    loaded[e] = value ? 1 : 0;
    const delta = value ? 1 : -1;
    loadedTriangles += delta * elemTris[e];
    for (let i = elementOcc[e]; i >= 0; i = occ.parent[i]) loadedCount[i] += delta;
  }

  onProgress('Дерево иерархии…', 90);
  function occName(occIdx) {
    if (occIdx < 0) return 'Model';
    const off = hier.occ.nameOff[occIdx];
    return dec.decode(hier.nameBlob.subarray(off, off + hier.occ.nameLen[occIdx]));
  }
  function occClass(occIdx) {
    if (occIdx < 0) return 'Model';
    const off = hier.occ.classOff[occIdx];
    const end = hier.classBlob.indexOf(0, off);
    return dec.decode(hier.classBlob.subarray(off, end < 0 ? hier.classBlob.length : end));
  }
  // Ленивое дерево: дети узла иерархии читаются из компактного индекса по запросу.
  function treeChildren(parentId, offset = 0, limit = 200) {
    const cs = occ.childStart[parentId];
    const ce = occ.childStart[parentId + 1];
    const out = [];
    for (let at = cs + offset; at < ce && out.length < limit; at++) {
      out.push(treeNode(occ.children[at]));
    }
    return out;
  }
  function filterTree(query, extraIds = [], geometryOnly = false, attribute) {
    const needle = query.trim().toLowerCase();
    const extra = new Set(extraIds);
    const value = attribute?.value.trim().toLowerCase();
    if (attribute?.field === 'property' && value) {
      const key = attribute.property.trim().toLowerCase();
      scanNodeProperties(tagSearchRanges(''), (id, group) => {
        if (group.appearance) return;
        if (group.properties.some(({ name, value: item }) =>
          (String(name).toLowerCase() === key || (group.name + '.' + name).toLowerCase() === key) &&
          String(item ?? '').toLowerCase().includes(value))) extra.add(id);
      });
    }
    const matched = 1;
    const leadsToMatch = 2;
    const flags = new Uint8Array(occ.parent.length);
    let count = 0;
    let firstId = null;
    let geometryCount = 0;
    // Descendants follow their parents in the compact index.
    for (let id = flags.length - 1; id > 0; id--) {
      const textMatch = attribute
        ? value && (attribute.field === 'name' ? occName(id).toLowerCase().includes(value)
          : attribute.field === 'class' && occClass(id).toLowerCase().includes(value))
        : needle && (!geometryOnly || totalCount[id]) && occName(id).toLowerCase().includes(needle);
      if (extra.has(id) || textMatch) {
        flags[id] |= matched;
        firstId = id;
        count++;
        if (totalCount[id]) geometryCount++;
      }
      if (flags[id]) flags[occ.parent[id]] |= leadsToMatch;
    }
    function insideMatchedBranch(id) {
      for (let node = id; node > 0; node = occ.parent[node]) {
        if (flags[node] & matched) return true;
      }
      return false;
    }
    return {
      count, geometryCount, firstId,
      geometryPlan(maxTriangles = Infinity, extraElements = []) {
        const inside = new Uint8Array(flags.length);
        const extra = new Set(extraElements);
        const batches = [];
        const guids = [];
        let triangles = 0;
        let batch = [], batchTriangles = 0;
        for (let id = 1; id < flags.length; id++) {
          inside[id] = (flags[id] & matched) || inside[occ.parent[id]];
          const e = occToElem[id];
          const tris = elemTris[e];
          if ((!inside[id] && !extra.has(e)) || !drawable[e]) continue;
          guids.push(guidOfElem(e));
          if (loaded[e]) continue;
          if (batch.length && (batchTriangles + tris > 500000 || batch.length >= 15000)) {
            batches.push(batch);
            batch = [];
            batchTriangles = 0;
          }
          batch.push(e);
          batchTriangles += tris;
          triangles += tris;
          if (triangles > maxTriangles) return { overLimit: true };
        }
        if (batch.length) batches.push(batch);
        return { batches, triangles, guids };
      },
      contains: (id) => Boolean(flags[id]) || (!attribute && insideMatchedBranch(occ.parent[id])),
      page(parentId, offset, limit) {
        const showChildren = !attribute && insideMatchedBranch(parentId);
        const first = occ.childStart[parentId];
        const end = occ.childStart[parentId + 1];
        const nodes = [];
        for (let at = first + offset; at < end; at++) {
          const id = occ.children[at];
          if (!showChildren && !flags[id]) continue;
          if (nodes.length === limit) return { nodes, nextOffset: at - first };
          nodes.push({
            ...treeNode(id),
            ...(attribute && { hasChildren: Boolean(flags[id] & leadsToMatch) }),
            searchMatch: Boolean(flags[id] & matched),
            searchAncestor: flags[id] === leadsToMatch
          });
        }
        return { nodes, nextOffset: null };
      }
    };
  }
  function matchTreeNames(names) {
    const wanted = new Set(names);
    const matches = new Map();
    if (!wanted.size) return [];
    for (let id = 1; id < occ.parent.length; id++) {
      const key = exactTagKey(occName(id));
      if (!wanted.has(key)) continue;
      matches.set(key, matches.has(key) ? null : id);
    }
    return [...matches].filter(([, id]) => id == null || totalCount[id] > 0);
  }
  function findBranches(query) {
    const needle = query.trim().toLowerCase();
    const inside = new Uint8Array(occ.parent.length);
    let branches = 0;
    for (let id = 1; needle && id < inside.length; id++) {
      const matches = totalCount[id] && childCount(id) && occName(id).toLowerCase().includes(needle);
      if (matches) branches++;
      inside[id] = inside[occ.parent[id]] || matches;
    }
    const batches = [];
    let batch = [];
    let batchTriangles = 0;
    let triangles = 0;
    let elements = 0;
    if (branches) {
      for (let e = 0; e < elemCount; e++) {
        const tris = elemTris[e];
        if (!drawable[e] || !inside[elementOcc[e]]) continue;
        if (batch.length && (batchTriangles + tris > 500000 || batch.length >= 15000)) {
          batches.push(batch);
          batch = [];
          batchTriangles = 0;
        }
        batch.push(e);
        batchTriangles += tris;
        triangles += tris;
        elements++;
      }
      if (batch.length) batches.push(batch);
    }
    return { branches, elements, triangles, batches };
  }

  function registryNodes(rows) {
    const groups = new Map(), selections = new Map();
    for (const row of rows) {
      const branch = row.branch.trim().toLowerCase();
      if (!groups.has(branch)) groups.set(branch, { exact: new Map(), partial: new Map() });
      const group = groups.get(branch);
      const lookup = row.kind === 'Частичное' ? group.partial : group.exact;
      const key = exactTagKey(row.kind === 'Частичное' ? row.code : row.name || '');
      if (!lookup.has(key)) lookup.set(key, []);
      selections.set(row.code, lookup.get(key));
    }
    const partitions = treeChildren(0, 0, childCount(0));
    for (const [branch, group] of groups) {
      const roots = partitions.filter((n) => n.name.trim().toLowerCase() === branch);
      if (roots.length !== 1) continue;
      const pending = [roots[0].id];
      while (pending.length) {
        const id = pending.pop();
        const e = occToElem[id];
        if (e >= 0 && drawable[e]) {
          const name = occName(id);
          group.exact.get(exactTagKey(name))?.push(e);
          group.partial.get(exactTagKey(name))?.push(e);
        }
        for (let i = occ.childStart[id]; i < occ.childStart[id + 1]; i++) pending.push(occ.children[i]);
      }
    }
    return rows.map(({code}) => {
      const ids = selections.get(code);
      return { code, ids, guids: ids.map(guidOfElem) };
    });
  }
  function childCount(id) {
    return occ.childStart[id + 1] - occ.childStart[id];
  }
  function treeNode(id, name = occName(id)) {
    const state = nodeState(id);
    const nativeGuid = state.isElement ? ancestorGuidOf(state.e) : '';
    let end = id;
    while (childCount(end)) end = occ.children[occ.childStart[end + 1] - 1];
    return {
      ...state,
      end,
      name,
      cls: occClass(id),
      guid: state.isElement ? guidOfElem(state.e) : '',
      nativeGuid,
      depth: occ.depth[id],
      kind: occ.tag[id] === 32 ? 'partition' : occ.tag[id] === 53 ? 'group' : 'element',
      hasChildren: occ.childStart[id + 1] > occ.childStart[id]
    };
  }
  function treePath(id) {
    const path = [];
    for (let node = id; node > 0; node = occ.parent[node]) path.push(treeNode(node));
    return path.reverse();
  }
  function tagSearchRanges(branch) {
    const scope = branch.trim().toLowerCase();
    if (!scope) return [{ start: 1, end: occ.parent.length - 1 }];
    const partitions = treeChildren(0, 0, childCount(0)).filter(({ name }) => name.trim().toLowerCase() === scope);
    if (partitions.length) return partitions.map(({ id, end }) => ({ start: id, end }));
    const ranges = [];
    for (let id = 1; id < occ.parent.length; id++) {
      if (!childCount(id)) continue;
      const name = occName(id);
      if (name.trim().toLowerCase() === scope) {
        const { end } = treeNode(id, name);
        ranges.push({ start: id, end });
        id = end;
      }
    }
    return ranges;
  }

  function tagCandidate(id, name = occName(id)) {
    const guid = guids[occ.x[id] - 1];
    return { id, name, path: treePath(id).map((node) => node.name).join(' › '), geometry: totalCount[id],
      cls: occClass(id), ...(guid && { nativeGuid: guidToIfcGlobalId(guid) }) };
  }

  function tagsInProperties(codes, ranges) {
    const wanted = new Map(codes.map((code) => [nwdPropertyCodeKey(code), new Map()]));
    wanted.delete('');
    if (!wanted.size) return [];
    scanNodeProperties(ranges, (id, group) => {
      if (group.appearance) return;
      for (const { name, value } of group.properties) {
        const match = wanted.get(nwdPropertyCodeKey(value));
        if (!match) continue;
        const property = { group: group.name ?? '', name: name ?? '', value };
        const safe = totalCount[id] > 0 && nwdIdentityProperty(property);
        if (!match.has(id) || (safe && !match.get(id).safe)) match.set(id,{...tagCandidate(id),end:treeNode(id).end,property,safe});
      }
    });
    return codes.flatMap((code) => {
      const match = wanted.get(nwdPropertyCodeKey(code));
      return match?.size ? [{ code, score: 3, count: match.size, candidates:[...match.values()] }] : [];
    });
  }

  function matchImportedTags(codes, branch = '', stage = 'all') {
    if (!codes.length) return [];
    const ranges = tagSearchRanges(branch);
    if (stage === 'properties') return tagsInProperties(codes, ranges);
    const matcher = nwdTagMatcher(codes);
    const wanted = new Set(codes);
    const alternatives = new Map();
    for (const { start, end } of ranges) {
      for (let id = start; id <= end; id++) {
        if (!totalCount[id]) continue;
        const name = occName(id);
        const alt = altCode(name);
        if (alt && wanted.has(alt)) {
          const subset = assemblyFor(session,alt,id);
          if (subset) {
            if (!alternatives.has(alt)) alternatives.set(alt,[]);
            alternatives.get(alt).push({...tagCandidate(id,name),...subset,geometry:subset.parts.length,safe:false});
          }
        }
        matcher.visit(name, () => tagCandidate(id, name));
      }
    }
    const names = matcher.matches();
    for (const row of names) {
      for (const ref of row.candidates) {
        const node = treeNode(ref.id);
        ref.end = node.end;
        if (row.score !== 1 || node.cls !== 'lcldrvm_container') continue;
        const group = assemblyFor(session,row.code,ref.id);
        // A prefixed equipment parent may include other tagged equipment.
        ref.safe = false;
        if (group) Object.assign(ref,group,{geometry:group.parts.length});
      }
    }
    const named = new Set(names.map(row=>row.code));
    for (const [code, refs] of alternatives) if (!named.has(code))
      names.push({code,score:2,count:refs.length,candidates:refs.slice(0,12)});
    if (stage === 'name') return names;
    const matches = new Map(names.map(match => [match.code, match]));
    for (const match of tagsInProperties(codes.filter(code => matches.get(code)?.score !== 0), ranges)) {
      matches.set(match.code, mergeNwdTagMatches(matches.get(match.code), match));
    }
    return [...matches.values()];
  }
  function nodeProperties(id, groupsFor) {
    const element = occToElem[id];
    const colors = new Set();
    if (element >= 0) {
      for (let i = elemFragStart[element]; i < elemFragStart[element + 1]; i++) colors.add(frags.rgba[elemFrags[i]]);
    }
    const sourceColors = [...colors];
    // An appearance on the leaf must not mask the equipment data on its parent.
    let own = [];
    for (let node = id; node > 0; node = occ.parent[node]) {
      const groups = groupsFor(node);
      if (!groups.length) continue;
      if (node === id && groups.every(g => g.appearance)) { own = groups; continue; }
      if (own.length && groups.every(g => g.appearance)) continue;
      return { groups: [...own, ...groups], parent: node === id ? '' : occName(node), sourceColors };
    }
    return { groups: own, parent: '', sourceColors };
  }

  function exportNodes(ids) {
    const ancestors = new Set();
    for (const id of ids) {
      if (!Number.isInteger(id) || id < 1 || id >= occ.parent.length) {
        throw new Error('Выборка содержит узел, которого нет в открытой модели NWD.');
      }
      for (let node = id; node > 0 && !ancestors.has(node); node = occ.parent[node]) ancestors.add(node);
    }
    const propertyGroups = readNodeProperties(ancestors);
    return ids.map((id) => {
      const path = [];
      for (let node = id; node > 0; node = occ.parent[node]) path.push(occName(node));
      const element = occToElem[id];
      const guid = guids[occ.x[id] - 1];
      return {
        id, name: path[0], cls: occClass(id), path: path.reverse().join(' › '),
        directNativeGuid: guid ? guidToIfcGlobalId(guid) : '',
        nativeGuid: element >= 0 ? ancestorGuidOf(element) : '',
        ...nodeProperties(id, (node) => propertyGroups.get(node))
      };
    });
  }

  function nodeState(id) {
    const e = occToElem[id];
    return {
      id, e, isElement: e >= 0, tris: elemTris[e] || 0,
      loaded: loaded[e] === 1, loadedCount: loadedCount[id], totalCount: totalCount[id]
    };
  }

  function subtreeElements(rootOcc, budget = Infinity, forUnload = false) {
    const ids = [];
    let sum = 0;
    const stack = [rootOcc];
    while (stack.length && (forUnload || sum < budget)) {
      const node = stack.pop();
      if (forUnload ? !loadedCount[node] : loadedCount[node] === totalCount[node]) continue;
      const e = occToElem[node];
      if (drawable[e] && (forUnload ? loaded[e] : !loaded[e] && sum + elemTris[e] <= budget)) {
        ids.push(e);
        sum += elemTris[e];
      }
      for (let i = occ.childStart[node + 1] - 1; i >= occ.childStart[node]; i--) stack.push(occ.children[i]);
    }
    return ids;
  }

  const center = Number.isFinite(smin[0])
    ? [(smin[0] + smax[0]) / 2, (smin[1] + smax[1]) / 2, (smin[2] + smax[2]) / 2]
    : [0, 0, 0];
  const coordinationMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -center[0], -center[1], -center[2], 1];

  const totalTriangles = elemTris.reduce((s, v) => s + v, 0);
  const originalElemTris = elemTris.slice();

  // Уникальный GUID на лист геометрии (имена повторяются, GUID предка общий).
  const guidOfElem = (e) => syntheticIfcGuid(occName(elementOcc[e]), elementOcc[e]);
  const ancestorGuidOf = (e) => {
    for (let node = elementOcc[e]; node >= 0; node = occ.parent[node]) {
      const off = occ.guidOff[node];
      if (off >= 0) return dec.decode(hier.guidBlob.subarray(off, off + 22));
    }
    return '';
  };
  const classOfElem = (e) => {
    const off = hier.occ.classOff[elementOcc[e]];
    const end = hier.classBlob.indexOf(0, off);
    return dec.decode(hier.classBlob.subarray(off, end < 0 ? hier.classBlob.length : end));
  };

  // Assign slots in fragment order, then visit compressed records in file
  // order. Repeated and mirrored fragments keep their original part indices.
  function* loadElements(ids) {
    const jobs = new Map();
    const labels = new Map();
    let geometryCount = 0;
    const elements = [];
    const parts = [];
    const extraMeta = {};
    const geomByRecord = new Map();
    const elemIndex = new Map();
    let triangles = 0;
    for (const e of ids) {
      const guid = guidOfElem(e);
      const name = occName(elementOcc[e]);
      const cls = classOfElem(e) || 'NwdElement';
      elemIndex.set(e, elements.length);
      elements.push([guid, cls]);
      const path = [];
      for (let p = occ.parent[elementOcc[e]]; p > 0; p = occ.parent[p]) path.unshift(occName(p));
      extraMeta[guid] = { ifcClass: cls, name, tag: name, objectType: '', description: '', storey: '', system: '', nwdOccurrence: elementOcc[e], psets: { 'NWD.Path': path.join('/'), 'NWD.Class': cls, 'NWD.Guid': ancestorGuidOf(e) } };
      for (let i = elemFragStart[e]; i < elemFragStart[e + 1]; i++) {
        const f = elemFrags[i];
        const rec = frags.record[f] - 1;
        if (rec < 0 || rec >= recordCount || !recTris[rec]) continue;
        const mirrors = frags.mirror[f] === 1;
        const p = frags.pose.subarray(f * 12, f * 12 + 12);
        const m = [p[0] * unitScale, p[1] * unitScale, p[2] * unitScale, p[3] * unitScale,
          p[4] * unitScale, p[5] * unitScale, p[6] * unitScale, p[7] * unitScale,
          p[8] * unitScale, p[9] * unitScale, p[10] * unitScale, p[11] * unitScale];
        let gIdx;
        if (!mirrors && geomByRecord.has(rec)) {
          gIdx = geomByRecord.get(rec);
        } else {
          gIdx = geometryCount++;
          if (!jobs.has(rec)) jobs.set(rec, []);
          jobs.get(rec).push({ gIdx, pose: mirrors ? m : null });
          if (!mirrors) geomByRecord.set(rec, gIdx);
        }
        const matrix = mirrors
          ? new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -center[0], -center[1], -center[2], 1])
          : zupMatrixToYup(m);
        if (!mirrors) {
          matrix[12] -= center[0];
          matrix[13] -= center[1];
          matrix[14] -= center[2];
        }
        triangles += Math.max(0, recTris[rec]);
        parts.push({ elemIdx: elemIndex.get(e), gIdx, matrix, rgba: frags.rgba[f] });
      }
    }
    const readRecord = geometryRecordReader(input, seg.chunks, chunkStart);
    for (const rec of [...jobs.keys()].sort((a, b) => a - b)) {
      const r = parseGeometryAuto(readRecord(recOff[rec], recLen[rec]), { render: true });
      const targets = jobs.get(rec);
      for (const {gIdx, pose} of targets) {
        const geometry = buildNwdRenderGeometry(r, pose);
        // A worker may transfer the first result before the next mirror.
        if (!pose && targets.length > 1 && geometry.inds === r.indices) geometry.inds = geometry.inds.slice();
        if (r.isText) labels.set(gIdx, r.text);
        yield { gIdx, geometry };
      }
    }
    if (labels.size) for (const {elemIdx, gIdx} of parts) {
      if (labels.has(gIdx)) appendNwdText(extraMeta[elements[elemIdx][0]], labels.get(gIdx));
    }
    const stats = { elements: elements.length, geometries: geometryCount, parts: parts.length, triangles };
    return { elements, parts, totalTriangles: triangles, extraMeta, coordinationMatrix, stats };
  }

  const session = {
    visitSearchMetadata({node,property,progress}) {
      const encoded=guids.map(guidToIfcGlobalId);
      progress(20);
      for(let id=0;id<hier.count;id++) node(id,occ.parent[id],occName(id),encoded[occ.x[id]-1] || '');
      progress(58);
      scanNodeProperties([{start:1,end:hier.count-1}],property);
    },
    reportNeighborhood(box, selectedIds, triangleBudget = 500000, all = false, alignment = null) {
      if (!spatial || !spatialOrigin) throw new Error('Пространственный индекс NWD недоступен.');
      const selected = new Set(selectedIds);
      const side = box[3] - box[0];
      const offset = center.map((v, i) => v - spatialOrigin[i]);
      const [x,y,z,X,Y,Z] = box;
      const cx = (x + X) / 2, cy = (y + Y) / 2, cz = (z + Z) / 2;
      const hits = [];
      for (let e = 0, p = 0; e < elemCount; e++, p += 6) {
        if (!drawable[e] || selected.has(e)) continue;
        let left = spatial[p] - offset[0], bottom = spatial[p+1] - offset[1], back = spatial[p+2] - offset[2];
        let width = spatial[p+3] - spatial[p], height = spatial[p+4] - spatial[p+1], depth = spatial[p+5] - spatial[p+2];
        if (alignment) {
          // Transform an AABB from this layer's centred coordinates into the shared scene.
          const m = alignment, a = left + width/2, b = bottom + height/2, c = back + depth/2;
          const w = Math.abs(m[0])*width + Math.abs(m[4])*height + Math.abs(m[8])*depth;
          const h = Math.abs(m[1])*width + Math.abs(m[5])*height + Math.abs(m[9])*depth;
          const d = Math.abs(m[2])*width + Math.abs(m[6])*height + Math.abs(m[10])*depth;
          left = m[0]*a + m[4]*b + m[8]*c + m[12] - w/2;
          bottom = m[1]*a + m[5]*b + m[9]*c + m[13] - h/2;
          back = m[2]*a + m[6]*b + m[10]*c + m[14] - d/2;
          width = w; height = h; depth = d;
        }
        if (left > X || left + width < x || bottom > Y || bottom + height < y || back > Z || back + depth < z ||
            !fitsReportCube(width, height, depth, side)) continue;
        const distance = Math.max(left-cx, cx-left-width, 0) ** 2 + Math.max(bottom-cy, cy-bottom-height, 0) ** 2 +
          Math.max(back-cz, cz-back-depth, 0) ** 2;
        hits.push({ e, distance });
      }
      if (all) {
        const batches = [];
        let ids = [], count = 0, triangles = 0;
        for (const { e } of hits) {
          if (loaded[e]) continue;
          if (ids.length && (count + elemTris[e] > triangleBudget || ids.length >= 2500)) {
            batches.push(ids);
            ids = []; count = 0;
          }
          ids.push(e);
          count += elemTris[e];
          triangles += elemTris[e];
        }
        if (ids.length) batches.push(ids);
        return { batches, triangles, total: hits.length };
      }
      hits.sort((a,b) => a.distance - b.distance || a.e - b.e);
      const fresh = [];
      let triangles = 0;
      for (const { e } of hits) {
        if (loaded[e] || triangles + elemTris[e] > triangleBudget) continue;
        fresh.push(e);
        triangles += elemTris[e];
        if (fresh.length === 2500) break;
      }
      return { fresh, total: hits.length };
    },
    stats: {
      nodes: occ.parent.length,
      elements: elemCount,
      fragments: frags.seq.length,
      records: recordCount,
      ...(geometry.rcsTiles ? {rcsTiles:geometry.rcsTiles} : {}),
      triangles: totalTriangles
    },
    elemTris,
    loaded,
    coordinationMatrix,
    get loadedTriangles() { return loadedTriangles; },
    elementInfo(e) {
      return { id: e, occ: elementOcc[e], name: occName(elementOcc[e]), guid: guidOfElem(e), tris: elemTris[e], loaded: loaded[e] === 1 };
    },
    elementInfoByOcc(occId) {
      const e = occToElem[occId];
      return e >= 0 ? session.elementInfo(e) : null;
    },
    treeChildren,
    filterTree,
    matchTreeNames,
    registryNodes,
    findBranches,
    treeNode: (id) => id > 0 && id < occ.parent.length ? treeNode(id) : null,
    treePath,
    matchImportedTags,
    tagCandidate,
    findNativeReferences(wanted) {
      const byX = new Map();
      for (let i = 0; i < guids.length; i++) {
        const guid = guidToIfcGlobalId(guids[i]);
        if (wanted.has(guid)) byX.set(i + 1, guid);
      }
      const result = new Map();
      if (byX.size) for (let id = 1; id < occ.parent.length; id++) {
        const guid = byX.get(occ.x[id]);
        if (!guid || !totalCount[id]) continue;
        if (!result.has(guid)) result.set(guid, []);
        result.get(guid).push(tagCandidate(id));
      }
      return result;
    },
    revisionGeometry(rows) {
      return rows.map(({ code, ids }) => {
        const elements = new Set();
        for (const root of ids) {
          const node = root > 0 && root < occ.parent.length ? treeNode(root) : null;
          if (!node) continue;
          for (let id = root; id <= node.end; id++) {
            const e = occToElem[id];
            if (e >= 0 && drawable[e]) elements.add(e);
          }
        }
        return { code, ids: [...elements], guids: [...elements].map(guidOfElem) };
      });
    },
    nodeProperties: (id) => nodeProperties(id, (node) => readNodeProperties([node]).get(node)),
    exportNodes,
    loadedGuids(id) {
      return subtreeElements(id, Infinity, true).map(guidOfElem);
    },
    childCount,
    nodeState,
    subtreeElements,
    occName,
    unload(ids) {
      const guids = [];
      let removed = 0;
      for (const e of ids) {
        if (!loaded[e]) continue;
        removed += elemTris[e];
        flagLoaded(e, false);
        elemTris[e] = originalElemTris[e];
        guids.push(guidOfElem(e));
      }
      return { guids, removed };
    },
    selectInitial(budgetTriangles) {
      const ids = [];
      let sum = 0;
      for (let e = 0; e < elemCount; e++) {
        if (loaded[e] || !drawable[e] || sum + elemTris[e] > budgetTriangles) continue;
        ids.push(e);
        sum += elemTris[e];
        if (sum >= budgetTriangles) break;
      }
      return ids;
    },
    streamLoad(ids, budget = Infinity) {
      const selected = new Set();
      let sum = 0;
      for (const e of ids) {
        if (loaded[e] || !drawable[e] || selected.has(e) || sum + elemTris[e] > budget) continue;
        selected.add(e);
        sum += elemTris[e];
      }
      const fresh = [...selected];
      return { ids: fresh, records: loadElements(fresh) };
    },
    prepareLoad(ids, budget = Infinity) {
      const { ids: fresh, records } = session.streamLoad(ids, budget);
      const geometries = [];
      for (;;) {
        const { value, done } = records.next();
        if (done) return { ids: fresh, modelData: { ...value, geometries }, triangles: value.totalTriangles };
        geometries[value.gIdx] = value.geometry;
      }
    },
    commitLoad(ids, effectiveTriangles) {
      for (const e of ids) if (!loaded[e]) flagLoaded(e, true);
      // After LOD simplification the loaded display cost is the result of the
      // actual simplified index buffers. Keep that cost on loaded elements so
      // the next load respects the same triangle budget; restore the source
      // cost when they are unloaded, because the next load may be full detail.
      if (Number.isFinite(effectiveTriangles) && ids.length) {
        let original = 0; for (const e of ids) original += elemTris[e];
        if (original > 0) {
          const ratio = Math.max(0, Math.min(1, Number(effectiveTriangles) / original));
          for (const e of ids) {
            const next = Math.max(0, Math.round(elemTris[e] * ratio));
            loadedTriangles += next - elemTris[e];
            elemTris[e] = next;
          }
        }
      }
    },
    load(ids) {
      const { ids: fresh, modelData } = session.prepareLoad(ids);
      session.commitLoad(fresh);
      return modelData;
    },
    loadInitial(budgetTriangles) {
      return session.load(session.selectInitial(budgetTriangles));
    }
  };
  onProgress('Готово', 100);
  return session;
}
