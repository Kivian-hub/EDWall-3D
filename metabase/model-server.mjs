import '../server/env-compat.mjs';
import { projectAccess } from './project-access.mjs';
import { localFilePath, localOrigin, parseAllowedLanHosts, parseLocalListenHost, portalCsp } from '../server/local-policy.mjs';
import { installLocalSockets, parseTrustedProxyCidrs, resolveRequestClient } from '../server/local-sockets.mjs';
import { createLocalFetch } from '../server/local-fetch.mjs';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createModelRevision, selectionRoutes } from './model-selections.mjs';

const allowedHosts = parseAllowedLanHosts();
const trustedProxies = parseTrustedProxyCidrs();
const localRequest = createLocalFetch({ allowedHosts });
installLocalSockets({ allowedHosts });
const portal = fileURLToPath(new URL('../', import.meta.url));
const bundle = resolve(localFilePath(process.env.TECTUM_VIEWER_DIST || join(portal, 'dist-report')));
const source = process.env.TECTUM_NWD_FILE ? resolve(localFilePath(process.env.TECTUM_NWD_FILE)) : null;
const registry = process.env.TECTUM_REGISTRY_DB ? resolve(localFilePath(process.env.TECTUM_REGISTRY_DB)) : null;
const registryJson = process.env.TECTUM_REGISTRY_JSON && localFilePath(process.env.TECTUM_REGISTRY_JSON);
const envPort = Number(process.env.TECTUM_VIEWER_PORT || 8776);
const port = Number.isInteger(envPort) && envPort > 0 && envPort <= 65535 ? envPort : 8776;
const localHost = '127.0.0.1:' + port;
const viewerHost = parseLocalListenHost(process.env.TECTUM_VIEWER_HOST);
const viewerOrigin = localOrigin(process.env.TECTUM_VIEWER_ORIGIN || 'http://' + localHost, { allowedHosts });
const publicHost = new URL(viewerOrigin).host;
const requestHosts = new Set([localHost, 'localhost:' + port, publicHost]);
if (viewerHost !== '0.0.0.0') requestHosts.add((viewerHost === '::1' ? '[::1]' : viewerHost) + ':' + port);
const ancestors = (process.env.TECTUM_METABASE_ORIGINS || 'http://127.0.0.1:3000')
  .split(/\s+/).filter(Boolean).map(origin => localOrigin(origin, { allowedHosts })).join(' ');
const ifcOrigin = localOrigin(process.env.TECTUM_IFC_ORIGIN || 'http://127.0.0.1:8775', { allowedHosts });
const revision = createModelRevision(source);
const mbUrl = localOrigin(process.env.TECTUM_MB_URL || 'http://127.0.0.1:3000', { allowedHosts });
const authCacheSec = Number(process.env.TECTUM_MB_AUTH_CACHE_SEC ?? 15);
const cacheTtlMs = Number.isFinite(authCacheSec) && authCacheSec >= 0 ? authCacheSec * 1000 : 15_000;
const selections = selectionRoutes({
  revision,
  metabase: mbUrl,
  viewerOrigin,
  request: localRequest
});
const authorize = projectAccess({
  origin: viewerOrigin,
  metabase: mbUrl,
  cardId: process.env.TECTUM_MB_ACCESS_CARD_ID,
  allowedHosts,
  cacheTtlMs,
  request: localRequest
});
const forward = new Set(['/model.ifc', '/api/models/default/mesh', '/api/tags']);

