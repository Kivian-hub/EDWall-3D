import { createLayerLoader } from './layer-loader.js';
import { setI18nAriaLabel, t } from './i18n.js';
import {
  Box3, Box3Helper, BufferAttribute, BufferGeometry, CanvasTexture, DirectionalLight, DoubleSide,
  Frustum, Group, HemisphereLight, Line, LineBasicMaterial, LineSegments, Points, PointsMaterial, Matrix4,
  Mesh, MeshBasicMaterial, MeshLambertMaterial, OrthographicCamera, PerspectiveCamera,
  Plane, Raycaster, Scene, Sphere, SphereGeometry, SRGBColorSpace,
  Vector2, Vector3, WebGLRenderer
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { storeGeometryPages, withOriginals, restoreSplitPages, occluderParts } from './geometry-stream.js';
import { createGeometryPageCache } from './geometry-page-cache.js';
import { createNwdBranchCache, NWD_BRANCH_ALGORITHM, NWD_BRANCH_DESCRIPTOR_VERSION } from './nwd-branch-cache.js';
import { INDEX_VERSION } from './nwd-session-cache.js';
import { createSpatialRenderer } from './spatial-pages.js';
import { buildMotionDetail, renderMotion } from './motion-detail.js';
import { computeCoordinationAlignment, decodeMeshStream, pullNwdGeometry, loadPreprocessedMesh } from './mesh-loader.js';
import { getCachedMesh, putCachedMesh } from './mesh-cache.js';
import { fingerprintBuffer, parseIfcInWorker, createNwdSessionWorker } from './ifc-worker-client.js';
import { estimateNwdComplexity } from '@edwall-3d/nwd-parser';
import { buildIfcBatches, updateIfcBatches, disposeIfcBatch, pruneIfcBatches } from './ifc-render-batches.js';
import { apiFetch } from './transport.js';
import { nwdOverviewBounds } from './nwd-view-bounds.js';
import { fitsReportCube } from '../core/dataset/report-cube.mjs';
import { ifcP3dmProfile, isMobileGeometryClient } from './p3dm-cache-profile.js';
import { currentLanguage, t as translateUi } from './i18n.js';
import { NWD_COMPLEXITY_REFUSAL_CODE, NWD_GEOMETRY_BUDGET_SAFE, formatNwdGeometryBudget, isNwdMemoryError, normalizeNwdGeometryBudget, readNwdGeometryBudget } from './nwd-geometry-budget.js';

const palette = {
  IfcValve: '#efa56b',
  IfcPipeSegment: '#68b5bf',
  IfcPipeFitting: '#78c4cc',
  IfcBuildingElementProxy: '#80a5ba',
  IfcElectricDistributionBoard: '#d7ad71',
  IfcMember: '#9ba8b2',
  IfcRailing: '#b1b5a9',
  IfcWall: '#7e929d',
  IfcSlab: '#8498a4',
  IfcFooting: '#a4a6a2',
  IfcLightFixture: '#ecdac2',
  IfcCableCarrierSegment: '#7795b1',
  // AVEVA PDMS / RVM element classes
  VALV: '#efa56b',
  PIPE: '#68b5bf',
  FITT: '#78c4cc',
  EQUI: '#80a5ba',
  ELEC: '#d7ad71',
  STRU: '#9ba8b2',
  WALL: '#7e929d',
  SLAB: '#8498a4',
  CWAY: '#7795b1',
  RvmElement: '#80a5ba'
};
const shells = new Set(['IfcWall', 'IfcSlab', 'WALL', 'SLAB']);
const shellOnly = entries => entries.every(entry => shells.has(entry.ifcClass) || entry.parts.every(p => !p.isMesh));
const knownClasses = new Map([...Object.keys(palette), ...shells, 'IfcDiscreteAccessory', 'IfcWallStandardCase']
  .map((name) => [name.toUpperCase(), name]));
const normalizeIfcClass = (name) => knownClasses.get(name?.toUpperCase()) || name;
const yieldBeforeDecoding = () => new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve, 0));
});
const overviewDirection = new Vector3(1, 0.86, 1.2).normalize();
const presetDirections = {
  iso: overviewDirection,
  top: new Vector3(0.001, 1, 0.001).normalize(),
  bottom: new Vector3(0.001, -1, 0.001).normalize(),
  front: new Vector3(0, 0.04, 1).normalize(),
  back: new Vector3(0, 0.04, -1).normalize(),
  right: new Vector3(1, 0.04, 0).normalize(),
  left: new Vector3(-1, 0.04, 0).normalize()
};

