import { textT as t } from './text-i18n.js';
import { blobWriter } from '../core/ifc/p3dm-writer.mjs';
import { IFCELEMENT, IfcAPI } from 'web-ifc';
import { readIfcModel, ifcGeometrySettings, duplicateIfcKeys } from '../core/ifc/ifc-model.mjs';
import { compareRevisionLinks } from './ifc-revision-links.js';
import { extractRvmRevisionElements, isRvmBytes, parseRvmToModelData } from '@edwall-3d/rvm-parser';
import {
  workerSource, isNavisworksBytes, NAVISWORKS_EXT_RE,
  parseNwdToModelData, extractNwdRevisionElements, estimateNwdComplexity, nwdComplexityError
} from '@edwall-3d/nwd-parser';
import { NAVISWORKS_CONVERSION_HINT } from './navisworks-conversion-hint.js';
import { nwdComplexityRefusal, normalizeNwdGeometryBudget } from './nwd-geometry-budget.js';
import { prepareNwdLod, simplifyNwdGeometry } from './nwd-lod.js';
import { openNwdSession } from '../core/nwd/nwd-session.mjs';
import { inspectNwdCoverage, resolveNwdRegistry, verifyNwdSelections } from '../core/nwd/nwd-coverage.mjs';
import { contentSha256 } from './nwd-content-hash.js';
import { inspectRevision } from '../core/nwd/nwd-revision-compare.mjs';
import { indexMetadata } from '../core/nwd/nwd-search-index.mjs';
import { readUsableIndexMeta,saveSearchIndex } from './nwd-search-storage.js';
import {
  readNwdSessionIndex, readFolderNwdSessionIndex, deleteFolderNwdSessionIndex, cacheNwdSessionIndex,
  INDEX_VERSION
} from './nwd-session-cache.js';
import {
  normalizeNwdDetail,
  planNwdLoad, createNwdAdoptTicket, adoptNwdBranch
} from './nwd-branch-adopt.js';
import { NWD_BRANCH_ALGORITHM, NWD_BRANCH_DESCRIPTOR_VERSION } from './nwd-branch-cache.js';

let nwSession = null;
let nwContentHash = null;
let nwPrepared = null;
let nwAdoptTicket = null;
let nwAdoptToken = 0;
const nwPreviewGeometry = new Map();
let nwTreeSearch = null;

let apiPromise = null;

// Resolve the requested LOD exactly as nwLoad always has: an unavailable
// simplifier falls back to full detail. nwAdoptPlan uses the same helper, so
// the persisted descriptor is keyed and checked against the effective LOD.
async function resolveNwdDetailLevel(requested) {
  let lod = normalizeNwdDetail(requested);
  if (lod < 1) { try { await prepareNwdLod(); } catch { lod = 1; } }
  return lod;
}

