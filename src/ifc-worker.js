import { blobWriter } from '../core/ifc/p3dm-writer.mjs';
import { IFCELEMENT, IfcAPI } from 'web-ifc';
import { readIfcModel, ifcGeometrySettings, duplicateIfcKeys } from '../core/ifc/ifc-model.mjs';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import { compareRevisionLinks } from './ifc-revision-links.js';
import { extractRvmRevisionElements, isRvmBytes, parseRvmToModelData } from '@kladis/rvm-parser';
import {
  workerSource, isNavisworksBytes, NAVISWORKS_EXT_RE,
  parseNwdToModelData, extractNwdRevisionElements, estimateNwdComplexity, nwdComplexityError
} from '@kladis/nwd-parser';
import { NAVISWORKS_CONVERSION_HINT } from './navisworks-conversion-hint.js';
import { openNwdSession } from '../core/nwd/nwd-session.mjs';
import { inspectNwdCoverage, resolveNwdRegistry, verifyNwdSelections } from '../core/nwd/nwd-coverage.mjs';
import { contentSha256 } from './nwd-content-hash.js';
import { inspectRevision } from '../core/nwd/nwd-revision-compare.mjs';
import { indexMetadata } from '../core/nwd/nwd-search-index.mjs';
import { readUsableIndexMeta,saveSearchIndex } from './nwd-search-storage.js';
import { readNwdSessionIndex, saveNwdSessionIndex } from './nwd-session-cache.js';

let nwSession = null;
let nwContentHash = null;
let nwPrepared = null;
const nwPreviewGeometry = new Map();
let nwTreeSearch = null;
const NWD_TRIANGLE_CAP = 5000000;
const NWD_BRANCH_TRIANGLE_CAP = 10000000;

let apiPromise = null;

function resolveWasmUrl(origin) {
  if (typeof wasmUrl === 'string' && wasmUrl.startsWith('/') && origin) {
    return origin + wasmUrl;
  }
  return wasmUrl;
}

function getIfcApi(origin) {
  if (!apiPromise) {
    apiPromise = (async () => {
      const api = new IfcAPI();
      const target = resolveWasmUrl(origin);
      await api.Init((file) => (file.endsWith('.wasm') ? target : file), true);
      return api;
    })();
  }
  return apiPromise;
}

async function readSourceBytes(source) {
  if (!source) return null;
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  if (source instanceof Blob) {
    if (typeof FileReaderSync !== 'undefined') {
      return new Uint8Array(new FileReaderSync().readAsArrayBuffer(source));
    }
    return new Uint8Array(await source.arrayBuffer());
  }
  return null;
}

async function detectIsRvm(source, format) {
  if (format === 'rvm') return true;
  if (format === 'ifc') return false;
  if (source instanceof Blob) {
    const head = await readSourceBytes(source.slice(0, 512));
    return isRvmBytes(head);
  }
  return isRvmBytes(source);
}

async function detectIsNavisworks(source, format) {
  if (['nwd', 'nwf', 'nwc'].includes(format)) return true;
  if (source instanceof Blob) {
    if (NAVISWORKS_EXT_RE.test(source.name || '')) return true;
    const head = await readSourceBytes(source.slice(0, 512));
    return isNavisworksBytes(head);
  }
  return isNavisworksBytes(source);
}

