import { createModelFiles } from './project-model-files.js';
import { createProjectDocuments } from './project-documents.js';
import { createGeometryCache } from './project-geometry-cache.js';
import { getSubDir, readFileIfExists, writeFileAtomic } from './project-io.js';
import { textT as t } from './text-i18n.js';
import { schemaVersion } from '../core/catalog/schema-version.mjs';
import { createProjectSaves } from './project-saves.js';
import { buildArchive, readArchive, archiveLimit } from '../server/project-backup.mjs';
import { serializeSnapshotManifest, snapshotFilePath, validateSnapshotManifest } from '../core/snapshot/manifest.mjs';

const MODEL_EXT_RE = /\.(ifc|rvm|nwd|nwf|nwc)$/i;

const IDB_NAME = '3d-portal-portable';
const IDB_STORE = 'kv';
const KEY_DIR = 'project-dir-handle';
const KEY_RECENT = 'recent-project-folders';
const KEY_DB_BACKUP = 'project-db-snapshot';
const KEY_SNAPSHOT = 'project-snapshot-v2';
const KEY_SNAPSHOT_META = 'project-snapshot-meta';
const RECENT_LIMIT = 10;
const OPFS_DIR = 'tectum-3d-project';
export function isOpfsProtocolAllowed(locationLike = typeof location === 'undefined' ? null : location) {
  if (!locationLike) return true;
  return locationLike.protocol === 'http:' || locationLike.protocol === 'https:';
}

// The revision identity of a model in both the listing and the /file response.
// It includes the paired ATT file because ATT changes alter the parsed P3DM.
export function modelRevisionOf(model) {
  return [model.filename, model.sizeBytes, model.lastModified,
    model.attFilename || '', model.attSizeBytes || 0, model.attLastModified || 0].join(':');
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error(t('projectStore.indexedDbUnavailable')));
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbOp(mode, fn) {
  const db = await openIdb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, mode);
      const req = fn(tx.objectStore(IDB_STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IDB abort'));
    });
  } finally {
    db.close();
  }
}

export const idbGet = (key) => idbOp('readonly', (s) => s.get(key)).catch(() => null);
export const idbSet = (key, val) => idbOp('readwrite', (s) => s.put(val, key)).catch(() => {});
export const idbDel = (key) => idbOp('readwrite', (s) => s.delete(key)).catch(() => {});

