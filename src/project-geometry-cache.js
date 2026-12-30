import { textT as t } from './text-i18n.js';
import { pruneFolderNwdSessionCache } from './nwd-session-cache.js';
import { pruneGeometryPageCache } from './geometry-page-cache.js';
import { pruneNwdBranchCache } from './nwd-branch-cache.js';
import { getSubDir, readFileIfExists, writeFileAtomic } from './project-io.js';

const CACHE_DIR = 'cache';
const CACHE_INDEX = 'index.json';
const CACHE_FORMAT = 1;

export function createGeometryCache({ getFolderHandle, listModelFiles, modelRevisionOf }) {

  // P3DM geometry cache: <project>/cache/<hash>.p3dm.gz + cache/index.json.
  // The index remembers the model revision and generator settings of every
  // cached file, so a replaced, removed or changed model drops only its own
  // cache. The viewer still keys lookups by a content fingerprint, which also
  // protects against a same-size/same-mtime replacement.
  function emptyCacheIndex() {
    return { version: CACHE_FORMAT, entries: {} };
  }

  async function readCacheIndex(folder) {
    try {
      const sub = await getSubDir(folder, CACHE_DIR, false);
      const raw = await readFileIfExists(sub, CACHE_INDEX);
      if (!raw) return emptyCacheIndex();
      const parsed = JSON.parse(new TextDecoder().decode(raw));
      if (parsed?.version !== CACHE_FORMAT || !parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
        return emptyCacheIndex();
      }
      return parsed;
    } catch {
      return emptyCacheIndex();
    }
  }

  async function writeCacheIndex(folder, index) {
    try {
      const sub = await getSubDir(folder, CACHE_DIR, true);
      await writeFileAtomic(sub, CACHE_INDEX, new TextEncoder().encode(JSON.stringify(index)));
      return true;
    } catch { return false; }
  }

  async function cacheFileName(key) {
    try {
      if (globalThis.crypto?.subtle) {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
        const hex = [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
        return hex + '.p3dm.gz';
      }
    } catch {}
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
    return 'f' + h.toString(16).padStart(8, '0') + '-' + key.length + '.p3dm.gz';
  }

  async function removeCacheFile(folder, filename) {
    if (!filename) return;
    try {
      const sub = await getSubDir(folder, CACHE_DIR, false);
      await sub.removeEntry(filename);
    } catch {}
  }

  // Removes one fingerprint entry and its gzip file. Used for corrupt caches too.
  async function deleteProjectCache(key) {
    if (!getFolderHandle()) return false;
    const folder = getFolderHandle();
    const index = await readCacheIndex(folder);
    const entry = index.entries[key];
    if (!entry) return false;
    delete index.entries[key];
    await removeCacheFile(folder, entry.file);
    await writeCacheIndex(folder, index);
    return true;
  }

  async function readProjectCache(key) {
    if (!getFolderHandle()) return null;
    const folder = getFolderHandle();
    const index = await readCacheIndex(folder);
    const entry = index.entries[key];
    if (!entry?.file) return null;
    try {
      const sub = await getSubDir(folder, CACHE_DIR, false);
      const file = await (await sub.getFileHandle(entry.file)).getFile();
      if (entry.bytes != null && file.size !== entry.bytes) throw new Error(t('projectStore.cacheSizeMismatch'));
      const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
      if (head.length !== 2 || head[0] !== 0x1f || head[1] !== 0x8b) throw new Error(t('projectStore.cacheNotGzip'));
      return file;
    } catch {
      // A truncated or damaged cache is not ready geometry: forget it so the
      // caller rebuilds the P3DM from the source and writes a fresh entry.
      await deleteProjectCache(key);
      return null;
    }
  }

  async function writeProjectCache(key, buffer, meta = {}) {
    const folder = getFolderHandle();
    if (!folder || typeof CompressionStream !== 'function') return false;
    try {
      const sub = await getSubDir(folder, CACHE_DIR, true);
      const name = await cacheFileName(key);
      const file = await sub.getFileHandle(name, { create: true });
      const writable = await file.createWritable();
      try {
        const blob = buffer instanceof Blob ? buffer : new Blob([buffer]);
        await blob.stream().pipeThrough(new CompressionStream('gzip')).pipeTo(writable);
      } catch (error) {
        try { await writable.abort(); } catch {}
        throw error;
      }
      const info = await (await sub.getFileHandle(name)).getFile();
      const head = new Uint8Array(await info.slice(0, 2).arrayBuffer());
      if (info.size < 2 || head[0] !== 0x1f || head[1] !== 0x8b) throw new Error(t('projectStore.gzipIncomplete'));
      const index = await readCacheIndex(folder);
      index.entries[key] = {
        file: name,
        modelFilename: meta.modelFilename || '',
        revision: meta.revision || '',
        options: meta.options || '',
        bytes: info.size,
        savedAt: Date.now()
      };
      const saved = await writeCacheIndex(folder, index);
      if (!saved) throw new Error(t('projectStore.cacheIndexWriteFailed'));
      return true;
    } catch {
      return false;
    }
  }

  async function listP3dmCache() {
    if (!getFolderHandle()) return [];
    const index = await readCacheIndex(getFolderHandle());
    return Object.entries(index.entries).map(([key, entry]) => ({ key, ...entry }));
  }

  // Drops cache entries of a removed/replaced model only.
  async function invalidateModelCache(modelFilename) {
    if (!getFolderHandle() || !modelFilename) return 0;
    const folder = getFolderHandle();
    const index = await readCacheIndex(folder);
    let removed = 0;
    for (const [key, entry] of Object.entries(index.entries)) {
      if (entry.modelFilename !== modelFilename) continue;
      await removeCacheFile(folder, entry.file);
      delete index.entries[key];
      removed++;
    }
    if (removed) await writeCacheIndex(folder, index);
    return removed;
  }

  // Called after the model listing changes: remove entries whose model is gone
  // or whose revision is stale, orphaned files, and the pre-4B .cache folder.
  async function syncP3dmCache(models = null) {
    if (!getFolderHandle()) return { removed: 0 };
    const folder = getFolderHandle();
    const index = await readCacheIndex(folder);
    const list = models || await listModelFiles();
    const current = new Map();
    for (const m of list) current.set(m.filename, m.revision || modelRevisionOf(m));
    let removed = 0;
    for (const [key, entry] of Object.entries(index.entries)) {
      if (!entry.modelFilename) continue;
      const revision = current.get(entry.modelFilename);
      if (revision === undefined || (entry.revision && entry.revision !== revision)) {
        await removeCacheFile(folder, entry.file);
        delete index.entries[key];
        removed++;
      }
    }
    if (removed) await writeCacheIndex(folder, index);
    try {
      const sub = await getSubDir(folder, CACHE_DIR, false);
      const used = new Set(Object.values(index.entries).map((entry) => entry.file));
      for await (const [name, handle] of sub.entries()) {
        if (handle.kind !== 'file' || name === CACHE_INDEX || used.has(name)) continue;
        try { await sub.removeEntry(name); } catch {}
      }
    } catch {}
    // Old layout (<project>/.cache/<fingerprint>.mesh.gz) had no revision
    // metadata and cannot be invalidated safely; it is disposable by design.
    try { await folder.removeEntry('.cache', { recursive: true }); } catch {}
    // Keep the NWD session index cache bounded and drop corrupt/stale entries;
    // it lives in cache/nwd/ and is independent of the P3DM manifest.
    try { await pruneFolderNwdSessionCache(folder); } catch {}
    // Cache/geometry holds content-addressed vertex pages. Its manifest is
    // independent of the P3DM index; pruning enforces the LRU byte/entry budget
    // and removes corrupt or orphaned page files.
    try { await pruneGeometryPageCache(folder); } catch {}
    // Cache/nwd-branches holds decoded NWD branches for exact adopt-load. It
    // is bounded and disposable like the other caches; prune its LRU and any
    // corrupt, stale or orphaned files.
    try { await pruneNwdBranchCache(folder); } catch {}
    return { removed };
  }

  return {
    readProjectCache, writeProjectCache, deleteProjectCache, listP3dmCache, invalidateModelCache,
    syncP3dmCache
  };
}