async function parseMesh({ source, attSource = null, format = '', coordinateToOrigin = true, circleSegments = 16, excludeClasses = ['IfcOpeningElement', 'IfcSpace'] }, origin, progress) {
  const writer = blobWriter();
  if (await detectIsNavisworks(source, format)) {
    progress('Чтение модели Navisworks в фоновом потоке…', 15);
    const nwBytes = workerSource(source);
    const tooBig = nwdComplexityError(estimateNwdComplexity(nwBytes));
    if (tooBig) throw tooBig;
    let modelData;
    try {
      modelData = parseNwdToModelData(nwBytes, { coordinateToOrigin });
    } catch (err) {
      throw new Error(`Не удалось разобрать модель Navisworks: ${err.message} ${NAVISWORKS_CONVERSION_HINT}`);
    }
    progress('Подготовка геометрии к отображению…', 80);
    return writer.finish(modelData);
  }
  if (await detectIsRvm(source, format)) {
    progress('Чтение файла RVM в фоновом потоке…', 15);
    const rvmBytes = workerSource(source);
    const attBytes = attSource ? workerSource(attSource) : null;
    const modelData = parseRvmToModelData(rvmBytes, {
      attInput: attBytes, emitGeometry: writer.emitGeometry,
      coordinateToOrigin,
      circleSegments,
      onProgress: progress
    });
    progress('Подготовка геометрии к отображению…', 80);
    return writer.finish(modelData);
  }

  const api = await getIfcApi(origin);
  const skipSet = new Set(excludeClasses.map((key) => key.toUpperCase()));
  const header = source instanceof Blob ? await source.slice(0, 4096).arrayBuffer() : source.slice(0, 4096);
  const settings = ifcGeometrySettings(header, circleSegments, coordinateToOrigin);
  let lastReport = 0;
  let bytesRead = 0;
  const reader = source instanceof Blob ? workerSource(source) : null;
  progress('Чтение структуры IFC в фоновом потоке…', reader ? 20 : null);
  const modelId = reader
    ? api.OpenModelFromCallback((offset, size) => {
        const bytes = reader.subarray(offset, offset + size);
        bytesRead = Math.max(bytesRead, offset + bytes.byteLength);
        if (performance.now() - lastReport >= 200) {
          lastReport = performance.now();
          progress('Чтение структуры IFC в фоновом потоке…', 20 + 23 * Math.min(1, bytesRead / source.size));
        }
        return bytes;
      }, settings)
    : api.OpenModel(new Uint8Array(source), settings);
  if (modelId < 0) throw new Error('Не удалось прочитать файл IFC.');

  try {
    progress('Чтение свойств и связей IFC…', 45);
    const model = readIfcModel(api, modelId, { skipSet, progress, emitGeometry: writer.emitGeometry });
    progress('Подготовка геометрии к отображению…', 80);
    return writer.finish(model);
  } finally {
    try { api.CloseModel(modelId); } catch {}
  }
}

async function readRevision(origin, file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (NAVISWORKS_EXT_RE.test(file.name || '') || isNavisworksBytes(bytes)) {
    const tooBig = nwdComplexityError(estimateNwdComplexity(bytes));
    if (tooBig) throw tooBig;
    try {
      return extractNwdRevisionElements(bytes);
    } catch (err) {
      throw new Error(`Не удалось разобрать модель Navisworks: ${err.message} ${NAVISWORKS_CONVERSION_HINT}`);
    }
  }
  if (/\.rvm$/i.test(file.name || '') || isRvmBytes(bytes)) {
    return extractRvmRevisionElements(bytes);
  }
  const api = await getIfcApi(origin);
  const model = api.OpenModel(bytes);
  if (model < 0) throw new Error('Не удалось прочитать «' + file.name + '».');
  try {
    const duplicateKeys = duplicateIfcKeys(api, model);
    const ids = api.GetLineIDsWithType(model, IFCELEMENT, true);
    const values = [];
    for (let i = 0; i < ids.size(); i++) {
      const line = api.GetLine(model, ids.get(i));
      const id = duplicateKeys.get(ids.get(i)) || line?.GlobalId?.value;
      if (id) values.push({ id, duplicate: duplicateKeys.has(ids.get(i)), tag: line.Tag?.value, name: line.Name?.value });
    }
    if (!values.length) throw new Error('В файле «' + file.name + '» нет элементов IFC с GlobalId.');
    return values;
  } finally {
    api.CloseModel(model);
  }
}

