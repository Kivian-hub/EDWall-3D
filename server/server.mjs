import './env-compat.mjs';
import { installLocalSockets } from './local-sockets.mjs';
import { once } from 'node:events';
import { channel } from 'node:diagnostics_channel';
import { executeIntent, intentConflict } from './request-intent.mjs';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { isLocalIPv4, localFilePath, localOrigin, portalCsp } from './local-policy.mjs';
import { legacyDataDirectoryCandidates, resolveDataDirectory } from './data-directory.mjs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGunzip, createGzip, gzipSync } from 'node:zlib';
import { formatTranslation } from '../src/locale-core.js';
import { buildArchive, archiveLimit } from './project-backup.mjs';
import { backup } from 'node:sqlite';

import { openCatalog } from '../core/catalog/catalog.mjs';
import { httpErrorCode, TagSetError } from '../core/catalog/tag-sets.mjs';
import { excelLimits } from '../core/excel/excel-registry.mjs';
import { documentLimits } from '../core/documents/document-limits.mjs';
import { decodeDocumentBinary } from '../core/documents/document-binary.mjs';
import { createNodeDocumentBlobStore } from '../core/documents/document-blob-store.mjs';
import { createMeshCacheManager } from '../core/ifc/ifc-mesh-cache.mjs';
import { detectNetworkInterfaces, isPrivateLanIpv4, loadNetworkConfig, saveNetworkConfig } from './network-config.mjs';
import { loadServerNetworkPolicy, serverNetworkPolicyPath as serverNetworkPolicyFile } from './network-policy-file.mjs';
import { connectHub, modelSource } from './hub-client.mjs';
import { projectTransfers } from './project-transfers.mjs';
import { createApiRouter } from './api-routes.mjs';
import {evaluateSoma} from '../core/soma/soma-mask-node.mjs';
import { createDatasetPublisher } from '../core/dataset/dataset-publisher.mjs';
import { createPostgresSources } from './postgres-source.mjs';
import { createServerNwdCoverage } from '../core/nwd/nwd-coverage-server.mjs';
import { createServerNwdSearch } from '../core/nwd/nwd-search-server.mjs';
import { createServerRevisionService } from '../core/nwd/nwd-revision-server.mjs';
import { isReportModelPath } from '../core/snapshot/report-policy.mjs';
import { createSnapshotAccessGuard } from './snapshot-access.mjs';
import { cookieToken, authorizeCollaborationRequest, collaborationRolePolicyIssue, handleCollaborationApi, createCollaborationSessionStore, loginCollaborationActor, sessionCookieName, actorCanAccessProject, actorCanCreateProject } from './collaboration.mjs';
import { createDurableJobRuntime } from './collaboration-jobs.mjs';
import { reviewResources } from './review-resources.mjs';
import { modelOffice } from './model-office.mjs';
import { reviewRequest } from './model-review.mjs';
import { coordinate, coordinationActions } from './coordination.mjs';
import { accessPage } from './access-page.mjs';
import { isAttBytes, isRvmBytes } from '@edwall-3d/rvm-parser';
import { isNavisworksBytes, navisworksFormatFromName, NAVISWORKS_EXT_RE, NAVISWORKS_MESH_CACHE_VERSION } from '@edwall-3d/nwd-parser';

const webRootEnv = process.env.TECTUM_WEB_ROOT;
const assets = webRootEnv
  ? pathToFileURL(resolve(localFilePath(webRootEnv)) + '/')
  : new URL('../dist/', import.meta.url);
const model = new URL('../data/plant-room.ifc', import.meta.url);
const favicon = new URL('../launcher/portal.ico', import.meta.url);
const pwaDir = new URL('../public/', import.meta.url);
const portalRoot = fileURLToPath(new URL('../', import.meta.url));
const dataDirectory = resolveDataDirectory({ portalRoot });
const defaultDb = join(dataDirectory, 'tags.sqlite');
const networkConfigPath = join(dataDirectory, 'home-network.json');

const MAX_MODEL_UPLOAD_BYTES = 16 * 1024 ** 3;
const MAX_ATT_UPLOAD_BYTES = 2 * 1024 ** 3;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB per attachment

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.ifc': 'application/octet-stream',
  '.rvm': 'application/octet-stream',
  '.nwd': 'application/octet-stream',
  '.nwf': 'application/octet-stream',
  '.nwc': 'application/octet-stream',
  '.att': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};
const compressibleExt = new Set(['.html', '.css', '.js', '.wasm', '.ifc', '.rvm', '.att', '.svg', '.json', '.webmanifest']);
const defaultProject = {
  name: 'Demo · Pump station',
  schema: 'IFC4',
  modelUrl: '/model.ifc'
};

function acceptsGzip(request) {
  return /\bgzip\b/i.test(request.headers['accept-encoding'] || '');
}

function json(response, value, status = 200, request = null) {
  const payload = Buffer.from(JSON.stringify(value), 'utf8');
  if (request && payload.length > 1024 && acceptsGzip(request)) {
    const zipped = gzipSync(payload, { level: 5 });
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      'Content-Length': zipped.length,
      'Vary': 'Accept-Encoding',
      'Cache-Control': 'no-store'
    });
    return response.end(zipped);
  }
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store'
  });
  response.end(payload);
}

// Direct navigation to a backup download must not display a raw API failure.
function backupError(request, response, status, code) {
  const ru = /^ru(?:-|,|;|$)/i.test(request.headers['accept-language'] || '');
  const message = status === 401
    ? (ru ? 'Войдите в проект, чтобы скачать резервную копию.' : 'Sign in to download the project backup.')
    : status === 403
      ? (ru ? 'У вас нет права скачивать резервную копию этого проекта.' : 'You do not have permission to download this project backup.')
      : status === 413 ? formatTranslation('network.backupSize', ru ? 'ru' : 'en')
      : (ru ? 'Не удалось подготовить резервную копию. Обратитесь к администратору проекта.' : 'The backup could not be prepared. Contact the project administrator.');
  if (!request.headers.accept?.includes('text/html')) return apiError(response, status, message, code, request);
  response.writeHead(status, { 'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'no-store' });
  response.end(message);
}

// Only an in-process diagnostic subscriber can see the failure category.
// Never pass request data, project names, paths or stacks to the terminal.
const requestFailures = channel('edwall.3d.request');
function reportFailure(error, stage) {
  const code = typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code) ? error.code : 'UNKNOWN';
  requestFailures.publish({ time: new Date().toISOString(), stage, code });
  if (stage === 'listener') {
    console.error('The local network is unavailable. Check the network address and port.\nНе удалось подключиться к локальной сети. Проверьте сетевой адрес и порт.');
  } else if (['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(code)) {
    console.error('The transfer was interrupted. Check the project before trying again.\nПередача прервалась. Проверьте проект перед повторной попыткой.');
  } else {
    console.error('The operation failed. Check the project and contact the administrator if the problem persists.\nНе удалось выполнить операцию. Проверьте проект. Если ошибка повторится, обратитесь к администратору.');
  }
}

function apiError(response, status, error, code = httpErrorCode(status), request = null) {
  if (status === 413) response.setHeader('Connection', 'close');
  return json(response, { code, error }, status, request);
}

async function readBoundedBody(request, limit, message) {
  if (Number(request.headers['content-length']) > limit) throw new TagSetError(413, message);
  const chunks = [];
  let bytes = 0;
  // Keep the response socket alive long enough to return 413 on an oversized upload.
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) throw new TagSetError(413, message);
    chunks.push(chunk);
  }
  // A collaborative request may be revoked while its body is still in flight.
  // Re-read the policy after the last await and before the route can dispatch/commit.
  const current = request.tectumRevalidateActor?.();
  if (current && !current.allowed) throw new TagSetError(current.status, current.error, current.code);
  return Buffer.concat(chunks, bytes);
}

async function readJson(request, limit = 256 * 1024) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new TagSetError(415, 'Expected application/json payload.');
  }
  const body = await readBoundedBody(request, limit, 'Request payload exceeds size limit.');
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new TagSetError(400, 'Invalid JSON payload.');
  }
}

function isLoopbackRequest(request) {
  return request.socket.localAddress === '127.0.0.1' && request.socket.remoteAddress === '127.0.0.1';
}

function readCookie(request, name) {
  const raw = request.headers.cookie;
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return '';
}

function tokenMatches(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !expected || actual.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(actual, 'utf8'), Buffer.from(expected, 'utf8'));
}

function requireLocalOrigin(request) {
  const fetchSite = request.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    throw new TagSetError(403, 'Write access is restricted to local EDWall-3D.');
  }
  const host = request.headers.host || '';
  const origin = request.headers.origin;
  const cookieWrite = !['GET','HEAD'].includes(request.method) && !!cookieToken(request);
  if (!origin && (!cookieWrite || fetchSite === 'same-origin')) return;
  if (host && origin === (request.socket.encrypted ? 'https://' : 'http://') + host) return;
  throw new TagSetError(403, 'Write access is restricted to local EDWall-3D.');
}

async function serveTagSets(pathname, request, response, tagSets) {
  if (pathname === '/api/tag-sets' && request.method === 'GET') {
    return json(response, { sets: tagSets.list() }, 200, request);
  }
  const route = pathname.match(/^\/api\/tag-sets\/([1-9]\d*)$/);
  const id = route ? Number(route[1]) : undefined;
  if (id !== undefined && !Number.isSafeInteger(id)) throw new TagSetError(404, 'Tag set not found.');
  if (id !== undefined && request.method === 'GET') return json(response, tagSets.get(id), 200, request);
  requireLocalOrigin(request);
  if (pathname === '/api/tag-sets' && request.method === 'POST') {
    return json(response, tagSets.save(await readJson(request)), 201);
  }
  if (id !== undefined && request.method === 'PUT') {
    return json(response, tagSets.save(await readJson(request), id));
  }
  if (id !== undefined && request.method === 'DELETE') {
    tagSets.remove(id);
    return json(response, { deleted: true });
  }
  return apiError(response, 405, 'Method not allowed.');
}

