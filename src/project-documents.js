import { textT as t } from './text-i18n.js';
import { getSubDir, writeFileAtomic } from './project-io.js';

export function createProjectDocuments({
  getFolderHandle, memRegistry, memAttachments, memDocumentBlobs
}) {
  // Registry source files (registry/*.xlsx|csv|sqlite)
  async function listRegistryFiles() {
    const files = [];
    if (getFolderHandle()) {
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
        const regSub = await getSubDir(getFolderHandle(), 'registry', false);
        await scan(regSub, 'registry/');
      } catch {}
      await scan(getFolderHandle(), '');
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
    if (!getFolderHandle()) throw new Error(t('projectStore.registryFileMissing', { path }));
    if (path.startsWith('registry/')) {
      const sub = await getSubDir(getFolderHandle(), 'registry', false);
      const fh = await sub.getFileHandle(path.slice('registry/'.length));
      return fh.getFile();
    }
    const fh = await getFolderHandle().getFileHandle(path);
    return fh.getFile();
  }

  async function saveRegistryFile(file) {
    const safeName = file.name.replace(/[\\/:*?"<>|]/g, '_');
    if (getFolderHandle()) {
      const sub = await getSubDir(getFolderHandle(), 'registry', true);
      await writeFileAtomic(sub, safeName, new Uint8Array(await file.arrayBuffer()));
      return 'registry/' + safeName;
    }
    memRegistry.set(safeName, file);
    return safeName;
  }

  // Attachments
  async function saveAttachment(filename, bytes, mimeType) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (getFolderHandle()) {
      const sub = await getSubDir(getFolderHandle(), 'attachments', true);
      await writeFileAtomic(sub, filename, u8);
    } else {
      memAttachments.set(filename, { bytes: u8, mimeType });
    }
  }

  async function readAttachment(filename) {
    if (memAttachments.has(filename)) return memAttachments.get(filename).bytes;
    if (!getFolderHandle()) throw new Error(t('projectStore.attachmentNotFound'));
    const sub = await getSubDir(getFolderHandle(), 'attachments', false);
    const fh = await sub.getFileHandle(filename);
    const f = await fh.getFile();
    return new Uint8Array(await f.arrayBuffer());
  }

  async function deleteAttachment(filename) {
    memAttachments.delete(filename);
    if (!getFolderHandle()) return;
    try {
      const sub = await getSubDir(getFolderHandle(), 'attachments', false);
      await sub.removeEntry(filename);
    } catch {}
  }

  // O2 Portable external documents: content-addressed document-blobs/<checksum>.
  async function listDocumentBlobs() {
    const blobs = getFolderHandle() ? new Map() : new Map(memDocumentBlobs);
    if (getFolderHandle()) {
      try {
        const sub = await getSubDir(getFolderHandle(), 'document-blobs', false);
        for await (const [name, handle] of sub.entries()) {
          if (handle.kind !== 'file' || !/^[0-9a-f]{64}$/.test(name)) continue;
          const file = await handle.getFile();
          blobs.set(name, new Uint8Array(await file.arrayBuffer()));
        }
      } catch (error) { if (error.name !== 'NotFoundError') throw error; }
    }
    return blobs;
  }
  function setDocumentBlobs(blobs = []) {
    memDocumentBlobs.clear();
    for (const { checksum, bytes } of blobs) {
      if (!/^[0-9a-f]{64}$/.test(checksum) || !bytes) continue;
      memDocumentBlobs.set(checksum, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    }
  }
  async function writeDocumentBlob(checksum, bytes) {
    if (!/^[0-9a-f]{64}$/.test(checksum)) throw new Error('Invalid document blob checksum.');
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (getFolderHandle()) {
      const sub = await getSubDir(getFolderHandle(), 'document-blobs', true);
      await writeFileAtomic(sub, checksum, u8);
    } else {
      memDocumentBlobs.set(checksum, u8);
    }
  }

  return {
    listRegistryFiles, readRegistryFile, saveRegistryFile, saveAttachment, readAttachment,
    deleteAttachment, listDocumentBlobs, writeDocumentBlob, setDocumentBlobs
  };
}
