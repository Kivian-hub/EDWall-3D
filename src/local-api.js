import { textT as t } from './text-i18n.js';
import {evaluate as evaluateSoma} from './soma-mask.js';
import initSqlJs from 'sql.js/dist/sql-wasm-browser.js';
import { sqlWasmResource } from './sql-wasm-resource.js';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { createCatalog } from '../core/catalog/catalog-core.mjs';
import { schemaVersion } from '../core/catalog/schema-version.mjs';
import { createApiRouter } from '../server/api-routes.mjs';
import { createNwdCoverageReader } from '../core/nwd/nwd-coverage.mjs';
import { createNwdRevisionService } from '../core/nwd/nwd-revisions.mjs';
import { contentSha256 } from './nwd-content-hash.js';
import { createNwdSessionWorker } from './ifc-worker-client.js';
import { TagSetError } from '../core/catalog/tag-sets.mjs';
import { registerLocalHandler } from './transport.js';
import { netFetch } from './network-runtime.js';
import { createProjectStore, modelRevisionOf } from './project-store.js';
import { createCachedDocumentBlobStore } from './document-blob-store.js';
import { decodeDocumentBinary } from '../core/documents/document-binary.mjs';
import { projectArchiveFilename } from './project-archive.js';
import { createSqliteExportMirror } from './sqlite-export-mirror.js';
import { defaultP3dmOptionsForModel } from './p3dm-cache-profile.js';
import { createPortableDatasetPublisher } from './portable-dataset-publisher.js';
import { isAttBytes, isRvmBytes } from '@edwall-3d/rvm-parser';
import { isNavisworksBytes, navisworksFormatFromName } from '@edwall-3d/nwd-parser';

let sqlPromise = null;

// A Blob worker cannot resolve a relative Vite asset URL against its own
// location, so the page passes an absolute URL (or the portable data: URL).
function sqlWorkerWasmUrl() {
  if (typeof window !== 'undefined' && window.location) {
    return new URL(sqlWasmResource(), window.location.href).href;
  }
  return sqlWasmResource();
}