const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function sendBinary(response, bytes, contentType, filename, inline = false) {
  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    ...(filename ? {
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(filename)}`
    } : {})
  });
  response.end(bytes);
}

function readBinary(request, limit = 50 * 1024 * 1024) {
  return readBoundedBody(request, limit, 'File exceeds maximum allowed size.');
}

// A receipt refers to the saved file, not just its catalog row. A retry
// must never report success for missing, truncated or replaced source bytes.
async function verifyReplay(request, path, bytes, current) {
  let matches = false;
  try {
    const before = await lstat(path, { bigint:true });
    if (before.isFile() && Number(before.size) === bytes) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      const after = await lstat(path, { bigint:true });
      matches = before.ino === after.ino && before.mtimeNs === after.mtimeNs &&
        before.ctimeNs === after.ctimeNs && before.size === after.size &&
        hash.digest('hex') === request.uploadDigest;
    }
  } catch { /* Unreadable files cannot confirm a previous upload. */ }
  const auth = request.tectumRevalidateActor?.();
  if (auth && !auth.allowed) throw new TagSetError(auth.status, auth.error, auth.code);
  const value = matches && current();
  if (!value) intentConflict(request);
  return value;
}

function modelError(request, status, key, code) {
  const language = /^ru(?:-|,|;|$)/i.test(request.headers['accept-language'] || '') ? 'ru' : 'en';
  return new TagSetError(status, formatTranslation(key, language), code);
}

async function streamUploadToFile(request, destPath, { maxBytes, validateFirstChunk }) {
  function tooLarge() {
    return maxBytes === MAX_MODEL_UPLOAD_BYTES
      ? modelError(request, 413, 'support.modelSize', 'MODEL_UPLOAD_LIMIT')
      : modelError(request, 413, 'support.attSize', 'ATT_UPLOAD_LIMIT');
  }
  if (Number(request.headers['content-length']) > maxBytes) throw tooLarge();
  await mkdir(dirname(destPath), { recursive: true });
  const hash = request.headers['idempotency-key'] !== undefined ? createHash('sha256') : null;
  const headerBytes = maxBytes === MAX_ATT_UPLOAD_BYTES ? 2048 : 512;
  // Only models and ATT sidecars supply a header validator. Regular attachments stream directly.
  let out, bytes = 0, head = validateFirstChunk ? Buffer.alloc(0) : null;
  try {
    out = await open(destPath, 'wx');
    // Wait for each write, including partial writes. Close the handle before
    // cleanup on Windows and keep the HTTP socket open for a size rejection.
    try {
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length;
        if (bytes > maxBytes) throw tooLarge();
        if (head) {
          head = Buffer.concat([head, chunk.subarray(0, headerBytes - head.length)]);
          if (head.length === headerBytes) {
            validateFirstChunk(head);
            head = null;
          }
        }
        hash?.update(chunk);
        for (let offset = 0; offset < chunk.length;) {
          const { bytesWritten } = await out.write(chunk, offset, chunk.length - offset);
          if (!bytesWritten) throw modelError(request, 507, 'support.modelStorage', 'MODEL_STORAGE');
          offset += bytesWritten;
        }
      }
      if (head) validateFirstChunk(head);
      if (hash) request.uploadDigest = hash.digest('hex');
    } finally {
      await out.close();
    }
    const current = request.tectumRevalidateActor?.();
    if (current && !current.allowed) throw new TagSetError(current.status, current.error, current.code);
    return bytes;
  } catch (error) {
    if (out) await unlink(destPath).catch(() => {});
    if (error.code === 'ENOSPC' || error.code === 'EDQUOT')
      throw modelError(request, 507, 'support.modelStorage', 'MODEL_STORAGE');
    throw error;
  }
}

// Model and ATT names are immutable. Guard multi-request reads against a
// replacement on disk or in the catalog, without exposing the storage path.
function modelRange(request, response, file, stats, contentType) {
  const tag = '"' + createHash('sha256')
    .update(JSON.stringify([file, stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs])).digest('hex') + '"';
  response.setHeader('Accept-Ranges', 'bytes');
  response.setHeader('ETag', tag);
  response.setHeader('Cache-Control', 'private, no-store');
  const match = request.headers['if-match'];
  if (match && match !== '*' && !match.split(',').some(v => v.trim() === tag)) {
    response.writeHead(412);
    response.end();
    return true;
  }
  const range = request.headers.range;
  const ifRange = request.headers['if-range'];
  if (request.method !== 'GET' || !range || (ifRange && ifRange !== tag)) return false;
  const parts = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  const first = parts?.[1], last = parts?.[2];
  const start = first ? Number(first) : Math.max(0, stats.size - Number(last));
  const end = first && last ? Math.min(stats.size - 1, Number(last)) : stats.size - 1;
  if ((!first && !last) || !Number.isSafeInteger(start) || start > end || start >= stats.size) {
    response.writeHead(416, {'Content-Range': 'bytes */' + stats.size});
    response.end();
    return true;
  }
  response.writeHead(206, {
    'Content-Type': contentType,
    'Content-Length': end - start + 1,
    'Content-Range': `bytes ${start}-${end}/${stats.size}`
  });
  const stream = createReadStream(file, { start, end });
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
  return true;
}

async function sendFile(request, response, file, headOnly, cacheControl, { contentTypeOverride, inlineName, precompressedGzip, sourceFile } = {}) {
  const stats = await stat(file);
  const ext = extname(typeof file === 'string' ? file : file.pathname).toLowerCase();
  const ctype = contentTypeOverride || contentTypes[ext] || 'application/octet-stream';
  if (sourceFile && modelRange(request, response, file, stats, ctype)) return;
  if (inlineName) response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox; base-uri 'none'; form-action 'none'");
  const dispHeader = inlineName
    ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(inlineName)}` }
    : {};

  if (precompressedGzip) {
    if (acceptsGzip(request)) {
      response.writeHead(200, {
        'Content-Type': ctype,
        'Content-Encoding': 'gzip',
        'Content-Length': stats.size,
        'Vary': 'Accept-Encoding',
        'Cache-Control': cacheControl,
        ...dispHeader
      });
      if (headOnly) return response.end();
      const stream = createReadStream(file);
      stream.on('error', () => response.destroy());
      response.on('close', () => stream.destroy());
      return stream.pipe(response);
    }
    response.writeHead(200, {
      'Content-Type': ctype,
      'Vary': 'Accept-Encoding',
      'Cache-Control': cacheControl,
      ...dispHeader
    });
    if (headOnly) return response.end();
    const stream = createReadStream(file);
    const gunzip = createGunzip();
    stream.on('error', () => response.destroy());
    gunzip.on('error', () => response.destroy());
    response.on('close', () => { stream.destroy(); gunzip.destroy(); });
    return stream.pipe(gunzip).pipe(response);
  }

  const shouldGzip = !headOnly && stats.size > 1024 && compressibleExt.has(ext) && acceptsGzip(request);
  if (shouldGzip) {
    response.writeHead(200, {
      'Content-Type': ctype,
      'Content-Encoding': 'gzip',
      'Vary': 'Accept-Encoding',
      'Cache-Control': cacheControl,
      ...dispHeader
    });
    const stream = createReadStream(file);
    const gzip = createGzip({ level: 5 });
    stream.on('error', () => response.destroy());
    gzip.on('error', () => response.destroy());
    response.on('close', () => { stream.destroy(); gzip.destroy(); });
    return stream.pipe(gzip).pipe(response);
  }

  response.writeHead(200, {
    'Content-Type': ctype,
    'Content-Length': stats.size,
    'Cache-Control': cacheControl,
    ...dispHeader
  });
  if (headOnly) return response.end();
  const stream = createReadStream(file);
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

function normalizeSnapshotParentOrigins(value) {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : value == null ? [] : null;
  if (!items) throw new Error('Snapshot parent origins must be exact http(s) origins separated by commas.');
  const origins = [];
  for (const item of items) {
    const text = String(item).trim();
    if (!text) continue;
    let url;
    try { url = new URL(text); } catch { throw new Error('Snapshot parent origins must be exact http(s) origins: ' + text); }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw new Error('Snapshot parent origins must be exact origins without paths, credentials or wildcards: ' + text);
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return origins;
}

async function openWorkspace({ dbPath, project, prefix = '', connectionInfo, configureLan, assetRoot = assets, publicOrigin, biDirectory,
  postgresByProject, serverNetworkPolicy, snapshotParentOrigins = [], snapshotAccess, rolePolicyFile = '', jobRuntimeOptions = {} }) {
  const hasDemo = !prefix;
  const baseDataDir = dirname(resolve(dbPath));
  const documentBlobStore = createNodeDocumentBlobStore(join(baseDataDir, 'document-blobs'));
  const catalog = openCatalog(dbPath, { seedDemo: hasDemo, documentBlobStore });
  const meshCache = createMeshCacheManager();
  const modelsDir = join(baseDataDir, 'custom-models');
  const meshCacheDir = join(baseDataDir, 'mesh-cache');
  const attachmentsDir = join(baseDataDir, 'attachments');
  const defaultIfcPath = fileURLToPath(model);
  const defaultMeshPath = join(meshCacheDir, 'default-plant-room.v8.mesh.gz');

  let defaultModelStats = { sizeBytes: 0, meshSizeBytes: 0, meshStatus: 'pending', elementCount: 0, triangleCount: 0 };
  if (hasDemo) try {
    defaultModelStats.sizeBytes = (await stat(defaultIfcPath)).size;
  } catch {}
  if (hasDemo && meshCache.isFresh(defaultIfcPath, defaultMeshPath)) {
    try {
      defaultModelStats.meshSizeBytes = (await stat(defaultMeshPath)).size;
      defaultModelStats.meshStatus = 'ready';
    } catch {}
  }

  function ensureDefaultMesh() {
    if (meshCache.isFresh(defaultIfcPath, defaultMeshPath)) {
      defaultModelStats.meshStatus = 'ready';
      return Promise.resolve();
    }
    defaultModelStats.meshStatus = 'processing';
    return meshCache.enqueue({
      key: 'default',
      inputPath: defaultIfcPath,
      outputPath: defaultMeshPath,
      coordinateToOrigin: true,
      onComplete(stats) {
        defaultModelStats = {
          ...defaultModelStats,
          meshSizeBytes: stats.meshSize,
          meshStatus: 'ready',
          elementCount: stats.elements,
          triangleCount: stats.triangles
        };
      },
      onError() {
        defaultModelStats.meshStatus = 'error';
      }
    });
  }

  function meshMessage(model, request) {
    if (model.meshStatus !== 'error' || !NAVISWORKS_EXT_RE.test(model.filename)) return model.meshError;
    const lang = /^ru(?:-|,|;|$)/i.test(request?.headers['accept-language'] || '') ? 'ru' : 'en';
    return formatTranslation('navisworks.conversionHint',lang);
  }

  // Legacy INTEGER PRIMARY KEY tables recycle the highest deleted row. A
  // stale URL must not refer to the next upload. Keep existing IDs intact,
  // start beyond the legacy counter even on empty databases and persist a
  // high-water mark so restarts and clock changes cannot rewind it.
  function registerModel(name, filename, sizeBytes) {
    const {db} = catalog;
    db.exec(`CREATE TABLE IF NOT EXISTS server_model_sequence (
      slot INTEGER PRIMARY KEY CHECK (slot=1), last_id INTEGER NOT NULL
    ) STRICT`);
    const {id} = db.prepare(`INSERT INTO server_model_sequence (slot, last_id)
      VALUES (1, max(?, (SELECT coalesce(max(id),0)+1 FROM custom_models)))
      ON CONFLICT(slot) DO UPDATE SET last_id = max(last_id+1, excluded.last_id)
      RETURNING last_id AS id`).get(Date.now());
    if (!Number.isSafeInteger(id)) throw new TagSetError(409, 'No model numbers available.');
    db.prepare(`INSERT INTO custom_models (id, name, filename, size_bytes, mesh_status)
      VALUES (?, ?, ?, ?, 'pending')`).run(id, name, filename, sizeBytes);
    return catalog.models.get(id);
  }

  function formatModelDto(m, request) {
    const format = navisworksFormatFromName(m.filename) || (/\.rvm$/i.test(m.filename || '') ? 'rvm' : 'ifc');
    const hasAtt = Boolean(m.attFilename);
    return {
      ...m,
      meshError:meshMessage(m,request),
      format,
      hasAtt,
      attUrl: hasAtt ? prefix + '/api/models/' + m.id + '/att' : '',
      url: prefix + '/api/models/' + m.id + '/file',
      meshUrl: m.meshStatus === 'client' ? '' : prefix + '/api/models/' + m.id + '/mesh' +
        (NAVISWORKS_EXT_RE.test(m.filename) ? '?navis=' + NAVISWORKS_MESH_CACHE_VERSION : hasAtt ? '?att=' + encodeURIComponent(m.attFilename) : ''),
      builtin: false
    };
  }

  function modelMeshFilename(filename) {
    const suffix = NAVISWORKS_EXT_RE.test(filename) ? `.navis${NAVISWORKS_MESH_CACHE_VERSION}` : '.v8';
    return filename.replace(/\.(ifc|rvm|nwd|nwf|nwc)$/i, '') + suffix + '.mesh.gz';
  }

  function enqueueModelMesh(entry, { force = false } = {}) {
    const inputPath = join(modelsDir, entry.filename);
    const attPath = entry.attFilename ? join(modelsDir, entry.attFilename) : '';
    const meshFilename = modelMeshFilename(entry.filename);
    const outputPath = join(meshCacheDir, meshFilename);
    catalog.models.updateMesh(entry.id, {
      meshFilename,
      meshSizeBytes: 0,
      meshStatus: 'processing',
      meshError: '',
      elementCount: 0,
      triangleCount: 0
    });
    return meshCache.enqueue({
      key: 'model:' + entry.id,
      force,
      inputPath,
      attPath,
      outputPath,
      coordinateToOrigin: true,
      onComplete(stats) {
        try {
          catalog.models.updateMesh(entry.id, {
            meshFilename: stats.client ? '' : meshFilename,
            meshSizeBytes: stats.meshSize ?? 0,
            meshStatus: stats.client ? 'client' : 'ready',
            meshError: '',
            elementCount: stats.elements ?? 0,
            triangleCount: stats.triangles ?? 0
          });
        } catch {}
      },
      onError(err) {
        try {
          catalog.models.updateMesh(entry.id, {
            meshFilename,
            meshSizeBytes: 0,
            meshStatus: 'error',
            meshError: NAVISWORKS_EXT_RE.test(entry.filename)
              ? formatTranslation('navisworks.conversionHint','en') : err.message.slice(0, 300),
            elementCount: 0,
            triangleCount: 0
          });
        } catch {}
      }
    });
  }

  function networkSnapshot(request) {
    const storage = catalog.models.storageStats();
    storage.ifcBytes += defaultModelStats.sizeBytes || 0;
    storage.meshBytes += defaultModelStats.meshSizeBytes || 0;
    return {
      ...connectionInfo(prefix, {
        includeToken: request
          ? isLoopbackRequest(request) && (!request.tectumActor || request.tectumActor.role === 'approver')
          : false
      }),
      storage
    };
  }

  const nwdSearch = createServerNwdSearch(catalog,modelsDir,meshCacheDir);
  const publishable = modelSource({catalog,baseDataDir,meshCacheDir});
  const hub = await connectHub({publishable,project,prefix});
  const handleSharedApi = createApiRouter({
    hub,publishable,
    evaluateSoma,
    getDatasetSql: async () => (await import('sql.js')).default(),
    publisher: biDirectory && createDatasetPublisher(join(biDirectory, prefix.split('/').at(-1) || '_default')),
    postgresSources: createPostgresSources(postgresByProject?.[prefix.split('/').at(-1) || '_default'] ?? [],
      draft => catalog.importExcel(draft)),
    nwdSearch,
    catalog,
    readNwdCoverage: createServerNwdCoverage(catalog, modelsDir, meshCacheDir),
    nwdRevisions: createServerRevisionService(catalog, modelsDir),
    getProject: () => {
      const activeFile = catalog.nwdRevisions.latest()?.after.model;
      if (activeFile) {
        const target = catalog.models.list().find(m=>m.filename===activeFile);
        if (target) return {...project,modelUrl:formatModelDto(target).url};
      }
      if (hasDemo) return project;
      const firstModel = catalog.models.list()[0];
      return { name: project.name, modelUrl: firstModel ? formatModelDto(firstModel).url : '' };
    },
    isPortable: false,
    strictEditPreconditions: Boolean(rolePolicyFile)
  });
  const jobRuntime = createDurableJobRuntime({ catalog, ...jobRuntimeOptions });
  const transfers = projectTransfers(catalog.db, project.name, prefix);

  async function readOptionalJson(request, limit = excelLimits.body) {
    if (!['POST', 'PUT', 'PATCH'].includes(request.method)) return undefined;
    const len = Number(request.headers['content-length']);
    if (len === 0) return undefined;
    return await readJson(request, limit);
  }

  async function handleRequest(request, response, pathname, searchParams) {
    try {
      if (pathname === '/api/network-info' && request.method === 'GET') {
        return json(response, networkSnapshot(request), 200, request);
      }
      if (pathname === '/api/network-config' && request.method === 'POST') {
        if (!isLoopbackRequest(request) || (request.tectumActor && request.tectumActor.role !== 'approver')) {
          return apiError(response, 403, 'LAN settings can only be changed from the host PC.');
        }
        requireLocalOrigin(request);
        const body = await readJson(request, 4096);
        await configureLan(body);
        return json(response, networkSnapshot(request), 200, request);
      }

      // Backup & Restore
      if (pathname === '/api/backup.zip' && request.method === 'GET') {
        if (!rolePolicyFile && !isLoopbackRequest(request)) return backupError(request,response,403,'ROLE_FORBIDDEN');
        const models = catalog.models.list(), attachments = catalog.attachments.listAll();
        const realBaseDataDir = await realpath(baseDataDir);
        const files = [];
        function add(folder, filename, size) {
          if (!filename || /[\\/:]/.test(filename) || /^\.{1,2}$/.test(filename)) throw new Error('Неверное имя файла');
          const path = join(realBaseDataDir,folder,filename);
          files.push({path:folder+'/'+filename,read:async()=>{
            const file = await lstat(path);
            if (!file.isFile() || file.isSymbolicLink() || await realpath(path) !== path || (size && size !== file.size))
              throw new Error('Проверьте исходный файл: '+filename);
            return readFile(path);
          }});
        }
        if (models.reduce((n,m)=>n+m.sizeBytes+m.attSizeBytes,0) > archiveLimit)
          return backupError(request, response, 413, 'PAYLOAD_TOO_LARGE');
        for (const m of models) {
          add('custom-models',m.filename,m.sizeBytes);
          if(m.attFilename) add('custom-models',m.attFilename,m.attSizeBytes);
        }
        for(const a of attachments) add('attachments',a.filename,a.sizeBytes);
        for(const row of catalog.db.prepare('SELECT DISTINCT checksum FROM project_documents').all())
          if(/^[0-9a-f]{64}$/.test(row.checksum)) add('document-blobs',row.checksum,documentBlobStore.size(row.checksum));
        if (hasDemo) files.push({path:'plant-room.ifc',read:()=>readFile(defaultIfcPath)});
        // Bind the access requirement to the checksummed project metadata. Never include
        // identities or credentials in a download, even for a project approver.
        if (!hasDemo || rolePolicyFile) {
          const metadata = { name:project.name, ...(rolePolicyFile ? { requiresRolePolicy:true } : {}) };
          files.push({path:'project.json', read:()=>Buffer.from(JSON.stringify(metadata))});
        }
        const temporary = process.env.TECTUM_SCRATCH_DIR
          ? join(resolve(localFilePath(process.env.TECTUM_SCRATCH_DIR)), 'db-snapshots')
          : join(realBaseDataDir, '.tmp-snapshots');
        await mkdir(temporary, {recursive:true});
        const copy = join(temporary, 'tectum-' + randomUUID() + '.sqlite');
        let snapshot;
        try {
          await backup(catalog.db, copy);
          snapshot = await readFile(copy);
        } finally { await unlink(copy).catch(() => {}); }
        if (JSON.stringify(models) !== JSON.stringify(catalog.models.list()) ||
            JSON.stringify(attachments) !== JSON.stringify(catalog.attachments.listAll()))
          throw new Error('Проект изменился при копировании. Повторите сохранение.');
        files.unshift({path:'tags.sqlite',read:()=>snapshot});
        const bytes = Buffer.from(await buildArchive(files,{portable:false,projectName:project.name,models,attachmentsCount:attachments.length,
          ...(rolePolicyFile ? {requiresRolePolicy:true} : {})}));
        // The grant or session can expire during SQLite backup or archive assembly.
        const current = request.tectumRevalidateActor?.();
        if (current && !current.allowed) return backupError(request,response,current.status,current.code);
        const stamp = new Date().toISOString().slice(0, 10);
        return sendBinary(response, bytes, 'application/zip', `edwall-backup-${stamp}.zip`);
      }

      // Attachments API
      if (pathname === '/api/attachments') {
        if (request.method === 'GET') {
          const entityType = searchParams.get('entityType') || 'tag';
          const entityId = searchParams.get('entityId') || '';
          if (!['tag', 'decision'].includes(entityType) || !entityId) {
            return apiError(response, 400, 'Provide entityType and entityId.');
          }
          return json(response, {
            attachments: catalog.attachments.list(entityType, entityId).map((a) => ({
              ...a, url: prefix + '/api/attachments/' + a.id + '/file'
            }))
          }, 200, request);
        }
        if (request.method === 'POST') {
          requireLocalOrigin(request);
          const entityType = searchParams.get('entityType') || 'tag';
          const entityId = searchParams.get('entityId') || '';
          const originalName = decodeURIComponent(request.headers['x-file-name'] || 'file.bin').trim().slice(0, 180) || 'file.bin';
          const ext = extname(originalName).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10) || '.bin';
          const allowedExt = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.txt', '.csv', '.xlsx', '.docx']);
          if (!allowedExt.has(ext)) {
            throw new TagSetError(400, 'Allowed formats: PDF, PNG, JPG, WEBP, SVG, TXT, CSV, XLSX, DOCX.');
          }
          const mimeType = contentTypes[ext] || (request.headers['content-type']?.split(';')[0] || 'application/octet-stream');
          const filename = randomUUID() + ext;
          const destPath = join(attachmentsDir, filename);
          const sizeBytes = await streamUploadToFile(request, destPath, { maxBytes: MAX_ATTACHMENT_BYTES });
          let saved;
          try {
            saved = catalog.attachments.add(entityType, entityId, originalName, filename, mimeType, sizeBytes);
          } catch (error) {
            await unlink(destPath).catch(() => {});
            throw error;
          }
          return json(response, { ...saved, url: prefix + '/api/attachments/' + saved.id + '/file' }, 201);
        }
      }
      const attRoute = pathname.match(/^\/api\/attachments\/([1-9]\d*)(?:\/(file))?$/);
      if (attRoute) {
        const id = Number(attRoute[1]);
        if (!Number.isSafeInteger(id)) throw new TagSetError(404, 'Attachment not found.');
        if (attRoute[2] === 'file' && ['GET', 'HEAD'].includes(request.method)) {
          const entry = catalog.attachments.get(id);
          if (!entry) throw new TagSetError(404, 'Attachment not found.');
          return await sendFile(request, response, join(attachmentsDir, entry.filename), request.method === 'HEAD', 'private, max-age=3600', {
            contentTypeOverride: entry.mimeType,
            inlineName: entry.originalName
          });
        }
        if (!attRoute[2] && request.method === 'DELETE') {
          requireLocalOrigin(request);
          const removed = catalog.attachments.remove(id);
          await unlink(join(attachmentsDir, removed.filename)).catch(() => {});
          return json(response, { deleted: true });
        }
      }

      // Model sources are streamed independently of the binary mesh cache.
      if (hasDemo && pathname === '/api/models/default/mesh' && ['GET', 'HEAD'].includes(request.method)) {
        if (!meshCache.isFresh(defaultIfcPath, defaultMeshPath)) {
          await ensureDefaultMesh();
        }
        const revision = meshCache.ifcRevision(defaultIfcPath, defaultMeshPath);
        if (!revision) return json(response, { status:'client' }, 202);
        response.setHeader('X-EDWall-IFC-Revision', revision);
        return await sendFile(request, response, defaultMeshPath, request.method === 'HEAD', 'no-cache', {
          contentTypeOverride: 'application/octet-stream',
          precompressedGzip: true
        });
      }
      if (pathname === '/api/models') {
        if (request.method === 'GET') {
          const models = catalog.models.list().map(model => formatModelDto(model,request));
          if (hasDemo) models.unshift({
            id: 'default',
            name: project.name,
            format: 'ifc',
            hasAtt: false,
            attUrl: '',
            attSizeBytes: 0,
            url: project.modelUrl,
            meshUrl: '/api/models/default/mesh',
            builtin: true,
            ...defaultModelStats
          });
          return json(response, {
            models,
            uploadLimits: { modelBytes:MAX_MODEL_UPLOAD_BYTES, attBytes:MAX_ATT_UPLOAD_BYTES },
            storage: networkSnapshot().storage
          }, 200, request);
        }
        if (request.method === 'POST') {
          requireLocalOrigin(request);
          const rawName = decodeURIComponent(request.headers['x-model-name'] || '').trim().slice(0, 120) || 'Загруженная модель';
          const nameNwFormat = navisworksFormatFromName(rawName);
          const initialExt = nameNwFormat ? '.' + nameNwFormat : /\.rvm$/i.test(rawName) ? '.rvm' : '.ifc';
          const baseUuid = randomUUID();
          let filename = baseUuid + initialExt;
          let destPath = join(modelsDir, filename);
          let detectedExt = initialExt;
          const sizeBytes = await streamUploadToFile(request, destPath, {
            maxBytes: MAX_MODEL_UPLOAD_BYTES,
            validateFirstChunk(head) {
              if (head.subarray(0, 128).toString('latin1').includes('ISO-10303-21')) {
                detectedExt = '.ifc';
                return;
              }
              if (isRvmBytes(head)) {
                detectedExt = '.rvm';
                return;
              }
              if (isNavisworksBytes(head)) {
                detectedExt = '.' + (nameNwFormat || 'nwd');
                return;
              }
              throw modelError(request, 400, 'localApi.modelFormatExpected', 'MODEL_FORMAT_EXPECTED');
            }
          });
          let result;
          try {
            if (detectedExt !== initialExt) {
              filename = baseUuid + detectedExt;
              const nextPath = join(modelsDir, filename);
              await rename(destPath, nextPath);
              destPath = nextPath;
            }
            result = executeIntent(catalog.db, request, [rawName,request.uploadDigest], () => {
              const value = registerModel(rawName, filename, sizeBytes);
              return {reference:{id:value.id, filename}, value};
            }, reference => {
              const current = catalog.models.get(reference.id);
              return current?.filename === reference.filename && current;
            });
          } catch (error) {
            await unlink(destPath).catch(() => {});
            throw error;
          }
          const saved = result.value;
          if (result.replay) {
            await unlink(destPath);
            const verified = await verifyReplay(request, join(modelsDir, saved.filename), sizeBytes, () => {
              const current = catalog.models.get(saved.id);
              return current?.filename === saved.filename && current;
            });
            return json(response, formatModelDto(verified,request), 200);
          }
          void enqueueModelMesh(saved);
          return json(response, {
            ...formatModelDto(saved),
            meshStatus: 'processing'
          }, 201);
        }
      }
      const modelRoute = pathname.match(/^\/api\/models\/([1-9]\d*)(?:\/(file|mesh|status|preprocess|att))?$/);
      if (modelRoute) {
        const id = Number(modelRoute[1]);
        if (!Number.isSafeInteger(id)) throw new TagSetError(404, 'Model not found.');
        const sub = modelRoute[2];
        if (sub === 'file' && ['GET', 'HEAD'].includes(request.method)) {
          const entry = catalog.models.get(id);
          if (!entry) throw new TagSetError(404, 'Model not found.');
          return await sendFile(request, response, join(modelsDir, entry.filename), request.method === 'HEAD', 'private, no-store', { sourceFile:true });
        }
        if (sub === 'att') {
          const entry = catalog.models.get(id);
          if (!entry) throw new TagSetError(404, 'Model not found.');
          if (['GET', 'HEAD'].includes(request.method)) {
            if (!entry.attFilename) throw new TagSetError(404, 'No ATT attributes file is attached to this model.');
            return await sendFile(request, response, join(modelsDir, entry.attFilename), request.method === 'HEAD', 'private, no-store', {
              sourceFile: true,
              contentTypeOverride: 'text/plain; charset=utf-8'
            });
          }
          if (request.method === 'POST') {
            requireLocalOrigin(request);
            if (!/\.rvm$/i.test(entry.filename)) {
              throw new TagSetError(400, 'ATT attributes can only be attached to an RVM model.');
            }
            const attFilename = randomUUID() + '.att';
            const destPath = join(modelsDir, attFilename);
            const attSizeBytes = await streamUploadToFile(request, destPath, {
              maxBytes: MAX_ATT_UPLOAD_BYTES,
              validateFirstChunk(head) {
                if (!isAttBytes(head)) {
                  throw modelError(request, 400, 'localApi.avevaAttTextExpected', 'ATT_FORMAT_EXPECTED');
                }
              }
            });
            let prevAtt, result;
            try {
              result = executeIntent(catalog.db, request, [id,request.uploadDigest], () => {
                const current = catalog.models.get(id);
                if (!current) throw new TagSetError(404, 'Model not found.');
                prevAtt = current.attFilename;
                const value = catalog.models.updateAtt(id, { attFilename, attSizeBytes });
                return {reference:attFilename, value};
              }, recorded => {
                const current = catalog.models.get(id);
                return current?.attFilename === recorded && current;
              });
            } catch (error) {
              await unlink(destPath).catch(() => {});
              throw error;
            }
            if (result.replay) {
              await unlink(destPath);
              const verified = await verifyReplay(request, join(modelsDir, result.value.attFilename), attSizeBytes, () => {
                const current = catalog.models.get(id);
                return current?.attFilename === result.value.attFilename && current;
              });
              return json(response, formatModelDto(verified, request), 200);
            }
            const updated = result.value;
            if (prevAtt) await unlink(join(modelsDir, prevAtt)).catch(() => {});
            void enqueueModelMesh(updated, { force: true });
            return json(response, {
              ...formatModelDto(updated),
              meshStatus: 'processing'
            }, 200);
          }
          if (request.method === 'DELETE') {
            requireLocalOrigin(request);
            const prevAtt = entry.attFilename;
            const result = executeIntent(catalog.db, request, [id], () => ({
              reference:id, value:catalog.models.updateAtt(id, { attFilename: '', attSizeBytes: 0 })
            }), () => !entry.attFilename && entry);
            const updated = result.value;
            if (result.replay) return json(response, formatModelDto(updated, request), 200);
            if (prevAtt) await unlink(join(modelsDir, prevAtt)).catch(() => {});
            void enqueueModelMesh(updated, { force: true });
            return json(response, {
              ...formatModelDto(updated),
              meshStatus: 'processing'
            }, 200);
          }
        }
        if (sub === 'status' && request.method === 'GET') {
          const entry = catalog.models.get(id);
          if (!entry) throw new TagSetError(404, 'Model not found.');
          return json(response, formatModelDto(entry,request), 200, request);
        }
        if (sub === 'preprocess' && request.method === 'POST') {
          requireLocalOrigin(request);
          const entry = catalog.models.get(id);
          if (!entry) throw new TagSetError(404, 'Model not found.');
          void enqueueModelMesh(entry);
          return json(response, { id, meshStatus: 'processing' }, 202);
        }
        if (sub === 'mesh' && ['GET', 'HEAD'].includes(request.method)) {
          if (request.method === 'GET' && request.headers.prefer === 'wait=1' && meshCache.isProcessing('model:' + id)) {
            await meshCache.waitForCurrent('model:' + id);
            if (response.destroyed) return;
          }
          const entry = catalog.models.get(id);
          if (!entry) throw new TagSetError(404, 'Model not found.');
          if (entry.meshStatus === 'client') {
            return json(response, { status: 'client', meshStatus: 'client' }, 202);
          }
          const inputPath = join(modelsDir, entry.filename);
          const attPath = entry.attFilename ? join(modelsDir, entry.attFilename) : '';
          const meshFilename = modelMeshFilename(entry.filename);
          const outputPath = join(meshCacheDir, meshFilename);
          // An old RVM worker may have finished after ATT replacement.
          // Its file can be newer than the current ATT while the rerun waits.
          if (meshCache.isProcessing('model:' + id)) {
            return json(response, { status: 'processing', meshStatus: 'processing' }, 202);
          }
          if (entry.meshStatus === 'error') {
            return json(response, { status: 'client', meshStatus: 'error', error: meshMessage(entry,request) }, 202);
          }
          if (entry.meshStatus === 'ready' && meshCache.isFresh(inputPath, outputPath, attPath)) {
            if (/\.ifc$/i.test(inputPath)) {
              const revision = meshCache.ifcRevision(inputPath, outputPath);
              if (!revision) return json(response, { status:'client' }, 202);
              response.setHeader('X-EDWall-IFC-Revision', revision);
            }
            return await sendFile(request, response, outputPath, request.method === 'HEAD', 'no-cache', {
              contentTypeOverride: 'application/octet-stream',
              precompressedGzip: true
            });
          }
          void enqueueModelMesh(entry);
          return json(response, { status: 'processing', meshStatus: entry.meshStatus || 'processing' }, 202);
        }
        if (!sub && request.method === 'DELETE') {
          requireLocalOrigin(request);
          const removed = catalog.models.remove(id);
          await unlink(join(modelsDir, removed.filename)).catch(() => {});
          if (removed.attFilename) {
            await unlink(join(modelsDir, removed.attFilename)).catch(() => {});
          }
          if (removed.meshFilename) {
            await unlink(join(meshCacheDir, removed.meshFilename)).catch(() => {});
            await unlink(join(meshCacheDir, removed.meshFilename + '.revision')).catch(() => {});
            await unlink(join(meshCacheDir, removed.meshFilename + '.ifc')).catch(() => {});
          }
          return json(response, { deleted: true });
        }
      }

      const transfer = /^\/api\/(inbound|outbound)(\/preview)?$/.exec(pathname);
      if (transfer) {
        if (!request.tectumActor || !prefix || !isLoopbackRequest(request)) {
          return apiError(response, 403, 'Open a named local project. Откройте именованный локальный проект.', 'ACCESS_DENIED');
        }
        if (request.method === 'POST') requireLocalOrigin(request);
        const body = request.method === 'POST' ? await readJson(request, 16 * 1024 * 1024) : undefined;
        const current = request.tectumRevalidateActor();
        if (!current.allowed) return apiError(response, current.status, current.error, current.code, request);
        const result = transfers({ actor: request.tectumActor, method: request.method,
          direction: transfer[1], preview: Boolean(transfer[2]), body, query: searchParams });
        return json(response, result.json, result.status, request);
      }

      // Shared isomorphic API routes (catalog, tags, search, sets, views, colors, presentations, excel, link-rules, profiles, settings, quality)
      if (pathname === '/api/excel-workbooks' && request.method === 'POST') {
        requireLocalOrigin(request);
        const name = decodeURIComponent(request.headers['x-workbook-name'] || '');
        return json(response, catalog.excelTables.addWorkbook(name, await readBinary(request)), 201);
      }
      if (pathname === '/api/documents/binary' && request.method === 'POST') {
        requireLocalOrigin(request);
        const raw = await readBinary(request, documentLimits.bodyBytes);
        try {
          const input = decodeDocumentBinary(new Uint8Array(raw));
          const document = catalog.documents.addBytes(input);
          await catalog.documents.flush?.();
          return json(response, document, 201, request);
        } catch (error) { throw error instanceof TagSetError ? error : new TagSetError(400, error.message); }
      }
      if (pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(request.method)) {
          requireLocalOrigin(request);
        }
        const limit = pathname === '/api/tag-query' ? 8192
          : pathname === '/api/documents' ? documentLimits.bodyBytes
            : excelLimits.body;
        const body = await readOptionalJson(request, limit);
        const portalUrl = pathname.endsWith('/publication') ? (publicOrigin && new URL((prefix || '') + '/', publicOrigin).href)
          : pathname.endsWith('/mart.sqlite') ? new URL((prefix || '') + '/', publicOrigin || 'http://' + request.socket.localAddress + ':' + request.socket.localPort).href : undefined;
        if (request.tectumActor) {
          const collab = handleCollaborationApi({ catalog, request, method: request.method, pathname, body, actor: request.tectumActor, jobs: jobRuntime });
          if (collab) return json(response, collab.json, collab.status, request);
        }
        const result = await handleSharedApi({ method: request.method, pathname, searchParams, body,portalUrl, readOnly: request.tectumActor?.role === 'reader', ifMatch: request.headers['if-match'] || '' });
        if (result) {
          if (result.bytes) {
            return sendBinary(response, Buffer.from(result.bytes), result.contentType, result.filename);
          }
          return json(response, result.json, result.status, request);
        }
        if (!['GET', 'HEAD'].includes(request.method)) {
          return apiError(response, 405, 'Method not allowed.');
        }
      }
      const headOnly = request.method === 'HEAD';
      // Snapshot grants address the primary /r/ namespace only.
      const snapshotFileRoute = !prefix && /^\/r\/([a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)\/([1-9]\d*)\/(.+)$/.exec(pathname);
      if (snapshotFileRoute) {
        if (!['GET', 'HEAD'].includes(request.method)) return apiError(response, 405, 'Method not allowed.');
        const snapshotRevision = Number(snapshotFileRoute[2]);
        if (!Number.isSafeInteger(snapshotRevision)) return apiError(response, 400, 'Malformed snapshot path.');
        const access = await snapshotAccess.authorize({
          request,
          snapshotId: snapshotFileRoute[1],
          revision: snapshotRevision,
          localOwnerEligible: Boolean(request.tectumLocalOwner)
        });
        if (!access.allowed) return apiError(response, access.status, access.error, access.code, request);
        let snapshotAsset;
        try { snapshotAsset = decodeURIComponent(snapshotFileRoute[3]); } catch { return apiError(response, 400, 'Malformed snapshot path.'); }
        if (!['viewer.html', 'snapshot.json', 'viewer-data.json'].includes(snapshotAsset) && !isReportModelPath(snapshotAsset)) return apiError(response, 404, 'Not found.');
        const snapshotCache = 'private, no-store';
        const snapshotFrameAncestors = ["'self'", ...snapshotParentOrigins].join(' ');
        const snapshotFile = join(baseDataDir, 'snapshots', snapshotFileRoute[1], snapshotFileRoute[2], snapshotAsset);
        response.setHeader('Content-Security-Policy', portalCsp({ portable: true }) + '; frame-ancestors ' + snapshotFrameAncestors);
        if (snapshotAsset === 'viewer.html' && snapshotParentOrigins.length) {
          let html = await readFile(snapshotFile, 'utf8');
          const origins = JSON.stringify(snapshotParentOrigins).replaceAll('<', '\\u003c');
          const marker = /<head\b[^>]*>/i;
          const injected = html.replace(marker, match => match + '<script>window.__TECTUM_VIEWER_PARENT_ORIGINS__ = ' + origins + ';</script>');
          if (injected === html) throw new Error('Snapshot viewer has no head element for the parent-origin allowlist.');
          html = injected;
          response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html), 'Cache-Control': snapshotCache });
          if (headOnly) return response.end();
          return response.end(html);
        }
        return await sendFile(request, response, snapshotFile, headOnly, snapshotCache);
      }
      const resolveStatic = (primary, fallback) => existsSync(primary) ? primary : fallback;
      if (pathname === '/favicon.ico') return await sendFile(request, response, resolveStatic(favicon, new URL('icon-192.png', assetRoot)), headOnly, 'public, max-age=86400');
      if (pathname === '/manifest.webmanifest') return await sendFile(request, response, resolveStatic(new URL('manifest.webmanifest', pwaDir), new URL('manifest.webmanifest', assetRoot)), headOnly, 'no-cache');
      if (pathname === '/sw.js') return await sendFile(request, response, resolveStatic(new URL('sw.js', pwaDir), new URL('sw.js', assetRoot)), headOnly, 'no-cache');
      if (pathname === '/icon-192.png' || pathname === '/icon-512.png') {
        const assetName = pathname.slice(1);
        return await sendFile(request, response, resolveStatic(new URL(assetName, pwaDir), new URL(assetName, assetRoot)), headOnly, 'public, max-age=86400');
      }
      if (hasDemo && pathname === '/model.ifc') return await sendFile(request, response, model, headOnly, 'no-cache');
      if (pathname === '/') {
        response.setHeader('Content-Security-Policy', portalCsp({ pdfPreview: true, networkPolicy: serverNetworkPolicy }) + "; frame-ancestors 'self'");
        return await sendFile(request, response, new URL('index.html', assetRoot), headOnly, 'no-cache');
      }
      if (/^\/assets\/[A-Za-z0-9_.-]+$/.test(pathname)) {
        return await sendFile(request, response, new URL('.' + pathname, assetRoot), headOnly, 'public, max-age=31536000, immutable');
      }
      return apiError(response, 404, 'Not found.');
    } catch (error) {
      if (response.headersSent) return response.destroy();
      if (error instanceof TagSetError) return apiError(response, error.status, error.message, error.code);
      if (pathname === '/api/backup.zip') return backupError(request,response,500,'BACKUP_FAILED');
      if (error instanceof URIError) return apiError(response, 400, 'Malformed URI.');
      if (error.code === 'ENOENT') return apiError(response, 404, 'File not found.');
      reportFailure(error, 'workspace');
      return apiError(response, 500, 'Local server error.');
    }
  }

  if (hasDemo && existsSync(defaultIfcPath) && !meshCache.isFresh(defaultIfcPath, defaultMeshPath)) {
    void ensureDefaultMesh();
  }
  return {
    handleRequest,
    db: catalog.db,
    jobs: jobRuntime,
    async close() {
      await hub?.close();
      await jobRuntime.close();
      await meshCache.close();
      nwdSearch.close();
      catalog.close();
    }
  };
}