self.onmessage = async (event) => {
  const { id, type, origin, payload } = event.data || {};
  try {
    if (type === 'fingerprint') {
      self.postMessage({ id, ok:true, result:await contentSha256(payload.source) });
      return;
    }
    if (type === 'mesh') {
      const progress = (message, percent) => self.postMessage({ id, progress: { message, percent } });
      const { p3dm, stats } = await parseMesh(payload, origin, progress);
      self.postMessage({ id, ok: true, result: { p3dm, stats } });
      return;
    }
    if (type === 'audit') {
      const a = await readRevision(origin, payload.before);
      const b = await readRevision(origin, payload.after);
      self.postMessage({ id, ok: true, result: compareRevisionLinks(payload.tags, a, b) });
      return;
    }
    if(type==='nwBuildSearchIndex') {
      if(!nwSession || nwContentHash!==payload.revision) throw new Error('Содержимое открытой модели изменилось.');
      const meta=await readUsableIndexMeta(nwContentHash);
      const result=meta?{...meta,cache:'indexeddb'}:await saveSearchIndex(nwContentHash,indexMetadata(
        nwSession.visitSearchMetadata,percent=>self.postMessage({id,progress:{message:'Индексирование NWD',percent}})));
      self.postMessage({id,ok:true,result});
      return;
    }
    if (type === 'nwCoverage') {
      const source = payload.source && workerSource(payload.source);
      const session = source ? openNwdSession(source) : nwSession;
      if (!session) throw new Error('Сессия Navisworks не открыта.');
      const hash = source ? await contentSha256(payload.source) : nwContentHash;
      self.postMessage({ id, ok: true, result: inspectNwdCoverage(session, payload.query,hash) });
      return;
    }
    if (type === 'nwVerifySelections') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({ id, ok: true, result: verifyNwdSelections(nwSession, payload.candidates,nwContentHash) });
      return;
    }
    if (type === 'nwRevisionSnapshot') {
      const source = payload.source && workerSource(payload.source);
      const hash = source ? await contentSha256(payload.source) : nwContentHash;
      if (hash !== payload.query.model.sha256) throw new Error('Файл выпуска изменился.');
      const session = source ? openNwdSession(source) : nwSession;
      self.postMessage({ id,ok:true,result:inspectRevision(session,payload.query) });
      return;
    }
    if (type === 'nwRevisionGeometry') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({id,ok:true,result:nwSession.revisionGeometry(payload.rows)});
      return;
    }
    if (type === 'nwOpen') {
      nwPreviewGeometry.clear();
      const progress = (message, percent) => self.postMessage({ id, progress: { message, percent } });
      const bytes = workerSource(payload.source);
      nwContentHash = await contentSha256(payload.source, fraction =>
        progress('Проверка содержимого Navisworks…', 3 * fraction));
      progress('Проверка локального индекса Navisworks…', 3);
      const cachedIndex = await readNwdSessionIndex(nwContentHash, bytes.byteLength).catch(() => null);
      const options = { onProgress: progress, spatialIndex: payload.spatialIndex };
      let session;
      if (cachedIndex) {
        try {
          session = openNwdSession(bytes, { ...options, cachedIndex });
        } catch {
          // A failed restoration can be rebuilt directly from the verified model bytes.
        }
      }
      let index;
      try {
        nwSession = session ?? openNwdSession(bytes, { ...options, onIndex: (value) => { index = value; } });
      } catch (error) {
        throw new Error('Не удалось открыть NWD. ' + error.message + ' ' + NAVISWORKS_CONVERSION_HINT);
      }
      nwTreeSearch = null;
      self.postMessage({ id, ok: true, result: {
        stats: nwSession.stats, contentHash:nwContentHash, coordinationMatrix: nwSession.coordinationMatrix,
        cap: NWD_TRIANGLE_CAP, branchCap: NWD_BRANCH_TRIANGLE_CAP
      } });
      if (index) void saveNwdSessionIndex(nwContentHash, bytes.byteLength, index).catch((error) => {
        console.debug('NWD index cache:', error?.name || 'Write failed');
      });
      return;
    }
    if (type === 'nwLoad') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      if (nwPrepared) throw new Error('Загрузка геометрии NWD уже выполняется.');
      const { ids, subtree, budget, preview = 0, triangleCap = NWD_TRIANGLE_CAP } = payload || {};
      const cap = Math.min(triangleCap, NWD_BRANCH_TRIANGLE_CAP);
      const remaining = Math.max(0, Math.min(budget ?? Infinity, cap - nwSession.loadedTriangles));
      const list = subtree != null
        ? nwSession.subtreeElements(subtree, remaining)
        : ids ?? nwSession.selectInitial(remaining);
      nwPrepared = { ...nwSession.streamLoad(list, remaining), preview, done: false };
    }
    if (type === 'nwLoad' || type === 'nwNext') {
      if (!nwPrepared || nwPrepared.done) throw new Error('Нет активной загрузки NWD.');
      // Pull one batch at a time. A single large record may exceed the target.
      const batch = [], transfer = [];
      let bytes = 0, model;
      while (bytes < 2 * 1024 * 1024 && batch.length < 512) {
        const {done, value} = nwPrepared.records.next();
        if (done) {
          nwPrepared.done = true;
          model = value;
          break;
        }
        const {verts, inds} = value.geometry;
        bytes += verts.byteLength + inds.byteLength;
        batch.push(value);
        transfer.push(verts.buffer, inds.buffer);
      }
      self.postMessage({ id, ok: true, result: { batch, model } }, transfer);
      return;
    }
    if (type === 'nwCommit' || type === 'nwDiscard') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      if (type === 'nwCommit' && nwPrepared) {
        if (!nwPrepared.done) throw new Error('Геометрия NWD получена не полностью.');
        nwSession.commitLoad(nwPrepared.ids);
        if (nwPrepared.preview) for (const id of nwPrepared.ids) nwPreviewGeometry.set(id,nwPrepared.preview);
      }
      nwPrepared = null;
      self.postMessage({ id, ok: true, result: { loadedTriangles: nwSession.loadedTriangles } });
      return;
    }
    if (type === 'nwUnload') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      const { ids, subtree, keep, previewAfter } = payload || {};
      let list = subtree != null ? nwSession.subtreeElements(subtree, Infinity, true) : ids ?? [];
      if (keep) {
        const retained = new Set(keep);
        list = nwSession.subtreeElements(0, Infinity, true).filter((e) => !retained.has(e));
      }
      if (previewAfter != null) list = [...nwPreviewGeometry].filter(([,generation])=>generation > previewAfter).map(([id])=>id);
      const res = nwSession.unload(list);
      for (const id of list) nwPreviewGeometry.delete(id);
      self.postMessage({ id, ok: true, result: { ...res, loadedTriangles: nwSession.loadedTriangles } });
      return;
    }
    if (type === 'nwTree') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      const { parentId = 0, offset = 0, limit = 200, filterId } = payload || {};
      if (filterId != null) {
        if (nwTreeSearch?.id !== filterId) throw new Error('Результаты поиска изменились.');
        self.postMessage({ id, ok: true, result: nwTreeSearch.filter.page(parentId, offset, limit) });
        return;
      }
      const nodes = nwSession.treeChildren(parentId, offset, limit);
      const nextOffset = offset + nodes.length;
      self.postMessage({ id, ok: true, result: { nodes, nextOffset: nextOffset < nwSession.childCount(parentId) ? nextOffset : null } });
      return;
    }
    if (type === 'nwSearch') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      const { query, extraIds, geometryOnly } = payload;
      nwTreeSearch = query ? { id, filter: nwSession.filterTree(query, extraIds, geometryOnly) } : null;
      self.postMessage({ id, ok: true, result: {
        filterId: nwTreeSearch?.id, count: nwTreeSearch?.filter.count ?? 0,
        geometryCount: nwTreeSearch?.filter.geometryCount ?? 0
      } });
      return;
    }
    if (type === 'nwSearchGeometry') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      const { filterId, extraIds, maxTriangles, elements } = payload;
      if (filterId != null && nwTreeSearch?.id !== filterId) throw new Error('Результаты поиска изменились.');
      const filter = filterId == null ? nwSession.filterTree('', extraIds) : nwTreeSearch.filter;
      const plan = filter.geometryPlan(maxTriangles, elements);
      self.postMessage({ id, ok: true, result: plan });
      return;
    }
    if (type === 'nwMatchNames') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({ id, ok: true, result: nwSession.matchTreeNames(payload.names) });
      return;
    }
    if (type === 'nwReportNeighborhood') {
      const { box, selectedIds, all, alignment } = payload;
      self.postMessage({ id, ok: true, result: nwSession.reportNeighborhood(box, selectedIds, undefined, all, alignment) });
      return;
    }
    if (type === 'nwRegistryNodes') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({ id, ok: true, result: resolveNwdRegistry(nwSession, payload.rows, nwContentHash) });
      return;
    }
    if (type === 'nwMatchImportedTags') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({ id, ok: true, result: nwSession.matchImportedTags(payload.codes, payload.branch, payload.stage) });
      return;
    }
    if (type === 'nwFindBranches') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({ id, ok: true, result: nwSession.findBranches(payload.query) });
      return;
    }
    if (type === 'nwStates') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({ id, ok: true, result: payload.ids.map(payload.includeTree ? nwSession.treeNode : nwSession.nodeState) });
      return;
    }
    if (type === 'nwProperties') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({ id, ok: true, result: nwSession.nodeProperties(payload.nodeId) });
      return;
    }
    if (type === 'nwExportNodes') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      self.postMessage({ id, ok: true, result: nwSession.exportNodes(payload.ids) });
      return;
    }
    if (type === 'nwSelection') {
      if (!nwSession) throw new Error('Сессия Navisworks не открыта.');
      const { id: nodeId, includePath, filterId } = payload;
      self.postMessage({ id, ok: true, result: {
        guids: nwSession.loadedGuids(nodeId),
        ...(includePath && { path: nwSession.treePath(nodeId) }),
        ...(filterId != null && { inSearch: nwTreeSearch?.id === filterId && nwTreeSearch.filter.contains(nodeId) })
      } });
      return;
    }
    throw new Error('Неизвестная команда IFC-воркера: ' + type);
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
};
