import { schemaVersion } from '../core/catalog/schema-version.mjs';
import { createProjectSaves } from './project-saves.js';
import { buildArchive, readArchive, archiveLimit } from '../server/project-backup.mjs';
import { navisworksFormatFromName } from '@cadlink/nwd-parser';

const MODEL_EXT_RE = /\.(ifc|rvm|nwd|nwf|nwc)$/i;

const IDB_NAME = '3d-portal-portable';
const IDB_STORE = 'kv';
const KEY_DIR = 'project-dir-handle';
const KEY_DB_BACKUP = 'project-db-snapshot';
const KEY_SNAPSHOT = 'project-snapshot-v2';

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB недоступен'));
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

async function getSubDir(dir, name, create = false) {
  return dir.getDirectoryHandle(name, { create });
}

async function readFileIfExists(dir, filename) {
  try {
    const fh = await dir.getFileHandle(filename);
    const file = await fh.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    if (error.name === 'NotFoundError') return null;
    throw error;
  }
}

async function writeFileAtomic(dir, filename, data) {
  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (err) {
    try { await writable.abort(); } catch {}
    throw err;
  }
}

export function createProjectStore() {
  let dirHandle = null;
  let projectName = 'Локальный проект';
  let mode = 'memory'; // 'folder' | 'memory' | 'file'
  const memModels = new Map(); // filename -> { name, filename, sizeBytes, buffer: ArrayBuffer }
  const memAttachments = new Map(); // filename -> { bytes: Uint8Array, mimeType }
  const memRegistry = new Map(); // filename -> File/Blob
  const memAtts = new Map(); // attFilename -> { file, sizeBytes, lastModified }
  const saves = createProjectSaves({ write: persistDatabase, changed: emit });
  const { scheduleSave, flushSave, saveDbBytes } = saves;
  const listeners = new Set();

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
      folderName: dirHandle?.name || '',
      canUseFolderApi: typeof window !== 'undefined' && 'showDirectoryPicker' in window,
      ...saves.state()
    };
  }

  async function ensurePermission(handle, rw = true) {
    const opts = { mode: rw ? 'readwrite' : 'read' };
    if (await handle.queryPermission(opts) === 'granted') return true;
    return (await handle.requestPermission(opts)) === 'granted';
  }

  async function getSavedFolderInfo() {
    const h = await idbGet(KEY_DIR);
    if (!h) return null;
    let permission = 'prompt';
    try {
      permission = await h.queryPermission({ mode: 'readwrite' });
    } catch {}
    return { handle: h, name: h.name, permission };
  }

  async function openFolderHandle(handle) {
    const granted = await ensurePermission(handle, true);
    if (!granted) throw new Error('Доступ к папке проекта не выдан.');
    await saves.drain();
    let dbBytes = await readFileIfExists(handle, 'project.sqlite');
    if (!dbBytes) dbBytes = await readFileIfExists(handle, 'tags.sqlite');
    if (dbBytes?.length >= 100) {
      const version = new DataView(dbBytes.buffer,dbBytes.byteOffset).getUint32(60);
      if (version > 0 && version < schemaVersion) {
        const path = 'project.pre-v'+version+'-'+crypto.randomUUID()+'.sqlite';
        await writeFileAtomic(handle,path,dbBytes);
        const saved = await readFileIfExists(handle,path);
        if (saved?.length !== dbBytes.length || !saved.every((byte,i)=>byte===dbBytes[i]))
          throw new Error('Не удалось проверить копию проекта. Обновление отменено.');
      }
    }
    await saves.drain();
    dirHandle = handle;
    projectName = handle.name;
    mode = 'folder';
    memModels.clear();
    memAtts.clear();
    memRegistry.clear();
    memAttachments.clear();
    saves.reset(dirHandle, projectName, mode);
    await idbSet(KEY_DIR, handle);
    emit();
    return { dbBytes, name: projectName };
  }

  async function pickFolder() {
    if (!('showDirectoryPicker' in window)) {
      throw new Error('Браузер не поддерживает выбор папки (File System Access API).');
    }
    const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: '3d-portal-project' });
    return openFolderHandle(handle);
  }

  async function resumeSavedFolder() {
    const info = await getSavedFolderInfo();
    if (!info) throw new Error('Нет сохранённой папки проекта.');
    return openFolderHandle(info.handle);
  }

  async function openInMemory({ name = 'Новый проект', dbBytes = null } = {}) {
    await saves.drain();
    dirHandle = null;
    projectName = name;
    mode = dbBytes ? 'file' : 'memory';
    memModels.clear();
    memAtts.clear();
    memRegistry.clear();
    memAttachments.clear();
    saves.reset(dirHandle, projectName, mode);
    emit();
    return { dbBytes, name: projectName };
  }

  async function loadIdbSnapshot() {
    const snapshot = await idbGet(KEY_SNAPSHOT);
    if (snapshot?.dbBytes) return snapshot;
    // Older versions stored the name independently. It could belong to another folder.
    const bytes = await idbGet(KEY_DB_BACKUP);
    return bytes ? { dbBytes: new Uint8Array(bytes), name: 'Снимок прежней версии' } : null;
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
      catch { warnings.push('Не удалось обновить ежедневную копию.'); }
    }
    try {
      await idbOp('readwrite', store => {
        const request = store.put({ name, mode, dbBytes: bytes, updatedAt: Date.now() }, KEY_SNAPSHOT);
        store.delete(KEY_DB_BACKUP);
        return request;
      });
    } catch (error) {
      if (!folder) throw new Error('Снимок в IndexedDB не сохранён. Скачайте ZIP проекта. ' + error.message);
      warnings.push('Последний снимок в браузере не обновлён.');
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

  // Models in project/models/*.ifc|*.rvm (plus root) or in-memory, with paired *.att files
  async function listModelFiles(strict = false) {
    const list = [];
    const attByStem = new Map(); // normalized stem (without dir/ext) -> { filename, sizeBytes, lastModified }
    const attByPath = new Map(); // exact lowercased path stem (with dir, without ext) -> info

    const recordAtt = (key, sizeBytes, lastModified) => {
      const lowerPathStem = key.replace(/\.att$/i, '').toLowerCase();
      const baseStem = lowerPathStem.split('/').pop();
      const info = { filename: key, sizeBytes, lastModified };
      attByPath.set(lowerPathStem, info);
      if (baseStem && !attByStem.has(baseStem)) attByStem.set(baseStem, info);
    };

    if (dirHandle) {
      const seen = new Set();
      const scanDir = async (d, prefix) => {
        try {
          for await (const [name, handle] of d.entries()) {
            if (handle.kind !== 'file') continue;
            const key = prefix + name;
            if (MODEL_EXT_RE.test(name)) {
              if (seen.has(key)) continue;
              seen.add(key);
              const f = await handle.getFile();
              list.push({
                filename: key,
                name: name.replace(MODEL_EXT_RE, ''),
                format: navisworksFormatFromName(name) || (/\.rvm$/i.test(name) ? 'rvm' : 'ifc'),
                sizeBytes: f.size,
                lastModified: f.lastModified
              });
            } else if (/\.att$/i.test(name)) {
              const f = await handle.getFile();
              recordAtt(key, f.size, f.lastModified);
            }
          }
        } catch (error) { if (strict) throw error; }
      };
      try {
        const modelsSub = await getSubDir(dirHandle, 'models', false);
        await scanDir(modelsSub, 'models/');
      } catch (error) { if (strict && error.name !== 'NotFoundError') throw error; }
      await scanDir(dirHandle, '');
    }
    for (const [attKey, entry] of memAtts) {
      recordAtt(attKey, entry.sizeBytes, entry.lastModified);
    }
    for (const [filename, entry] of memModels) {
      if (!list.some((m) => m.filename === filename)) {
        list.push({
          filename,
          name: entry.name,
          format: navisworksFormatFromName(filename) || (/\.rvm$/i.test(filename) ? 'rvm' : 'ifc'),
          sizeBytes: entry.sizeBytes,
          lastModified: entry.lastModified
        });
      }
    }
    for (const item of list) {
      if (item.format === 'rvm') {
        const pathStem = item.filename.replace(/\.rvm$/i, '').toLowerCase();
        const baseStem = pathStem.split('/').pop();
        const matched = attByPath.get(pathStem) || attByStem.get(baseStem) || null;
        item.attFilename = matched ? matched.filename : '';
        item.attSizeBytes = matched ? matched.sizeBytes : 0;
      } else {
        item.attFilename = '';
        item.attSizeBytes = 0;
      }
    }
    return list;
  }

  async function addModelFile(name, file, formatHint = '') {
    const nwFormat = navisworksFormatFromName(name) || (['nwd', 'nwf', 'nwc'].includes(formatHint) ? formatHint : '');
    const defaultExt = nwFormat ? '.' + nwFormat : formatHint === 'rvm' ? '.rvm' : '.ifc';
    const safeBase = String(name || ('model' + defaultExt))
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim() || ('model' + defaultExt);
    const hasExt = MODEL_EXT_RE.test(safeBase);
    const fileName = hasExt ? safeBase : safeBase + defaultExt;
    const format = navisworksFormatFromName(fileName) || (/\.rvm$/i.test(fileName) ? 'rvm' : 'ifc');

    if (dirHandle) {
      const modelsSub = await getSubDir(dirHandle, 'models', true);
      await writeFileAtomic(modelsSub, fileName, file);
      return {
        filename: 'models/' + fileName,
        name: fileName.replace(MODEL_EXT_RE, ''),
        format,
        sizeBytes: file.size
      };
    }
    const key = 'mem/' + fileName;
    memModels.set(key, {
      filename: key,
      name: fileName.replace(MODEL_EXT_RE, ''),
      format,
      sizeBytes: file.size,
      lastModified: Date.now(),
      file
    });
    return { filename: key, name: fileName.replace(MODEL_EXT_RE, ''), format, sizeBytes: file.size };
  }

  async function setModelAttFile(modelFilename, attFile) {
    const attKey = modelFilename.replace(/\.rvm$/i, '') + '.att';
    if (dirHandle && !attKey.startsWith('mem/')) {
      if (attKey.startsWith('models/')) {
        const sub = await getSubDir(dirHandle, 'models', true);
        await writeFileAtomic(sub, attKey.slice('models/'.length), attFile);
      } else {
        await writeFileAtomic(dirHandle, attKey, attFile);
      }
      memAtts.delete(attKey);
      return { attFilename: attKey, attSizeBytes: attFile.size };
    }
    memAtts.set(attKey, {
      file: attFile,
      sizeBytes: attFile.size,
      lastModified: Date.now()
    });
    return { attFilename: attKey, attSizeBytes: attFile.size };
  }

  async function readModelAttFile(attFilename) {
    if (memAtts.has(attFilename)) return memAtts.get(attFilename).file;
    if (!dirHandle) throw new Error('Файл атрибутов ATT не найден: ' + attFilename);
    if (attFilename.startsWith('models/')) {
      const sub = await getSubDir(dirHandle, 'models', false);
      const fh = await sub.getFileHandle(attFilename.slice('models/'.length));
      return fh.getFile();
    }
    const fh = await dirHandle.getFileHandle(attFilename);
    return fh.getFile();
  }

  async function removeModelAttFile(attFilename) {
    if (!attFilename) return;
    memAtts.delete(attFilename);
    if (!dirHandle || attFilename.startsWith('mem/')) return;
    try {
      if (attFilename.startsWith('models/')) {
        const sub = await getSubDir(dirHandle, 'models', false);
        await sub.removeEntry(attFilename.slice('models/'.length));
      } else {
        await dirHandle.removeEntry(attFilename);
      }
    } catch {}
  }

  async function readModelFile(filename) {
    if (memModels.has(filename)) {
      return memModels.get(filename).file;
    }
    if (!dirHandle) throw new Error('Файл модели не найден: ' + filename);
    if (filename.startsWith('models/')) {
      const sub = await getSubDir(dirHandle, 'models', false);
      const fh = await sub.getFileHandle(filename.slice('models/'.length));
      return fh.getFile();
    }
    const fh = await dirHandle.getFileHandle(filename);
    return fh.getFile();
  }

  async function removeModelFile(filename) {
    memModels.delete(filename);
    if (/\.rvm$/i.test(filename)) {
      await removeModelAttFile(filename.replace(/\.rvm$/i, '') + '.att');
    }
    if (!dirHandle) return;
    try {
      if (filename.startsWith('models/')) {
        const sub = await getSubDir(dirHandle, 'models', false);
        await sub.removeEntry(filename.slice('models/'.length));
      } else {
        await dirHandle.removeEntry(filename);
      }
    } catch {}
  }

  // Registry source files (registry/*.xlsx|csv|sqlite)
  async function listRegistryFiles() {
    const files = [];
    if (dirHandle) {
      const scan = async (d, prefix) => {
        try {
          for await (const [name, handle] of d.entries()) {
            if (handle.kind === 'file' && /\.(xlsx|xls|csv|sqlite|db)$/i.test(name) && !/^project(\.bak\d)?\.sqlite$/i.test(name)) {
              const f = await handle.getFile();
              files.push({ path: prefix + name, name, sizeBytes: f.size, lastModified: f.lastModified });
            }
          }
        } catch {}
      };
      try {
        const regSub = await getSubDir(dirHandle, 'registry', false);
        await scan(regSub, 'registry/');
      } catch {}
      await scan(dirHandle, '');
    }
    for (const [path, file] of memRegistry) {
      if (!files.some((x) => x.path === path)) {
        files.push({ path, name: file.name, sizeBytes: file.size, lastModified: file.lastModified });
      }
    }
    return files;
  }

  async function readRegistryFile(path) {
    if (memRegistry.has(path)) return memRegistry.get(path);
    if (!dirHandle) throw new Error('Файл реестра не найден: ' + path);
    if (path.startsWith('registry/')) {
      const sub = await getSubDir(dirHandle, 'registry', false);
      const fh = await sub.getFileHandle(path.slice('registry/'.length));
      return fh.getFile();
    }
    const fh = await dirHandle.getFileHandle(path);
    return fh.getFile();
  }

  async function saveRegistryFile(file) {
    const safeName = file.name.replace(/[\\/:*?"<>|]/g, '_');
    if (dirHandle) {
      const sub = await getSubDir(dirHandle, 'registry', true);
      await writeFileAtomic(sub, safeName, new Uint8Array(await file.arrayBuffer()));
      return 'registry/' + safeName;
    }
    memRegistry.set(safeName, file);
    return safeName;
  }

  // Attachments
  async function saveAttachment(filename, bytes, mimeType) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (dirHandle) {
      const sub = await getSubDir(dirHandle, 'attachments', true);
      await writeFileAtomic(sub, filename, u8);
    } else {
      memAttachments.set(filename, { bytes: u8, mimeType });
    }
  }

  async function readAttachment(filename) {
    if (memAttachments.has(filename)) return memAttachments.get(filename).bytes;
    if (!dirHandle) throw new Error('Вложение не найдено.');
    const sub = await getSubDir(dirHandle, 'attachments', false);
    const fh = await sub.getFileHandle(filename);
    const f = await fh.getFile();
    return new Uint8Array(await f.arrayBuffer());
  }

  async function deleteAttachment(filename) {
    memAttachments.delete(filename);
    if (!dirHandle) return;
    try {
      const sub = await getSubDir(dirHandle, 'attachments', false);
      await sub.removeEntry(filename);
    } catch {}
  }

  // Geometry mesh cache in project/.cache/
  async function readProjectCache(key) {
    if (!dirHandle) return null;
    try {
      const sub = await getSubDir(dirHandle, '.cache', false);
      const handle = await sub.getFileHandle(key + '.mesh.gz');
      return await handle.getFile();
    } catch {
      return null;
    }
  }

  async function writeProjectCache(key, buffer) {
    const folder = dirHandle;
    if (!folder || typeof CompressionStream !== 'function') return false;
    try {
      const sub = await getSubDir(folder, '.cache', true);
      const file = await sub.getFileHandle(key + '.mesh.gz', { create: true });
      const writable = await file.createWritable();
      const blob = buffer instanceof Blob ? buffer : new Blob([buffer]);
      await blob.stream().pipeThrough(new CompressionStream('gzip')).pipeTo(writable);
      return true;
    } catch {
      return false;
    }
  }

  // Zip backup in browser
  async function buildBackupZip(dbBytes, attachmentsMeta = []) {
    const entries = [{path:'project.sqlite', read:()=>dbBytes}];
    const models = await listModelFiles(true);
    if (models.reduce((n,m)=>n+m.sizeBytes+m.attSizeBytes,0)>archiveLimit)
      throw new Error('Модели больше 1 ГиБ. Сохраните проект папкой.');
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
    return buildArchive(entries,{portable:true,projectName,attachmentsCount:attachmentsMeta.length});
  }

  async function restoreBackup(bytes, validate) {
    const {manifest,entries} = await readArchive(bytes,true);
    const dbBytes = entries.get('project.sqlite').data;
    if (validate) await validate(dbBytes);
    for (const [path,{original}] of entries) {
      if (path.startsWith('models/') && (!/^(?:(?:mem|models)\/)?[^/\\:]+$/.test(original) ||
          original.split('/').pop() !== path.slice(7))) throw new Error('Неверный путь модели.');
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
    }
    return state;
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
    subscribe(fn) {
      listeners.add(fn);
      fn(getState());
      return () => listeners.delete(fn);
    },
    getSavedFolderInfo,
    pickFolder,
    resumeSavedFolder,
    openFolderHandle,
    openInMemory,
    loadIdbSnapshot,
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
    readProjectCache,
    writeProjectCache,
    buildBackupZip, restoreBackup
  };
}