function sceneBackdrop(texture) {
  const palette = getComputedStyle(document.documentElement);
  const center = palette.getPropertyValue("--scene-center").trim();
  const edge = palette.getPropertyValue("--scene-edge").trim();
  const image = texture?.image || document.createElement('canvas');
  const { theme, sceneBackground } = document.documentElement.dataset;
  const plain = sceneBackground === 'plain';
  if (!texture) {
    image.width = 256;
    image.height = 256;
  }
  const context = image.getContext('2d');
  const gradient = context.createRadialGradient(108, 78, 12, 119, 105, 199);
  gradient.addColorStop(0, center || '#345361');
  if (!center) gradient.addColorStop(.58, '#213d4a');
  gradient.addColorStop(1, edge || '#132a35');
  context.fillStyle = plain ? (theme === 'dark' ? '#14232e' : '#e0e7eb') : gradient;
  context.fillRect(0, 0, 256, 256);
  texture ??= new CanvasTexture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createViewer(container, onPick, {
  coordinateToOrigin = true,
  persistentCache = true,
  useMaximumNwdGeometry = false,
  nwdLod = 1,
  onHover,
  onContextMenu,
  onCameraChange,
  onBoxSelect,
  onEmptyPick
} = {}) {
  const isMobile = isMobileGeometryClient();
  const reportedDeviceMemory = Number(globalThis.navigator?.deviceMemory);
  // deviceMemory reports system RAM, not VRAM. Treat <=8 GB and unknown devices conservatively:
  // integrated GPUs on low-RAM laptops share that RAM and may run out sooner.
  const lowMemory = isMobile || !Number.isFinite(reportedDeviceMemory) || reportedDeviceMemory <= 8;
  let maximumNwdGeometry = Boolean(useMaximumNwdGeometry);
  let nwdGeometryBudget = maximumNwdGeometry ? normalizeNwdGeometryBudget(readNwdGeometryBudget()) : NWD_GEOMETRY_BUDGET_SAFE;
  let nwdDetailLevel = Number(nwdLod) > 0 ? Math.min(1, Number(nwdLod)) : 1;
  // Optional chunking overrides (used by diagnostics/browser tests to exercise
  // the chunked branch path on a small fixture). Production uses the cache
  // defaults: single pages below 96 MiB, chunks above that and when forced.
  let nwdBranchCacheOptions = null;
  const batchBudget = (lowMemory ? 64 : 384) * 1024 * 1024;
  const renderer = new WebGLRenderer({ antialias: !isMobile, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  const fullPixelRatio = Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.75);
  renderer.setPixelRatio(fullPixelRatio);
  setI18nAriaLabel(renderer.domElement, 'viewer.canvasAria');
  renderer.domElement.tabIndex = 0;
  container.prepend(renderer.domElement);
  const onContextLost = (event) => {
    event.preventDefault();
    cancelAnimationFrame(drawFrame);
    pendingFrame = false;
  };
  const onContextRestored = () => {
    if (!disposed) draw();
  };
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);
  const selectionRectangle = document.createElement('div');
  selectionRectangle.className = 'scene-selection-rectangle';
  selectionRectangle.hidden = true;
  selectionRectangle.setAttribute('aria-hidden', 'true');
  container.append(selectionRectangle);

  const scene = new Scene();
  let reportRegion = null;
  const regionOutline = new Box3Helper(new Box3(), 0x75b8bc);
  regionOutline.visible = false;
  scene.add(regionOutline);
  const backdrop = sceneBackdrop();
  scene.background = backdrop;
  scene.add(new HemisphereLight('#ecf8ff', '#718087', 2.3));
  const keyLight = new DirectionalLight('#fff0da', 2.3);
  keyLight.position.set(5, 10, 8);
  scene.add(keyLight);
  const fillLight = new DirectionalLight('#cfe8ff', 1.25);
  fillLight.position.set(-7, 5, -6);
  scene.add(fillLight);

  const model = new Group();
  scene.add(model);
  const measureGroup = new Group();
  measureGroup.renderOrder = 10;
  scene.add(measureGroup);

  const perspectiveCamera = new PerspectiveCamera(42, 1, 0.005, 10000);
  perspectiveCamera.position.copy(overviewDirection);
  const orthoCamera = new OrthographicCamera(-5, 5, 5, -5, -1000, 10000);
  orthoCamera.position.copy(overviewDirection);
  let projection = 'perspective';
  let camera = perspectiveCamera;

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.mouseButtons.RIGHT = 2;
  controls.enableDamping = false;

  // Federation: modelKey -> { group, guids: Set, visible, opacity, stats }
  const loadedModels = new Map();
  // guid -> selectable parts and metadata, one entry per layer.
  const elements = new Map();
  const materials = new Map();
  const paintMaterials = new Map();
  const translucentMaterials = new Map();
  let sceneRevision = 0;
  let clickSequence = 0;
  const mouse = new Vector2();
  const selectedMaterial = new MeshLambertMaterial({
    color: '#ffcb6d', emissive: '#d78422', emissiveIntensity: 0.35, side: DoubleSide
  });
  // Draw the opaque highlight after translucent neighbours so overlapping walls cannot wash it out.
  const reportHighlight = selectedMaterial.clone();
  reportHighlight.transparent = true;
  reportHighlight.userData.reportHighlight = true;
  const dimmedMaterial = new MeshLambertMaterial({
    color: '#78909d', opacity: 0.33, transparent: true, depthWrite: false, side: DoubleSide
  });
  const xrayOccluderMaterial = new MeshLambertMaterial({
    color: '#78909d', opacity: 0.1, transparent: true, depthWrite: false, side: DoubleSide
  });
  let occluderGuids = new Set();
  const measureDotGeo = new SphereGeometry(0.045, 14, 14);
  const measureDotMat = new MeshBasicMaterial({ color: '#38e8c6', depthTest: false });
  const measureLineMat = new LineBasicMaterial({ color: '#5df5d8', depthTest: false });

  let sections = { minX: 0, x: 100, minY: 0, y: 100, minZ: 0, z: 100 };
  let measureMode = false;
  let measurePending = null;
  let measureCallback = null;
  let measurements = [];
  let modelBounds = new Box3();
  let animFrame = null;

  let pendingFrame = false;
  let drawFrame;
  let restoreResolution;
  let movingCamera = false;
  let interactivePixelRatio = fullPixelRatio;
  let sceneCoordinationMatrix = null;
  const loader = createLayerLoader({ coordinateToOrigin, loadViaIfc, loadViaPreprocessed });
  const { loadModel } = loader;
  const nwdSessions = new Map();
  // Build a reverse lookup only for a queried session. Appends grow entries,
  // unloading replaces the array, and unloading a model drops the session.
  const nwdOccurrenceIndex = new WeakMap();
  function loadedNwdGuids(session, nodeId) {
    if (!session || nwdSessions.get(session.modelKey) !== session) return [];
    const entries = loadedModels.get(session.modelKey)?.entries;
    if (!entries?.length) return [];
    let index = nwdOccurrenceIndex.get(session);
    if (index?.entries !== entries || index.length !== entries.length) {
      const byId = new Map();
      for (const { guid, meta } of entries) {
        const id = meta?.nwdOccurrence;
        if (id == null) continue;
        const guids = byId.get(id);
        if (guids) guids.push(guid);
        else byId.set(id, [guid]);
      }
      index = { entries, length: entries.length, byId };
      nwdOccurrenceIndex.set(session, index);
    }
    return index.byId.get(nodeId) ?? [];
  }
  const openingNwdWorkers = new Set();
  function setNwdGeometryBudget(value) {
    nwdGeometryBudget = normalizeNwdGeometryBudget(value);
    maximumNwdGeometry = nwdGeometryBudget > NWD_GEOMETRY_BUDGET_SAFE;
    for (const session of nwdSessions.values()) {
      // The selected tier is the ceiling for both manual branch loads and
      // automatic/search loads. A memory error always falls back to SAFE.
      session.cap = nwdGeometryBudget;
      session.defaultCap = nwdGeometryBudget;
      session.branchCap = nwdGeometryBudget;
      session.maximumCap = nwdGeometryBudget;
      session.safeCap = NWD_GEOMETRY_BUDGET_SAFE;
    }
  }
  function setMaximumNwdGeometry(enabled) {
    setNwdGeometryBudget(enabled ? normalizeNwdGeometryBudget(readNwdGeometryBudget()) : NWD_GEOMETRY_BUDGET_SAFE);
  }
  function setNwdLod(value) {
    const next = Number(value);
    nwdDetailLevel = next > 0 && next < 1 ? next : 1;
  }
  function setNwdBranchCacheOptions(options) {
    if (!options || typeof options !== 'object') { nwdBranchCacheOptions = null; return; }
    const next = {};
    if (options.forceChunked) next.forceChunked = true;
    if (Number.isSafeInteger(options.chunkBytes) && options.chunkBytes >= 512) next.chunkBytes = options.chunkBytes;
    if (Number.isSafeInteger(options.maxChunks) && options.maxChunks >= 1) next.maxChunks = options.maxChunks;
    nwdBranchCacheOptions = Object.keys(next).length ? next : null;
  }
  function reportNwdMemoryError(error) {
    if (!maximumNwdGeometry || !isNwdMemoryError(error)) return false;
    setMaximumNwdGeometry(false);
    try {
      window.dispatchEvent(new CustomEvent('tectum:nwd-budget-fallback', {
        detail: { budget: NWD_GEOMETRY_BUDGET_SAFE }
      }));
    } catch {}
    return true;
  }
  function updateBackdrop() {
    sceneBackdrop(backdrop);
    draw();
  }
  window.addEventListener('tectum:theme', updateBackdrop);
  function visibleTriangleCount() {
    let triangles = 0;
    for (const layer of loadedModels.values()) {
      if (layer.visible) triangles += layer.stats?.triangles || 0;
    }
    return triangles;
  }
  function notifyCamera() {
    onCameraChange?.();
  }
  const mib = 1024 * 1024;
  // Picked-folder and OPFS projects store cold geometry pages in cache/geometry.
  // Memory and Desktop projects keep the IndexedDB page store used below.
  function projectFolderHandle() {
    const store = window.__TECTUM_RUNTIME__?.store;
    return store?.getState?.().hasFolder && typeof store.getFolderHandle === 'function'
      ? store.getFolderHandle() : null;
  }
  const drawPages = createSpatialRenderer((lowMemory ? 4 : 16)*mib, (lowMemory ? 16 : 64)*mib);
  const streamStatus = document.createElement('div');
  streamStatus.className = 'geometry-stream-status';
  streamStatus.setAttribute('role','status');
  streamStatus.style.cssText = 'position:absolute;bottom:56px;left:12px;background:#163342;color:white;padding:6px 10px;border-radius:6px;pointer-events:none;z-index:5;max-width:85%';
  streamStatus.hidden = true;
  container.append(streamStatus);
  let incoming = null, wanted = [], disposed = false;
  function readError() {
    streamStatus.textContent = t('viewer.geometryUnavailable');
    streamStatus.hidden = false;
  }
  function requestPages(reads) {
    wanted = reads;
    if (incoming) return;
    if (!reads.length) {
      streamStatus.hidden = true;
      streamStatus.textContent = '';
      return;
    }
    streamStatus.hidden = false;
    streamStatus.textContent = t('viewer.geometryLoading');
    async function pump() {
      while (wanted.length && !disposed) {
        const read = wanted.pop();
        await read();
      }
    }
    incoming = Promise.all(Array.from({length:lowMemory ? 3 : 8},pump))
      .then(()=>{
        incoming = null;
        if (!disposed) draw();
        return true;
      },()=>{
        wanted = [];
        incoming = null;
        readError();
        return false;
      });
  }
  async function completeFrame() {
    while (!disposed) {
      renderScene(true);
      if (!incoming) return;
      if (!await incoming) break;
    }
    throw Error(t('viewer.snapshotBlocksFailed'));
  }
  function renderScene(snapshot = false) {
    const moving = !snapshot && movingCamera && !measureMode && !reportRegion && !renderer.clippingPlanes.length;
    return drawPages(loadedModels.values(), camera, moving, reads => {
      requestPages(reads);
      const render = () => renderer.render(scene, camera);
      if (!moving) return render();
      const span = camera.isOrthographicCamera ? (camera.top - camera.bottom) / camera.zoom
        : 2 * camera.position.distanceTo(controls.target) * Math.tan(camera.fov * Math.PI / 360);
      renderMotion(loadedModels.values(), 1.5 * span / Math.max(container.clientHeight,1), render);
    });
  }
  function draw() {
    if (pendingFrame) return;
    pendingFrame = true;
    drawFrame = requestAnimationFrame(() => {
      pendingFrame = false;
      const targetRatio = movingCamera ? interactivePixelRatio : fullPixelRatio;
      if (renderer.getPixelRatio() !== targetRatio) {
        renderer.setPixelRatio(targetRatio);
      }
      renderScene();
      notifyCamera();
    });
  }

  // Large models (km) do not fit a fixed far=10000: extend
  // the far plane to the current camera distance or geometry gets clipped.
  function updateCameraFar(distance) {
    const far = Math.max(10000, distance * 4);
    perspectiveCamera.far = far;
    orthoCamera.far = far;
  }

  function syncOrthoFrustum() {
    if (!container.clientWidth || !container.clientHeight) return;
    const aspect = container.clientWidth / container.clientHeight;
    const distance = Math.max(0.2, camera.position.distanceTo(controls.target));
    const halfH = Math.tan(perspectiveCamera.fov * Math.PI / 360) * distance;
    const halfW = halfH * aspect;
    orthoCamera.left = -halfW;
    orthoCamera.right = halfW;
    orthoCamera.top = halfH;
    orthoCamera.bottom = -halfH;
    orthoCamera.zoom = 1;
    orthoCamera.updateProjectionMatrix();
  }

  function size() {
    if (!container.clientWidth || !container.clientHeight) return;
    renderer.setSize(container.clientWidth, container.clientHeight, false);
    perspectiveCamera.aspect = container.clientWidth / container.clientHeight;
    perspectiveCamera.updateProjectionMatrix();
    syncOrthoFrustum();
    draw();
  }
  const observer = new ResizeObserver(size);
  observer.observe(container);
  controls.addEventListener('change', () => {
    if (animFrame) { cancelAnimationFrame(animFrame); animFrame = null; }
    const triangles = visibleTriangleCount();
    if (triangles >= 500000) {
      movingCamera = true;
      interactivePixelRatio = Math.min(triangles >= 1500000 ? 0.65 : 0.8, fullPixelRatio);
      clearTimeout(restoreResolution);
      restoreResolution = setTimeout(() => {
        movingCamera = false;
        draw();
      }, 150);
    }
    draw();
  });
  size();

  function materialFor(ifcClass, layerOpacity = 1, rgba) {
    const baseColor = rgba === undefined ? (palette[ifcClass] ?? '#8aa7b5') : rgba >>> 8;
    const alpha = Math.round(layerOpacity * (rgba === undefined ? 255 : rgba & 255));
    if (alpha === 255) {
      if (!materials.has(baseColor)) {
        materials.set(baseColor, new MeshLambertMaterial({
          color: baseColor,
          side: DoubleSide
        }));
      }
      return materials.get(baseColor);
    }
    const opKey = `${baseColor}@${alpha}`;
    if (!translucentMaterials.has(opKey)) {
      translucentMaterials.set(opKey, new MeshLambertMaterial({
        color: baseColor,
        opacity: alpha / 255,
        transparent: true,
        depthWrite: false,
        side: DoubleSide
      }));
    }
    return translucentMaterials.get(opKey);
  }

  // Keep colour, selection and opacity consistent across solids, lines and markers.
  const primitiveMaterials = new Map();
  function displayMaterial(part, source) {
    if (part.isMesh) return source;
    const label = part.userData.label;
    const key = JSON.stringify([part.type, source.id, label]);
    if (primitiveMaterials.has(key)) return primitiveMaterials.get(key);
    const options = { color: source.color, opacity: source.opacity, transparent: source.transparent,
      depthWrite: source.depthWrite, depthTest: source.depthTest };
    let material;
    if (part.isLine) material = new LineBasicMaterial(options);
    else {
      let size = 4;
      if (label) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.font = 'bold 32px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(label, 128, 138, 250);
        options.map = new CanvasTexture(canvas);
        options.alphaTest = 0.2;
        size = Math.min(200, Math.max(96, label.length * 9));
      }
      material = new PointsMaterial({ ...options, size, sizeAttenuation: false });
    }
    primitiveMaterials.set(key, material);
    return material;
  }

  function recomputeBounds() {
    const box = new Box3();
    for (const entry of loadedModels.values()) {
      if (!entry.visible) continue;
      const mb = entry.bounds;
      if (!mb.isEmpty()) box.union(mb);
    }
    if (box.isEmpty()) {
      for (const entry of loadedModels.values()) {
        const mb = entry.bounds;
        if (!mb.isEmpty()) box.union(mb);
      }
    }
    modelBounds = box;
    applySections();
  }

  function applySections() {
    if (modelBounds.isEmpty()) {
      renderer.clippingPlanes = [];
      return;
    }
    const planes = [];
    const spanX = modelBounds.max.x - modelBounds.min.x;
    const spanY = modelBounds.max.y - modelBounds.min.y;
    const spanZ = modelBounds.max.z - modelBounds.min.z;

    if (sections.x < 100) {
      const lim = modelBounds.min.x + spanX * sections.x / 100;
      planes.push(new Plane(new Vector3(-1, 0, 0), lim));
    }
    if (sections.minX > 0) {
      const lim = modelBounds.min.x + spanX * sections.minX / 100;
      planes.push(new Plane(new Vector3(1, 0, 0), -lim));
    }
    if (sections.y < 100) {
      const lim = modelBounds.min.y + spanY * sections.y / 100;
      planes.push(new Plane(new Vector3(0, -1, 0), lim));
    }
    if (sections.minY > 0) {
      const lim = modelBounds.min.y + spanY * sections.minY / 100;
      planes.push(new Plane(new Vector3(0, 1, 0), -lim));
    }
    if (sections.z < 100) {
      const lim = modelBounds.min.z + spanZ * sections.z / 100;
      planes.push(new Plane(new Vector3(0, 0, -1), lim));
    }
    if (sections.minZ > 0) {
      const lim = modelBounds.min.z + spanZ * sections.minZ / 100;
      planes.push(new Plane(new Vector3(0, 0, 1), -lim));
    }
    renderer.clippingPlanes = planes;
  }

  function unloadModel(modelKey, replacing = false) {
    if (!replacing) loader.cancel(modelKey);
    const entry = loadedModels.get(modelKey);
    if (!entry) return false;
    sceneRevision++;
    for (const geometry of entry.geometries) geometry.dispose();
    for (const batch of entry.batches) disposeIfcBatch(batch);
    model.remove(entry.group);
    for (const guid of entry.guids) {
      const list = elements.get(guid);
      if (!list) continue;
      const remaining = list.filter((e) => e.modelKey !== modelKey);
      if (remaining.length) elements.set(guid, remaining);
      else elements.delete(guid);
    }
    loadedModels.delete(modelKey);
    nwdSessions.get(modelKey)?.worker.close();
    nwdSessions.delete(modelKey);
    if (!loadedModels.size) sceneCoordinationMatrix = null;
    recomputeBounds();
    draw();
    return true;
  }

  function clearModel() {
    loader.clear();
    for (const worker of openingNwdWorkers) worker.close();
    for (const key of [...loadedModels.keys()]) unloadModel(key);
    sceneCoordinationMatrix = null;
    modelBounds = new Box3();
    renderer.clippingPlanes = [];
    clearMeasurements();
    draw();
  }

  async function mountDecodedP3DM(modelKey, decoded, classByGuid, { onProgress, onPercent, assertCurrent, append = false, allowEmpty = false, initiallyHidden = false } = {}) {
    assertCurrent();
    onProgress?.(t('viewer.buildingScene'));
    onPercent?.(85);
    const existing = append ? loadedModels.get(modelKey) : null;
    if (append && !existing) throw new Error(t('viewer.layerNotFound'));
    const hasOtherLayers = [...loadedModels.keys()].some((key) => key !== modelKey);
    const modelCoord = decoded.coordinationMatrix || null;
    const refCoord = existing ? (sceneCoordinationMatrix || modelCoord) : (hasOtherLayers ? (sceneCoordinationMatrix || modelCoord) : modelCoord);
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
    if (!sceneCoordinationMatrix && refCoord) sceneCoordinationMatrix = refCoord.slice();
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
    unloadModel(modelKey, true);
    group.visible = !initiallyHidden;
    model.add(group);
    loadedModels.set(modelKey, {
      group, entries: modelEntries, bounds, geometries: decoded.geometries, batches, batchBytes, alignMatrix,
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

  async function appendModelData(modelKey, decoded, classByGuid, opts = {}) {
    return await mountDecodedP3DM(modelKey, decoded, classByGuid, { ...opts, append: true });
  }

  async function loadViaNwdSession(modelKey, bytes, classByGuid, opts) {
    const { onProgress, onPercent, assertCurrent } = opts;
    const size = bytes.size ?? bytes.byteLength;
    const projectFolder = persistentCache ? projectFolderHandle() : null;
    const worker = createNwdSessionWorker();
    openingNwdWorkers.add(worker);
    const cancel = () => worker.close();
    opts.signal?.addEventListener('abort', cancel, {once:true});
    onProgress?.(translateUi('nwd.indexingLimit', {
      limit: formatNwdGeometryBudget(nwdGeometryBudget)
    }));
    try {
      const payload = {
        source: bytes, spatialIndex: opts.spatialIndex, persistentCache,
        maxTriangles: nwdGeometryBudget,
        ...(projectFolder ? { projectFolder } : {})
      };
      const transfer = bytes instanceof Blob ? [] : [bytes.buffer];
      const onNwdProgress = ({ message, percent }) => {
        onProgress?.(message);
        onPercent?.(percent * 0.85);
      };
      let opened;
      try {
        opened = await worker.call('nwOpen', payload, transfer, onNwdProgress);
      } catch (error) {
        // A browser without structured-clone support for directory handles must
        // still open NWD: retry without the project-folder copy, so IndexedDB
        // and a fresh parse remain the fallback.
        if (!projectFolder || error?.name !== 'DataCloneError') throw error;
        const { projectFolder: _folder, ...withoutFolder } = payload;
        opened = await worker.call('nwOpen', withoutFolder, transfer, onNwdProgress);
      }
      const stats = await mountDecodedP3DM(modelKey, {
        elements: [], geometries: [], parts: [],
        coordinationMatrix: opened.coordinationMatrix,
        stats: { elements: 0, geometries: 0, parts: 0, triangles: 0 }
      }, classByGuid, { ...opts, allowEmpty: true });
      assertCurrent();
      const cap = nwdGeometryBudget;
      nwdSessions.set(modelKey, {
        modelKey, size, worker, sourceRevision: opts.sourceRevision, contentHash:opened.contentHash,
        indexCache: opened.indexCache, classByGuid, loadedTriangles: 0, cap,
        rcsTiles: opened.stats?.rcsTiles, defaultCap: cap, branchCap: cap, safeCap: NWD_GEOMETRY_BUDGET_SAFE, maximumCap: cap,
        overBudget: Boolean(opened.overBudget), estimatedTriangles: opened.estimatedTriangles || 0, queue: Promise.resolve()
      });
      return stats;
    } catch (error) {
      worker.close();
      if (error?.code === NWD_COMPLEXITY_REFUSAL_CODE) {
        const { triangles, records, limit } = error.details || {};
        const refusal = new Error(translateUi('nwd.modelTooLarge', {
          triangles,
          records: new Intl.NumberFormat(currentLanguage() === 'ru' ? 'ru-RU' : 'en-US').format(records),
          limit
        }));
        refusal.code = NWD_COMPLEXITY_REFUSAL_CODE;
        refusal.details = error.details;
        throw refusal;
      }
      if (reportNwdMemoryError(error)) throw new Error(translateUi('nwd.memoryFallback'));
      throw error;
    } finally {
      opts.signal?.removeEventListener('abort', cancel);
      openingNwdWorkers.delete(worker);
    }
  }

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
      return createNwdBranchCache({ folder: projectFolderHandle(), ...(nwdBranchCacheOptions || {}) });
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
    const plan = await session.worker.call('nwAdoptPlan', { ...target, triangleCap, lod: nwdDetailLevel });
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
      const decoded = await pullNwdGeometry(worker, { ...target, triangleCap, lod: nwdDetailLevel }, assertCurrent);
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

  async function removeElements(modelKey, guids) {
    const entry = loadedModels.get(modelKey);
    if (!entry || !guids.length) return;
    const set = new Set(guids);
    const keep = [];
    const removedParts = new Set(entry.entries.filter(e=>set.has(e.guid)).flatMap(e=>e.parts));
    await restoreSplitPages(entry.batches, removedParts);
    if (loadedModels.get(modelKey) !== entry) return;
    sceneRevision++;
    const retainedGeometry = new Set();
    const bounds = new Box3();
    let parts = 0;
    let triangles = 0;
    for (const e of entry.entries) {
      if (!set.has(e.guid)) {
        keep.push(e);
        bounds.union(e.bounds);
        for (const mesh of e.parts) {
          retainedGeometry.add(mesh.geometry);
          if (mesh.isMesh) triangles += mesh.geometry.index.count / 3;
          parts++;
        }
      } else {
        for (const mesh of e.parts) {
          mesh.removeFromParent();
        }
        const others = elements.get(e.guid)?.filter((x) => x !== e) ?? [];
        if (others.length) elements.set(e.guid, others);
        else elements.delete(e.guid);
      }
    }
    entry.batches = pruneIfcBatches(entry.batches, removedParts, entry.group);
    entry.batchBytes = entry.batches.reduce((sum, batch) => sum + batch.bytes, 0);
    for (const geo of entry.geometries) if (!retainedGeometry.has(geo)) geo.dispose();
    entry.geometries = [...retainedGeometry];
    entry.entries = keep;
    entry.shellOnly = shellOnly(keep);
    entry.guids = new Set(keep.map((e) => e.guid));
    entry.bounds = bounds;
    entry.stats = { ...entry.stats, elements: keep.length, geometries: entry.geometries.length, parts, triangles };
    recomputeBounds();
    draw();
  }

  async function loadViaPreprocessed(modelKey, meshUrl, classByGuid, opts) {
    const decoded = await loadPreprocessedMesh(meshUrl, opts);
    if (decoded.processing) return null;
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
    const read = opts.fetchModel || apiFetch;
    const response = await read(url, {signal:opts.signal});
    if (!response.ok) throw new Error(t('viewer.fileUnavailable', { format: fmtLabel, status: response.status }));
    const sourceRevision = response.headers?.get('x-tectum-model-revision') || response.headers?.get('x-portal-model-revision');
    const sourceModelFilename = response.headers?.get('x-tectum-model-filename') || opts.filename || '';
    let source = await response.blob();
    assertCurrent();
    if (attUrl) {
      const attRes = await read(attUrl, {signal:opts.signal});
      if (!attRes.ok) throw new Error(t('viewer.attUnavailable'));
      attSource = await attRes.blob();
    }
    if (nwFormat === 'nwd') {
      return loadViaNwdSession(modelKey, source, classByGuid, { ...opts, sourceRevision });
    }
    const fileSize = source instanceof Blob ? source.size : source.byteLength;
    if (nwFormat) {
      const nwBytes = new Uint8Array(await source.arrayBuffer());
      const est = estimateNwdComplexity(nwBytes);
      if (est && est.estTriangles > 2000000) {
        return await loadViaNwdSession(modelKey, nwBytes, classByGuid, { ...opts, sourceRevision });
      }
      source = nwBytes;
    }
    const profile = ifcP3dmProfile({
      fileSize, navisworks: Boolean(nwFormat), mobile: isMobile, coordinateToOrigin, excludeClasses
    });
    const circleSegments = profile.circleSegments;
    const projectStore = window.__TECTUM_RUNTIME__?.store;
    const folderCache = persistentCache && projectStore?.getState().hasFolder;
    let fp, cacheKey;
    if (persistentCache) {
      onProgress?.(t('viewer.checkingContent'));
      const fingerprint = await fingerprintBuffer(source, opts.signal);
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

  // Backward-compatible load(url, classByGuid, opts)
  async function load(url, classByGuid, opts = {}) {
    const modelKey = opts.modelKey || url;
    const meshUrl = opts.meshUrl || (url === '/model.ifc' && coordinateToOrigin ? '/api/models/default/mesh' : undefined);
    return await loadModel(modelKey, { url, meshUrl, attUrl: opts.attUrl || '', format: opts.format || '' }, classByGuid, opts);
  }

  function paintedMaterial(color) {
    if (!paintMaterials.has(color)) {
      paintMaterials.set(color, new MeshLambertMaterial({ color, side: DoubleSide }));
    }
    return paintMaterials.get(color);
  }

  function setModelVisibility(modelKey, visible) {
    const entry = loadedModels.get(modelKey);
    if (!entry) return;
    entry.visible = Boolean(visible);
    entry.group.visible = entry.visible;
    recomputeBounds();
    draw();
  }

  function setModelOpacity(modelKey, opacity) {
    const entry = loadedModels.get(modelKey);
    if (!entry) return;
    entry.opacity = Math.max(0.1, Math.min(1, Number(opacity) || 1));
    draw();
  }

  function present(ids, {
    isolate = false,
    showShell = false,
    colors = new Map(),
    nwdColor,
    emphasize = null,
    hidden = null,
    clearedLayers = null,
    dimOpacity = 0.45, region = null
  } = {}) {
    occluderGuids.clear();
    reportRegion = region;
    regionOutline.visible = Boolean(region);
    renderer.localClippingEnabled = Boolean(region);
    dimmedMaterial.clippingPlanes = region ? ['x','y','z'].flatMap((axis) => {
      const normal = new Vector3();
      normal[axis] = 1;
      return [new Plane(normal, -region.min[axis]), new Plane(normal.clone().negate(), region.max[axis])];
    }) : null;
    if (region) regionOutline.box.copy(region);
    dimmedMaterial.opacity = Math.max(0.06, Math.min(0.85, Number(dimOpacity) || 0.45));
    sceneRevision++;
    const picked = new Set(ids.filter((id) => elements.has(id) && !hidden?.has(id)));
    const isolationActive = isolate && picked.size > 0;
    const side = region ? region.max.x - region.min.x : 0;
    let visible = 0;
    for (const [guid, list] of elements) {
      const isHidden = hidden?.has(guid) ?? false;
      const isPicked = picked.has(guid);
      const tagColor = colors.get(guid);
      for (const entry of list) {
        const occurrence = entry.meta?.nwdOccurrence;
        const color = (occurrence == null ? undefined : nwdColor?.(entry.modelKey, occurrence, guid)) ?? tagColor;
        const dimmed = region ? !isPicked : emphasize ? !emphasize.has(guid) : picked.size && !isPicked && !color;
        const mInfo = loadedModels.get(entry.modelKey);
        const modelVis = mInfo ? mInfo.visible : true;
        const { min, max } = entry.bounds;
        entry.visible = modelVis && !isHidden && (isPicked || (!isolationActive && !clearedLayers?.has(entry.modelKey))) &&
          (isPicked || !region || (region.intersectsBox(entry.bounds) &&
            fitsReportCube(max.x - min.x, max.y - min.y, max.z - min.z, side))) &&
          (isPicked || showShell || mInfo?.shellOnly || !shells.has(entry.ifcClass));
        if (entry.visible) visible++;
        const modelOpacity = mInfo ? mInfo.opacity : 1;
        const override = dimmed ? dimmedMaterial
          : color ? paintedMaterial(color)
            : isPicked ? (region ? reportHighlight : selectedMaterial) : null;
        for (const part of entry.parts) {
          part.visible = entry.visible;
          part.material = displayMaterial(part, override ?? (modelOpacity === 1 ? part.userData.baseMaterial :
            materialFor(entry.ifcClass, modelOpacity, part.userData.rgba)));
          part.renderOrder = isPicked && !dimmed ? 1 : 0;
        }
      }
    }
    refreshBatches();
    draw();
    return { picked: picked.size, visible, isolationActive };
  }

  function applyCameraPose(position, target, near, animate = false) {
    if (animFrame) { cancelAnimationFrame(animFrame); animFrame = null; }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!animate || reduced) {
      camera.position.copy(position);
      controls.target.copy(target);
      perspectiveCamera.near = near;
      updateCameraFar(position.distanceTo(target));
      perspectiveCamera.updateProjectionMatrix();
      syncOrthoFrustum();
      controls.update();
      camera.updateMatrixWorld();
      draw();
      return;
    }
    const startPos = camera.position.clone();
    const startTarget = controls.target.clone();
    const started = performance.now();
    const duration = 260;
    function tick(now) {
      const t = Math.min(1, (now - started) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      camera.position.lerpVectors(startPos, position, ease);
      controls.target.lerpVectors(startTarget, target, ease);
      perspectiveCamera.near = near;
      updateCameraFar(camera.position.distanceTo(controls.target));
      perspectiveCamera.updateProjectionMatrix();
      syncOrthoFrustum();
      controls.update();
      camera.updateMatrixWorld();
      renderScene();
      notifyCamera();
      if (t < 1) animFrame = requestAnimationFrame(tick);
      else animFrame = null;
    }
    animFrame = requestAnimationFrame(tick);
  }

  function visibleEntriesFor(ids = []) {
    if (ids.length) {
      const out = [];
      for (const guid of ids) {
        const list = elements.get(guid);
        if (!list) continue;
        for (const e of list) if (e.visible) out.push(e);
      }
      return out;
    }
    const out = [];
    for (const list of elements.values()) {
      for (const e of list) if (e.visible) out.push(e);
    }
    return out;
  }

  function findOccluders(candPos, center, distance, targetSet, targetRadius) {
    const dirToCenter = center.clone().sub(candPos).normalize();
    const stopDist = Math.max(0.01, distance - targetRadius * 0.7);
    const occRay = new Raycaster(candPos, dirToCenter, 0, stopDist);
    const occluders = new Set();
    const candidates = [];
    const hitPoint = new Vector3();
    for (const [guid, list] of elements) {
      if (targetSet.has(guid)) continue;
      for (const entry of list) {
        if (!entry.visible) continue;
        if (entry.bounds.containsPoint(candPos)) {
          occluders.add(guid);
          continue;
        }
        if (occRay.ray.intersectBox(entry.bounds, hitPoint)) {
          const distSq = candPos.distanceToSquared(hitPoint);
          if (distSq < stopDist * stopDist) candidates.push({ guid, entry, distSq });
        }
      }
    }
    candidates.sort((a, b) => a.distSq - b.distSq);
    const maxDetailChecks = elements.size > 4000 ? 120 : candidates.length;
    for (let i = 0; i < Math.min(candidates.length, maxDetailChecks); i++) {
      const { guid, entry } = candidates[i];
      if (occluders.has(guid)) continue;
      const hits = occRay.intersectObjects(occluderParts(entry.parts), false);
      if (hits.some(({ point, distance: d }) => d < stopDist && renderer.clippingPlanes.every((plane) => plane.distanceToPoint(point) >= 0))) {
        occluders.add(guid);
      }
    }
    return occluders;
  }

  function applyOccluderXray(guids) {
    occluderGuids = guids;
    if (!guids.size) return;
    for (const guid of guids) {
      const list = elements.get(guid);
      if (!list) continue;
      for (const entry of list) {
        for (const part of entry.parts) {
          part.material = displayMaterial(part, xrayOccluderMaterial);
        }
      }
    }
    refreshBatches();
  }

  function refreshBatches() {
    for (const { batches, group } of loadedModels.values()) updateIfcBatches(batches, group);
  }

  function fit(ids = [], { resetDirection = false, direction: customDir = null, animate = false, fullExtent = false, includeRegion = true } = {}) {
    const entries = visibleEntriesFor(ids);
    const bounds = new Box3();
    const nwdBoxes = new Map();
    for (const entry of entries) {
      if (ids.length || fullExtent || !nwdSessions.has(entry.modelKey)) {
        bounds.union(entry.bounds);
        continue;
      }
      let boxes = nwdBoxes.get(entry.modelKey);
      if (!boxes) nwdBoxes.set(entry.modelKey, boxes = []);
      boxes.push(entry.bounds);
    }
    for (const boxes of nwdBoxes.values()) bounds.union(nwdOverviewBounds(boxes));
    if (bounds.isEmpty()) return;
    if (reportRegion && ids.length && includeRegion) bounds.union(reportRegion);
    const { center, radius } = bounds.getBoundingSphere(new Sphere());
    const vertical = perspectiveCamera.fov * Math.PI / 360;
    const halfFov = Math.min(vertical, Math.atan(Math.tan(vertical) * perspectiveCamera.aspect));
    const distance = Math.max(radius, 0.02) / Math.sin(halfFov) * 1.2;
    const currentDir = camera.position.clone().sub(controls.target);
    const baseDir = customDir ? customDir.clone().normalize()
      : resetDirection || currentDir.lengthSq() < 1e-8 ? overviewDirection.clone()
        : currentDir.normalize();

    let chosenDir = baseDir;
    let bestOccluders = new Set();

    if (ids.length && !customDir && !reportRegion) {
      const targetSet = new Set(ids);
      const yAxis = new Vector3(0, 1, 0);
      const candidateDirs = [
        baseDir,
        baseDir.clone().applyAxisAngle(yAxis, Math.PI / 4),
        baseDir.clone().applyAxisAngle(yAxis, -Math.PI / 4),
        baseDir.clone().applyAxisAngle(yAxis, Math.PI / 2),
        baseDir.clone().applyAxisAngle(yAxis, -Math.PI / 2),
        baseDir.clone().applyAxisAngle(yAxis, (3 * Math.PI) / 4),
        baseDir.clone().applyAxisAngle(yAxis, -(3 * Math.PI) / 4),
        baseDir.clone().applyAxisAngle(yAxis, Math.PI),
        new Vector3(baseDir.x, Math.max(1.2, Math.abs(baseDir.y) + 0.8), baseDir.z).normalize()
      ];
      let minCount = Infinity;
      for (const dir of candidateDirs) {
        const candPos = center.clone().addScaledVector(dir, distance);
        const occ = findOccluders(candPos, center, distance, targetSet, radius);
        if (occ.size === 0) {
          chosenDir = dir;
          bestOccluders = occ;
          break;
        }
        if (occ.size < minCount) {
          minCount = occ.size;
          chosenDir = dir;
          bestOccluders = occ;
        }
      }
      if (bestOccluders.size) applyOccluderXray(bestOccluders);
    }

    const targetPos = center.clone().addScaledVector(chosenDir, distance);
    const near = Math.max(0.001, Math.min(distance / 1200, 0.05));
    applyCameraPose(targetPos, center, near, animate);
  }

  function sectionAround(ids = [], padRatio = 0.14) {
    if (modelBounds.isEmpty()) return sections;
    const bounds = new Box3();
    for (const entry of visibleEntriesFor(ids)) bounds.union(entry.bounds);
    if (bounds.isEmpty()) return sections;
    const size = bounds.getSize(new Vector3());
    const pad = Math.max(0.25, Math.max(size.x, size.y, size.z) * padRatio);
    bounds.expandByScalar(pad);
    const pct = (val, min, max) => max <= min ? 0 : Math.max(0, Math.min(100, Math.round(((val - min) / (max - min)) * 100)));
    sections = {
      minX: pct(bounds.min.x, modelBounds.min.x, modelBounds.max.x),
      x: pct(bounds.max.x, modelBounds.min.x, modelBounds.max.x),
      minY: pct(bounds.min.y, modelBounds.min.y, modelBounds.max.y),
      y: pct(bounds.max.y, modelBounds.min.y, modelBounds.max.y),
      minZ: pct(bounds.min.z, modelBounds.min.z, modelBounds.max.z),
      z: pct(bounds.max.z, modelBounds.min.z, modelBounds.max.z)
    };
    applySections();
    draw();
    return { ...sections };
  }

  function setViewPreset(name, ids = []) {
    const dir = presetDirections[name] ?? overviewDirection;
    fit(ids, { direction: dir, animate: true });
  }

  function setProjection(next) {
    const mode = next === 'ortho' ? 'ortho' : 'perspective';
    if (mode === projection) return projection;
    const prev = camera;
    projection = mode;
    if (mode === 'ortho') {
      orthoCamera.position.copy(prev.position);
      orthoCamera.quaternion.copy(prev.quaternion);
      camera = orthoCamera;
      syncOrthoFrustum();
    } else {
      perspectiveCamera.position.copy(prev.position);
      perspectiveCamera.quaternion.copy(prev.quaternion);
      camera = perspectiveCamera;
      perspectiveCamera.updateProjectionMatrix();
    }
    controls.object = camera;
    controls.update();
    camera.updateMatrixWorld();
    draw();
    return projection;
  }

  function clearMeasurements() {
    for (const child of [...measureGroup.children]) {
      if (child.isLine && child.geometry) child.geometry.dispose();
      measureGroup.remove(child);
    }
    measurePending = null;
    measurements = [];
    measureCallback?.(null);
    draw();
  }

  function addMeasurePoint(point) {
    const dot = new Mesh(measureDotGeo, measureDotMat);
    dot.position.copy(point);
    measureGroup.add(dot);
    if (!measurePending) {
      measurePending = { point: point.clone(), dot };
      measureCallback?.({ pending: true, a: point.toArray(), count: measurements.length });
      draw();
      return;
    }
    const a = measurePending.point;
    const b = point.clone();
    const lineGeo = new BufferGeometry().setFromPoints([a, b]);
    const line = new Line(lineGeo, measureLineMat);
    measureGroup.add(line);
    const distance = a.distanceTo(b);
    const entry = {
      a: a.toArray(),
      b: b.toArray(),
      mid: a.clone().add(b).multiplyScalar(0.5),
      distance,
      dx: Math.abs(b.x - a.x),
      dy: Math.abs(b.y - a.y),
      dz: Math.abs(b.z - a.z)
    };
    measurements.push(entry);
    measurePending = null;
    measureCallback?.({ ...entry, count: measurements.length, measurements });
    draw();
  }

  const pickHitPoint = new Vector3();
  const pickPartSphere = new Sphere();
  const pickBounds = new Box3();
  async function pickHit(event) {
    const ray = new Raycaster();
    const revision = sceneRevision;
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    mouse.set((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(mouse, camera);
    const tolerance = 4 * (camera.isOrthographicCamera
      ? (camera.top - camera.bottom) / camera.zoom
      : 2 * camera.position.distanceTo(controls.target) * Math.tan(camera.fov * Math.PI / 360)) / rect.height;
    ray.params.Line.threshold = ray.params.Points.threshold = tolerance;
    const candidates = [];
    for (const layer of loadedModels.values()) {
      if (!layer.visible || !ray.ray.intersectsBox(pickBounds.copy(layer.bounds).expandByScalar(tolerance))) continue;
      for (const entry of layer.entries) {
        if (!entry.visible) continue;
        const bounds = entry.hasAnnotations ? pickBounds.copy(entry.bounds).expandByScalar(tolerance) : entry.bounds;
        if (bounds.containsPoint(ray.ray.origin)) {
          candidates.push({ entry, distSq: 0 });
        } else if (ray.ray.intersectBox(bounds, pickHitPoint)) {
          candidates.push({ entry, distSq: ray.ray.origin.distanceToSquared(pickHitPoint) });
        }
      }
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => a.distSq - b.distSq);
    const planes = renderer.clippingPlanes;
    let bestHit = null;
    let bestDistSq = Infinity;
    for (const { entry, distSq } of candidates) {
      if (distSq > bestDistSq) break;
      const parts = entry.parts.length === 1 ? entry.parts : entry.parts.filter((part) => {
        if (!part.geometry.boundingSphere) part.geometry.computeBoundingSphere();
        pickPartSphere.copy(part.geometry.boundingSphere).applyMatrix4(part.matrixWorld);
        if (!part.isMesh) pickPartSphere.radius += tolerance;
        return ray.ray.intersectsSphere(pickPartSphere);
      });
      if (!parts.length) continue;
      const result = withOriginals(parts,()=>ray.intersectObjects(parts,false));
      const hits = Array.isArray(result) ? result : await result;
      if (disposed || revision !== sceneRevision) return;
      for (const hit of hits) {
        if (hit.distance * hit.distance >= bestDistSq) break;
        if (reportRegion && hit.object.material === dimmedMaterial && !reportRegion.containsPoint(hit.point)) continue;
        if (!planes.length || planes.every((plane) => plane.distanceToPoint(hit.point) >= 0)) {
          bestHit = hit;
          bestDistSq = hit.distance * hit.distance;
          break;
        }
      }
    }
    return bestHit;
  }

  async function pick(event) {
    return (await pickHit(event))?.object.userData.guid;
  }

  let boxSelection = false;
  let boxDrag;
  function setBoxSelection(enabled) {
    boxSelection = Boolean(enabled);
    const pointerId = boxDrag?.pointerId;
    boxDrag = undefined;
    if (pointerId != null && renderer.domElement.hasPointerCapture(pointerId)) renderer.domElement.releasePointerCapture(pointerId);
    selectionRectangle.hidden = true;
    renderer.domElement.classList.toggle('box-selection-mode', boxSelection);
    if (boxSelection) onHover?.(null);
  }

  function rectangleFor(event) {
    const { x, y, bounds } = boxDrag;
    const endX = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
    const endY = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
    return { left:Math.min(x,endX), right:Math.max(x,endX), top:Math.min(y,endY), bottom:Math.max(y,endY), crossing:endX < x };
  }

  function objectsInRectangle(rect, bounds) {
    const width = rect.right - rect.left, height = rect.bottom - rect.top;
    const screen = new Matrix4().set(
      bounds.width/width, 0, 0, (bounds.width-rect.left-rect.right)/width,
      0, bounds.height/height, 0, (rect.top+rect.bottom-bounds.height)/height,
      0, 0, 1, 0,
      0, 0, 0, 1);
    camera.updateMatrixWorld();
    screen.multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
    const frustum = new Frustum().setFromProjectionMatrix(screen);
    const reachesPlane = (plane, box, farthest) => {
      const n = plane.normal;
      const {min,max} = box;
      return plane.constant + n.x*((n.x >= 0) === farthest ? max.x : min.x) +
        n.y*((n.y >= 0) === farthest ? max.y : min.y) + n.z*((n.z >= 0) === farthest ? max.z : min.z) >= 0;
    };
    const ids = new Set();
    for (const layer of loadedModels.values()) {
      if (!layer.visible || !frustum.intersectsBox(layer.bounds)) continue;
      for (const entry of layer.entries) {
        if (entry.visible && frustum.planes.every(plane=>reachesPlane(plane,entry.bounds,rect.crossing)) &&
          renderer.clippingPlanes.every(plane=>reachesPlane(plane,entry.bounds,true))) ids.add(entry.guid);
      }
    }
    return [...ids];
  }

  renderer.domElement.addEventListener('pointerdown', event=>{
    if (!boxSelection || event.button !== 0 || event.pointerType === 'touch') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const bounds = renderer.domElement.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    boxDrag = { pointerId:event.pointerId, x:event.clientX-bounds.left, y:event.clientY-bounds.top, bounds };
    renderer.domElement.setPointerCapture(event.pointerId);
  }, true);
  renderer.domElement.addEventListener('pointermove', event=>{
    if (boxDrag?.pointerId !== event.pointerId) return;
    event.stopImmediatePropagation();
    const rect = rectangleFor(event);
    selectionRectangle.hidden = false;
    selectionRectangle.dataset.crossing = String(rect.crossing);
    const base = container.getBoundingClientRect();
    Object.assign(selectionRectangle.style, {left:boxDrag.bounds.left-base.left+rect.left+'px',
      top:boxDrag.bounds.top-base.top+rect.top+'px', width:rect.right-rect.left+'px', height:rect.bottom-rect.top+'px'});
  }, true);
  renderer.domElement.addEventListener('pointerup', event=>{
    if (boxDrag?.pointerId !== event.pointerId) return;
    event.stopImmediatePropagation();
    const rect = rectangleFor(event);
    const bounds = boxDrag.bounds;
    setBoxSelection(false);
    const ids = rect.right-rect.left > 5 && rect.bottom-rect.top > 5 ? objectsInRectangle(rect,bounds) : [];
    onBoxSelect?.(ids, event.ctrlKey || event.metaKey);
  }, true);
  renderer.domElement.addEventListener('lostpointercapture', () => {
    if (boxDrag) setBoxSelection(boxSelection);
  });

  let pointerStart;
  let rightStart;
  let lastHoverTs = 0;
  let hoverFrame = null;
  let lastHoverEvent = null;

  async function evaluateHover(event) {
    lastHoverTs = performance.now();
    if (event.buttons) {
      renderer.domElement.style.cursor = 'grabbing';
      onHover?.(null);
      return;
    }
    const guid = await pick(event).catch(readError);
    if (disposed || lastHoverEvent !== event || movingCamera) return;
    renderer.domElement.style.cursor = measureMode ? 'crosshair' : guid ? 'pointer' : 'grab';
    if (onHover) {
      if (guid) {
        const rect = container.getBoundingClientRect();
        onHover({ guid, x: event.clientX - rect.left, y: event.clientY - rect.top, clientX: event.clientX, clientY: event.clientY });
      } else {
        onHover(null);
      }
    }
  }

  renderer.domElement.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    lastHoverEvent = event;
    const heavy = elements.size > 2500 || visibleTriangleCount() >= 500000;
    if (event.buttons || movingCamera) {
      if (hoverFrame) { clearTimeout(hoverFrame); hoverFrame = null; }
      renderer.domElement.style.cursor = event.buttons ? 'grabbing' : (measureMode ? 'crosshair' : 'grab');
      onHover?.(null);
      return;
    }
    if (heavy) {
      if (hoverFrame) clearTimeout(hoverFrame);
      hoverFrame = setTimeout(() => {
        hoverFrame = null;
        if (lastHoverEvent && !movingCamera) evaluateHover(lastHoverEvent);
      }, 100);
      return;
    }
    const delay = 30 - (performance.now() - lastHoverTs);
    if (delay <= 0) {
      if (hoverFrame) { clearTimeout(hoverFrame); hoverFrame = null; }
      evaluateHover(event);
    } else if (!hoverFrame) {
      hoverFrame = setTimeout(() => {
        hoverFrame = null;
        if (lastHoverEvent) evaluateHover(lastHoverEvent);
      }, delay);
    }
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    if (hoverFrame) { clearTimeout(hoverFrame); hoverFrame = null; }
    lastHoverEvent = null;
    onHover?.(null);
  });
  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (event.button === 0) pointerStart = new Vector2(event.clientX, event.clientY);
    else if (event.button === 2) rightStart = new Vector2(event.clientX, event.clientY);
  });
  renderer.domElement.addEventListener('pointerup', async (event) => {
    const revision = sceneRevision;
    const click = ++clickSequence;
    if (event.button === 0) {
      const distance = pointerStart?.distanceTo(new Vector2(event.clientX, event.clientY));
      pointerStart = null;
      if (distance === undefined || distance > 6) return;
      let hit;
      try { hit = await pickHit(event); }
      catch { readError(); return; }
      if (disposed || revision !== sceneRevision || click !== clickSequence) return;
      if (!hit) {
        if (!measureMode && !event.ctrlKey && !event.metaKey && !event.shiftKey) onEmptyPick?.();
        return;
      }
      if (measureMode) addMeasurePoint(hit.point);
      else onPick(hit.object.userData.guid, { ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey });
    } else if (event.button === 2) {
      const distance = rightStart?.distanceTo(new Vector2(event.clientX, event.clientY));
      rightStart = null;
      if (distance !== undefined && distance <= 5 && onContextMenu) {
        let guid;
        try { guid = await pick(event); }
        catch { readError(); return; }
        if (disposed || revision !== sceneRevision || click !== clickSequence) return;
        onContextMenu({ guid: guid || null, clientX: event.clientX, clientY: event.clientY });
      }
    }
  });
  renderer.domElement.addEventListener('contextmenu', (event) => {
    if (onContextMenu) event.preventDefault();
  });
  renderer.domElement.addEventListener('pointercancel', () => { pointerStart = null; rightStart = null; });
  renderer.domElement.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const offset = camera.position.clone().sub(controls.target);
    const yAxis = new Vector3(0, 1, 0);
    const stepRad = Math.PI / 18;
    let changed = false;
    if (event.key === 'ArrowLeft') { offset.applyAxisAngle(yAxis, stepRad); changed = true; }
    else if (event.key === 'ArrowRight') { offset.applyAxisAngle(yAxis, -stepRad); changed = true; }
    else if (event.key === 'ArrowUp') { offset.y += offset.length() * 0.12; changed = true; }
    else if (event.key === 'ArrowDown') { offset.y -= offset.length() * 0.12; changed = true; }
    else if (event.key === '+' || event.key === '=') { offset.multiplyScalar(0.86); changed = true; }
    else if (event.key === '-') { offset.multiplyScalar(1.16); changed = true; }
    if (changed) {
      event.preventDefault();
      camera.position.copy(controls.target).add(offset);
      syncOrthoFrustum();
      controls.update();
      camera.updateMatrixWorld();
      draw();
    }
  });

  function projectPoint(point) {
    const v = (point instanceof Vector3 ? point.clone() : new Vector3(...point)).project(camera);
    const width = container.clientWidth;
    const height = container.clientHeight;
    return {
      x: (v.x * 0.5 + 0.5) * width,
      y: (-v.y * 0.5 + 0.5) * height,
      visible: v.z >= -1 && v.z <= 1
    };
  }

  return {
    load, loadModel, appendModelData, unloadModel, setModelVisibility, setModelOpacity, setBoxSelection,
    attach(target, callbacks = {}) {
      controls.disconnect();
      observer.unobserve(container);
      container = target;
      container.prepend(renderer.domElement);
      container.append(selectionRectangle,streamStatus);
      controls.connect(renderer.domElement);
      onPick = callbacks.onPick || (() => {});
      ({ onHover, onContextMenu, onCameraChange, onBoxSelect, onEmptyPick } = callbacks);
      observer.observe(container);
      size();
    },
    getNwdSessions: () => [...nwdSessions.values()],
    setMaximumNwdGeometry,
    setNwdGeometryBudget,
    getNwdGeometryBudget: () => nwdGeometryBudget,
    setNwdLod,
    setNwdBranchCacheOptions,
    getNwdLod: () => nwdDetailLevel,
    getMaximumNwdGeometry: () => maximumNwdGeometry,
    hasNwdSession: (modelKey) => nwdSessions.has(modelKey),
    loadedNwdGuids,
    getNwdLocation: (guid) => {
      const entry = elements.get(guid)?.find(({ modelKey, meta }) => nwdSessions.has(modelKey) && meta?.nwdOccurrence != null);
      return entry ? { session: nwdSessions.get(entry.modelKey), nodeId: entry.meta.nwdOccurrence } : null;
    },
    checkedNwdGuids(matches) {
      const guids = [];
      for (const [guid, entries] of elements) {
        if (entries.some(({ modelKey, meta }) => meta?.nwdOccurrence != null && matches(modelKey, meta.nwdOccurrence))) {
          guids.push(guid);
        }
      }
      return guids;
    },
    loadNwdGeometry: (session, target) => queueNwdChange(session, async (assertCurrent) => {
      try {
        return await mountNwdGeometry(session, target, assertCurrent);
      } catch (error) {
        if (error.code !== 'NWD_MEMORY' || target.subtree == null || target.preview) throw error;
        assertCurrent();
        const remaining = Math.min(target.budget ?? Infinity, session.branchCap - session.loadedTriangles);
        if (remaining <= 0) throw error;
        const budget = error.reduced ? remaining : Math.floor(remaining / 2);
        const stats = await mountNwdGeometry(session, { ...target, budget }, assertCurrent);
        return { ...stats, memoryLimited: true };
      }
    }),
    unloadNwdGeometry: (session, target) => queueNwdChange(session, (assertCurrent) => dropNwdGeometry(session, target, assertCurrent)),
    showNwdBranches,
    nwdTree: (session, parentId, offset, limit, filterId) => session.worker.call('nwTree', { parentId, offset, limit, filterId }),
    async nwdSearch(session, query, extraIds, geometryOnly, attribute) {
      try { return await session.worker.call('nwSearch', { query, extraIds, geometryOnly, attribute }); }
      catch (error) {
        if (reportNwdMemoryError(error)) throw new Error(translateUi('nwd.memoryFallback'));
        throw error;
      }
    },
    async nwdSearchGeometry(session, filterId, extraIds, elements) {
      try {
        return await session.worker.call('nwSearchGeometry', { filterId, extraIds, elements, maxTriangles: session.branchCap - session.loadedTriangles });
      } catch (error) {
        if (reportNwdMemoryError(error)) throw new Error(translateUi('nwd.memoryFallback'));
        throw error;
      }
    },
    loadNwdSearchGeometry(session, { batches, triangles }, current, preview = 0) {
      return queueNwdChange(session, async (assertCurrent) => {
        if (session.loadedTriangles + triangles > session.branchCap) {
          throw new Error(t('viewer.nwdSearchOverLimit'));
        }
        session.cap = Math.max(session.cap, session.loadedTriangles + triangles);
        for (const ids of batches) {
          if (!current()) return;
          await mountNwdGeometry(session, { ids, preview }, assertCurrent);
        }
      });
    },
    matchNwdNames: (session, names) => session.worker.call('nwMatchNames', { names }),
    registryNwdNodes: (session, rows) => session.worker.call('nwRegistryNodes', { rows }),
    matchImportedNwdTags: (session, codes, branch, stage) => session.worker.call('nwMatchImportedTags', { codes, branch, stage }),
    reportNeighborhood,
    fillReportCube(session, box, all, current, repaint) {
      return queueNwdChange(session, async assertCurrent => {
        const plan = await reportNeighborhood(session, box, [], all);
        if (!current()) return;
        if (all && session.loadedTriangles + plan.triangles > session.branchCap)
          throw new Error(t('viewer.layerLimit'));
        if (all) session.cap = Math.max(session.cap, session.loadedTriangles + plan.triangles);
        for (const ids of all ? plan.batches : [plan.fresh]) {
          if (!current()) return;
          if (!ids.length) continue;
          await mountNwdGeometry(session, { ids }, assertCurrent);
          if (current()) repaint();
        }
        return plan.total;
      });
    },
    modelIntersectsCube(key, box) {
      const side = box.max.x - box.min.x;
      return loadedModels.get(key)?.entries.some(({ bounds }) => {
        const { min, max } = bounds;
        return box.intersectsBox(bounds) && fitsReportCube(max.x-min.x, max.y-min.y, max.z-min.z, side);
      });
    },
    selectionCube(ids, side) {
      const bounds = new Box3();
      for (const id of ids) for (const entry of elements.get(id) ?? []) {
        if (loadedModels.get(entry.modelKey)?.visible) bounds.union(entry.bounds);
      }
      if (bounds.isEmpty()) return null;
      return new Box3().setFromCenterAndSize(bounds.getCenter(new Vector3()), new Vector3(side, side, side));
    },
    findNwdBranches: (session, query) => session.worker.call('nwFindBranches', { query }),
    nwdStates: (session, ids, includeTree = false) => session.worker.call('nwStates', { ids, includeTree }),
    nwdProperties: (session, nodeId) => session.worker.call('nwProperties', { nodeId }),
    exportNwdNodes: (session, ids) => session.worker.call('nwExportNodes', { ids }),
    nwdSelection: (session, id, includePath = false, filterId) => session.worker.call('nwSelection', { id, includePath, filterId }),
    getModelOpacity: (key) => loadedModels.get(key)?.opacity,
    getModelTreeRevision: (key) => loadedModels.get(key)?.entries,
    getLoadedModels: () => [...loadedModels.entries()].map(([key, v]) => ({
      key, visible: v.visible, opacity: v.opacity, elements: v.guids.size, triangles: v.stats?.triangles || 0
    })),
    clear: clearModel, present, fit, setViewPreset, setProjection,
    getProjection: () => projection,
    hasGeometry: (id) => elements.has(id),
    getElementCenter(guid, topBias = 0) {
      const list = elements.get(guid);
      if (!list?.length) return null;
      const entry = list[0];
      const center = entry.bounds.getCenter(new Vector3());
      if (topBias) center.y = entry.bounds.max.y + (entry.bounds.max.y - entry.bounds.min.y) * topBias;
      return center;
    },
    projectPoint,
    getMeasurements: () => measurements.map((m) => ({ ...m, screen: projectPoint(m.mid) })),
    getCameraAngles() {
      const offset = camera.position.clone().sub(controls.target);
      const r = Math.max(0.0001, offset.length());
      return {
        azimuth: Math.atan2(offset.x, offset.z) * 180 / Math.PI,
        polar: Math.acos(Math.max(-1, Math.min(1, offset.y / r))) * 180 / Math.PI
      };
    },
    section(value) {
      if (typeof value === 'number') {
        sections = { ...sections, y: Math.max(0, Math.min(100, value)) };
      } else if (value && typeof value === 'object') {
        const next = { ...sections };
        for (const k of ['x', 'y', 'z', 'minX', 'minY', 'minZ']) {
          if (value[k] !== undefined) next[k] = Math.max(0, Math.min(100, Number(value[k])));
        }
        sections = next;
      }
      applySections();
      draw();
    },
    sectionAround,
    getSections: () => ({ ...sections }),
    resetSections() {
      sections = { minX: 0, x: 100, minY: 0, y: 100, minZ: 0, z: 100 };
      applySections();
      draw();
    },
    setMeasureMode(enabled, callback) {
      measureMode = Boolean(enabled);
      if (callback !== undefined) measureCallback = callback;
      if (!measureMode && measurePending) {
        measureGroup.remove(measurePending.dot);
        measurePending = null;
        draw();
      }
      renderer.domElement.style.cursor = measureMode ? 'crosshair' : 'grab';
    },
    clearMeasurements,
    async snapshot() {
      await completeFrame();
      const source = renderer.domElement;
      const scale = Math.min(1, 1000 / source.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.82);
    },
    // beforeprint is synchronous and WebGL may discard the previous frame.
    printFrame() {
      if (disposed || renderer.getContext().isContextLost()) return null;
      renderScene(true);
      if (incoming) return null;
      const source = renderer.domElement;
      const frame = document.createElement('canvas');
      frame.width = source.width;
      frame.height = source.height;
      frame.getContext('2d').drawImage(source, 0, 0);
      return frame;
    },
    async snapshotPng() {
      await completeFrame();
      return renderer.domElement.toDataURL('image/png');
    },
    dispose() {
      disposed = true;
      wanted = [];
      streamStatus.remove();
      cancelAnimationFrame(drawFrame);
      clearTimeout(restoreResolution);
      if (animFrame) cancelAnimationFrame(animFrame);
      if (hoverFrame) clearTimeout(hoverFrame);
      observer.disconnect();
      controls.dispose();
      regionOutline.dispose();
      reportHighlight.dispose();
      clearModel();
      measureDotGeo.dispose();
      measureDotMat.dispose();
      measureLineMat.dispose();
      for (const material of primitiveMaterials.values()) {
        material.map?.dispose();
        material.dispose();
      }
      primitiveMaterials.clear();
      for (const material of [...materials.values(), ...paintMaterials.values(), ...translucentMaterials.values(), selectedMaterial, dimmedMaterial, xrayOccluderMaterial]) {
        material.dispose();
      }
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('tectum:theme', updateBackdrop);
      backdrop.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
    getElementMeta: (guid) => elements.get(guid)?.find(({ meta }) => meta)?.meta || null,
    getAllElementsMeta: (modelKey) => {
      const out = new Map();
      for (const [key, { entries: layerEntries }] of loadedModels) {
        if (modelKey !== undefined && key !== modelKey) continue;
        for (const { guid, meta } of layerEntries) {
          if (meta) out.set(guid, { guid, ...meta });
        }
      }
      return [...out.values()];
    },
    getLoadedGuids: () => [...elements.keys()],
    captureCamera() {
      return { position: camera.position.toArray(), target: controls.target.toArray(), near: perspectiveCamera.near };
    },
    restoreCamera({ position, target, near }) {
      if (animFrame) { cancelAnimationFrame(animFrame); animFrame = null; }
      camera.position.fromArray(position);
      controls.target.fromArray(target);
      perspectiveCamera.near = near;
      perspectiveCamera.updateProjectionMatrix();
      syncOrthoFrustum();
      controls.update();
      camera.updateMatrixWorld();
      draw();
    }
  };
}
