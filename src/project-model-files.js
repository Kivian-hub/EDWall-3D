import { textT as t } from './text-i18n.js';
import { navisworksFormatFromName } from '@edwall-3d/nwd-parser';
import { getSubDir, writeFileAtomic } from './project-io.js';

export function createModelFiles({
  MODEL_EXT_RE, memAtts, memModels, getFolderHandle, invalidateModelCache
}) {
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

    if (getFolderHandle()) {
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
        const modelsSub = await getSubDir(getFolderHandle(), 'models', false);
        await scanDir(modelsSub, 'models/');
      } catch (error) { if (strict && error.name !== 'NotFoundError') throw error; }
      await scanDir(getFolderHandle(), '');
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
        item.attLastModified = matched ? matched.lastModified : 0;
      } else {
        item.attFilename = '';
        item.attSizeBytes = 0;
        item.attLastModified = 0;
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

    if (getFolderHandle()) {
      const modelsSub = await getSubDir(getFolderHandle(), 'models', true);
      await writeFileAtomic(modelsSub, fileName, file);
      // Replacing a file under the same name must never reuse its old geometry.
      await invalidateModelCache('models/' + fileName);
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
    if (getFolderHandle() && !attKey.startsWith('mem/')) {
      if (attKey.startsWith('models/')) {
        const sub = await getSubDir(getFolderHandle(), 'models', true);
        await writeFileAtomic(sub, attKey.slice('models/'.length), attFile);
      } else {
        await writeFileAtomic(getFolderHandle(), attKey, attFile);
      }
      memAtts.delete(attKey);
      // ATT contents take part in the P3DM fingerprint.
      await invalidateModelCache(modelFilename);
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
    if (!getFolderHandle()) throw new Error(t('projectStore.attFileMissing', { filename: attFilename }));
    if (attFilename.startsWith('models/')) {
      const sub = await getSubDir(getFolderHandle(), 'models', false);
      const fh = await sub.getFileHandle(attFilename.slice('models/'.length));
      return fh.getFile();
    }
    const fh = await getFolderHandle().getFileHandle(attFilename);
    return fh.getFile();
  }

  async function removeModelAttFile(attFilename) {
    if (!attFilename) return;
    memAtts.delete(attFilename);
    if (!getFolderHandle() || attFilename.startsWith('mem/')) return;
    try {
      if (attFilename.startsWith('models/')) {
        const sub = await getSubDir(getFolderHandle(), 'models', false);
        await sub.removeEntry(attFilename.slice('models/'.length));
      } else {
        await getFolderHandle().removeEntry(attFilename);
      }
    } catch {}
    if (/\.att$/i.test(attFilename)) await invalidateModelCache(attFilename.replace(/\.att$/i, '.rvm'));
  }

  async function readModelFile(filename) {
    if (memModels.has(filename)) {
      return memModels.get(filename).file;
    }
    if (!getFolderHandle()) throw new Error(t('projectStore.modelFileMissing', { filename }));
    if (filename.startsWith('models/')) {
      const sub = await getSubDir(getFolderHandle(), 'models', false);
      const fh = await sub.getFileHandle(filename.slice('models/'.length));
      return fh.getFile();
    }
    const fh = await getFolderHandle().getFileHandle(filename);
    return fh.getFile();
  }

  async function removeModelFile(filename) {
    memModels.delete(filename);
    if (/\.rvm$/i.test(filename)) {
      await removeModelAttFile(filename.replace(/\.rvm$/i, '') + '.att');
    }
    if (!getFolderHandle()) return;
    try {
      if (filename.startsWith('models/')) {
        const sub = await getSubDir(getFolderHandle(), 'models', false);
        await sub.removeEntry(filename.slice('models/'.length));
      } else {
        await getFolderHandle().removeEntry(filename);
      }
    } catch {}
    await invalidateModelCache(filename);
  }

  return {
    listModelFiles, addModelFile, readModelFile, removeModelFile, setModelAttFile,
    readModelAttFile, removeModelAttFile
  };
}
