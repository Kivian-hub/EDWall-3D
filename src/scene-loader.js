import { t } from './i18n.js';
import { createLayerLoader } from './layer-loader.js';
import { decodeMeshStream, loadPreprocessedMesh } from './mesh-loader.js';
import { getCachedMesh, putCachedMesh } from './mesh-cache.js';
import { fingerprintBuffer, parseIfcInWorker, needsNwdSession } from './ifc-worker-client.js';
import { readModelSource } from './transport.js';
import { ifcP3dmProfile } from './p3dm-cache-profile.js';

const yieldBeforeDecoding = () => new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve, 0));
});

// Keep format selection, source identity and cache policy independent of the renderer.
export function createSceneLoader({ coordinateToOrigin, persistentCache, isMobile, mountDecodedP3DM, loadViaNwdSession }) {
  async function loadViaPreprocessed(modelKey, meshUrl, classByGuid, opts) {
    // A folder listing has size and modification time only. Use loadViaIfc below
    // to check the actual bytes and reopen the matching content-addressed cache.
    if (opts.format === 'ifc' && window.__TECTUM_RUNTIME__?.store) return null;
    const decoded = await loadPreprocessedMesh(meshUrl, opts);
    if (decoded.processing) return null;
    if (decoded.ifcRevision) opts = { ...opts, ifcRevision:decoded.ifcRevision };
    return mountDecodedP3DM(modelKey, decoded, classByGuid, opts);
  }

  async function loadViaIfc(modelKey, url, classByGuid, opts = {}) {
    const {
      onProgress, onPercent, assertCurrent,
      excludeClasses = ['IfcOpeningElement', 'IfcSpace'],
      attUrl = '',
      format = ''
    } = opts;
    const isRvm = format === 'rvm' || /\.rvm(\?|$)/i.test(url);
    const nwFormat = ['nwd', 'nwf', 'nwc'].includes(format) ? format : (url.match(/\.(nwd|nwf|nwc)(\?|$)/i)?.[1] || '').toLowerCase();
    const fmtLabel = nwFormat ? nwFormat.toUpperCase() : isRvm ? 'RVM' : 'IFC';
    onProgress?.(t('viewer.readingFile', { format: fmtLabel }));
    onPercent?.(null);
    let attSource = null;
    const readSource = (path, size, label) => readModelSource(path, size, {
      read:opts.fetchModel, signal:opts.signal,
      progress:percent => onProgress?.(t('viewer.readingPart', { format:label, percent }))
    });
    const { response, source } = await readSource(url, opts.sizeBytes, fmtLabel);
    if (!response.ok) throw new Error(t('viewer.fileUnavailable', { format: fmtLabel, status: response.status }));
    const sourceRevision = response.headers?.get('x-tectum-model-revision') || response.headers?.get('x-portal-model-revision');
    const sourceModelFilename = response.headers?.get('x-tectum-model-filename') || opts.filename || '';
    assertCurrent();
    if (attUrl) {
      const att = await readSource(attUrl, opts.attSizeBytes, 'ATT');
      if (!att.response.ok) throw new Error(t('viewer.attUnavailable'));
      attSource = att.source;
      assertCurrent();
    }
    if (nwFormat === 'nwd' || (nwFormat && await needsNwdSession(source, opts.signal))) {
      assertCurrent();
      return loadViaNwdSession(modelKey, source, classByGuid, { ...opts, sourceRevision });
    }
    const fileSize = source instanceof Blob ? source.size : source.byteLength;
    const profile = ifcP3dmProfile({
      fileSize, navisworks: Boolean(nwFormat), mobile: isMobile, coordinateToOrigin, excludeClasses
    });
    const circleSegments = profile.circleSegments;
    const projectStore = window.__TECTUM_RUNTIME__?.store;
    const folderCache = persistentCache && projectStore?.getState().hasFolder;
    let fp, cacheKey;
    if (!isRvm && !nwFormat) {
      // Pin the actual IFC bytes. Do not infer a revision from a filename or modification time.
      const revision = await fingerprintBuffer(source, opts.signal);
      assertCurrent();
      opts = { ...opts, ifcRevision: revision };
    }
    if (persistentCache) {
      onProgress?.(t('viewer.checkingContent'));
      const fingerprint = opts.ifcRevision || await fingerprintBuffer(source, opts.signal);
      const attFp = attSource ? '-' + await fingerprintBuffer(attSource, opts.signal) : '';
      fp = `${profile.signature}-${fingerprint}${attFp}`;
      cacheKey = 'ifc-p3dm:' + fp;
      onProgress?.(t('viewer.checkingCache'));
      onPercent?.(19);
      try {
        const gz = folderCache ? await projectStore.readProjectCache(fp) : null;
        const cached = gz ? gz.stream().pipeThrough(new DecompressionStream('gzip')) : await getCachedMesh(cacheKey);
        if (cached) {
          onProgress?.(t('viewer.openingCache'));
          onPercent?.(83);
          await yieldBeforeDecoding();
          return await mountDecodedP3DM(modelKey, await decodeMeshStream(cached, opts), classByGuid, opts);
        }
      } catch {
        // A corrupt or inaccessible cache is rebuilt from the source model.
      }
    }

    assertCurrent();
    const { p3dm } = await parseIfcInWorker(source, { attSource, format, coordinateToOrigin, circleSegments, excludeClasses }, ({ message, percent }) => {
      onProgress?.(message);
      onPercent?.(percent);
    }, opts.signal);
    onProgress?.(t('viewer.preparingScene'));
    onPercent?.(83);
    await yieldBeforeDecoding();
    const stats = await mountDecodedP3DM(modelKey, await decodeMeshStream(p3dm, opts), classByGuid, opts);
    if (folderCache) {
      void projectStore.writeProjectCache(fp, p3dm, {
        modelFilename: sourceModelFilename,
        revision: sourceRevision || '',
        options: profile.signature
      }).then((saved) => {
        if (!saved) void putCachedMesh(cacheKey, p3dm);
      });
    } else if (persistentCache) {
      void putCachedMesh(cacheKey, p3dm);
    }
    return stats;
  }

  return createLayerLoader({ coordinateToOrigin, loadViaIfc, loadViaPreprocessed });
}