export function createProjectStore({ validateDatabase } = {}) {
  let dirHandle = null;
  let projectName = t('projectStore.localProject');
  let mode = 'memory'; // 'folder' | 'memory' | 'file'
  const memModels = new Map(); // filename -> { name, filename, sizeBytes, buffer: ArrayBuffer }
  const memAttachments = new Map(); // filename -> { bytes: Uint8Array, mimeType }
  const memDocumentBlobs = new Map(); // checksum -> Uint8Array
  const memRegistry = new Map(); // filename -> File/Blob
  const memAtts = new Map(); // attFilename -> { file, sizeBytes, lastModified }
  const saves = createProjectSaves({ write: persistDatabase, changed: emit });
  const { scheduleSave, flushSave, saveDbBytes } = saves;
  const listeners = new Set();
  let recentFolders = null;
  let recentVersion = 0;
  let opfsAvailability = null;

  function emit() {
    const state = getState();
    for (const fn of listeners) {
      try { fn(state); } catch {}
    }
  }

  function getState() {
    return {
      mode,
      projectName,
      hasFolder: Boolean(dirHandle),
      folderName: dirHandle ? (mode === 'opfs' ? projectName : dirHandle.name) : '',
      canUseFolderApi: typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function',
      canUseOpfs: opfsAvailability === true,
      recentVersion,
      ...saves.state()
    };
  }

  // The current project directory handle (a picked folder or OPFS project
  // storage), or null in memory/file/Desktop modes. Workers receive it to keep
  // the NWD session index beside the project and so it moves with the folder.
  function getFolderHandle() {
    return dirHandle;
  }

  async function ensurePermission(handle, rw = true) {
    const opts = { mode: rw ? 'readwrite' : 'read' };
    // OPFS directory handles always belong to the current origin.
    if (typeof handle.queryPermission !== 'function') return true;
    if (await handle.queryPermission(opts) === 'granted') return true;
    if (typeof handle.requestPermission !== 'function') return false;
    return (await handle.requestPermission(opts)) === 'granted';
  }

  function sameFolder(a, b) {
    if (!a || !b) return Promise.resolve(false);
    if (a === b) return Promise.resolve(true);
    if (typeof a.isSameEntry === 'function') {
      try { return Promise.resolve(a.isSameEntry(b)).catch(() => false); } catch { return Promise.resolve(false); }
    }
    return Promise.resolve(a.name === b.name);
  }

  async function readRecentFolders() {
    if (recentFolders) return recentFolders;
    let list = await idbGet(KEY_RECENT);
    if (!Array.isArray(list) || !list.length) {
      // Migrate the single-handle format of earlier Portable versions.
      const legacy = await idbGet(KEY_DIR);
      list = legacy ? [{ handle: legacy, name: legacy.name || '', lastOpenedAt: 0 }] : [];
    }
    recentFolders = list
      .filter((entry) => entry && entry.handle)
      .map((entry) => ({ handle: entry.handle, name: entry.name || entry.handle.name || '', lastOpenedAt: entry.lastOpenedAt || 0 }));
    return recentFolders;
  }

  async function rememberRecentFolder(handle) {
    const list = await readRecentFolders();
    const kept = [];
    for (const entry of list) {
      if (await sameFolder(entry.handle, handle)) continue;
      kept.push(entry);
    }
    kept.unshift({ handle, name: handle.name || '', lastOpenedAt: Date.now() });
    if (kept.length > RECENT_LIMIT) kept.length = RECENT_LIMIT;
    recentFolders = kept;
    recentVersion++;
    await idbSet(KEY_RECENT, kept);
  }

  async function getRecentFolders() {
    const list = await readRecentFolders();
    const result = [];
    for (let index = 0; index < list.length; index++) {
      const entry = list[index];
      let permission = 'granted';
      try {
        if (typeof entry.handle.queryPermission === 'function') {
          permission = await entry.handle.queryPermission({ mode: 'readwrite' });
        }
      } catch { permission = 'prompt'; }
      result.push({
        index, name: entry.name, lastOpenedAt: entry.lastOpenedAt, permission,
        current: entry.handle === dirHandle && mode === 'folder'
      });
    }
    return result;
  }

  async function forgetRecentFolder(index, version) {
    const list = await readRecentFolders();
    if (version !== recentVersion || !list[index]) throw new Error(t('projectStore.recentFolderMissing'));
    const kept = list.filter((_, i) => i !== index);
    await idbOp('readwrite', s => {
      if (kept.length) s.put(kept[0].handle, KEY_DIR);
      else s.delete(KEY_DIR);
      return s.put(kept, KEY_RECENT);
    });
    if (recentVersion === version) {
      recentFolders = kept;
      recentVersion++;
      emit();
    }
  }

  async function openRecentFolder(index) {
    const list = await readRecentFolders();
    const entry = list[Number(index)];
    if (!entry) throw new Error(t('projectStore.recentFolderMissing'));
    return openFolderHandle(entry.handle);
  }

  async function getSavedFolderInfo() {
    const list = await readRecentFolders();
    const h = list[0]?.handle || await idbGet(KEY_DIR);
    if (!h) return null;
    let permission = 'prompt';
    try {
      if (typeof h.queryPermission === 'function') permission = await h.queryPermission({ mode: 'readwrite' });
      else permission = 'granted';
    } catch {}
    return { handle: h, name: h.name, permission };
  }

  async function activateDirectory(handle, nextMode, nextName) {
    await saves.drain();
    let dbBytes = await readFileIfExists(handle, 'project.sqlite');
    if (!dbBytes) dbBytes = await readFileIfExists(handle, 'tags.sqlite');
    if (dbBytes) await validateDatabase?.(dbBytes);
    if (dbBytes?.length >= 100) {
      const version = new DataView(dbBytes.buffer,dbBytes.byteOffset).getUint32(60);
      if (version > 0 && version < schemaVersion) {
        const path = 'project.pre-v'+version+'-'+crypto.randomUUID()+'.sqlite';
        await writeFileAtomic(handle,path,dbBytes);
        const saved = await readFileIfExists(handle,path);
        if (saved?.length !== dbBytes.length || !saved.every((byte,i)=>byte===dbBytes[i]))
          throw new Error(t('projectStore.updateCheckFailed'));
      }
    }
    await saves.drain();
    dirHandle = handle;
    projectName = nextName;
    mode = nextMode;
    memModels.clear();
    memAtts.clear();
    memRegistry.clear();
    memAttachments.clear();
    memDocumentBlobs.clear();
    saves.reset(dirHandle, projectName, mode);
    emit();
    return { dbBytes, name: projectName };
  }

  async function openFolderHandle(handle) {
    const granted = await ensurePermission(handle, true);
    if (!granted) throw new Error(t('projectStore.folderAccessDenied'));
    // Remember the folder before the state event, so the header can redraw its
    // recent-folders switcher with the new entry in the same turn.
    await rememberRecentFolder(handle);
    const result = await activateDirectory(handle, 'folder', handle.name);
    await idbSet(KEY_DIR, handle);
    return result;
  }

  // Persistent browser storage for browsers without a folder picker
  // (Firefox, Safari). It is a normal directory handle, so project.sqlite,
  // models/, attachments/ and cache/ use the same code paths as a project folder.
  async function probeOpfs() {
    if (opfsAvailability !== null) return opfsAvailability;
    try {
      if (!isOpfsProtocolAllowed() || typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') {
        opfsAvailability = false;
      } else {
        await navigator.storage.getDirectory();
        opfsAvailability = true;
      }
    } catch { opfsAvailability = false; }
    return opfsAvailability;
  }

  async function getOpfsDirectory(create = false) {
    if (!isOpfsProtocolAllowed()) throw new Error('Persistent browser storage (OPFS) is available only on http(s) pages.');
    if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') {
      throw new Error(t('projectStore.opfsUnavailable'));
    }
    const root = await navigator.storage.getDirectory();
    // Resume in place. A newer empty folder must not shadow the only database.
    for (const name of [OPFS_DIR, 'kladis-3d-project']) {
      try {
        const directory = await root.getDirectoryHandle(name, { create: false });
        await directory.getFileHandle('project.sqlite');
        return directory;
      } catch (error) {
        if (error.name !== 'NotFoundError') throw error;
      }
    }
    return root.getDirectoryHandle(OPFS_DIR, { create });
  }

  async function getOpfsProjectInfo() {
    try {
      const handle = await getOpfsDirectory(false);
      const db = await readFileIfExists(handle, 'project.sqlite');
      if (!db) return null;
      return { name: 'EDWall-3D browser storage', databaseSizeBytes: db.length };
    } catch { return null; }
  }

  async function openOpfs() {
    const handle = await getOpfsDirectory(true);
    const result = await activateDirectory(handle, 'opfs', 'EDWall-3D browser storage');
    opfsAvailability = true;
    try { await navigator.storage.persist?.(); } catch {}
    return result;
  }

  async function pickFolder() {
    if (typeof window.showDirectoryPicker !== 'function') {
      throw new Error(t('projectStore.folderPickerUnsupported'));
    }
    const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: '3d-portal-project' });
    return openFolderHandle(handle);
  }

  async function resumeSavedFolder() {
    const info = await getSavedFolderInfo();
    if (!info) throw new Error(t('projectStore.savedFolderMissing'));
    return openFolderHandle(info.handle);
  }

  async function openInMemory({ name = t('projectStore.newProject'), dbBytes = null } = {}) {
    await saves.drain();
    dirHandle = null;
    projectName = name;
    mode = dbBytes ? 'file' : 'memory';
    memModels.clear();
    memAtts.clear();
    memRegistry.clear();
    memAttachments.clear();
    memDocumentBlobs.clear();
    saves.reset(dirHandle, projectName, mode);
    emit();
    return { dbBytes, name: projectName };
  }

  async function loadIdbSnapshot() {
    const snapshot = await idbGet(KEY_SNAPSHOT);
    if (snapshot?.dbBytes) return snapshot;
    // Older versions stored the name independently. It could belong to another folder.
    const bytes = await idbGet(KEY_DB_BACKUP);
    return bytes ? { dbBytes: new Uint8Array(bytes), name: t('projectStore.previousVersionSnapshot') } : null;
  }

  async function loadIdbSnapshotMeta() {
    return idbGet(KEY_SNAPSHOT_META);
  }

  async function rotateBackups(folder, bytes) {
    // Use the actual file in this folder. Two projects may have identical names.
    try {
      const latest = await (await folder.getFileHandle('project.bak1.sqlite')).getFile();
      if (latest.size && new Date(latest.lastModified).toDateString() === new Date().toDateString()) return;
    } catch (err) {
      if (err.name !== 'NotFoundError') throw err;
    }
    for (const n of [2, 1]) {
      const old = await readFileIfExists(folder, 'project.bak' + n + '.sqlite');
      if (old) await writeFileAtomic(folder, 'project.bak' + (n + 1) + '.sqlite', old);
    }
    await writeFileAtomic(folder, 'project.bak1.sqlite', bytes);
  }

  async function persistDatabase({ folder, name, mode }, bytes) {
    const warnings = [];
    if (folder) {
      await writeFileAtomic(folder, 'project.sqlite', bytes);
      try { await rotateBackups(folder, bytes); }
      catch { warnings.push(t('projectStore.dailyBackupFailed')); }
      // A folder (or OPFS) project is the source of truth. IndexedDB keeps only
      // the directory handle and light metadata; the full database is never
      // copied there while a folder copy exists. Backups rotate on disk.
      try {
        await idbOp('readwrite', store => {
          const request = store.put({ name, mode, updatedAt: Date.now() }, KEY_SNAPSHOT_META);
          store.delete(KEY_SNAPSHOT);
          store.delete(KEY_DB_BACKUP);
          return request;
        });
      } catch {}
      return warnings.join(' ') || null;
    }
    try {
      const documentBlobs = [...memDocumentBlobs.entries()].map(([checksum, blob]) => ({ checksum, bytes: blob }));
      await idbOp('readwrite', store => {
        const request = store.put({ name, mode, dbBytes: bytes, documentBlobs, updatedAt: Date.now() }, KEY_SNAPSHOT);
        store.delete(KEY_DB_BACKUP);
        return request;
      });
    } catch (error) {
      throw new Error(t('projectStore.snapshotNotSaved', { message: error.message }));
    }
    return warnings.join(' ') || null;
  }

  function downloadBytes(bytes, filename, mime = 'application/octet-stream') {
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
  }

  const {
    listModelFiles, addModelFile, readModelFile, removeModelFile, setModelAttFile,
    readModelAttFile, removeModelAttFile
  } = createModelFiles({
    MODEL_EXT_RE, memAtts, memModels, getFolderHandle,
    invalidateModelCache: (...args) => invalidateModelCache(...args)
  });

  const {
    listRegistryFiles, readRegistryFile, saveRegistryFile, saveAttachment, readAttachment,
    deleteAttachment, listDocumentBlobs, writeDocumentBlob, setDocumentBlobs
  } = createProjectDocuments({
    getFolderHandle, memRegistry, memAttachments, memDocumentBlobs
  });

  const {
    readProjectCache, writeProjectCache, deleteProjectCache, listP3dmCache, invalidateModelCache,
    syncP3dmCache
  } = createGeometryCache({
    getFolderHandle, listModelFiles, modelRevisionOf
  });

  // Verified dataset marts for Metabase (folder projects only):
  // marts/dataset-<id>.sqlite is the current file and dataset-<id>-r<rev>.sqlite
  // is its immutable archive. Other modes download the verified file instead.
  function martFileName(name) {
    if (typeof name !== 'string' || !/^dataset-[1-9]\d*(?:-r[1-9]\d*)?\.sqlite$/.test(name)) {
      throw new Error(t('projectStore.martFilenameInvalid'));
    }
    return name;
  }

  async function readMartFile(name) {
    if (mode !== 'folder' || !dirHandle) return null;
    try {
      const sub = await getSubDir(dirHandle, 'marts', false);
      const file = await (await sub.getFileHandle(martFileName(name))).getFile();
      return { bytes: new Uint8Array(await file.arrayBuffer()), size: file.size, lastModified: file.lastModified };
    } catch (error) {
      if (error.name === 'NotFoundError') return null;
      throw error;
    }
  }

  async function writeMartFile(name, bytes) {
    if (mode !== 'folder' || !dirHandle) throw new Error(t('projectStore.martFolderOnly'));
    const sub = await getSubDir(dirHandle, 'marts', true);
    await writeFileAtomic(sub, martFileName(name), bytes);
    return 'marts/' + name;
  }

  // Zip backup in browser
  async function buildBackupZip(dbBytes, attachmentsMeta = []) {
    const entries = [{path:'project.sqlite', read:()=>dbBytes}];
    const models = await listModelFiles(true);
    if (models.reduce((n,m)=>n+m.sizeBytes+m.attSizeBytes,0)>archiveLimit)
      throw new Error(t('projectStore.modelsTooLarge'));
    const add = (path, original, reader) => entries.push({ path, original,
      read: async () => new Uint8Array(await (await reader(original)).arrayBuffer()) });
    for (const m of models) {
      add('models/'+m.filename.split('/').pop(), m.filename, readModelFile);
      if (m.attFilename) add('models/'+m.attFilename.split('/').pop(),m.attFilename,readModelAttFile);
    }
    for (const a of attachmentsMeta)
      entries.push({path:'attachments/'+a.filename,read:()=>readAttachment(a.filename)});
    // Only include sources in the project's dedicated directory, never sibling files.
    if (dirHandle) {
      let registry;
      try { registry = await getSubDir(dirHandle, 'registry'); }
      catch (error) { if (error.name !== 'NotFoundError') throw error; }
      if (registry) {
        for await (const [name, handle] of registry.entries()) {
          if (handle.kind === 'file' && /\.(xlsx|xls|csv|sqlite|db)$/i.test(name))
            add('registry/'+name, name, () => handle.getFile());
        }
      }
    }
    for (const [name] of memRegistry) add('registry/'+name,name,readRegistryFile);
    for (const [checksum, data] of await listDocumentBlobs()) entries.push({ path: 'document-blobs/' + checksum, original: checksum, read: () => data });
    return buildArchive(entries,{portable:true,projectName,attachmentsCount:attachmentsMeta.length,
      format:'tectum-project', archiveVersion:1});
  }

  async function restoreBackup(bytes, validate) {
    const {manifest,entries} = await readArchive(bytes,true);
    const dbBytes = entries.get('project.sqlite').data;
    if (validate) await validate(dbBytes);
    for (const [path,{original}] of entries) {
      if (path.startsWith('models/') && (!/^(?:(?:mem|models)\/)?[^/\\:]+$/.test(original) ||
          original.split('/').pop() !== path.slice(7))) throw new Error(t('projectStore.badModelPath'));
    }
    const state = await openInMemory({name:manifest.projectName,dbBytes});
    for (const [path,{data,original}] of entries) {
      const name = path.split('/').pop();
      if (path.startsWith('models/')) {
        const file = new File([data],name);
        const target = /\.att$/i.test(name) ? memAtts : memModels;
        target.set(original,{filename:original,name:name.replace(MODEL_EXT_RE,''),file,sizeBytes:file.size,lastModified:file.lastModified});
      }
      if (path.startsWith('attachments/')) await saveAttachment(name,data,'application/octet-stream');
      if (path.startsWith('registry/')) memRegistry.set(name,new File([data],name));
      if (path.startsWith('document-blobs/')) { if (!/^[0-9a-f]{64}$/.test(name)) throw new Error('Invalid document blob name.'); await writeDocumentBlob(name,data); }
    }
    return state;
  }

  // Folder and OPFS projects keep an immutable private revision beside the
  // live project. An existing revision is never overwritten.
  async function writeSnapshotRevision(manifest, files, viewerDocument = null) {
    if (!dirHandle) return null;
    const viewerBytes = viewerDocument == null ? null : new TextEncoder().encode(viewerDocument);
    const normalized = validateSnapshotManifest(manifest);
    const byPath = new Map(files.map(file => [file.path, file.bytes]));
    for (const entry of normalized.files) {
      const bytes = byPath.get(entry.path);
      if (!bytes || bytes.byteLength !== entry.bytes) throw new Error('Snapshot file is missing or has the wrong size: ' + entry.path);
    }
    const snapshots = await getSubDir(dirHandle, 'snapshots', true);
    const series = await getSubDir(snapshots, normalized.snapshotId, true);
    const revisionName = String(normalized.revision);
    let revisionDir = null;
    try { revisionDir = await series.getDirectoryHandle(revisionName); }
    catch (error) { if (error.name !== 'NotFoundError') throw error; }
    if (revisionDir) {
      const existing = await readFileIfExists(revisionDir, 'snapshot.json');
      const expected = new TextEncoder().encode(serializeSnapshotManifest(normalized));
      if (existing && existing.byteLength === expected.byteLength && existing.every((value, index) => value === expected[index])) {
        return snapshotFilePath(normalized.snapshotId, normalized.revision);
      }
      throw new Error('Snapshot revision already exists with different content. Publish a new revision.');
    }
    revisionDir = await series.getDirectoryHandle(revisionName, { create: true });
    try {
      for (const entry of normalized.files) {
        const parts = entry.path.split('/');
        let folder = revisionDir;
        for (const part of parts.slice(0, -1)) folder = await getSubDir(folder, part, true);
        await writeFileAtomic(folder, parts[parts.length - 1], byPath.get(entry.path));
      }
      await writeFileAtomic(revisionDir, 'snapshot.json', new TextEncoder().encode(serializeSnapshotManifest(normalized)));
      if (viewerBytes) await writeFileAtomic(revisionDir, 'viewer.html', viewerBytes);
    } catch (error) {
      try { await series.removeEntry(revisionName, { recursive: true }); } catch {}
      throw error;
    }
    return snapshotFilePath(normalized.snapshotId, normalized.revision);
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', (event) => {
      if (saves.state().dirty || saves.state().saving) {
        event.preventDefault();
        event.returnValue = '';
      }
    });
  }

  return {
    getState,
    getFolderHandle,
    subscribe(fn) {
      listeners.add(fn);
      fn(getState());
      return () => listeners.delete(fn);
    },
    getSavedFolderInfo,
    getRecentFolders,
    forgetRecentFolder,
    openRecentFolder,
    pickFolder,
    resumeSavedFolder,
    openFolderHandle,
    probeOpfs,
    getOpfsProjectInfo,
    openOpfs,
    openInMemory,
    loadIdbSnapshot,
    loadIdbSnapshotMeta,
    saveDbBytes,
    scheduleSave,
    flushSave,
    downloadBytes,
    listModelFiles,
    addModelFile,
    readModelFile,
    removeModelFile,
    setModelAttFile,
    readModelAttFile,
    removeModelAttFile,
    listRegistryFiles,
    readRegistryFile,
    saveRegistryFile,
    saveAttachment,
    readAttachment,
    deleteAttachment,
    listDocumentBlobs,
    writeDocumentBlob,
    setDocumentBlobs,
    readProjectCache,
    writeProjectCache,
    deleteProjectCache,
    listP3dmCache,
    invalidateModelCache,
    syncP3dmCache,
    readMartFile,
    writeMartFile,
    writeSnapshotRevision,
    buildBackupZip, restoreBackup
  };
}