function resolveWasmUrl(target) {
  if (typeof target === 'string' && target) return target;
  throw new Error(t('ifcWorker.wasmPathMissing'));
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
    progress(t('ifcWorker.readingNwd'), 15);
    const nwBytes = workerSource(source);
    const tooBig = nwdComplexityError(estimateNwdComplexity(nwBytes));
    if (tooBig) throw tooBig;
    let modelData;
    try {
      modelData = parseNwdToModelData(nwBytes, { coordinateToOrigin });
    } catch (err) {
      throw new Error(t('ifcWorker.nwdParseFailed', { message: err.message, hint: NAVISWORKS_CONVERSION_HINT }));
    }
    progress(t('ifcWorker.preparingGeometry'), 80);
    return writer.finish(modelData);
  }
  if (await detectIsRvm(source, format)) {
    progress(t('ifcWorker.readingRvm'), 15);
    const rvmBytes = workerSource(source);
    const attBytes = attSource ? workerSource(attSource) : null;
    const modelData = parseRvmToModelData(rvmBytes, {
      attInput: attBytes, emitGeometry: writer.emitGeometry,
      coordinateToOrigin,
      circleSegments,
      onProgress: progress
    });
    progress(t('ifcWorker.preparingGeometry'), 80);
    return writer.finish(modelData);
  }

  const api = await getIfcApi(origin);
  const skipSet = new Set(excludeClasses.map((key) => key.toUpperCase()));
  const header = source instanceof Blob ? await source.slice(0, 4096).arrayBuffer() : source.slice(0, 4096);
  const settings = ifcGeometrySettings(header, circleSegments, coordinateToOrigin);
  let lastReport = 0;
  let bytesRead = 0;
  const reader = source instanceof Blob ? workerSource(source) : null;
  progress(t('ifcWorker.readingIfcStructure'), reader ? 20 : null);
  const modelId = reader
    ? api.OpenModelFromCallback((offset, size) => {
        const bytes = reader.subarray(offset, offset + size);
        bytesRead = Math.max(bytesRead, offset + bytes.byteLength);
        if (performance.now() - lastReport >= 200) {
          lastReport = performance.now();
          progress(t('ifcWorker.readingIfcStructure'), 20 + 23 * Math.min(1, bytesRead / source.size));
        }
        return bytes;
      }, settings)
    : api.OpenModel(new Uint8Array(source), settings);
  if (modelId < 0) throw new Error(t('ifcWorker.ifcReadFailed'));

  try {
    progress(t('ifcWorker.readingIfcProperties'), 45);
    const model = readIfcModel(api, modelId, { skipSet, progress, emitGeometry: writer.emitGeometry });
    progress(t('ifcWorker.preparingGeometry'), 80);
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
      throw new Error(t('ifcWorker.nwdParseFailed', { message: err.message, hint: NAVISWORKS_CONVERSION_HINT }));
    }
  }
  if (/\.rvm$/i.test(file.name || '') || isRvmBytes(bytes)) {
    return extractRvmRevisionElements(bytes);
  }
  const api = await getIfcApi(origin);
  const model = api.OpenModel(bytes);
  if (model < 0) throw new Error(t('ifcAuditWorker.readFailed', { file: file.name }));
  try {
    const duplicateKeys = duplicateIfcKeys(api, model);
    const ids = api.GetLineIDsWithType(model, IFCELEMENT, true);
    const values = [];
    for (let i = 0; i < ids.size(); i++) {
      const line = api.GetLine(model, ids.get(i));
      const id = duplicateKeys.get(ids.get(i)) || line?.GlobalId?.value;
      if (id) values.push({ id, duplicate: duplicateKeys.has(ids.get(i)), tag: line.Tag?.value, name: line.Name?.value });
    }
    if (!values.length) throw new Error(t('ifcAuditWorker.noGlobalIds', { file: file.name }));
    return values;
  } finally {
    api.CloseModel(model);
  }
}