async function readRegistry() {
  if (registryJson) {
    const rows = JSON.parse((await readFile(registryJson, 'utf8')).replace(/^\uFEFF/, ''));
    if (!Array.isArray(rows) || !rows.every(row => typeof row?.code === 'string' &&
      typeof row.branch === 'string' && typeof row.name === 'string' &&
      ['Точное', 'Частичное', 'Exact', 'Partial'].includes(row.kind) && Number.isInteger(row.expected) && row.expected >= 0)) {
      throw new Error('Некорректный формат реестра NWD');
    }
    return rows.map(({approved, ...row}) => ({
      ...row,
      kind: row.kind === 'Exact' ? 'Точное' : row.kind === 'Partial' ? 'Частичное' : row.kind
    }));
  }
  if (!registry) {
    const err = new Error('Не задан TECTUM_REGISTRY_DB или TECTUM_REGISTRY_JSON');
    err.code = 'ENOENT';
    throw err;
  }
  const db = new DatabaseSync(registry, { readOnly: true });
  try {
    // Only a catalog decision with a matching audit entry can extend the report.
    const decisions = new Map();
    if (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('nwd_tag_matches','nwd_match_history')").get().n === 2) {
      const confirmed = db.prepare(`SELECT m.tag_code AS code,m.candidates_json,m.selected,h.candidate_json
        FROM nwd_tag_matches m JOIN nwd_match_history h ON h.id =
          (SELECT max(id) FROM nwd_match_history WHERE code=m.tag_code)
        WHERE m.selected IS NOT NULL AND h.action='confirm'`);
      for (const entry of confirmed.all()) {
        const ref = JSON.parse(entry.candidates_json)[entry.selected];
        if (ref?.parts && JSON.stringify(ref) === entry.candidate_json) decisions.set(entry.code,ref);
      }
    }
    return db.prepare(`SELECT code, category AS kind,
      COALESCE(json_extract(attributes_json, '$.nwd_branch_count'), json_extract(attributes_json, '$."Объектов в ветке"')) AS expected,
      COALESCE(json_extract(attributes_json, '$.nwd_branch'), json_extract(attributes_json, '$."Ветка NWD"')) AS branch,
      COALESCE(json_extract(attributes_json, '$.nwd_object_name'), json_extract(attributes_json, '$."Имя объекта в NWD"')) AS name, * FROM tags`).all()
      .map(row => ({
        code: row.code, kind: row.kind, approved: decisions.get(row.code), branch: row.branch, name: row.name, expected: row.expected,
        ifcClass: row.ifc_class, ifcName: row.ifc_name, displayName: row.display_name, storey: row.storey,
        module: row.module, pbs: row.pbs, discipline: row.discipline, attributes: JSON.parse(row.attributes_json || '{}'),
        excelAttributes: JSON.parse(row.excel_attributes_json || '[]'), excelSource: row.excel_source,
        links: JSON.parse(row.links_json || '[]')
      }));
  } finally { db.close(); }
}

const server = createServer(async (req, res) => {
  try {
    const client = resolveRequestClient({
      remoteAddress: req.socket.remoteAddress,
      headers: req.headers,
      trustedProxies
    });
    const hostHeader = String(req.headers.host || '').toLowerCase();
    if (!client.ok || !requestHosts.has(hostHeader)) {
      res.writeHead(403).end(); return;
    }
    const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Security-Policy', portalCsp({ embedded: pathname === '/expanded-portal.html' }) + "; frame-ancestors 'self' " + ancestors);
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control','private, no-store');
    if (pathname !== '/health') {
      const status = await authorize(req.headers);
      if (status !== 200) { res.writeHead(status).end(); return; }
    }
    if (pathname === '/model-selections') return await selections(req, res, searchParams.get('model'));
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    if (pathname === '/health') { res.end('EDWall-3D'); return; }
    if (pathname === '/nwd/registry') {
      if (!source) { res.writeHead(404).end(); return; }
      const tags = await readRegistry();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ tags, modelName: basename(source), version: await revision('nwd') }));
      return;
    }
    // Only expose exact tag mentions from the configured IFC project.
    let query = '';
    if (pathname === '/api/documents') {
      const tag = searchParams.get('tag');
      if (searchParams.size !== 1 || !tag?.trim()) { res.writeHead(400).end(); return; }
      query = '?' + new URLSearchParams({ tag });
    }
    if (query || forward.has(pathname) || /^\/api\/tags\/[^/]+$/.test(pathname)) {
      const response = await localRequest(ifcOrigin + pathname + query);
      res.writeHead(response.status, { 'Content-Type': response.headers.get('Content-Type') || 'application/octet-stream' });
      if (response.body) await pipeline(Readable.fromWeb(response.body), res);
      else res.end();
      return;
    }
    let file;
    let type;
    if (pathname === '/nwd/plant.nwd') {
      if (!source) { res.writeHead(404).end(); return; }
      file = source; type = 'application/octet-stream';
    }
    else if (pathname === '/report-model.html') { file = join(bundle, 'report-model.html'); type = 'text/html; charset=utf-8'; }
    else if (pathname === '/expanded-portal.html') { file = join(bundle, 'full', 'index.html'); type = 'text/html; charset=utf-8'; }
    else if (/^\/assets\/[a-zA-Z0-9._-]+\.js$/.test(pathname)) { file = join(bundle, pathname.slice(1)); type = 'text/javascript'; }
    else if (/^\/assets\/[a-zA-Z0-9._-]+\.css$/.test(pathname)) { file = join(bundle, pathname.slice(1)); type = 'text/css; charset=utf-8'; }
    else if (/^\/assets\/web-ifc-[a-zA-Z0-9_-]+\.wasm$/.test(pathname)) { file = join(bundle, pathname.slice(1)); type = 'application/wasm'; }
    else { res.writeHead(404).end(); return; }
    const info = await stat(file);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size });
    await pipeline(createReadStream(file), res);
  } catch (error) {
    if (!res.headersSent) res.writeHead(error.code === 'ENOENT' ? 404 : 500);
    res.end();
    if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(error.message);
  }
});
server.listen(port, viewerHost);
