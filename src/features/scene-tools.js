import { onLanguageChange, t } from '../i18n.js';
import { apiFetch } from '../transport.js';

export function createSceneToolsController(ctx) {
  const { get } = ctx;

  function syncSectionInputs(sec) {
    const map = [
      ['sec-x', 'sec-x-val', sec.x ?? 100],
      ['sec-y', 'sec-y-val', sec.y ?? 100],
      ['sec-z', 'sec-z-val', sec.z ?? 100],
      ['sec-x-min', 'sec-x-min-val', sec.minX ?? 0],
      ['sec-y-min', 'sec-y-min-val', sec.minY ?? 0],
      ['sec-z-min', 'sec-z-min-val', sec.minZ ?? 0]
    ];
    for (const [inputId, outId, val] of map) {
      const input = get(inputId);
      const out = get(outId);
      if (input) input.value = String(val);
      if (out) out.textContent = val + '%';
    }
  }

  function resetSections() {
    if (!ctx.viewer) return;
    ctx.viewer.resetSections();
    syncSectionInputs({ x: 100, y: 100, z: 100, minX: 0, minY: 0, minZ: 0 });
    updateSceneToolsBadge();
    ctx.saveSessionContext();
  }

  function captureView() {
    const measurements = ctx.viewer.measurementState();
    const sec = ctx.viewer.getSections();
    const hasSec = sec.x < 100 || sec.y < 100 || sec.z < 100 || sec.minX > 0 || sec.minY > 0 || sec.minZ > 0;
    const nwdNodes = ctx.checkedNwd.size ? [...ctx.checkedNwd.values()] :
      ctx.activeNwd ? [ctx.nwdNodeRef(ctx.activeNwd.view, ctx.activeNwd.node)] : [];
    return {
      codes: ctx.selectedTags().map((tag) => tag.code),
      ...(nwdNodes.length ? { nwdNodes } : {}),
      camera: ctx.viewer.captureCamera(),
      ...(measurements ? {measurements} : {}),
      isolate: ctx.isolated,
      showShell: ctx.showShell,
      style: ctx.modelColors.capture(),
      projection: ctx.viewer.getProjection(),
      dimOpacity: ctx.dimOpacity,
      activeModels: [...ctx.federatedUrls],
      ...(hasSec ? { section: sec } : {}),
      ...(ctx.hiddenCodes.size ? { hiddenCodes: [...ctx.hiddenCodes] } : {})
    };
  }

  function restoreView(state) {
    if (state.measurements && state.measurements.revision !== ctx.viewer.issueScene()?.revision) {
      ctx.toaster.show({ key:'issue.revision' });
      return;
    }
    ctx.search.value = '';
    ctx.clearExactResults();
    ctx.resetSelection({ overview: false });
    ctx.checkedSelection = state.codes.length ? new Set(state.codes.filter((code) => ctx.tagsByCode.has(code))) : undefined;
    ctx.setCheckedNwd(state.nwdNodes);
    ctx.isolated = state.isolate;
    ctx.showShell = state.showShell;
    ctx.hiddenCodes = new Set((state.hiddenCodes ?? []).filter((c) => ctx.tagsByCode.has(c)));
    if (state.projection) {
      ctx.viewer.setProjection(state.projection);
      get('ortho-toggle')?.setAttribute('aria-pressed', String(state.projection === 'ortho'));
    }
    if (Number.isFinite(state.dimOpacity)) {
      ctx.dimOpacity = state.dimOpacity;
      const dimInput = get('dim-opacity');
      const dimOut = get('dim-val');
      if (dimInput) dimInput.value = String(Math.round(ctx.dimOpacity * 100));
      if (dimOut) dimOut.textContent = Math.round(ctx.dimOpacity * 100) + '%';
    }
    const sec = {
      x: state.section?.x ?? 100, y: state.section?.y ?? 100, z: state.section?.z ?? 100,
      minX: state.section?.minX ?? 0, minY: state.section?.minY ?? 0, minZ: state.section?.minZ ?? 0
    };
    ctx.viewer.section(sec);
    syncSectionInputs(sec);
    ctx.modelColors.restore(state.style);
    updateSceneToolsBadge();
    ctx.renderTree();
    ctx.renderSelection();
    ctx.showModel();
    const revision = ctx.selectionRevision;
    void ctx.refreshCheckedNwd().then(() => {
      if (revision === ctx.selectionRevision) {
        ctx.isolated = state.isolate;
        ctx.showModel();
        ctx.viewer.restoreCamera(state.camera);
        setMeasure(Boolean(state.measurements?.points?.length % 2));
        if (!ctx.viewer.restoreMeasurements(state.measurements)) ctx.toaster.show({key:'issue.revision'});
        ctx.hud?.updateCamera(ctx.viewer);
      }
    });
  }

  // 3D Scene tools tabs & active indicator badge
  const sceneToolsBadge = get('scene-tools-badge');
  const sceneToolsMenu = get('scene-tools-menu');
  const sceneToolsSummary = sceneToolsMenu.querySelector('summary');

  function closeSceneTools() {
    if (!sceneToolsMenu.open) return;
    sceneToolsMenu.open = false;
    sceneToolsSummary.focus({ preventScroll: true });
  }

  for (const btn of [ctx.resetButton, get('save-view-open')]) {
    btn.addEventListener('click', closeSceneTools);
  }
  get('scene-quick-bar').addEventListener('click', event => {
    if (event.target.closest('button') && sceneToolsMenu.contains(event.target)) closeSceneTools();
  });

  function updateSceneToolsBadge() {
    ctx.syncSectionSummary();
    if (!sceneToolsBadge) return;
    let count = 0;
    if (ctx.viewer) {
      const sec = ctx.viewer.getSections();
      if (sec.x < 100 || sec.y < 100 || sec.z < 100 || sec.minX > 0 || sec.minY > 0 || sec.minZ > 0) count++;
      if (ctx.viewer.getProjection() === 'ortho') count++;
    }
    if (ctx.measureActive) count++;
    for (const btn of [get('box-selection'), get('xray-toggle')]) {
      if (btn.getAttribute('aria-pressed') === 'true') count++;
    }
    if (ctx.hiddenCodes.size || ctx.hiddenGeometry.size || ctx.clearedLayers.size || ctx.hiddenNwdCount()) count++;
    sceneToolsBadge.hidden = count === 0;
    sceneToolsBadge.textContent = count ? String(count) : '';
    sceneToolsSummary.title = count ? t('sceneTools.activeTools', { count }) : '';
  }

  const sceneToolsTabs = [...document.querySelectorAll('.scene-tools-tab')];
  function activateSceneToolsTab(tabBtn, { focus = false } = {}) {
    const target = tabBtn.dataset.toolsTab;
    for (const btn of sceneToolsTabs) {
      const active = btn === tabBtn;
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    const scenePanel = get('tab-scene-panel');
    const secPanel = get('tab-sections-panel');
    if (scenePanel) scenePanel.hidden = target !== 'scene';
    if (secPanel) secPanel.hidden = target !== 'sections';
    if (focus) tabBtn.focus();
  }

  for (const tabBtn of sceneToolsTabs) {
    tabBtn.addEventListener('click', () => activateSceneToolsTab(tabBtn));
    tabBtn.addEventListener('keydown', (event) => {
      const idx = sceneToolsTabs.indexOf(tabBtn);
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const next = sceneToolsTabs[(idx + (event.key === 'ArrowRight' ? 1 : -1) + sceneToolsTabs.length) % sceneToolsTabs.length];
        activateSceneToolsTab(next, { focus: true });
      } else if (event.key === 'Home') {
        event.preventDefault();
        activateSceneToolsTab(sceneToolsTabs[0], { focus: true });
      } else if (event.key === 'End') {
        event.preventDefault();
        activateSceneToolsTab(sceneToolsTabs[sceneToolsTabs.length - 1], { focus: true });
      }
    });
  }

  // 3D Scene tools wiring (2-sided Section Box with min <= max guard)
  for (const [id, key, outId, pairId, pairKey, pairOutId, isMin] of [
    ['sec-x', 'x', 'sec-x-val', 'sec-x-min', 'minX', 'sec-x-min-val', false],
    ['sec-x-min', 'minX', 'sec-x-min-val', 'sec-x', 'x', 'sec-x-val', true],
    ['sec-y', 'y', 'sec-y-val', 'sec-y-min', 'minY', 'sec-y-min-val', false],
    ['sec-y-min', 'minY', 'sec-y-min-val', 'sec-y', 'y', 'sec-y-val', true],
    ['sec-z', 'z', 'sec-z-val', 'sec-z-min', 'minZ', 'sec-z-min-val', false],
    ['sec-z-min', 'minZ', 'sec-z-min-val', 'sec-z', 'z', 'sec-z-val', true]
  ]) {
    const input = get(id);
    input?.addEventListener('input', () => {
      const val = Number(input.value);
      const out = get(outId);
      if (out) out.textContent = val + '%';
      const patch = { [key]: val };
      const pairInput = get(pairId);
      if (pairInput) {
        const pairVal = Number(pairInput.value);
        if (isMin && val > pairVal) {
          pairInput.value = String(val);
          const pairOut = get(pairOutId);
          if (pairOut) pairOut.textContent = val + '%';
          patch[pairKey] = val;
        } else if (!isMin && val < pairVal) {
          pairInput.value = String(val);
          const pairOut = get(pairOutId);
          if (pairOut) pairOut.textContent = val + '%';
          patch[pairKey] = val;
        }
      }
      ctx.viewer?.section(patch);
      updateSceneToolsBadge();
      ctx.saveSessionContext();
    });
  }

  get('sec-around')?.addEventListener('click', () => {
    if (!ctx.viewer) return;
    const ids = ctx.selectedGeometryIds();
    if (!ids.length) {
      ctx.toaster.show({ key: 'sceneTools.selectObjectFirst' });
      return;
    }
    const sec = ctx.viewer.sectionAround(ids);
    syncSectionInputs(sec);
    ctx.viewer.fit(ids, { animate: true });
    updateSceneToolsBadge();
    ctx.saveSessionContext();
    ctx.toaster.show({ key: 'sceneTools.sectionFitted' }, { onUndo: resetSections });
  });

  get('screenshot-btn')?.addEventListener('click', async () => {
    if (!ctx.viewer) return;
    let dataUrl;
    try { dataUrl = await ctx.viewer.snapshotPng(); }
    catch { ctx.toaster.show({ key: 'sceneTools.snapshotNotSaved' }); return; }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `EDWall-3D-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    a.click();
    try {
      const blob = await (await apiFetch(dataUrl)).blob();
      if (navigator.clipboard?.write && window.ClipboardItem) {
        await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
        ctx.toaster.show({ key: 'sceneTools.snapshotSavedCopied' });
        return;
      }
    } catch {}
    ctx.toaster.show({ key: 'sceneTools.snapshotSaved' });
  });

  get('sec-reset')?.addEventListener('click', resetSections);
  let opacityFrame;
  get('dim-opacity')?.addEventListener('input', (event) => {
    const val = Number(event.target.value);
    const out = get('dim-val');
    if (out) out.textContent = val + '%';
    ctx.dimOpacity = val / 100;
    if (ctx.report) ctx.report.setContext({ opacity: val });
    // Keep the final input immediately, but rebuild the scene only once per frame.
    opacityFrame ??= requestAnimationFrame(() => {
      opacityFrame = undefined;
      ctx.showModel();
    });
  });

  function setFrameSelection(enabled) {
    ctx.viewer?.setBoxSelection(enabled);
    get('box-selection').setAttribute('aria-pressed', String(enabled));
    updateSceneToolsBadge();
  }

  function deselectScene() {
    ctx.resetSelection({ overview: false });
    void ctx.releaseScenePreviews();
  }

  function selectSceneRectangle(ids, append) {
    setFrameSelection(false);
    if (!ids.length || ctx.clearingScene) return;
    const selected = append ? [...new Set([...ctx.selectedGeometryIds(), ...ids])] : ids;
    const codes = new Set();
    for (const guid of selected) {
      const location = ctx.nwdLocationFor(guid);
      const view = location && ctx.nwdTreeViews.get(location.session);
      const tag = view?.registryTagByGuid?.get(guid) ?? view?.tagByNode.get(location.nodeId) ?? ctx.tagByGuid.get(guid);
      if (tag?.code) codes.add(tag.code);
    }
    ctx.clearQueryContext();
    ctx.commitProjectSelection([...codes], selected, false, { focus: false, source: 'frame' });
  }

  get('box-selection')?.addEventListener('click', () => {
    if (!ctx.viewer) return;
    const enabled = get('box-selection').getAttribute('aria-pressed') !== 'true';
    if (enabled && ctx.measureActive) setMeasure(false);
    setFrameSelection(enabled);
    if (enabled) {
      sceneToolsMenu.open = false;
      get('viewer').querySelector('canvas')?.focus({ preventScroll: true });
    }
  });
  get('clear-scene-selection')?.addEventListener('click', deselectScene);
  function setSelectionEnabled(enabled) {
    for (const id of ['isolate', 'scene-quick-isolate', 'scene-fit-selection', 'scene-quick-hide', 'hide-selected']) {
      get(id).disabled = !enabled;
    }
    get('hide-selected').hidden = !enabled;
  }
  function fitSelection({ allowOverview = false } = {}) {
    if (!ctx.viewer) return;
    const ids = ctx.selectedGeometryIds();
    if (ids.length || allowOverview) ctx.viewer.fit(ids, { animate: true });
  }
  function hideSelection() {
    if (!ctx.viewer || get('hide-selected').disabled) return;
    const added = ctx.selectedGeometryIds().filter((guid) => ctx.viewer.hasGeometry(guid) && !ctx.hiddenGeometry.has(guid));
    if (!added.length) return;
    for (const guid of added) ctx.hiddenGeometry.add(guid);
    ctx.syncTree();
    ctx.showModel();
    updateSceneToolsBadge();
    ctx.saveSessionContext();
    ctx.toaster.show({ key: 'sceneTools.selectedHidden' }, {
      onUndo: () => {
        for (const guid of added) ctx.hiddenGeometry.delete(guid);
        ctx.syncTree();
        ctx.showModel();
        updateSceneToolsBadge();
        ctx.saveSessionContext();
      }
    });
  }
  function restoreVisibility() {
    ctx.toaster.dismiss('sceneTools.selectedHidden');
    ctx.hiddenCodes.clear();
    ctx.hiddenGeometry.clear();
    ctx.clearedLayers.clear();
    for (const view of ctx.nwdTreeViews.values()) view.hidden.clear();
    ctx.syncTree();
    ctx.showModel();
    updateSceneToolsBadge();
    ctx.saveSessionContext();
  }
  get('scene-fit-selection')?.addEventListener('click', () => fitSelection());
  for (const id of ['hide-selected', 'scene-quick-hide']) get(id)?.addEventListener('click', hideSelection);
  for (const id of ['show-hidden', 'scene-quick-restore']) get(id)?.addEventListener('click', restoreVisibility);
  get('clear-scene')?.addEventListener('click', async () => {
    if (!ctx.viewer || ctx.clearingScene) return;
    ctx.clearingScene = true;
    setFrameSelection(false);
    setMeasure(false);
    ctx.linkingTagCode = null;
    ctx.resetCatalogNavigation();
    ctx.bumpSearchRevisions();
    ctx.clearDatasetPaintState();
    ctx.excelTables.clearReturn();
    ctx.resetSelection({ overview: false });
    try {
      await Promise.allSettled([...ctx.pendingLayerLoads.values()].map(({ promise }) => promise));
      const sessions = ctx.viewer.getNwdSessions();
      const nwdUrls = new Set(sessions.map(({ modelKey }) => modelKey));
      ctx.clearedLayers = new Set(ctx.viewer.getLoadedModels().filter((layer) => layer.visible && !nwdUrls.has(layer.key)).map((layer) => layer.key));
      ctx.hiddenCodes.clear();
      ctx.hiddenGeometry.clear();
      for (const view of ctx.nwdTreeViews.values()) view.hidden.clear();
      await Promise.all(sessions.map(async (session) => {
        await ctx.viewer.unloadNwdGeometry(session, { keep: [] });
        const view = ctx.nwdTreeViews.get(session);
        if (view) await ctx.refreshNwdGeometryRows(view);
      }));
    } catch (error) {
      if (error.name !== 'AbortError') ctx.toaster.show({ key: 'sceneTools.clearGeometryFailed', vars: { message: error.message } });
    } finally {
      ctx.clearingScene = false;
      ctx.syncTree();
      ctx.showModel();
      updateSceneToolsBadge();
    }
  });
  get('ortho-toggle')?.addEventListener('click', () => {
    if (!ctx.viewer) return;
    const next = ctx.viewer.getProjection() === 'ortho' ? 'perspective' : 'ortho';
    ctx.viewer.setProjection(next);
    get('ortho-toggle').setAttribute('aria-pressed', String(next === 'ortho'));
    updateSceneToolsBadge();
  });

  function setMeasure(enabled) {
    ctx.measureActive = Boolean(enabled);
    if (ctx.measureActive) {
      closeSceneTools();
      setFrameSelection(false);
    }
    const btn = get('measure-toggle');
    const quickMeasure = get('scene-quick-measure');
    const banner = get('measure-banner');
    const clearBtn = get('measure-clear');
    if (btn) btn.setAttribute('aria-pressed', String(ctx.measureActive));
    if (quickMeasure) quickMeasure.setAttribute('aria-pressed', String(ctx.measureActive));
    updateSceneToolsBadge();
    ctx.viewer?.setMeasureMode(ctx.measureActive, (info) => {
      if (!banner) return;
      if (!info) {
        if (clearBtn) clearBtn.hidden = true;
        banner.hidden = !ctx.measureActive;
        banner.textContent = ctx.measureActive ? t('sceneTools.measureHint') : '';
        return;
      }
      if (info.pending) {
        banner.hidden = false;
        banner.textContent = t('sceneTools.measurePointA');
        if (clearBtn) clearBtn.hidden = false;
      } else {
        banner.hidden = false;
        banner.textContent = t('sceneTools.measureDistance', { distance: info.distance.toFixed(3), dx: info.dx.toFixed(3), dy: info.dy.toFixed(3), dz: info.dz.toFixed(3) });
        if (clearBtn) clearBtn.hidden = false;
      }
      ctx.hud?.updateCamera(ctx.viewer);
    });
    if (banner) {
      banner.hidden = !ctx.measureActive;
      if (ctx.measureActive) banner.textContent = t('sceneTools.measureHint');
    }
  }
  for (const id of ['measure-toggle', 'scene-quick-measure']) get(id)?.addEventListener('click', () => setMeasure(!ctx.measureActive));
  get('measure-clear')?.addEventListener('click', () => {
    ctx.viewer?.clearMeasurements();
    ctx.hud?.updateCamera(ctx.viewer);
  });

  get('nwd-full-extent').addEventListener('click', () => {
    sceneToolsMenu.open = false;
    ctx.resetSelection({ fullExtent: true });
  });

  let xrayActive = false;
  let prevDimValue = '45';
  get('xray-toggle')?.addEventListener('click', () => {
    const dimSlider = get('dim-opacity');
    xrayActive = !xrayActive;
    get('xray-toggle')?.setAttribute('aria-pressed', String(xrayActive));
    updateSceneToolsBadge();
    if (dimSlider) {
      if (xrayActive) {
        prevDimValue = dimSlider.value;
        dimSlider.value = '10';
      } else {
        dimSlider.value = prevDimValue || '45';
      }
      dimSlider.dispatchEvent(new Event('input'));
    }
  });

  onLanguageChange(() => { if (sceneToolsMenu?.isConnected) updateSceneToolsBadge(); });

  return {
    sceneToolsMenu,
    setSelectionEnabled, fitSelection, hideSelection, restoreVisibility,
    syncSectionInputs,
    resetSections,
    captureView,
    restoreView,
    closeSceneTools,
    updateSceneToolsBadge,
    activateSceneToolsTab,
    setFrameSelection,
    deselectScene,
    selectSceneRectangle,
    setMeasure
  };
}