const projectRoute = /^\/projects\/([a-z0-9-]{1,40})(?=\/|$)/;

export async function startPortal({ port = 8775, dbPath = defaultDb, lanHost, lanConfigPath, lanToken,
  lanIdleMinutes, lanIdleMs, lanTls, tailscaleHost, tailscaleDns,
  assetRoot = assets, publicUrl, biDirectory, postgresByProject, networkPolicyPath, snapshotParentOrigins = process.env.TECTUM_VIEWER_PARENT_ORIGINS,
  snapshotAccessFile, snapshotMetabaseUrl, snapshotAuthCacheSec: snapshotAuthCacheOption, rolePolicyFile, jobRuntimeOptions = {},
  collaborationSessionTtlMs = 8 * 60 * 60 * 1000 } = {}) {
  const effectiveRolePolicyFile = rolePolicyFile || process.env.TECTUM_ROLE_POLICY_FILE || '';
  // Session stores are process-local. Keep simultaneous directory projects
  // independent without changing the legacy single-project cookie contract.
  let directoryLogin = false;
  if (effectiveRolePolicyFile) {
    try {
      const settings = JSON.parse(await readFile(effectiveRolePolicyFile,'utf8'));
      directoryLogin = !!settings?.desk?.applied?.directory && !collaborationRolePolicyIssue(settings);
    } catch { /* Invalid settings are rejected by the existing authorization checks. */ }
  }
  const collaborationSessions = effectiveRolePolicyFile ? createCollaborationSessionStore({ ttlMs: collaborationSessionTtlMs }) : null;
  const publicOrigin = publicUrl == null ? undefined : localOrigin(publicUrl);
  const allowedSnapshotParentOrigins = normalizeSnapshotParentOrigins(snapshotParentOrigins);
  const configuredAccessFile = snapshotAccessFile ?? process.env.TECTUM_SNAPSHOT_ACCESS_FILE;
  const defaultAccessFile = join(dirname(resolve(dbPath)), 'snapshot-access.json');
  const snapshotAccessPath = configuredAccessFile ? resolve(localFilePath(configuredAccessFile))
    : defaultAccessFile;
  const snapshotAuthCacheSec = Number(snapshotAuthCacheOption ?? process.env.TECTUM_SNAPSHOT_AUTH_CACHE_SEC ?? 0);
  const snapshotAccess = createSnapshotAccessGuard({
    accessFile: snapshotAccessPath,
    metabaseUrl: snapshotMetabaseUrl ?? process.env.TECTUM_MB_URL,
    cacheTtlMs: Number.isFinite(snapshotAuthCacheSec) && snapshotAuthCacheSec >= 0 ? snapshotAuthCacheSec * 1000 : 0
  });
  localFilePath(dbPath);
  if (biDirectory) localFilePath(biDirectory);
  if (lanConfigPath) localFilePath(lanConfigPath);
  if (assetRoot.protocol !== 'file:' || assetRoot.hostname) throw new Error('Сборка должна быть локальной.');
  if (lanHost && (!isLocalIPv4(lanHost) || lanHost === '127.0.0.1')) {
    throw new Error('Для доступа по Wi-Fi укажите частный IPv4-адрес этого компьютера.');
  }
  if (tailscaleHost || tailscaleDns) throw new Error('Доступ через Tailscale отключён.');
  if (lanTls && (!lanTls.cert || !lanTls.key)) {
    throw new Error('Для TLS в локальной сети нужны оба файла: TECTUM_LAN_TLS_CERT и TECTUM_LAN_TLS_KEY.');
  }
  const serverPolicyFile = networkPolicyPath ?? serverNetworkPolicyFile(dirname(resolve(dbPath)));
  const serverNetworkPolicy = await loadServerNetworkPolicy(serverPolicyFile);
  const parsedIdleMinutes = lanIdleMinutes ?? Number(process.env.TECTUM_LAN_IDLE_MINUTES ?? 120);
  const idleTimeoutMs = typeof lanIdleMs === 'number'
    ? Math.max(0, lanIdleMs)
    : (Number.isFinite(parsedIdleMinutes) && parsedIdleMinutes > 0 ? parsedIdleMinutes * 60_000 : 0);

  let boundPort = port;
  let lanServer;
  let activeLanHost;
  let activeLanCookieToken;
  let activeLanExchangeCode;
  let lanIdleTimer;
  let lastLanActivityAt = 0;
  const activeLanTls = Boolean(lanTls);
  const lanScheme = activeLanTls ? 'https://' : 'http://';

  function touchLanActivity() {
    lastLanActivityAt = Date.now();
  }

  function startLanIdleTimer() {
    if (lanIdleTimer) {
      clearInterval(lanIdleTimer);
      lanIdleTimer = undefined;
    }
    if (!lanServer || idleTimeoutMs <= 0) return;
    touchLanActivity();
    const checkEveryMs = Math.min(Math.max(Math.floor(idleTimeoutMs / 4), 20), 60_000);
    lanIdleTimer = setInterval(() => {
      if (lanServer && Date.now() - lastLanActivityAt >= idleTimeoutMs) {
        void disableLan();
      }
    }, checkEveryMs);
    if (typeof lanIdleTimer.unref === 'function') lanIdleTimer.unref();
  }

  function connectionInfo(prefix, { includeToken = false } = {}) {
    const path = prefix || '/';
    return {
      port: boundPort,
      localUrl: 'http://127.0.0.1:' + boundPort + path,
      lanEnabled: Boolean(lanServer),
      lanHost: lanServer ? activeLanHost : undefined,
      lanUrl: lanServer ? lanScheme + activeLanHost + ':' + boundPort + path : undefined,
      lanToggleSupported: includeToken,
      ...(includeToken && lanServer && activeLanExchangeCode ? { lanToken: activeLanExchangeCode } : {})
    };
  }

  async function enableLan(requestedHost) {
    const candidate = requestedHost ?? detectNetworkInterfaces().lanHost;
    if (!candidate || (!isLocalIPv4(candidate) || candidate === '127.0.0.1')) {
      throw new TagSetError(409, 'No local Wi-Fi or Ethernet IPv4 address found on this computer.');
    }
    if (lanServer && activeLanHost === candidate) {
      activeLanCookieToken ||= randomBytes(16).toString('hex');
      activeLanExchangeCode ||= randomBytes(16).toString('hex');
    } else {
      if (lanServer) {
        const closing = lanServer;
        lanServer = undefined;
        await closeServer(closing, { force: true });
      }
      const bound = await bindExtraHost(candidate, 'Local network');
      if (!bound) {
        throw new TagSetError(409, `Failed to open ${candidate}:${boundPort}. Check your network connection.`);
      }
      lanServer = bound;
      activeLanHost = candidate;
      activeLanCookieToken = randomBytes(16).toString('hex');
      activeLanExchangeCode = randomBytes(16).toString('hex');
    }
    startLanIdleTimer();
    if (lanConfigPath && isPrivateLanIpv4(activeLanHost)) {
      await saveNetworkConfig(lanConfigPath, { autoDetectLan: true, lanHost: activeLanHost });
    }
  }

  async function disableLan() {
    if (lanIdleTimer) {
      clearInterval(lanIdleTimer);
      lanIdleTimer = undefined;
    }
    if (lanServer) {
      const closing = lanServer;
      lanServer = undefined;
      await closeServer(closing, { force: true });
    }
    activeLanHost = undefined;
    activeLanCookieToken = undefined;
    activeLanExchangeCode = undefined;
    if (lanConfigPath) {
      await saveNetworkConfig(lanConfigPath, { autoDetectLan: false });
    }
  }

  async function configureLan(body) {
    if (typeof body?.enabled !== 'boolean') {
      throw new TagSetError(400, 'Specify local network state (enabled: true/false).');
    }
    if (body.enabled) {
      const explicit = typeof body.host === 'string' && body.host.trim() ? body.host.trim() : undefined;
      if (explicit && (!isLocalIPv4(explicit) || explicit === '127.0.0.1')) {
        throw new TagSetError(400, 'Specify a private IPv4 address of this computer for LAN access.');
      }
      await enableLan(explicit);
    } else {
      await disableLan();
    }
  }

  const projectsDir = join(dirname(resolve(dbPath)), 'projects');
  const projects = new Map();
  const workspaces = new Map();
  const activeRequests = new Map();
  const deleting = new Set();
  const closeServer = (listener, { force = false } = {}) => new Promise((resolveClose, reject) => {
    listener.close((error) => error ? reject(error) : resolveClose());
    if (force && typeof listener.closeAllConnections === 'function') listener.closeAllConnections();
    else if (typeof listener.closeIdleConnections === 'function') listener.closeIdleConnections();
  });
  // Reserve and keep the actual HTTP listener before touching storage. A second
  // simultaneous launch cannot pass a check-then-bind window and open the same DB.
  let primary;
  function ensureWorkspace(id,project) {
      if (!workspaces.has(id)) {
        const opened = openWorkspace({
          dbPath: join(projectsDir, id, 'tags.sqlite'), project, prefix: project.path, connectionInfo, configureLan, assetRoot, publicOrigin, biDirectory,
          postgresByProject, serverNetworkPolicy, snapshotParentOrigins: allowedSnapshotParentOrigins, snapshotAccess, rolePolicyFile: effectiveRolePolicyFile, jobRuntimeOptions
        }).catch((error) => {
          workspaces.delete(id);
          throw error;
        });
        workspaces.set(id, opened);
      }
  }

  const server = createServer((request,response) => {
    if (!primary) return apiError(response,503,'The project is starting. Please try again shortly.');
    return handleRequest(request,response);
  });
  let accessChecked = false;
  async function requireAccessSettings() {
    if (accessChecked) return;
    try {
      const policy = JSON.parse(await readFile(effectiveRolePolicyFile,'utf8'));
      if (!collaborationRolePolicyIssue(policy)) {
        accessChecked = true;
        return;
      }
    } catch { /* Do not disclose the path, identities or configuration in startup errors. */ }
    const error = new Error('Connect the project access settings before starting the server. Подключите настройки доступа к проекту перед запуском сервера.');
    error.code = 'ACCESS_SETTINGS_REQUIRED';
    throw error;
  }
  server.listen({port,host:'127.0.0.1'});
  await once(server,'listening');
  boundPort = server.address().port;
  try {
    const root = dirname(resolve(dbPath));
    if (existsSync(join(root,'incomplete.sqlite'))) {
      const error = new Error('The project copy is incomplete. Restore the project to a new folder. Копия проекта не завершена. Восстановите проект в новую папку.');
      error.code = 'INCOMPLETE_RESTORE';
      throw error;
    }
    const metadata = await readFile(join(root,'project.json'),'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    if (metadata && JSON.parse(metadata).requiresRolePolicy) await requireAccessSettings();
    await mkdir(root, {recursive:true});
    const projectFolders = await readdir(projectsDir, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const folder of projectFolders) {
      if (!folder.isDirectory() || !/^[a-z0-9-]{1,40}$/.test(folder.name)) continue;
      const manifest = await readFile(join(projectsDir, folder.name, 'project.json'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      if (manifest) {
        const { name, requiresRolePolicy } = JSON.parse(manifest);
        if (requiresRolePolicy) await requireAccessSettings();
        projects.set(folder.name, { name, path: '/projects/' + folder.name });
      }
    }

    const configFile=process.env.EDWALL_HUB_CONFIG;
    if(configFile){
      const {workspace}=JSON.parse(await readFile(configFile,'utf8'));
      if(workspace!=null){
        if(!projects.has(workspace))throw new Error('Check the project selected for Hub.');
        ensureWorkspace(workspace,projects.get(workspace));
        await workspaces.get(workspace);
      }
    }
    primary = await openWorkspace({ dbPath, project: defaultProject, connectionInfo, configureLan, assetRoot, publicOrigin, biDirectory,
      postgresByProject, serverNetworkPolicy, snapshotParentOrigins: allowedSnapshotParentOrigins, snapshotAccess, rolePolicyFile: effectiveRolePolicyFile, jobRuntimeOptions });
  } catch (error) {
    await closeServer(server,{force:true});
    for (const opened of await Promise.allSettled(workspaces.values())) {
      if (opened.status === 'fulfilled') await opened.value.close();
    }
    throw error;
  }

  async function deleteProject(request, response) {
    requireLocalOrigin(request);
    const { path } = await readJson(request, 4096) ?? {};
    const match = typeof path === 'string' && /^\/projects\/([a-z0-9-]{1,40})$/.exec(path);
    if (!match) return apiError(response, 400, 'Select a user project.');
    const [, id] = match;
    if (!projects.has(id)) return apiError(response, 404, 'Project not found.');
    if (request.tectumActor && !actorCanAccessProject(request.tectumActor, id)) return apiError(response, 403, 'Actor has no access to project ' + id + '.', 'PROJECT_FORBIDDEN', request);
    if (deleting.has(id) || activeRequests.has(id)) {
      return apiError(response, 409, 'An operation is currently running on this project. Try again after it finishes.');
    }
    deleting.add(id);
    try {
      const root = await realpath(projectsDir);
      const source = join(root, id);
      const entry = await lstat(source);
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        return apiError(response, 409, 'Project folder cannot be deleted.');
      }
      const opened = workspaces.get(id);
      workspaces.delete(id);
      if (opened) await (await opened).close();
      await rename(source, join(root, '.deleted-' + id));
      projects.delete(id);
      return json(response, { deleted: true });
    } finally {
      deleting.delete(id);
    }
  }

  const policy = portalCsp({networkPolicy:serverNetworkPolicy}) + "; frame-ancestors 'self'";
  async function handleRequest(request, response) {
    response.setHeader('Content-Security-Policy', policy);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-DNS-Prefetch-Control', 'off');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const { localAddress, localPort, remoteAddress } = request.socket;
    const host = request.headers.host;
    if (!isLocalIPv4(remoteAddress) || (host !== localAddress + ':' + localPort &&
        !(localAddress === '127.0.0.1' && host === 'localhost:' + localPort)) ||
        request.headers.forwarded || request.headers['x-forwarded-for'] || request.headers['x-forwarded-host'] ||
        !request.url.startsWith('/') || request.url.startsWith('//')) {
      return apiError(response, 403, 'Only direct local connections are allowed.');
    }
    try {
      request.directoryLogin = directoryLogin;
      response.setHeader('X-EDWall-Request-Keys', '1');
      const isLoopback = isLoopbackRequest(request);
      let localOwnerEligible = isLoopback;
      const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1');
      if (effectiveRolePolicyFile && !['GET','HEAD'].includes(request.method) && cookieToken(request)) {
        requireLocalOrigin(request);
      }
      if (effectiveRolePolicyFile && isLoopback && pathname==='/access' && ['GET','POST'].includes(request.method)) {
        return await accessPage({request,response,searchParams,policyFile:effectiveRolePolicyFile,sessions:collaborationSessions,journal:dbPath+'.refusals.sqlite',
          projects:[{name:defaultProject.name,path:'/'},...projects.values()],readBody:readBoundedBody,requireOrigin:requireLocalOrigin});
      }
      if (effectiveRolePolicyFile && pathname === '/api/auth/login') {
        if (request.method !== 'POST') return apiError(response, 405, 'Method not allowed.', 'AUTH_METHOD_NOT_ALLOWED', request);
        if (!isLoopbackRequest(request)) return apiError(response, 403, 'Named login is available only from the host PC.', 'AUTH_LOOPBACK_REQUIRED', request);
        requireLocalOrigin(request);
        const body = await readJson(request, 4096);
        const login = loginCollaborationActor({ actorId: body?.actorId, credential: body?.token, policyFile: effectiveRolePolicyFile, sessions: collaborationSessions });
        if (!login.allowed) return apiError(response, login.status, login.error, login.code, request);
        response.setHeader('Set-Cookie', sessionCookieName(request) + '=' + login.session.token + '; Path=/; HttpOnly; SameSite=Strict' + (request.socket.encrypted ? '; Secure' : ''));
        return json(response, { authenticated: true, actor: login.actor, expiresAt: login.session.expiresAt }, 200, request);
      }
      // Docker HEALTHCHECK uses /api/health without credentials; it exposes only app/version/time.
      if (effectiveRolePolicyFile && !(pathname === '/api/health' && ['GET', 'HEAD'].includes(request.method))) {
        const gate = authorizeCollaborationRequest({ request, method: request.method, pathname, policyFile: effectiveRolePolicyFile, sessions: collaborationSessions });
        if (!gate.allowed && pathname.endsWith('/api/backup.zip')) return backupError(request,response,gate.status,gate.code);
        if (!gate.allowed && isLoopback && request.method==='GET' && request.headers.accept?.includes('text/html') &&
            (pathname==='/' || /^\/projects\/[a-z0-9-]+\/?$/.test(pathname))) {
          return await accessPage({request,response,searchParams,policyFile:effectiveRolePolicyFile,sessions:collaborationSessions,journal:dbPath+'.refusals.sqlite',
            projects:[{name:defaultProject.name,path:'/'},...projects.values()],readBody:readBoundedBody,requireOrigin:requireLocalOrigin});
        }
        if (!gate.allowed && gate.reference) return json(response,{code:gate.code,error:'Permission denied.',reference:gate.reference},gate.status,request);
        if (!gate.allowed) return apiError(response, gate.status, gate.error, gate.code, request);
        request.tectumScoped = gate.scoped;
        request.tectumActor = gate.actor;
        request.tectumAuthSession = gate.auth?.token || '';
        request.tectumRevalidateActor = () => {
          const next = authorizeCollaborationRequest({ request, method: request.method, pathname, policyFile: effectiveRolePolicyFile, sessions: collaborationSessions });
          if (next.allowed) { request.tectumActor = next.actor; request.tectumAuthSession = next.auth?.token || ''; }
          return next;
        };
      }
      if (effectiveRolePolicyFile && request.method==='GET' && /^(?:\/projects\/[a-z0-9-]+)?\/api\/collab\/support$/.test(pathname)) {
        const project=pathname.startsWith('/projects/')?pathname.split('/')[2]:'primary';
        return json(response,{history:collaborationSessions.history(request.tectumAuthSession,request.tectumActor,project)},200,request);
      }
      if (effectiveRolePolicyFile && pathname === '/api/auth/session' && request.method === 'GET') {
        const session = request.tectumAuthSession ? collaborationSessions.get(request.tectumAuthSession) : null;
        return json(response, { mode: session ? 'session' : 'bearer', actor: request.tectumActor, ...(session ? { session: { id: session.sessionId, createdAt: session.createdAt, expiresAt: session.expiresAt, lastSeenAt: session.lastSeenAt } } : {}) }, 200, request);
      }
      if (effectiveRolePolicyFile && pathname === '/api/auth/logout' && request.method === 'POST') {
        requireLocalOrigin(request);
        if (!request.tectumAuthSession) return apiError(response, 400, 'Named session cookie is required.', 'SESSION_REQUIRED', request);
        collaborationSessions.revoke(request.tectumAuthSession);
        response.setHeader('Set-Cookie', sessionCookieName(request) + '=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict');
        return json(response, { loggedOut: true }, 200, request);
      }
      if(request.tectumScoped) {
        if (!isLoopback) return apiError(response,403,'Local session required.');
        if(pathname==='/api/model-review'){
          requireLocalOrigin(request);
          const kind=request.headers['x-edwall-file'],workRole=request.tectumScoped.work?.role;
          const upload=kind==='ifc' && (workRole==='R04'||workRole==='R01'&&request.tectumScoped.work.coordinator);
          const pixels=kind==='capture' && workRole==='R04';
          const input=await readJson(request,upload?49*1024*1024:pixels?5*1024*1024:256*1024);
          if(upload && input?.action!=='office_upload'||pixels && input?.action!=='office_capture')
            return apiError(response,400,'Unexpected file type.');
          const execute=typeof input?.action==='string' && input.action.startsWith('office_')?modelOffice:
            coordinationActions.has(input?.action)?coordinate:reviewRequest;
          const {status,result}=await execute({policyFile:effectiveRolePolicyFile,dbPath,actor:request.tectumScoped,
            input,revalidate:request.tectumRevalidateActor,
            onRegistered:updated=>collaborationSessions.extendModelSession(request.tectumAuthSession,request.tectumScoped,updated)});
          return json(response,result,status,request);
        }
        return await reviewResources(request,response,pathname,apiError);
      }
      const isHealth = pathname === '/api/health' && request.method === 'GET';
      if (!isLoopback && !isHealth) {
        const queryToken = searchParams.get('lan_token');
        if (request.method === 'GET' && queryToken && tokenMatches(queryToken, activeLanExchangeCode)) {
          // One-time QR exchange code: rotate immediately after issuing the HttpOnly session cookie.
          activeLanExchangeCode = randomBytes(16).toString('hex');
          touchLanActivity();
          const clean = new URL(request.url, 'http://127.0.0.1');
          clean.searchParams.delete('lan_token');
          response.writeHead(302, {
            'Location': clean.pathname + clean.search,
            'Set-Cookie': `tectum_lan=${activeLanCookieToken}; Path=/; HttpOnly; SameSite=Strict${activeLanTls ? '; Secure' : ''}`,
            'Cache-Control': 'no-store'
          });
          return response.end();
        }
        const hasLanAuth = tokenMatches(readCookie(request, 'tectum_lan'), activeLanCookieToken) ||
          tokenMatches(readCookie(request, 'cadlink_lan'), activeLanCookieToken) ||
          tokenMatches(request.headers['x-tectum-lan-token'], activeLanCookieToken) ||
          tokenMatches(request.headers['x-portal-lan-token'], activeLanCookieToken);
        if (!hasLanAuth) {
          // A publication URL is link metadata. It never grants access to live projects.
          if (pathname.startsWith('/api/')) {
            return apiError(response, 401, 'Session key required. Scan the QR code under Network & backups on the owner PC.');
          }
          const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>EDWall-3D — Access Restricted / Доступ ограничен</title></head><body style="font-family:Segoe UI,system-ui,sans-serif;max-width:540px;margin:48px auto;padding:0 20px;line-height:1.55"><h1>Owner-only access</h1><p>This EDWall-3D Desktop server is for single-user local work. To open the project on another computer, copy the session link from <strong>Network &amp; backups</strong> on the host PC.</p><hr style="border:0;border-top:1px solid #d0dde3;margin:24px 0"><h2>Доступ только для владельца</h2><p>Этот сервер EDWall-3D работает для локальной работы одного человека. Чтобы открыть проект на другом компьютере, скопируйте ссылку с ключом сессии в разделе <strong>«Сеть и копии»</strong> на ПК владельца.</p></body></html>';
          response.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          return response.end(html);
        }
        touchLanActivity();
        localOwnerEligible = true;
      }
      request.tectumLocalOwner = localOwnerEligible;
      if (pathname === '/api/projects') {
        if (request.method === 'GET') {
          const listed = [{ name: defaultProject.name, path: '/' }, ...projects.values()];
          const actor=request.tectumActor;
          return json(response, { projects: actor ? listed.filter(project => actorCanAccessProject(actor, project.path === '/' ? 'primary' : project.path.split('/').at(-1))) : listed,
            ...(actor ? {permissions:{create:actor.role!=='reader' && actorCanCreateProject(actor),edit:actor.role!=='reader',
              session:isLoopback && !!request.tectumAuthSession}} : {}) });
        }
        if (request.method === 'DELETE') return await deleteProject(request, response);
        if (request.method === 'POST') {
          requireLocalOrigin(request);
          const body = await readJson(request, 4096);
          const name = typeof body?.name === 'string' ? body.name.trim() : '';
          if (!name || name.length > 100) return apiError(response, 400, 'Enter a project name up to 100 characters.');
          if (request.tectumActor && !actorCanCreateProject(request.tectumActor)) return apiError(response, 403, 'Actor cannot create new projects.', 'PROJECT_FORBIDDEN', request);
          const result = executeIntent(primary.db, request, [name], () => {
            const id = randomUUID();
            mkdirSync(join(projectsDir, id), { recursive: true });
            const metadata = { name, ...(effectiveRolePolicyFile ? { requiresRolePolicy: true } : {}) };
            writeFileSync(join(projectsDir, id, 'project.json'), JSON.stringify(metadata), { flag: 'wx' });
            return {reference:id, value:{ name, path: '/projects/' + id }};
          }, id => !deleting.has(id) && projects.get(id), body.idempotencyKey);
          if (!result.replay) projects.set(result.value.path.split('/').at(-1), result.value);
          return json(response, result.value, result.replay ? 200 : 201);
        }
        return apiError(response, 405, 'Method not allowed.');
      }
      const match = pathname.match(projectRoute);
      if (!match) return await primary.handleRequest(request, response, pathname, searchParams);
      const [, id] = match;
      const project = projects.get(id);
      if (!project) return apiError(response, 404, 'Project not found.');
      if (deleting.has(id)) return apiError(response, 409, 'Project deletion is in progress.');
      ensureWorkspace(id,project);
      activeRequests.set(id, (activeRequests.get(id) ?? 0) + 1);
      let handled = false;
      let released = false;
      function release() {
        if (!handled || released || (!response.writableFinished && !response.destroyed)) return;
        released = true;
        const remaining = activeRequests.get(id) - 1;
        if (remaining) activeRequests.set(id, remaining);
        else activeRequests.delete(id);
      }
      response.once('close', release);
      try {
        const workspace = await workspaces.get(id);
        return await workspace.handleRequest(request, response, pathname.slice(project.path.length) || '/', searchParams);
      } finally {
        handled = true;
        release();
      }
    } catch (error) {
      if (response.headersSent) return response.destroy();
      if (error instanceof TagSetError) return apiError(response, error.status, error.message, error.code);
      reportFailure(error, 'project');
      return apiError(response, 500, 'Project operation failed.');
    }
  }

  const closeData = async () => {
    await primary.close();
    for (const opened of await Promise.allSettled(workspaces.values())) {
      if (opened.status === 'fulfilled') await opened.value.close();
    }
  };
  async function bindExtraHost(ipHost) {
    try {
      const candidate = activeLanTls
        ? createHttpsServer({ cert: lanTls.cert, key: lanTls.key }, handleRequest)
        : createServer(handleRequest);
      candidate.listen({ port: boundPort, host: ipHost });
      await once(candidate, 'listening');
      return candidate;
    } catch (error) {
      reportFailure(error, 'listener');
      return undefined;
    }
  }

  if (lanHost) {
    lanServer = await bindExtraHost(lanHost);
    if (lanServer) {
      activeLanHost = lanHost;
      activeLanCookieToken = randomBytes(16).toString('hex');
      activeLanExchangeCode = typeof lanToken === 'string' && lanToken.length >= 16 ? lanToken : randomBytes(16).toString('hex');
      startLanIdleTimer();
    }
  }


  return {
    url: 'http://127.0.0.1:' + boundPort,
    jobs: primary.jobs,
    networkPolicy: serverNetworkPolicy,
    networkPolicyPath: serverPolicyFile,
    get lanUrl() { return lanServer ? lanScheme + activeLanHost + ':' + boundPort : undefined; },
    get lanToken() { return activeLanExchangeCode; },
    async close() {
      if (lanIdleTimer) {
        clearInterval(lanIdleTimer);
        lanIdleTimer = undefined;
      }
      const listeners = [server, ...(lanServer ? [lanServer] : [])];
      await Promise.all(listeners.map(listener => closeServer(listener, { force: true })));
      await closeData();
    }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  installLocalSockets();
  const net = await loadNetworkConfig(networkConfigPath);
  const envPort = Number(process.env.TECTUM_PORT || process.env.PORT || 8775);
  const port = Number.isInteger(envPort) && envPort >= 0 && envPort <= 65535 ? envPort : 8775;
  const firstStart = !existsSync(defaultDb);
  const biDirEnv = process.env.TECTUM_BI_DIR;
  const pgEnv = process.env.TECTUM_POSTGRES_SOURCES;
  const tlsCertEnv = process.env.TECTUM_LAN_TLS_CERT;
  const tlsKeyEnv = process.env.TECTUM_LAN_TLS_KEY;
  if (Boolean(tlsCertEnv) !== Boolean(tlsKeyEnv)) {
    throw new Error('Укажите оба параметра TLS: TECTUM_LAN_TLS_CERT и TECTUM_LAN_TLS_KEY.');
  }
  const lanTls = tlsCertEnv && tlsKeyEnv
    ? {
        cert: await readFile(resolve(localFilePath(tlsCertEnv))),
        key: await readFile(resolve(localFilePath(tlsKeyEnv)))
      }
    : undefined;
  const portal = await startPortal({
    port,
    lanHost: net.lanHost,
    lanConfigPath: networkConfigPath,
    lanTls,
    publicUrl: process.env.TECTUM_PUBLIC_URL,
    biDirectory: biDirEnv && resolve(localFilePath(biDirEnv)),
    postgresByProject: pgEnv ? JSON.parse(pgEnv) : undefined
  }).catch(error => {
    if (error.code === 'EADDRINUSE') {
      console.error('Port ' + port + ' is already in use. Stop the other server or choose another port.');
      console.error('Порт ' + port + ' занят. Остановите другой сервер или выберите другой порт.');
    } else if (['ACCESS_SETTINGS_REQUIRED','INCOMPLETE_RESTORE'].includes(error.code)) console.error(error.message);
    else throw error;
    process.exitCode = 1;
  });
  if (portal) {
    console.log(portal.url);
    if (firstStart && legacyDataDirectoryCandidates({portalRoot, dataDirectory}).length) {
      console.warn('Data from a previous version was found. Follow the upgrade guide to back it up before moving it.');
      console.warn('Найдены данные предыдущей версии. Перед переносом сделайте копию по инструкции обновления.');
    }
    const modeKey = 'networkMode.mode.' + portal.networkPolicy.mode;
    console.log('Outbound connections · ' + formatTranslation(modeKey, 'en') + ' / Исходящие подключения · ' + formatTranslation(modeKey, 'ru'));
    if (portal.lanUrl) console.log('Local network:', portal.lanUrl + '/');
  }
}
