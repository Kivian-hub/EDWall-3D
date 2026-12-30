import { t } from './i18n.js';
import { BufferAttribute, BufferGeometry, Matrix4 } from 'three';
import { createNwdBranchCache, NWD_BRANCH_ALGORITHM, NWD_BRANCH_DESCRIPTOR_VERSION } from './nwd-branch-cache.js';
import { INDEX_VERSION } from './nwd-session-cache.js';
import { pullNwdGeometry } from './mesh-loader.js';
import { t as translateUi } from './i18n.js';
import { isNwdMemoryError } from './nwd-geometry-budget.js';

export function createNwdBranchLoader({
  nwdSessions, loadedModels, persistentCache, projectFolderHandle, fit, appendModelData,
  removeElements, reportNwdMemoryError, getBranchCacheOptions, getDetailLevel
}) {
  function queueNwdChange(session, change) {
    const assertCurrent = () => {
      if (!session || nwdSessions.get(session.modelKey) !== session) {
        throw new DOMException(t('viewer.nwdLayerClosed'), 'AbortError');
      }
    };
    const task = (session?.queue ?? Promise.resolve()).then(() => {
      assertCurrent();
      return change(assertCurrent);
    });
    if (session) session.queue = task.catch(() => {});
    return task;
  }

  function reportNeighborhood(session, box, selectedIds, all = false) {
    return session.worker.call('nwReportNeighborhood', { box: [...box.min.toArray(), ...box.max.toArray()], selectedIds, all,
      alignment: loadedModels.get(session.modelKey)?.alignMatrix?.elements });
  }

  function openNwdBranchCache() {
    if (!persistentCache) return null;
    try {
      return createNwdBranchCache({ folder: projectFolderHandle(), ...(getBranchCacheOptions() || {}) });
    } catch {
      return null;
    }
  }

  // Capture the decoded branch before appendModelData applies a coordination
  // alignment or geometry-stream detaches source arrays from the attributes.
  // The typed arrays stay referenced here; only matrices need copying.
  function snapshotNwdBranchPayload(decoded, session, lod) {
    return {
      contentHash: session.contentHash,
      algorithm: NWD_BRANCH_ALGORITHM,
      descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION,
      indexVersion: INDEX_VERSION,
      lod,
      ids: decoded.ids.slice(),
      sourceTriangles: decoded.sourceTriangles,
      sourceCosts: Array.isArray(decoded.sourceCosts) ? decoded.sourceCosts.slice() : null,
      effectiveTriangles: decoded.renderedTriangles,
      elements: decoded.elements.map(([guid, cls]) => [guid, cls]),
      parts: decoded.parts.map((part) => ({
        elemIdx: part.elemIdx, gIdx: part.gIdx,
        matrix: new Float32Array(part.matrix.elements), rgba: part.rgba
      })),
      meta: decoded.meta,
      stats: {
        elements: decoded.stats.elements, geometries: decoded.stats.geometries,
        parts: decoded.stats.parts, triangles: decoded.stats.triangles
      },
      coordinationMatrix: [...decoded.coordinationMatrix],
      geometries: decoded.geometries.map((geometry) => ({
        mode: geometry.userData.mode ?? null,
        positions: geometry.attributes.position.array,
        normals: geometry.attributes.normal ? geometry.attributes.normal.array : null,
        indices: geometry.index.array
      }))
    };
  }

  function decodedNwdBranchFromPayload(payload) {
    const geometries = payload.geometries.map((entry) => {
      const geometry = new BufferGeometry();
      if (entry.mode) geometry.userData.mode = entry.mode;
      geometry.setAttribute('position', new BufferAttribute(entry.positions, 3));
      if (entry.normals) geometry.setAttribute('normal', new BufferAttribute(entry.normals, 3, true));
      geometry.setIndex(new BufferAttribute(entry.indices, 1));
      return geometry;
    });
    const parts = payload.parts.map((part) => ({
      elemIdx: part.elemIdx, gIdx: part.gIdx,
      matrix: new Matrix4().fromArray(part.matrix), rgba: part.rgba
    }));
    return {
      geometries, elements: payload.elements, parts, meta: payload.meta,
      coordinationMatrix: payload.coordinationMatrix, stats: payload.stats,
      renderedTriangles: payload.effectiveTriangles
    };
  }

  // Restore a previously loaded branch from its validated descriptor page.
  // The worker is only asked to validate the exact plan and commit the loaded
  // bookkeeping; it never runs NWD record decode or LOD simplification on this
  // path. Any cache or validation failure returns null so the caller falls
  // back to the normal nwLoad flow without touching session state.
  async function adoptNwdBranchFromCache(session, target, triangleCap, cache, assertCurrent, manual) {
    if (!session.contentHash || !(await cache.hasEntries(session.contentHash))) return null;
    const plan = await session.worker.call('nwAdoptPlan', { ...target, triangleCap, lod: getDetailLevel() });
    assertCurrent();
    if (!plan?.adoptable || !Array.isArray(plan.ids) || !plan.ids.length) return null;
    const requested = {
      contentHash: session.contentHash,
      algorithm: NWD_BRANCH_ALGORITHM,
      descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION,
      indexVersion: INDEX_VERSION,
      lod: plan.lod,
      ids: plan.ids,
      // Extra live-plan facts used to validate chunked entries per chunk. They
      // are not part of the cache key; the whole plan is still checked by nwAdopt.
      ...(Array.isArray(plan.guids) ? { guids: plan.guids } : {}),
      ...(Array.isArray(plan.sourceCosts) ? { sourceCosts: plan.sourceCosts } : {})
    };
    const payload = await cache.read(requested);
    assertCurrent();
    if (!payload || payload.sourceTriangles !== plan.sourceTriangles) return null;
    const decoded = decodedNwdBranchFromPayload(payload);
    let mounted = null;
    try {
      if (decoded.elements.length) {
        await appendModelData(session.modelKey, decoded, session.classByGuid, { assertCurrent });
        mounted = decoded.elements.map(([guid]) => guid);
      }
      const adopted = await session.worker.call('nwAdopt', {
        token: plan.token, contentHash: session.contentHash,
        algorithm: NWD_BRANCH_ALGORITHM, descriptorVersion: NWD_BRANCH_DESCRIPTOR_VERSION,
        indexVersion: INDEX_VERSION, lod: plan.lod, ids: plan.ids,
        sourceTriangles: plan.sourceTriangles, effectiveTriangles: payload.effectiveTriangles,
        guids: payload.elements.map(([guid]) => guid)
      });
      assertCurrent();
      session.lastRenderedTriangles = payload.effectiveTriangles;
      if (!session.loadedTriangles && mounted?.length) fit([], { resetDirection: false });
      session.loadedTriangles = adopted.loadedTriangles;
      if (manual) session.cap = Math.max(session.cap, adopted.loadedTriangles);
      return { stats: decoded.stats };
    } catch (error) {
      if (mounted && nwdSessions.get(session.modelKey) === session) {
        await removeElements(session.modelKey, mounted).catch(() => {});
      }
      await session.worker.call('nwDiscard').catch(() => {});
      if (error?.name === 'AbortError' || isNwdMemoryError(error)) throw error;
      return null;
    }
  }

  async function mountNwdGeometry(session, target, assertCurrent) {
    const { modelKey, worker, classByGuid } = session;
    // Manual tree loads have the same budget as explicitly selected search
    // results. Keep the lower Portable budget for automatic previews.
    const manual = target.subtree != null && !target.preview;
    const triangleCap = manual ? session.branchCap : session.cap;
    const cache = openNwdBranchCache();
    let mounted = null;
    try {
      assertCurrent();
      if (cache) {
        let adopted = null;
        try {
          adopted = await adoptNwdBranchFromCache(session, target, triangleCap, cache, assertCurrent, manual);
        } catch (error) {
          if (error?.name === 'AbortError' || isNwdMemoryError(error)) throw error;
          adopted = null; // a cache problem never replaces the normal load path
        }
        if (adopted) return adopted.stats;
      }
      const decoded = await pullNwdGeometry(worker, { ...target, triangleCap, lod: getDetailLevel() }, assertCurrent);
      // Snapshot before appendModelData can align matrices and detach arrays.
      // The cache decides between a single page and chunked pages from the
      // actual encoded size, so large branches are persisted too.
      const pendingBranch = cache && Array.isArray(decoded.ids) && decoded.ids.length
        && Number.isFinite(decoded.lod) && Number.isFinite(decoded.sourceTriangles)
        && decoded.stats && Array.isArray(decoded.coordinationMatrix)
        ? snapshotNwdBranchPayload(decoded, session, decoded.lod) : null;
      session.lastRenderedTriangles = decoded.renderedTriangles;
      if (decoded.elements.length) {
        await appendModelData(modelKey, decoded, classByGuid, { assertCurrent });
        mounted = decoded.elements.map(([guid]) => guid);
      }
      const { loadedTriangles } = await worker.call('nwCommit', { effectiveTriangles: decoded.renderedTriangles });
      assertCurrent();
      if (!session.loadedTriangles && mounted?.length) fit([], { resetDirection: false });
      session.loadedTriangles = loadedTriangles;
      if (manual) session.cap = Math.max(session.cap, loadedTriangles);
      if (pendingBranch) {
        // Persisting is an optimization after a committed load; it must never
        // change the result of the load or delay the UI.
        void cache.storeBranch(pendingBranch).then((saved) => {
          if (!saved) console.debug('NWD branch cache: entry was not persisted');
        }).catch(() => {});
      }
      return decoded.stats;
    } catch (error) {
      if (mounted && nwdSessions.get(modelKey) === session) await removeElements(modelKey, mounted);
      await worker.call('nwDiscard').catch(() => {});
      if (isNwdMemoryError(error)) {
        const reduced = reportNwdMemoryError(error);
        throw Object.assign(new Error(reduced ? translateUi('nwd.memoryFallback') : error.message, { cause: error }),
          { code: 'NWD_MEMORY', reduced });
      }
      throw error;
    }
  }

  async function dropNwdGeometry(session, target, assertCurrent) {
    const res = await session.worker.call('nwUnload', target);
    assertCurrent();
    await removeElements(session.modelKey, res.guids);
    assertCurrent();
    session.loadedTriangles = res.loadedTriangles;
    return res;
  }

  function showNwdBranches(session, { batches, triangles }, onProgress) {
    return queueNwdChange(session, async (assertCurrent) => {
      await dropNwdGeometry(session, { keep: batches.flat() }, assertCurrent);
      session.cap = Math.max(session.defaultCap, triangles);
      onProgress(session.loadedTriangles);
      for (const ids of batches) {
        await mountNwdGeometry(session, { ids }, assertCurrent);
        onProgress(session.loadedTriangles);
      }
      if (session.loadedTriangles !== triangles) throw new Error(t('viewer.nwdPartialLoaded'));
    });
  }

  return {
    showNwdBranches, reportNeighborhood, queueNwdChange, mountNwdGeometry, dropNwdGeometry
  };
}