function decodeDataUrlBase64(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const b64 = dataUrl.slice(comma + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getSqlJs() {
  if (!sqlPromise) {
    sqlPromise = (async () => {
      const sqlWasmUrl = sqlWasmResource();
      if (typeof sqlWasmUrl === 'string' && sqlWasmUrl.startsWith('data:')) {
        return initSqlJs({ wasmBinary: decodeDataUrlBase64(sqlWasmUrl) });
      }
      return initSqlJs({ locateFile: () => sqlWasmUrl });
    })();
  }
  return sqlPromise;
}

// Search indexes are optional in the local demo: load their worker only when a
// search or dataset snapshot actually needs one.
function createLazyNwdSearch(list, readSource, sessionFor) {
  let servicePromise = null;
  let closed = false;
  const service = () => {
    servicePromise ??= import('./nwd-search-runtime.js').then(module =>
      module.createBrowserNwdSearch(list, readSource, sessionFor));
    return servicePromise;
  };
  return {
    async search(params) {
      if (closed) throw new Error(t('localApi.nwdSearchClosed'));
      return (await service()).search(params);
    },
    close() {
      closed = true;
      if (servicePromise) void servicePromise.then(active => active.close()).catch(() => {});
    }
  };
}

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};

function projectOpenError(key) {
  return Object.assign(new Error(t(key)), { projectOpenKey: key });
}

// Check a disposable in-memory database before switching storage, draining
// the current save queue or closing the current catalog. Integrity alone
// doesn't guarantee that this is an EDWall project with a usable schema.
async function validateProjectDatabase(bytes) {
  const SQL = await getSqlJs();
  let probe;
  try {
    probe = openSqlJsDatabase(SQL, bytes);
    if (probe.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
        !probe.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tags'").get()) {
      throw projectOpenError('localApi.projectDbDamaged');
    }
    if (probe.prepare('PRAGMA user_version').get().user_version > schemaVersion) {
      throw projectOpenError('localApi.newerProject');
    }
    createCatalog(probe, { documentBlobStore: createCachedDocumentBlobStore() });
  } catch (error) {
    if (error.projectOpenKey) throw error;
    throw projectOpenError('localApi.projectDbDamaged');
  } finally {
    probe?.close();
  }
}

export function createLocalPortalRuntime({ activeNwdSession = () => null } = {}) {
  const store = createProjectStore({ validateDatabase: validateProjectDatabase });
  const publisher = createPortableDatasetPublisher(store, { getSqlJs });
  let catalog = null;
  let documentBlobStore = null;
  let sharedRouter = null;
  let nwdSearch;
  let modelListCache = []; // [{ id, name, filename, sizeBytes, url, builtin }]
  const modelIds = new Map();
  let nextModelId = 0;
  let ready = false;
  let exportMirror = null;
  let reportModel;
  let hydrateReportTag;
  let cacheBytes = 0;
  let lastModelSignature = null;

  async function refreshModelsIndex() {
    const files = await store.listModelFiles();
    const signature = files.map((file) => modelRevisionOf(file)).join('\n');
    if (signature !== lastModelSignature) {
      lastModelSignature = signature;
      try { await store.syncP3dmCache(files); } catch {}
    }
    let cacheEntries = [];
    try { cacheEntries = await store.listP3dmCache(); } catch {}
    cacheBytes = cacheEntries.reduce((sum, entry) => sum + (Number(entry.bytes) || 0), 0);
    modelListCache = files.map((f, idx) => {
      if (!modelIds.has(f.filename)) modelIds.set(f.filename, ++nextModelId);
      const id = modelIds.get(f.filename);
      const hasAtt = Boolean(f.attFilename);
      const revision = modelRevisionOf(f);
      const options = defaultP3dmOptionsForModel(f.format, f.sizeBytes);
      const cached = cacheEntries.find((entry) =>
        entry.modelFilename === f.filename && entry.revision === revision && entry.options === options) || null;
      return {
        id,
        name: f.name,
        filename: f.filename,
        format: f.format || navisworksFormatFromName(f.filename) || (/\.rvm$/i.test(f.filename) ? 'rvm' : 'ifc'),
        hasAtt,
        attFilename: f.attFilename || '',
        attSizeBytes: f.attSizeBytes || 0,
        attLastModified: f.attLastModified || 0,
        attUrl: hasAtt ? '/api/models/' + id + '/att' : '',
        sizeBytes: f.sizeBytes,
        revision,
        meshStatus: cached ? 'ready' : 'client',
        meshSizeBytes: cached ? (cached.bytes || 0) : 0,
        url: '/api/models/' + id + '/file',
        meshUrl: cached ? '/api/models/' + id + '/mesh?key=' + encodeURIComponent(cached.key) : '',
        builtin: idx === 0
      };
    });
    if (reportModel) modelListCache.unshift(reportModel);
    return modelListCache;
  }

  function currentProjectMeta() {
    const st = store.getState();
    const activeFile = catalog?.nwdRevisions.latest()?.after.model;
    const firstModel = modelListCache.find(m=>m.filename===activeFile) || modelListCache[0];
    return {
      name: st.projectName || t('localApi.localProject'),
      schema: 'Portable · SQLite',
      modelUrl: firstModel ? firstModel.url : '',
      portable: true
    };
  }

  async function openCatalogFromBytes(bytes, name, reportTags) {
    const SQL = await getSqlJs();
    ready = false;
    lastModelSignature = null;
    cacheBytes = 0;
    modelIds.clear();
    nextModelId = 0;
    modelListCache = [];
    nwdSearch?.close();
    if (catalog) {
      try { catalog.close(); } catch {}
    }
    exportMirror = null;
    // The synchronous catalog connection stays on this thread. The mirror
    // records its writes and owns the expensive snapshot export in a worker.
    exportMirror = createSqliteExportMirror(openSqlJsDatabase(SQL, bytes || undefined), {
      wasmUrl: sqlWorkerWasmUrl(),
      snapshotBytes: bytes || null
    });
    const db = exportMirror.db;
    const storedDocumentBlobs = await store.listDocumentBlobs();
    documentBlobStore = createCachedDocumentBlobStore(storedDocumentBlobs, (checksum, bytes) => store.writeDocumentBlob(checksum, bytes));
    catalog = createCatalog(db, { seedData: null, documentBlobStore });
    await documentBlobStore.flush();
    if (reportTags) {
      const tag = db.prepare('INSERT INTO tags (code,display_name,ifc_name,ifc_class,category,storey,module,pbs,discipline,attributes_json,excel_attributes_json,excel_source,links_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
      const geometry = db.prepare('INSERT OR IGNORE INTO tag_geometry (global_id,tag_code) VALUES (?,?)');
      db.exec('BEGIN');
      try {
        for (const row of reportTags) {
          tag.run(row.code, row.displayName || '', row.ifcName || row.name || row.code, row.ifcClass || 'NWD',
            row.category || row.kind || '', row.storey || '', row.module || row.branch || '', row.pbs || '', row.discipline || '',
            JSON.stringify(row.attributes || {}), JSON.stringify(row.excelAttributes || []), row.excelSource || '', JSON.stringify(row.links || []));
          for (const guid of row.geometryIds || []) geometry.run(guid, row.code);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      if (reportModel.format === 'ifc') {
        const hydrated = new Set();
        const details = db.prepare('UPDATE tags SET attributes_json=?, excel_attributes_json=?, excel_source=?, links_json=? WHERE code=?');
        hydrateReportTag = async pathname => {
          const code = decodeURIComponent(pathname.slice('/api/tags/'.length));
          if (hydrated.has(code)) return;
          const response = await netFetch(pathname, { purpose: 'report-original-hydration', connectorId: 'report-viewer' });
          if (!response.ok) return;
          const row = await response.json();
          if (row.code !== code || hydrated.has(code)) return;
          details.run(JSON.stringify(row.attributes || {}), JSON.stringify(row.excelAttributes || []),
            row.excelSource || '', JSON.stringify(row.links || []), code);
          hydrated.add(code);
        };
      }
    }
    const readNwdCoverage = createNwdCoverageReader(
      async () => (await refreshModelsIndex()).filter(m => ['nwd', 'nwc'].includes(m.format)),
      async (model, query) => {
        const session = activeNwdSession(model.url);
        if (session?.sourceRevision === model.revision) return session.worker.call('nwCoverage', { query });
        const source = await store.readModelFile(model.filename);
        const worker = createNwdSessionWorker();
        try {
          return await worker.call('nwCoverage', { source, query });
        } finally { worker.close(); }
      }
    );
    const digests = new WeakMap();
    const revisions = createNwdRevisionService(catalog, async filename => {
      const entry = (await refreshModelsIndex()).find(m => m.filename === filename && ['nwd','nwc'].includes(m.format));
      if (!entry) throw new TagSetError(404,t('localApi.releaseFileMissing'));
      const source = await store.readModelFile(entry.filename);
      // A File snapshot is immutable. A new snapshot must be hashed even when
      // external tools preserve the previous filename, size and modified time.
      if (!digests.has(source)) digests.set(source,await contentSha256(source));
      return {model:filename,size:source.size,sha256:digests.get(source),source,url:entry.url};
    }, async (model,query) => {
      const active = activeNwdSession(model.url);
      if (active?.contentHash === model.sha256) return active.worker.call('nwRevisionSnapshot',{query});
      const worker = createNwdSessionWorker();
      try { return await worker.call('nwRevisionSnapshot',{source:model.source,query}); }
      finally { worker.close(); }
    }, () => [...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,'0')).join(''));
    nwdSearch=createLazyNwdSearch(refreshModelsIndex,async model=>{
      if (reportModel?.url===model.url) {
        const response=await netFetch(model.url, { purpose: 'report-original-model', connectorId: 'report-viewer' });
        if(!response.ok) throw new Error(t('localApi.reportNwdUnavailable'));
        return response.blob();
      }
      return store.readModelFile(model.filename);
    },activeNwdSession);
    sharedRouter = createApiRouter({
      evaluateSoma,
      getDatasetSql: getSqlJs,
      nwdSearch,
      catalog,
      readNwdCoverage,
      nwdRevisions: revisions,
      publisher,
      getProject: currentProjectMeta,
      isPortable: true
    });
    await refreshModelsIndex();
    ready = true;
    return { name: name || store.getState().projectName, models: modelListCache };
  }

  function triggerAutosave() {
    if (!catalog || reportModel) return;
    const current = catalog;
    const mirror = exportMirror;
    store.scheduleSave(() => mirror ? mirror.exportBytes() : current.exportBytes());
  }

  async function handleLocalRequest({ method, pathname, searchParams, body, headers, rawBody }) {
    try {
      if (!ready || !catalog || !sharedRouter) {
        return { status: 503, json: { error: t('localApi.chooseProjectFolder') } };
      }

      // Network info (portable stub)
      if (pathname === '/api/network-info' && method === 'GET') {
        const models = await refreshModelsIndex();
        const ifcBytes = models.reduce((sum, m) => sum + (m.sizeBytes || 0), 0);
        return {
          status: 200,
          json: {
            portable: true,
            storage: { count: models.length, ifcBytes, meshBytes: cacheBytes }
          }
        };
      }

      // Backup ZIP in browser
      if (pathname === '/api/backup.zip' && method === 'GET') {
        const dbBytes = catalog.exportBytes();
        const zipBytes = await store.buildBackupZip(dbBytes, catalog.attachments.listAll());
        return {
          status: 200,
          bytes: zipBytes,
          contentType: 'application/zip',
          filename: projectArchiveFilename(store.getState().projectName)
        };
      }

      if (pathname === '/api/documents/binary' && method === 'POST') {
        try {
          const raw = rawBody instanceof Blob ? new Uint8Array(await rawBody.arrayBuffer()) : new Uint8Array(rawBody || []);
          const input = decodeDocumentBinary(raw);
          const added = catalog.documents.addBytes(input);
          await catalog.documents.flush?.();
          triggerAutosave();
          return { status: 201, json: added };
        } catch (error) { throw error instanceof TagSetError ? error : new TagSetError(400, error.message); }
      }

      // Models API (folder models/*.ifc|*.rvm + paired *.att + in-memory)
      if (pathname === '/model.ifc' && ['GET', 'HEAD'].includes(method)) {
        if (reportModel?.format === 'ifc') {
          const response = await netFetch(reportModel.url, { method, purpose: 'report-original-model', connectorId: 'report-viewer' });
          return { status: response.status, blob: await response.blob(), contentType: 'application/octet-stream' };
        }
        const models = await refreshModelsIndex();
        if (!models.length) return { status: 404, json: { error: t('localApi.noModel') } };
        const blob = await store.readModelFile(models[0].filename);
        return { status: 200, blob, modelRevision: models[0].revision, modelFilename: models[0].filename, contentType: 'application/octet-stream' };
      }

      if (pathname === '/api/models') {
        if (method === 'GET') {
          const models = await refreshModelsIndex();
          const ifcBytes = models.reduce((sum, m) => sum + (m.sizeBytes || 0) + (m.attSizeBytes || 0), 0);
          return {
            status: 200,
            json: {
              models,
              storage: { count: models.length, ifcBytes, meshBytes: cacheBytes }
            }
          };
        }
        if (method === 'POST') {
          const rawName = decodeURIComponent(headers['x-model-name'] || '').trim() || 'model.ifc';
          if (!(rawBody instanceof Blob || rawBody instanceof ArrayBuffer || ArrayBuffer.isView(rawBody))) {
            throw new TagSetError(400, t('localApi.modelBinaryExpected'));
          }
          const file = rawBody instanceof Blob ? rawBody : new Blob([rawBody]);
          const headBytes = new Uint8Array(await file.slice(0, 512).arrayBuffer());
          const headText = new TextDecoder('latin1').decode(headBytes.subarray(0, 256));
          let detectedFormat = '';
          if (headText.includes('ISO-10303-21')) detectedFormat = 'ifc';
          else if (isRvmBytes(headBytes)) detectedFormat = 'rvm';
          else if (isNavisworksBytes(headBytes)) detectedFormat = navisworksFormatFromName(rawName) || 'nwd';
          if (!detectedFormat) {
            return { status:400, json:{code:'MODEL_FORMAT_EXPECTED',error:t('localApi.modelFormatExpected')} };
          }
          const saved = await store.addModelFile(rawName, file, detectedFormat);
          const models = await refreshModelsIndex();
          const entry = models.find((m) => m.filename === saved.filename) || models[models.length - 1];
          return { status: 201, json: entry };
        }
      }

      const modelRoute = pathname.match(/^\/api\/models\/([1-9]\d*)(?:\/(file|mesh|status|preprocess|att))?$/);
      if (modelRoute) {
        const id = Number(modelRoute[1]);
        const sub = modelRoute[2];
        const entry = modelListCache.find((m) => m.id === id);
        if (!entry) return { status: 404, json: { error: t('localApi.modelNotFound') } };
        if (sub === 'file' && ['GET', 'HEAD'].includes(method)) {
          const blob = await store.readModelFile(entry.filename);
          const modelRevision = entry.filename.startsWith('mem/') ? entry.revision
            : modelRevisionOf({ ...entry, sizeBytes: blob.size, lastModified: blob.lastModified });
          return { status: 200, blob, modelRevision, modelFilename: entry.filename, contentType: 'application/octet-stream' };
        }
        if (sub === 'att') {
          if (['GET', 'HEAD'].includes(method)) {
            if (!entry.attFilename) return { status: 404, json: { error: t('localApi.attNotLinked') } };
            const blob = await store.readModelAttFile(entry.attFilename);
            return { status: 200, blob, contentType: 'text/plain; charset=utf-8' };
          }
          if (method === 'POST') {
            if (entry.format !== 'rvm') {
              throw new TagSetError(400, t('localApi.attOnlyRvm'));
            }
            if (!(rawBody instanceof Blob || rawBody instanceof ArrayBuffer || ArrayBuffer.isView(rawBody))) {
              throw new TagSetError(400, t('localApi.attTextExpected'));
            }
            const file = rawBody instanceof Blob ? rawBody : new Blob([rawBody]);
            const headBytes = new Uint8Array(await file.slice(0, 2048).arrayBuffer());
            if (!isAttBytes(headBytes)) {
              throw new TagSetError(400, t('localApi.avevaAttTextExpected'));
            }
            await store.setModelAttFile(entry.filename, file);
            const models = await refreshModelsIndex();
            const updated = models.find((m) => m.id === id) || entry;
            return { status: 200, json: updated };
          }
          if (method === 'DELETE') {
            if (entry.attFilename) await store.removeModelAttFile(entry.attFilename);
            const models = await refreshModelsIndex();
            const updated = models.find((m) => m.id === id) || entry;
            return { status: 200, json: updated };
          }
        }
        if (sub === 'mesh') {
          if (!['GET', 'HEAD'].includes(method)) return { status: 405, json: { error: t('localApi.methodNotSupported') } };
          let cacheEntries = [];
          try { cacheEntries = await store.listP3dmCache(); } catch {}
          const key = searchParams.get('key') || '';
          let cached = key ? cacheEntries.find((item) =>
            item.key === key && item.modelFilename === entry.filename && item.revision === entry.revision) : null;
          if (!cached) {
            const options = defaultP3dmOptionsForModel(entry.format, entry.sizeBytes);
            cached = cacheEntries.find((item) =>
              item.modelFilename === entry.filename && item.revision === entry.revision && item.options === options) || null;
          }
          if (!cached) return { status: 404, json: { error: t('localApi.noGeometryCache') } };
          try {
            const file = await store.readProjectCache(cached.key);
            if (!file) throw new Error(t('localApi.geometryCacheMissing'));
            const bytes = new Uint8Array(await new Response(
              file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
            if (bytes.byteLength < 24 || bytes[0] !== 0x50 || bytes[1] !== 0x33 || bytes[2] !== 0x44 || bytes[3] !== 0x4d) {
              throw new Error(t('localApi.notP3dm'));
            }
            return { status: 200, bytes, contentType: 'application/octet-stream', modelRevision: entry.revision, modelFilename: entry.filename };
          } catch {
            try { await store.deleteProjectCache(cached.key); } catch {}
            return { status: 404, json: { error: t('localApi.cacheDamaged') } };
          }
        }
        if (sub === 'status') {
          return { status: 200, json: entry };
        }
        if (!sub && method === 'DELETE') {
          await store.removeModelFile(entry.filename);
          await refreshModelsIndex();
          return { status: 200, json: { deleted: true } };
        }
      }

      // Attachments API (project/attachments/)
      if (pathname === '/api/attachments') {
        if (method === 'GET') {
          const entityType = searchParams.get('entityType') || 'tag';
          const entityId = searchParams.get('entityId') || '';
          return {
            status: 200,
            json: {
              attachments: catalog.attachments.list(entityType, entityId).map((a) => ({
                ...a, url: '/api/attachments/' + a.id + '/file'
              }))
            }
          };
        }
        if (method === 'POST') {
          const entityType = searchParams.get('entityType') || 'tag';
          const entityId = searchParams.get('entityId') || '';
          const originalName = decodeURIComponent(headers['x-file-name'] || 'file.bin').trim().slice(0, 180) || 'file.bin';
          const extMatch = originalName.toLowerCase().match(/(\.[a-z0-9]{1,8})$/);
          const ext = extMatch ? extMatch[1] : '.bin';
          if (!MIME_BY_EXT[ext]) {
            throw new TagSetError(400, t('localApi.allowedAttachments'));
          }
          const mimeType = MIME_BY_EXT[ext];
          const bytes = rawBody instanceof Blob
            ? new Uint8Array(await rawBody.arrayBuffer())
            : new Uint8Array(rawBody || []);
          const filename = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + '-' + Math.random().toString(36).slice(2)) + ext;
          await store.saveAttachment(filename, bytes, mimeType);
          const saved = catalog.attachments.add(entityType, entityId, originalName, filename, mimeType, bytes.byteLength);
          triggerAutosave();
          return { status: 201, json: { ...saved, url: '/api/attachments/' + saved.id + '/file' } };
        }
      }

      const attRoute = pathname.match(/^\/api\/attachments\/([1-9]\d*)(?:\/(file))?$/);
      if (attRoute) {
        const id = Number(attRoute[1]);
        if (attRoute[2] === 'file' && ['GET', 'HEAD'].includes(method)) {
          const entry = catalog.attachments.get(id);
          if (!entry) return { status: 404, json: { error: t('localApi.attachmentNotFound') } };
          const bytes = await store.readAttachment(entry.filename);
          return { status: 200, bytes, contentType: entry.mimeType, filename: entry.originalName };
        }
        if (!attRoute[2] && method === 'DELETE') {
          const removed = catalog.attachments.remove(id);
          await store.deleteAttachment(removed.filename);
          triggerAutosave();
          return { status: 200, json: { deleted: true } };
        }
      }

      // Shared catalog API routes
      if (pathname === '/api/excel-workbooks' && method === 'POST') {
        const file = rawBody instanceof Blob ? rawBody : new Blob([rawBody]);
        if (file.size > 50 * 1024 * 1024) throw new TagSetError(413, t('localApi.excelTooLarge'));
        const name = decodeURIComponent(headers['x-workbook-name'] || '');
        const saved = catalog.excelTables.addWorkbook(name, new Uint8Array(await file.arrayBuffer()));
        triggerAutosave();
        return { status: 201, json: saved };
      }
      if (hydrateReportTag && /^\/api\/tags\/[^/]+$/.test(pathname)) await hydrateReportTag(pathname);
      if (reportModel && (pathname.startsWith('/api/soma') || pathname.startsWith('/api/documents/register'))) return {status:403,json:{error:t('localApi.readOnlyShowcase')}};
      const change = method==='POST' && ['/api/soma/apply','/api/soma/choose'].includes(pathname);
      const previous = change && catalog.exportBytes();
      const result = await sharedRouter({ method, pathname, searchParams, body,portalUrl:window.location.href });
      if (change && result?.status===200) {
        try {
          const bytes=catalog.exportBytes();
          await store.flushSave(()=>bytes);
        } catch (error) {
          await openCatalogFromBytes(previous,store.getState().projectName);
          await refreshModelsIndex();
          ready=true;
          throw new TagSetError(409,t('localApi.standardRolledBack', { message: error.message }));
        }
        return result;
      }
      if (result) {
        if (!['GET', 'HEAD'].includes(method) && result.status >= 200 && result.status < 300) {
          // Don't trigger autosave on read-only POST queries
          const readOnlyPosts = new Set(['/api/soma/preview','/api/tag-query', '/api/export/tags.xlsx', '/api/export/audit.xlsx','/api/nwd-revisions/compare','/api/datasets/preview','/api/ew03/scene/filter']);
          if (!readOnlyPosts.has(pathname) && (body?.save || !/^\/api\/excel-tables\/\d+$/.test(pathname))) {
            triggerAutosave();
          }
        }
        return result;
      }

      return { status: 404, json: { error: t('localApi.routeNotFound', { pathname }) } };
    } catch (error) {
      if (error instanceof TagSetError) return { status: error.status, json: { error: error.message } };
      console.error('Local API error:', error);
      return { status: 500, json: { error: error.message || t('localApi.localDatabaseError') } };
    }
  }

  // Opening a project is exclusive. Do not redirect a request that was issued
  // by an earlier screen into the next project's database or directory.
  let switching = false;
  let active = 0;
  let savingStandard = false;
  let onIdle;
  async function withActiveOperation(action) {
    active++;
    try { return await action(); }
    finally {
      active--;
      if (!active) onIdle?.();
    }
  }
  registerLocalHandler(async request => {
    if (switching) return { status: 409, json: { error: t('localApi.projectOpening') } };
    if (savingStandard) return { status: 409, json: { error: t('localApi.waitProjectSave') } };
    const change = request.method === 'POST' && ['/api/soma/apply','/api/soma/choose'].includes(request.pathname);
    const handle = () => handleLocalRequest(request);
    if (!change) return withActiveOperation(handle);

    savingStandard = true;
    try {
      // Drain operations already using this project before taking a rollback snapshot.
      if (active) await new Promise(resolve => { onIdle = resolve; });
      return await handle();
    } finally {
      onIdle = undefined;
      savingStandard = false;
    }
  });

  const runtime = {
    store,
    get isReady() { return ready; },
    getCatalog: () => catalog,
    // History writes are synchronous. Keep the same project and Standard
    // rollback boundaries as the local request handler.
    updateJournal(expected, action) {
      if (!ready || !catalog || catalog !== expected || switching) throw new Error(t('exchange.changed'));
      if (reportModel) throw new Error(t('localApi.readOnlyShowcase'));
      if (savingStandard) throw new Error(t('localApi.waitProjectSave'));
      const result = action(catalog.db);
      triggerAutosave();
      return result;
    },
    getSqlJs,
    async openReport(model, tags) {
      reportModel = { ...model, id: 0, builtin: true, meshStatus: 'client' };
      await store.openInMemory({ name: model.name });
      return openCatalogFromBytes(null, model.name, tags);
    },
    async openFolder() {
      const { dbBytes, name } = await store.pickFolder();
      return openCatalogFromBytes(dbBytes, name);
    },
    async resumeFolder() {
      const { dbBytes, name } = await store.resumeSavedFolder();
      return openCatalogFromBytes(dbBytes, name);
    },
    async openRecentFolder(index) {
      const { dbBytes, name } = await store.openRecentFolder(index);
      return openCatalogFromBytes(dbBytes, name);
    },
    probeOpfs: () => store.probeOpfs(),
    async openOpfs() {
      const { dbBytes, name } = await store.openOpfs();
      return openCatalogFromBytes(dbBytes, name);
    },
    async resumeOpfs() {
      const { dbBytes, name } = await store.openOpfs();
      return openCatalogFromBytes(dbBytes, name);
    },
    async openEmptyProject(name = t('localApi.newProject')) {
      const { dbBytes } = await store.openInMemory({ name, dbBytes: null });
      return openCatalogFromBytes(dbBytes, name);
    },
    async openDemo({ name = 'EDWall-3D Live Demo', dbBytes, models = [], registry = [] } = {}) {
      if (!dbBytes?.length) throw new Error(t('localApi.demoDbNotLoaded'));
      await store.openInMemory({ name, dbBytes });
      for (const entry of models) {
        const file = entry.file instanceof Blob
          ? new File([entry.file], entry.filename, { type: entry.file.type || 'application/octet-stream' })
          : entry.file;
        await store.addModelFile(entry.filename, file);
      }
      for (const entry of registry) {
        const file = entry.file instanceof Blob
          ? new File([entry.file], entry.filename, { type: entry.file.type || 'application/octet-stream' })
          : entry.file;
        await store.saveRegistryFile(file);
      }
      return openCatalogFromBytes(dbBytes, name);
    },
    async openSqliteFile(file) {
      if (/\.zip$/i.test(file.name)) {
        const restored = await store.restoreBackup(await file.arrayBuffer(), validateProjectDatabase);
        return openCatalogFromBytes(restored.dbBytes,restored.name);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const name = file.name.replace(/\.(sqlite|db)$/i, '');
      await validateProjectDatabase(bytes);
      await store.openInMemory({ name, dbBytes: bytes });
      return openCatalogFromBytes(bytes, name);
    },
    async openIdbSnapshot() {
      const snap = await store.loadIdbSnapshot();
      if (!snap) throw new Error(t('localApi.noSnapshot'));
      await validateProjectDatabase(snap.dbBytes);
      await store.openInMemory({ name: snap.name, dbBytes: snap.dbBytes });
      await store.setDocumentBlobs(snap.documentBlobs || []);
      return openCatalogFromBytes(snap.dbBytes, snap.name);
    },
    async saveNow() {
      if (!catalog) return;
      const current = catalog;
      const mirror = exportMirror;
      await store.flushSave(() => mirror ? mirror.exportBytes() : current.exportBytes());
    },
    getExportDiagnostics: () => exportMirror ? exportMirror.diagnostics() : null,
    downloadSqlite() {
      if (!catalog) return;
      const bytes = catalog.exportBytes();
      const name = (store.getState().projectName || 'project').replace(/[\\/:*?"<>|]/g, '_') + '.sqlite';
      store.downloadBytes(bytes, name, 'application/x-sqlite3');
    },
    async downloadBackupZip() {
      if (!catalog) return;
      const bytes = await store.buildBackupZip(catalog.exportBytes(), catalog.attachments.listAll());
      store.downloadBytes(bytes, projectArchiveFilename(store.getState().projectName), 'application/zip');
    }
  };
  for (const key of ['openReport','openFolder','resumeFolder','openRecentFolder','openOpfs','resumeOpfs','openEmptyProject','openDemo','openSqliteFile','openIdbSnapshot']) {
    const open = runtime[key];
    runtime[key] = async (...args) => {
      if (switching || active || savingStandard) throw projectOpenError('localApi.waitOperation');
      switching = true;
      try { return await open(...args); }
      finally { switching = false; }
    };
  }
  for (const key of ['saveNow','downloadBackupZip']) {
    const action = runtime[key];
    runtime[key] = async (...args) => {
      if (switching || !ready) throw new Error(t('localApi.openProjectFirst'));
      if (savingStandard) throw new Error(t('localApi.waitProjectSave'));
      return withActiveOperation(() => action(...args));
    };
  }
  return runtime;
}