self.onmessage = async (event) => {
  const { id, type, wasmUrl: wasmTarget, payload } = event.data || {};
  try {
    if (type === 'fingerprint') {
      self.postMessage({ id, ok:true, result:await contentSha256(payload.source) });
      return;
    }
    if (type === 'mesh') {
      const progress = (message, percent) => self.postMessage({ id, progress: { message, percent } });
      const { p3dm, stats } = await parseMesh(payload, wasmTarget, progress);
      self.postMessage({ id, ok: true, result: { p3dm, stats } });
      return;
    }
    if (type === 'audit') {
      const a = await readRevision(wasmTarget, payload.before);
      const b = await readRevision(wasmTarget, payload.after);
      self.postMessage({ id, ok: true, result: compareRevisionLinks(payload.tags, a, b) });
      return;
    }
    if(type==='nwBuildSearchIndex') {
      if(!nwSession || nwContentHash!==payload.revision) throw new Error(t('ifcWorker.modelContentChanged'));
      const meta=await readUsableIndexMeta(nwContentHash);
      const result=meta?{...meta,cache:'indexeddb'}:await saveSearchIndex(nwContentHash,indexMetadata(
        nwSession.visitSearchMetadata,percent=>self.postMessage({id,progress:{message:t('ifcWorker.indexingNwd'),percent}})));
      self.postMessage({id,ok:true,result});
      return;
    }
    if (type === 'nwCoverage') {
      const source = payload.source && workerSource(payload.source);
      const session = source ? openNwdSession(source) : nwSession;
      if (!session) throw new Error(t('ifcWorker.nwdSessionMissing'));
      const hash = source ? await contentSha256(payload.source) : nwContentHash;
      self.postMessage({ id, ok: true, result: inspectNwdCoverage(session, payload.query,hash) });
      return;
    }
    if (type === 'nwVerifySelections') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({ id, ok: true, result: verifyNwdSelections(nwSession, payload.candidates,nwContentHash) });
      return;
    }
    if (type === 'nwRevisionSnapshot') {
      const source = payload.source && workerSource(payload.source);
      const hash = source ? await contentSha256(payload.source) : nwContentHash;
      if (hash !== payload.query.model.sha256) throw new Error(t('ifcWorker.releaseChanged'));
      const session = source ? openNwdSession(source) : nwSession;
      self.postMessage({ id,ok:true,result:inspectRevision(session,payload.query) });
      return;
    }
    if (type === 'nwRevisionGeometry') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({id,ok:true,result:nwSession.revisionGeometry(payload.rows)});
      return;
    }
    if (type === 'nwOpen') {
      nwPreviewGeometry.clear();
      nwAdoptTicket = null;
      nwAdoptToken = 0;
      const progress = (message, percent) => self.postMessage({ id, progress: { message, percent } });
      const bytes = workerSource(payload.source);
      const persistentCache = payload.persistentCache !== false;
      const projectFolder = persistentCache && payload.projectFolder && typeof payload.projectFolder.getDirectoryHandle === 'function'
        ? payload.projectFolder : null;
      const estimate = estimateNwdComplexity(bytes);
      const selectedBudget = normalizeNwdGeometryBudget(payload.maxTriangles);
      const refusal = nwdComplexityRefusal(estimate, selectedBudget);
      // Oversize files open as a tree first. Geometry is only decoded on an explicit
      // per-branch request and remains capped by the session triangle budget.
      const largeMetadataBudget = Boolean(refusal);
      nwContentHash = await contentSha256(payload.source, fraction =>
        progress(t('ifcWorker.checkingNwdContent'), 3 * fraction));
      if (persistentCache) progress(t('ifcWorker.checkingNwdIndex'), 3);
      const options = { onProgress: progress, spatialIndex: payload.spatialIndex };
      let session;
      let indexCache = 'rebuilt';
      if (projectFolder) {
        // The project-folder copy is portable with the project and preferred
        // over the origin-bound IndexedDB copy. A corrupt entry is dropped by
        // the reader and the IndexedDB copy is tried next.
        const cachedIndex = await readFolderNwdSessionIndex(projectFolder, nwContentHash, bytes.byteLength).catch(() => null);
        if (cachedIndex) {
          try {
            session = openNwdSession(bytes, { ...options, cachedIndex, largeMetadataBudget });
            indexCache = 'folder';
          } catch {
            session = undefined;
            await deleteFolderNwdSessionIndex(projectFolder, nwContentHash).catch(() => {});
          }
        }
      }
      if (persistentCache && !session) {
        const cachedIndex = await readNwdSessionIndex(nwContentHash, bytes.byteLength).catch(() => null);
        if (cachedIndex) {
          try {
            session = openNwdSession(bytes, { ...options, cachedIndex, largeMetadataBudget });
            indexCache = 'indexeddb';
          } catch {
            // A failed restoration can be rebuilt directly from the verified model bytes.
          }
        }
      }
      let index;
      if (!session) {
        try {
          const onIndex = persistentCache ? value => { index = value; } : undefined;
          session = openNwdSession(bytes, { ...options, onIndex, largeMetadataBudget });
        } catch (error) {
          if (refusal) {
            const failure = new Error('Navisworks model is too large for the current EDWall-3D geometry budget.');
            failure.code = refusal.code;
            failure.details = refusal.details;
            throw failure;
          }
          throw new Error(t('ifcWorker.nwdOpenFailed', { message: error.message, hint: NAVISWORKS_CONVERSION_HINT }));
        }
      }
      nwSession = session;
      nwTreeSearch = null;
      self.postMessage({ id, ok: true, result: {
        stats: nwSession.stats, contentHash:nwContentHash, coordinationMatrix: nwSession.coordinationMatrix,
        cap: selectedBudget, branchCap: selectedBudget,
        overBudget: largeMetadataBudget, estimatedTriangles: estimate?.estTriangles || 0,
        indexCache
      } });
      if (persistentCache && index) void cacheNwdSessionIndex(nwContentHash, bytes.byteLength, index, { folder: projectFolder })
        .then((saved) => {
          if (saved && !saved.indexeddb && !saved.folder) {
            console.debug('NWD index cache: no persistent destination accepted the index');
          }
        })
        .catch((error) => {
          console.debug('NWD index cache:', error?.name || 'Write failed');
        });
      return;
    }
    if (type === 'nwAdoptPlan') {
      // Compute the selection nwLoad would make without decoding a record.
      // The cache lookup uses this exact plan; nwAdopt below re-plans and
      // requires the same ids before committing any loaded state.
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      if (nwPrepared) throw new Error(t('ifcWorker.nwdGeometryAlreadyLoading'));
      const lod = await resolveNwdDetailLevel(payload?.lod);
      const ticket = createNwdAdoptTicket({
        session: nwSession, payload: payload || {}, lod, token: ++nwAdoptToken, contentHash: nwContentHash
      });
      nwAdoptTicket = ticket.ids.length ? ticket : null;
      self.postMessage({ id, ok: true, result: {
        token: ticket.token, adoptable: ticket.ids.length > 0,
        ids: ticket.ids, lod, sourceTriangles: ticket.sourceTriangles,
        sourceCosts: ticket.sourceCosts, guids: ticket.guids
      } });
      return;
    }
    if (type === 'nwAdopt') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      if (nwPrepared) throw new Error(t('ifcWorker.nwdGeometryAlreadyLoading'));
      const ticket = nwAdoptTicket;
      nwAdoptTicket = null;
      const adopted = adoptNwdBranch({
        session: nwSession, ticket, payload: payload || {}, contentHash: nwContentHash,
        expected: { algorithm: NWD_BRANCH_ALGORITHM, descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION, indexVersion: INDEX_VERSION }
      });
      if (ticket?.preview) for (const elementId of ticket.ids) nwPreviewGeometry.set(elementId, ticket.preview);
      self.postMessage({ id, ok: true, result: {
        loadedTriangles: adopted.loadedTriangles, adopted: true, ids: adopted.ids
      } });
      return;
    }
    if (type === 'nwLoad') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      if (nwPrepared) throw new Error(t('ifcWorker.nwdGeometryAlreadyLoading'));
      nwAdoptTicket = null;
      const lod = await resolveNwdDetailLevel(payload?.lod);
      const plan = planNwdLoad(nwSession, payload || {});
      nwPrepared = {
        ...plan.selection, preview: payload?.preview ?? 0, lod, done: false,
        sourceTriangles: plan.sourceTriangles, sourceCosts: plan.sourceCosts
      };
    }
    if (type === 'nwLoad' || type === 'nwNext') {
      if (!nwPrepared || nwPrepared.done) throw new Error(t('ifcWorker.noActiveNwdLoad'));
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
        const geometry = nwPrepared.lod < 1 ? simplifyNwdGeometry(value.geometry, nwPrepared.lod) : value.geometry;
        const {verts, inds} = geometry;
        bytes += verts.byteLength + inds.byteLength;
        batch.push(geometry === value.geometry ? value : { ...value, geometry });
        transfer.push(verts.buffer, inds.buffer);
      }
      // The final batch carries the exact plan identity the viewer persists
      // after nwCommit: effective LOD (simplifier may fall back to 1), the
      // ordered selected element ids and their original source triangle cost.
      const planIdentity = model ? {
        lod: nwPrepared.lod, ids: nwPrepared.ids, sourceTriangles: nwPrepared.sourceTriangles,
        sourceCosts: nwPrepared.sourceCosts
      } : {};
      self.postMessage({ id, ok: true, result: { batch, model, ...planIdentity } }, transfer);
      return;
    }
    if (type === 'nwCommit' || type === 'nwDiscard') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      nwAdoptTicket = null;
      if (type === 'nwCommit' && nwPrepared) {
        if (!nwPrepared.done) throw new Error(t('ifcWorker.nwdGeometryIncomplete'));
        nwSession.commitLoad(nwPrepared.ids, payload?.effectiveTriangles);
        if (nwPrepared.preview) for (const id of nwPrepared.ids) nwPreviewGeometry.set(id,nwPrepared.preview);
      }
      nwPrepared = null;
      self.postMessage({ id, ok: true, result: { loadedTriangles: nwSession.loadedTriangles } });
      return;
    }
    if (type === 'nwUnload') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      nwAdoptTicket = null;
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
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      const { parentId = 0, offset = 0, limit = 200, filterId } = payload || {};
      if (filterId != null) {
        if (nwTreeSearch?.id !== filterId) throw new Error(t('ifcWorker.searchResultsChanged'));
        self.postMessage({ id, ok: true, result: nwTreeSearch.filter.page(parentId, offset, limit) });
        return;
      }
      const nodes = nwSession.treeChildren(parentId, offset, limit);
      const nextOffset = offset + nodes.length;
      self.postMessage({ id, ok: true, result: { nodes, nextOffset: nextOffset < nwSession.childCount(parentId) ? nextOffset : null } });
      return;
    }
    if (type === 'nwSearch') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      const { query, extraIds, geometryOnly, attribute } = payload;
      nwTreeSearch = query || attribute ? { id, filter: nwSession.filterTree(query, extraIds, geometryOnly, attribute) } : null;
      self.postMessage({ id, ok: true, result: {
        filterId: nwTreeSearch?.id, count: nwTreeSearch?.filter.count ?? 0,
        geometryCount: nwTreeSearch?.filter.geometryCount ?? 0, firstId: nwTreeSearch?.filter.firstId ?? null
      } });
      return;
    }
    if (type === 'nwSearchGeometry') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      const { filterId, extraIds, maxTriangles, elements } = payload;
      if (filterId != null && nwTreeSearch?.id !== filterId) throw new Error(t('ifcWorker.searchResultsChanged'));
      const filter = filterId == null ? nwSession.filterTree('', extraIds) : nwTreeSearch.filter;
      const plan = filter.geometryPlan(maxTriangles, elements);
      self.postMessage({ id, ok: true, result: plan });
      return;
    }
    if (type === 'nwMatchNames') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({ id, ok: true, result: nwSession.matchTreeNames(payload.names) });
      return;
    }
    if (type === 'nwReportNeighborhood') {
      const { box, selectedIds, all, alignment } = payload;
      self.postMessage({ id, ok: true, result: nwSession.reportNeighborhood(box, selectedIds, undefined, all, alignment) });
      return;
    }
    if (type === 'nwRegistryNodes') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({ id, ok: true, result: resolveNwdRegistry(nwSession, payload.rows, nwContentHash) });
      return;
    }
    if (type === 'nwMatchImportedTags') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({ id, ok: true, result: nwSession.matchImportedTags(payload.codes, payload.branch, payload.stage) });
      return;
    }
    if (type === 'nwFindBranches') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({ id, ok: true, result: nwSession.findBranches(payload.query) });
      return;
    }
    if (type === 'nwStates') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({ id, ok: true, result: payload.ids.map(payload.includeTree ? nwSession.treeNode : nwSession.nodeState) });
      return;
    }
    if (type === 'nwProperties') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({ id, ok: true, result: nwSession.nodeProperties(payload.nodeId) });
      return;
    }
    if (type === 'nwExportNodes') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      self.postMessage({ id, ok: true, result: nwSession.exportNodes(payload.ids) });
      return;
    }
    if (type === 'nwSelection') {
      if (!nwSession) throw new Error(t('ifcWorker.nwdSessionMissing'));
      const { id: nodeId, includePath, filterId } = payload;
      self.postMessage({ id, ok: true, result: {
        guids: nwSession.loadedGuids(nodeId),
        ...(includePath && { path: nwSession.treePath(nodeId) }),
        ...(filterId != null && { inSearch: nwTreeSearch?.id === filterId && nwTreeSearch.filter.contains(nodeId) })
      } });
      return;
    }
    throw new Error(t('ifcWorker.unknownCommand', { type }));
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error), code: error?.code, details: error?.details });
  }
};
