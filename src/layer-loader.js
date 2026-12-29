import { t } from './i18n.js';
// Serialize heavy imports and discard progress from cancelled or replaced layers.
export function createLayerLoader({ coordinateToOrigin, loadViaIfc, loadViaPreprocessed }) {
  let modelLoad = Promise.resolve();
  let loadEpoch = 0;
  const imports = new Map();

  function loadModel(modelKey, { url, meshUrl, attUrl = '', format = '', sizeBytes, attSizeBytes }, classByGuid, opts = {}) {
    const epoch = loadEpoch;
    imports.get(modelKey)?.abort();
    const controller = new AbortController();
    const {signal} = controller;
    imports.set(modelKey, controller);
    function assertCurrent() {
      if (signal.aborted || epoch !== loadEpoch) throw new DOMException(t('layerLoader.cancelled'), 'AbortError');
    }
    const guardedOpts = {
      ...opts, attUrl, format, sizeBytes:sizeBytes ?? opts.sizeBytes, attSizeBytes:attSizeBytes ?? opts.attSizeBytes, assertCurrent, signal,
      onProgress: (message) => { if (!signal.aborted && epoch === loadEpoch) opts.onProgress?.(message); },
      onPercent: (value) => { if (!signal.aborted && epoch === loadEpoch) opts.onPercent?.(value); }
    };
    let releaseControl;
    const task = modelLoad.then(async () => {
      assertCurrent();
      // Only the executing layer can be stopped. A queued layer never inherits this control.
      releaseControl = opts.onLayerStart?.(() => controller.abort());
      assertCurrent();
      if (meshUrl && coordinateToOrigin && format === 'nwd') {
        try {
          return await loadViaIfc(modelKey, url, classByGuid, guardedOpts);
        } catch (error) {
          assertCurrent();
          const stats = await loadViaPreprocessed(modelKey, meshUrl, classByGuid, guardedOpts).catch(() => null);
          assertCurrent();
          if (stats) return stats;
          throw error;
        }
      }
      if (meshUrl && coordinateToOrigin) {
        try {
          const stats = await loadViaPreprocessed(modelKey, meshUrl, classByGuid, guardedOpts);
          if (stats) return stats;
        } catch {
          assertCurrent();
        }
      }
      return loadViaIfc(modelKey, url, classByGuid, guardedOpts);
    }).finally(() => {
      if (imports.get(modelKey) === controller) imports.delete(modelKey);
      releaseControl?.();
    });
    modelLoad = task.catch(() => {});
    return task;
  }

  function clear() {
    loadEpoch++;
    for (const job of imports.values()) job.abort();
    imports.clear();
  }

  return { loadModel, clear, cancel: key => imports.get(key)?.abort() };
}
