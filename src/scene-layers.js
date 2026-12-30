import { t } from './i18n.js';
import { Box3, Group, LineSegments, Points, Mesh } from 'three';
import { storeGeometryPages } from './geometry-stream.js';
import { createGeometryPageCache } from './geometry-page-cache.js';
import { buildMotionDetail } from './motion-detail.js';
import { computeCoordinationAlignment } from './mesh-loader.js';
import { buildIfcBatches, disposeIfcBatch } from './ifc-render-batches.js';

export function createSceneLayers({
  loadedModels, batchBudget, isMobile, persistentCache, mib, unloadModel, model, shellOnly,
  recomputeBounds, draw, normalizeIfcClass, materialFor, displayMaterial, projectFolderHandle,
  elements, coordination
}) {
  async function mountDecodedP3DM(modelKey, decoded, classByGuid, { onProgress, onPercent, assertCurrent, append = false, allowEmpty = false, initiallyHidden = false, ifcRevision = null } = {}) {
    assertCurrent();
    onProgress?.(t('viewer.buildingScene'));
    onPercent?.(85);
    const existing = append ? loadedModels.get(modelKey) : null;
    if (append && !existing) throw new Error(t('viewer.layerNotFound'));
    const hasOtherLayers = [...loadedModels.keys()].some((key) => key !== modelKey);
    const modelCoord = decoded.coordinationMatrix || null;
    const refCoord = existing ? (coordination.matrix || modelCoord) : (hasOtherLayers ? (coordination.matrix || modelCoord) : modelCoord);
    const alignMatrix = refCoord && modelCoord ? computeCoordinationAlignment(refCoord, modelCoord) : null;

    const group = new Group();
    group.name = modelKey;
    group.matrixAutoUpdate = false;
    const bounds = new Box3();
    const box = new Box3();
    const entries = decoded.elements.map(([guid, rawClass]) => {
      const ifcClass = normalizeIfcClass(classByGuid?.get(guid) || rawClass);
      return {
        guid, modelKey, ifcClass,
        parts: [], bounds: new Box3(), visible: true, meta: decoded.meta?.[guid] || null
      };
    });
    let frameStart = performance.now();
    async function yieldForPaint() {
      assertCurrent();
      if (performance.now() - frameStart < 12) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
      frameStart = performance.now();
    }
    const labelIndices = new Map();
    for (let i = 0; i < decoded.parts.length; i++) {
      const part = decoded.parts[i];
      const target = entries[part.elemIdx];
      const geo = decoded.geometries[part.gIdx];
      if (!target || !geo) continue;
      if (alignMatrix) part.matrix.premultiply(alignMatrix);
      const mode = geo.userData.mode;
      const Shape = mode === 'lines' ? LineSegments : mode ? Points : Mesh;
      const base = materialFor(target.ifcClass, 1, part.rgba);
      const mesh = new Shape(geo, base);
      if (mode === 'text') {
        const index = labelIndices.get(target) || 0;
        mesh.userData.label = target.meta?.nwdLabels?.[index];
        labelIndices.set(target, index + 1);
      }
      if (mode) target.hasAnnotations = true;
      mesh.userData.baseMaterial = base;
      mesh.material = displayMaterial(mesh, base);
      mesh.userData.rgba = part.rgba;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(part.matrix);
      mesh.matrixWorld.copy(part.matrix);
      mesh.userData.guid = target.guid;
      target.parts.push(mesh);
      if (!geo.boundingBox) geo.computeBoundingBox();
      target.bounds.union(box.copy(geo.boundingBox).applyMatrix4(part.matrix));
      if (i % 256 === 0) {
        onPercent?.(85 + 8 * i / decoded.parts.length);
        await yieldForPaint();
      }
    }
    const modelEntries = entries.filter(({ parts }) => parts.length);
    if (!modelEntries.length && !allowEmpty) throw new Error(t('viewer.cacheEmpty'));
    const retainedBytes = [...loadedModels.values()].reduce((sum, entry) => sum + entry.batchBytes, 0)
      - (existing ? 0 : (loadedModels.get(modelKey)?.batchBytes || 0));
    const availableBudget = Math.max(0, batchBudget - retainedBytes);
    const { batches, bytes, batched } = decoded.parts.length >= 100
      ? await buildIfcBatches(modelEntries, group, availableBudget, yieldForPaint, { spatial: true })
      : { batches: [], bytes: 0, batched: new Set() };
    const allowance = Math.min(availableBudget - bytes, (isMobile ? 2 : 12) * 1024 * 1024);
    const batchBytes = bytes + (decoded.stats?.triangles >= 100000
      ? await buildMotionDetail(batches, allowance, yieldForPaint) : 0);
    if (persistentCache && bytes >= 8*mib) {
      const folder = projectFolderHandle();
      let pageCache = null;
      if (folder) {
        try { pageCache = createGeometryPageCache({ folder }); } catch { pageCache = null; }
      }
      await storeGeometryPages(batches, modelEntries.flatMap(entry=>entry.parts.map(p=>p.geometry)), {
        assertCurrent,
        store: pageCache?.store,
        // A failed folder write keeps CPU release available through IndexedDB.
        fallback: Boolean(pageCache),
        progress(done,total) {
          onProgress?.(t('viewer.geometryDiskProgress', { done, total }));
          onPercent?.(93 + 6*done/total);
        }
      });
    }
    for (const entry of modelEntries) {
      for (const part of entry.parts) {
        if (!batched.has(part)) group.add(part);
      }
    }

    try {
      assertCurrent();
    } catch (error) {
      for (const batch of batches) disposeIfcBatch(batch);
      for (const geometry of decoded.geometries) geometry.dispose();
      throw error;
    }
    // Remove the old entries before registering replacements with the same model key and GUID.
    // Keep the old layer intact until the final cancellation check succeeds.
    if (!existing) unloadModel(modelKey, true);
    if (!coordination.matrix && refCoord) coordination.matrix = refCoord.slice();
    for (const entry of modelEntries) {
      bounds.union(entry.bounds);
      const list = elements.get(entry.guid) || [];
      list.push(entry);
      elements.set(entry.guid, list);
    }
    if (existing) {
      existing.shellOnly = existing.shellOnly && shellOnly(modelEntries);
      for (const child of group.children.slice()) existing.group.add(child);
      for (const entry of modelEntries) {
        existing.entries.push(entry);
        existing.guids.add(entry.guid);
      }
      for (const batch of batches) existing.batches.push(batch);
      existing.batchBytes += batchBytes;
      existing.geometries = existing.geometries.concat(decoded.geometries);
      existing.bounds.union(bounds);
      const prev = existing.stats || { elements: 0, triangles: 0, parts: 0 };
      const add = decoded.stats || { elements: modelEntries.length, triangles: 0, parts: decoded.parts.length };
      existing.stats = {
        ...prev,
        elements: (prev.elements || 0) + (add.elements || 0),
        triangles: (prev.triangles || 0) + (add.triangles || 0),
        parts: (prev.parts || 0) + (add.parts || 0)
      };
      recomputeBounds();
      draw();
      onPercent?.(100);
      return existing.stats;
    }
    group.visible = !initiallyHidden;
    model.add(group);
    loadedModels.set(modelKey, {
      group, entries: modelEntries, bounds, geometries: decoded.geometries, batches, batchBytes, alignMatrix, ifcRevision,
      shellOnly: shellOnly(modelEntries),
      guids: new Set(modelEntries.map(({ guid }) => guid)),
      visible: group.visible, opacity: 1,
      stats: decoded.stats || { elements: modelEntries.length, triangles: 0 }
    });
    recomputeBounds();
    draw();
    onPercent?.(100);
    return decoded.stats;
  }

  return {
    mountDecodedP3DM
  };
}
