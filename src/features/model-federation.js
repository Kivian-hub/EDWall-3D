import { formatBytes } from '../portal-ui.js';
import { apiFetch, isPortableMode } from '../transport.js';
import { button, downloadBlob, element, fileStem, modelFormatLabel } from './dom-helpers.js';
import { setI18nText, t } from '../i18n.js';
import { formatNwdGeometryBudget, readNwdGeometryBudget } from '../nwd-geometry-budget.js';

export function createModelFederationController(ctx) {
  const { get } = ctx;

  function layerControl(loading, stop) {
    const cancel = get('scene-stop-layer');
    if (!cancel) return;
    setI18nText(cancel, 'modelFederation.stopOpening');
    cancel.hidden = false;
    cancel.disabled = false;
    const interrupt = () => {
      loading.cancelled = true;
      cancel.disabled = true;
      stop();
    };
    cancel.addEventListener('click', interrupt);
    return () => {
      cancel.removeEventListener('click', interrupt);
      cancel.hidden = true;
    };
  }

  const sceneTools = [
    'measure-toggle', 'ortho-toggle', 'xray-toggle', 'sec-x', 'sec-y', 'sec-z', 'sec-x-min', 'sec-y-min', 'sec-z-min',
    'sec-around', 'screenshot-btn', 'dim-opacity', 'scene-quick-measure'
  ];

  function stoppedScene() {
    ctx.activeModelUrl = '';
    ctx.openingModel = false;
    ctx.federatedUrls = new Set();
    ctx.syncNwdTree();
    // Refresh selection and frame counts after the prior scene was cleared.
    ctx.showModel();
    ctx.modelReady = false;
    get('overview').hidden = true;
    renderFederationList();
    ctx.renderTree();
    ctx.connection.textContent = t('main.noModel');
    ctx.connection.dataset.state = 'ready';
    ctx.resetButton.disabled = true;
    for (const id of sceneTools) {
      const node = get(id);
      if (node) node.disabled = true;
    }
    get('ifc-upload-btn').disabled = false;
    ctx.setSceneProgress(t('modelFederation.stoppedOpening'), 0);
    const retry = get('scene-retry-btn');
    retry.hidden = false;
    retry.focus({preventScroll:true});
  }

  function showModelLimitFallback(error) {
    document.getElementById('model-limit-fallback')?.remove();
    const dialog = document.createElement('dialog');
    dialog.id = 'model-limit-fallback';
    dialog.className = 'set-dialog model-limit-dialog';
    dialog.setAttribute('aria-labelledby', 'model-limit-title');
    const title = document.createElement('h2');
    title.id = 'model-limit-title';
    title.className = 'settings-section-title';
    title.textContent = t('model.limitTitle');
    const message = document.createElement('p');
    message.className = 'network-notice is-error';
    message.textContent = error?.message || t('model.limitIntro');
    const steps = document.createElement('p');
    steps.id = 'model-limit-desktop-steps';
    steps.className = 'settings-hint';
    steps.hidden = true;
    steps.textContent = t('model.limitDesktopSteps');
    const actions = document.createElement('div');
    actions.className = 'set-dialog-actions';
    const exportButton = document.createElement('button');
    exportButton.type = 'button'; exportButton.id = 'model-limit-export'; exportButton.className = 'detail-action';
    exportButton.textContent = t('model.limitExport');
    exportButton.addEventListener('click', async () => {
      exportButton.disabled = true;
      try {
        if (isPortableMode() && typeof window.__TECTUM_RUNTIME__?.downloadBackupZip === 'function') {
          await window.__TECTUM_RUNTIME__.downloadBackupZip();
        } else {
          const response = await apiFetch('/api/backup.zip');
          if (!response.ok) throw new Error(t(response.status === 413 ? 'network.backupSize' : 'transport.dataUnavailable'));
          downloadBlob(await response.blob(), 'EDWall-3D.edwall.zip');
        }
      } catch (exportError) {
        ctx.toaster?.show(t('model.limitExportFailed', { message: exportError.message || String(exportError) }));
      } finally { exportButton.disabled = false; }
    });
    const desktop = document.createElement('button');
    desktop.type = 'button'; desktop.id = 'model-limit-desktop'; desktop.className = 'secondary-action';
    desktop.textContent = t('model.limitOpenDesktop');
    desktop.addEventListener('click', () => { steps.hidden = false; steps.focus?.(); });
    const close = document.createElement('button');
    close.type = 'button'; close.id = 'model-limit-close'; close.className = 'secondary-action'; close.textContent = t('common.close');
    close.addEventListener('click', () => dialog.close());
    actions.append(exportButton, desktop, close);
    dialog.append(title, message, steps, actions);
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  function activeModelTypes() {
    const selected = ctx.availableModels.filter((model) => ctx.federatedUrls.has(model.url));
    const formats = new Set(selected.map((model) => modelFormatLabel(model.format)));
    const attributes = ['IFC', 'RVM'].filter((format) => formats.has(format)).join(t('modelFederation.and'));
    return { selected, attributes, ifc: formats.has('IFC'), navis: ['NWD', 'NWC', 'NWF'].some((f) => formats.has(f)) };
  }

  function syncModelPanel() {
    const { selected, attributes, ifc, navis } = activeModelTypes();
    get('model-layer-count').textContent = ctx.availableModels.length
      ? t('modelFederation.enabledCount', { selected: selected.length, total: ctx.availableModels.length }) : t('modelFederation.noLayers');
    get('model-nwd-tools').hidden = !navis;
    get('links-nwd').hidden = !navis && get('nwd-review-open').hidden;
    get('links-revisions').hidden = !navis;
    get('nwd-find-candidates').hidden = !navis || Boolean(ctx.report);
    get('model-attribute-tools').hidden = !attributes;
    get('model-attribute-heading').textContent = t('modelFederation.elementsHeading', { attributes });
    get('audit-open').hidden = !ifc;
    get('link-wizard-open').textContent = get('links-ifc').textContent = t('modelFederation.linkWith', { attributes: attributes || t('modelFederation.model') });
    get('links-ifc').hidden = !attributes;
    const review = get('nwd-review-open');
    get('model-nwd-review').hidden = review.hidden;
    get('model-nwd-review').textContent = review.textContent;
  }

  function renderFederationList(storage) {
    syncModelPanel();
    const listEl = get('model-fed-list');
    const metaEl = get('model-storage-meta');
    if (metaEl && storage) {
      metaEl.textContent = t('modelFederation.storageSummary', { models: formatBytes(storage.ifcBytes), cache: formatBytes(storage.meshBytes) });
    }
    if (!listEl) return;
    listEl.replaceChildren();
    let anyProcessing = false;
    for (const m of ctx.availableModels) {
      if (m.meshStatus === 'processing' || m.meshStatus === 'pending') anyProcessing = true;
      const item = element('div', undefined, 'model-fed-item');
      const top = element('div', undefined, 'model-fed-top');
      const lbl = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = ctx.federatedUrls.has(m.url);
      if (ctx.report && m.url === ctx.report.model.url) cb.disabled = true;
      cb.addEventListener('change', async () => {
        cb.disabled = true;
        try {
          if (cb.checked) {
            if (await addFederatedModel(m)) {
              ctx.promptIfcImportForLayer(m.name, m.url);
            }
          } else {
            if (ctx.federatedUrls.size <= 1) {
              cb.checked = true;
              ctx.toaster.show(t('modelFederation.lastModelRequired'));
              return;
            }
            ctx.federatedUrls.delete(m.url);
            ctx.viewer?.unloadModel(m.url);
            syncModelPanel();
            ctx.syncNwdTree();
            ctx.renderTree();
            ctx.showModel();
          }
        } finally {
          cb.disabled = false;
        }
      });
      lbl.append(cb, element('span', m.name));
      if (m.builtin) {
        const marker = element('small', undefined, 'muted');
        setI18nText(marker, 'modelFederation.baseLayer');
        lbl.append(marker);
      }
      top.append(lbl);
      if (!m.builtin) {
        const del = button('×', 'mini-del-btn', async () => {
          const fmt = modelFormatLabel(m.format);
          const ok = await ctx.confirmDialog({
            title: t('modelFederation.deleteModelTitle', { format: fmt }),
            message: t('modelFederation.deleteModelMessage', { name: m.name }),
            confirmLabel: t('modelFederation.delete'),
            danger: true
          });
          if (!ok) return;
          try {
            await ctx.read('/api/models/' + m.id, { method: 'DELETE' });
            if (ctx.federatedUrls.has(m.url)) {
              ctx.federatedUrls.delete(m.url);
              ctx.viewer?.unloadModel(m.url);
              ctx.syncNwdTree();
              ctx.renderTree();
            }
            ctx.toaster.show(t('modelFederation.modelDeleted', { name: m.name }));
            await loadModelList();
            if (!ctx.federatedUrls.size && ctx.availableModels[0]) {
              await switchModel(ctx.availableModels[0].url);
            } else {
              ctx.showModel();
            }
          } catch (err) {
            ctx.toaster.show(err.message);
          }
        });
        del.title = t('modelFederation.deleteModel');
        top.append(del);
      }
      const meta = element('div', undefined, 'model-fed-meta');
      const fmtLabel = modelFormatLabel(m.format);
      const statusText = m.meshStatus === 'ready'
        ? t('modelFederation.cacheSize', { size: formatBytes(m.meshSizeBytes) })
        : m.meshStatus === 'client' ? t('modelFederation.inBrowser')
          : m.meshStatus === 'processing' ? t('modelFederation.optimizing') : m.meshStatus === 'error' ? t('modelFederation.cacheError') : t('modelFederation.waiting');
      meta.append(
        element('span', `${fmtLabel} ${formatBytes(m.sizeBytes)}`),
        element('span', statusText)
      );
      if (['nwd', 'nwc', 'nwf'].includes(m.format)) {
        meta.append(element('span', t('nwd.limit', { limit: formatNwdGeometryBudget(readNwdGeometryBudget()) })));
      }
      if (m.format === 'rvm') {
        const attBtn = button(m.hasAtt ? `ATT ${formatBytes(m.attSizeBytes)}` : '+ ATT', 'secondary-action', () => {
          pickAndAttachAtt(m);
        });
        attBtn.style.padding = '2px 7px';
        attBtn.style.fontSize = '11px';
        attBtn.title = m.hasAtt ? t('modelFederation.replaceAtt') : t('modelFederation.attachAtt');
        meta.append(attBtn);
      }
      const opRow = element('label', undefined, 'model-fed-opacity');
      const opOut = document.createElement('output');
      const opacity = Math.round(100 * (ctx.viewer?.getModelOpacity(m.url) ?? 1));
      opOut.textContent = opacity + '%';
      opRow.append(element('span', t('modelFederation.opacity')));
      const opRange = document.createElement('input');
      opRange.type = 'range';
      opRange.min = '15';
      opRange.max = '100';
      opRange.value = String(opacity);
      opRange.setAttribute('aria-label', t('modelFederation.layerOpacity', { name: m.name }));
      opRange.addEventListener('input', () => {
        opOut.textContent = opRange.value + '%';
        ctx.viewer?.setModelOpacity(m.url, Number(opRange.value) / 100);
        ctx.showModel();
      });
      opRow.append(opRange, opOut);
      item.append(top, meta, opRow);
      listEl.append(item);
    }
    clearTimeout(ctx.modelPollTimer);
    if (anyProcessing) {
      ctx.modelPollTimer = setTimeout(() => void loadModelList(), 2500);
    }
  }

  let limits;
  async function loadModelList() {
    const select = get('ifc-model-select');
    try {
      const { models, storage, uploadLimits } = await ctx.read('/api/models');
      limits = uploadLimits;
      ctx.availableModels = models;
      if (select) {
        select.replaceChildren(...models.map((m) => new Option(m.name, m.url)));
        select.value = ctx.activeModelUrl;
      }
      renderFederationList(storage);
    } catch {
      const metaEl = get('model-storage-meta');
      if (metaEl) metaEl.textContent = t('modelFederation.loadModelsFailed');
    }
  }

  function loadFederatedGeometry(m, progress = ctx.modelLoadProgress) {
    const classByGuid = new Map(ctx.tags.flatMap((tag) => tag.geometryIds.map((id) => [id, tag.ifcClass])));
    return ctx.viewer.loadModel(m.url, m, classByGuid, ctx.report
      ? { ...progress, spatialIndex: true, fetchModel: apiFetch } : progress);
  }

  function addFederatedModel(m, { link = true } = {}) {
    if (!ctx.viewer || !m) return;
    const loads = ctx.pendingLayerLoads;
    let loading = loads.get(m.url);
    if (loading) {
      loading.link ||= link;
      return loading.promise;
    }
    loading = { link };
    loads.set(m.url, loading);
    loading.promise = openFederatedLayer(m, loading, loads).finally(() => loads.delete(m.url));
    return loading.promise;
  }

  async function openFederatedLayer(m, loading, loads) {
    ctx.setSceneProgress(t('modelFederation.loadingLayer', { name: m.name }), 5);
    try {
      if (ctx.cachedNavigationLayers.delete(m.url) && ctx.viewer.getLoadedModels().some((layer) => layer.key === m.url)) {
        ctx.viewer.setModelVisibility(m.url, true);
      } else {
        await loadFederatedGeometry(m, {
          ...ctx.modelLoadProgress,
          onLayerStart: stop => layerControl(loading, stop)
        });
      }
      if (loads !== ctx.pendingLayerLoads) return false;
      ctx.federatedUrls.add(m.url);
      if (!ctx.activeModelUrl) ctx.activeModelUrl = m.url;
      if (!ctx.modelReady) {
        ctx.modelReady = true;
        ctx.connection.textContent = t('modelFederation.modelLoaded');
        ctx.connection.dataset.state = 'ready';
        ctx.resetButton.disabled = false;
        for (const id of [...sceneTools, 'ifc-model-select', 'ifc-upload-btn']) {
          const node = get(id);
          if (node) node.disabled = false;
        }
      }
      ctx.setSceneProgress('', 100);
      renderFederationList();
      ctx.syncNwdTree();
      ctx.renderTree();
      ctx.showModel({ overview: true });
      ctx.hud?.updateCamera(ctx.viewer);
      ctx.toaster.show(t('modelFederation.layerConnected', { name: m.name }));
      if (loading.link) await ctx.runAutoLink({ notify: true }).catch(() => {});
      return true;
    } catch (error) {
      if (loads !== ctx.pendingLayerLoads) return false;
      if (loading.cancelled) {
        ctx.setSceneProgress('', 0);
        renderFederationList();
        ctx.toaster.show(t('modelFederation.stoppedOpening'));
        if (!ctx.modelReady) ctx.showFileStart(true);
        return false;
      }
      if (error.name === 'AbortError') return false;
      ctx.modelSupport.failed(error.code,error.details);
      return false;
    }
  }

  async function switchModel(url) {
    if (!ctx.viewer || !url) return;
    if (ctx.report) {
      const layer = ctx.availableModels.find((m) => m.url === url);
      if (layer && !ctx.federatedUrls.has(url)) await addFederatedModel(layer);
      return;
    }
    ctx.activeModelUrl = url;
    const loads = ctx.pendingLayerLoads = new Map();
    const loading = {};
    const target = ctx.availableModels.find((m) => m.url === url);
    ctx.setSceneProgress(t('modelFederation.switchingModel'), 5);
    try {
      ctx.viewer.clear();
      ctx.syncNwdTree();
      ctx.federatedUrls = new Set([url]);
      const classByGuid = new Map(ctx.tags.flatMap((tag) => tag.geometryIds.map((id) => [id, tag.ifcClass])));
      await ctx.viewer.loadModel(url, { ...target, url }, classByGuid, {
        ...ctx.modelLoadProgress, onLayerStart: stop => layerControl(loading, stop)
      });
      if (loads !== ctx.pendingLayerLoads) return;
      ctx.setSceneProgress('', 100);
      renderFederationList();
      ctx.syncNwdTree();
      if (!ctx.compactMode) ctx.openCatalogSection('tree');
      else ctx.renderTree();
      ctx.showModel({ overview: true });
      await ctx.runAutoLink({ notify: true }).catch(() => {});
      ctx.promptIfcImportForLayer(target?.name || '', url);
    } catch (error) {
      if (loads !== ctx.pendingLayerLoads) return;
      if (loading.cancelled) return stoppedScene();
      if (error.name === 'AbortError') return;
      ctx.modelSupport.failed(error.code);
      if (error.code === 'NWD_MODEL_TOO_LARGE') showModelLimitFallback(error);
    }
  }

  get('ifc-model-select')?.addEventListener('change', (event) => {
    void switchModel(event.target.value);
  });
  const uploadPicker = get('ifc-upload-input');
  const allFormats = uploadPicker.accept;
  const uploadAll = get('ifc-upload-btn');
  const formatButtons = [...document.querySelectorAll('[data-model-upload]')];

  function chooseModelFiles(accept) {
    if (uploadAll.disabled) return;
    uploadPicker.accept = accept;
    uploadPicker.click();
  }
  function syncUploadButtons() {
    for (const btn of formatButtons) btn.disabled = uploadAll.disabled;
  }
  new MutationObserver(syncUploadButtons).observe(uploadAll, { attributes: true, attributeFilter: ['disabled'] });
  syncUploadButtons();
  uploadAll.addEventListener('click', () => chooseModelFiles(allFormats));
  for (const btn of formatButtons) {
    btn.addEventListener('click', () => chooseModelFiles(btn.dataset.modelUpload));
  }
  get('model-nwd-tree').addEventListener('click', () => ctx.openCatalogSection('tree'));
  get('model-nwd-review').addEventListener('click', () => get('nwd-review-open').click());

  async function uploadIfcWithProgress(file, onPct) {
    onPct?.(0);
    const res = await apiFetch('/api/models', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Model-Name': encodeURIComponent(file.name)
      },
      body: file
    });
    let payload = {};
    try { payload = await res.json(); } catch {}
    if (!res.ok) {
      const denied = res.status===401 || res.status===403;
      const format = payload.code==='MODEL_FORMAT_EXPECTED';
      throw Object.assign(new Error(t('modelFederation.ifcUploadFailed', { status: res.status })),
        {code:denied?'access':format?'format':payload.code,reference:denied?payload.reference:null});
    }
    onPct?.(100);
    return payload;
  }

  async function uploadModelAttWithProgress(modelId, file, onPct) {
    if (file.size > limits?.attBytes) throw Object.assign(new Error(t('support.attSize')), { code:'ATT_UPLOAD_LIMIT' });
    const endpoint = `/api/models/${modelId}/att`;
    onPct?.(0);
    const res = await apiFetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-File-Name': encodeURIComponent(file.name)
      },
      body: file
    });
    let payload = {};
    try { payload = await res.json(); } catch {}
    if (!res.ok) throw Object.assign(new Error(t('modelFederation.attUploadFailed', { status:res.status })),
      {code:payload.code || 'attributes'});
    onPct?.(100);
    return payload;
  }

  async function attachAttToModel(targetModel, attFile) {
    if (!targetModel || !attFile) return;
    ctx.setSceneProgress(t('modelFederation.linkingAttTo', { att: attFile.name, target: targetModel.name }), 10);
    try {
      const updated = await uploadModelAttWithProgress(targetModel.id, attFile, (pct) => {
        ctx.setSceneProgress(t('modelFederation.sending', { name: attFile.name, percent: pct }), pct);
      });
      await loadModelList();
      const fresh = ctx.availableModels.find((m) => m.id === updated.id) || updated;
      if (ctx.federatedUrls.has(fresh.url) || !ctx.federatedUrls.size) {
        if (await addFederatedModel(fresh)) {
          ctx.promptIfcImportForLayer(fresh.name, fresh.url, { force: true });
        }
      } else {
        ctx.setSceneProgress('', 100);
      }
      ctx.toaster.show(t('modelFederation.attLinked', { name: fresh.name }));
    } catch (error) {
      ctx.modelSupport.failed(['ATT_UPLOAD_LIMIT','MODEL_STORAGE','ATT_UNCONFIRMED'].includes(error.code) ? error.code : 'attributes');
    }
  }

  function pickAndAttachAtt(targetModel) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.att';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) void attachAttToModel(targetModel, file);
    });
    input.click();
  }

  uploadPicker?.addEventListener('change', async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    const uploadButton = get('ifc-upload-btn');
    uploadButton.disabled = true;

    const modelFiles = files.filter((f) => !/\.att$/i.test(f.name));
    const attFiles = files.filter((f) => /\.att$/i.test(f.name));
    const usedAtts = new Set();

    try {
      if (modelFiles.some(file => file.size > limits?.modelBytes)) {
        ctx.modelSupport.failed('MODEL_UPLOAD_LIMIT');
        return;
      }
      if (attFiles.some(file => file.size > limits?.attBytes)) {
        ctx.modelSupport.failed('ATT_UPLOAD_LIMIT');
        return;
      }
      for (const file of modelFiles) {
        if (isPortableMode() && /\.(nwd|nwc|nwf)$/i.test(file.name)) {
          ctx.setSceneProgress(t('model.nwdUploadPreflight', {
            name: file.name, size: formatBytes(file.size), limit: formatNwdGeometryBudget(readNwdGeometryBudget())
          }), null);
        } else if (isPortableMode()) ctx.setSceneProgress(t('modelFederation.connectingFile', { name: file.name, size: formatBytes(file.size) }), null);
        else ctx.setSceneProgress(t('modelFederation.uploadingFile', { name: file.name, size: formatBytes(file.size) }), null);
        let payload = await uploadIfcWithProgress(file, (pct) => {
          if (pct === 0 && (!isPortableMode() || /\.(nwd|nwc|nwf)$/i.test(file.name))) return;
          ctx.setSceneProgress(t('modelFederation.uploadingProgress', { name: file.name, size: formatBytes(file.size), percent: pct }), pct);
        });

        if (payload.format === 'rvm' && attFiles.length) {
          const stem = fileStem(file.name);
          const pairedAtt = attFiles.find((a) => !usedAtts.has(a) && fileStem(a.name) === stem)
            || (modelFiles.length === 1 && attFiles.length === 1 && !usedAtts.has(attFiles[0]) ? attFiles[0] : null);
          if (pairedAtt) {
            usedAtts.add(pairedAtt);
            ctx.setSceneProgress(t('modelFederation.linkingAttributes', { name: pairedAtt.name }), 5);
            payload = await uploadModelAttWithProgress(payload.id, pairedAtt, (pct) => {
              ctx.setSceneProgress(t('modelFederation.sending', { name: pairedAtt.name, percent: pct }), pct);
            });
          }
        }

        await loadModelList();
        const fresh = ctx.availableModels.find((m) => m.id === payload.id) || payload;
        if (await addFederatedModel(fresh)) {
          if (!ctx.report && !ctx.compactMode) ctx.openCatalogSection('tree');
          if (!ctx.activeModelUrl) ctx.activeModelUrl = fresh.url;
          if (get('ifc-model-select')) get('ifc-model-select').value = ctx.activeModelUrl;
          ctx.promptIfcImportForLayer(fresh.name, fresh.url, { force: true });
        }
      }

      const remainingAtts = attFiles.filter((a) => !usedAtts.has(a));
      if (remainingAtts.length) {
        await loadModelList();
        const rvmModels = ctx.availableModels.filter((m) => m.format === 'rvm');
        if (!rvmModels.length) {
          ctx.modelSupport.failed('attributes');
          return;
        }
        for (const attFile of remainingAtts) {
          const stem = fileStem(attFile.name);
          const target = rvmModels.find((m) => fileStem(m.name) === stem)
            || (rvmModels.length === 1 ? rvmModels[0] : null);
          if (!target) {
            ctx.modelSupport.failed('attributes');
            return;
          }
          await attachAttToModel(target, attFile);
        }
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
      ctx.modelSupport.failed(error.code,error.details,error.reference);
      if (error.code === 'NWD_MODEL_TOO_LARGE') showModelLimitFallback(error);
    } finally {
      uploadButton.disabled = false;
      if (!ctx.modelReady && ctx.sceneProgressWrap.hidden) ctx.showFileStart(true);
    }
  });

  window.addEventListener('tectum:model-limit-fallback', (event) => showModelLimitFallback(event.detail?.error));

  return {
    allFormats,
    layerControl,
    stoppedScene,
    activeModelTypes,
    syncModelPanel,
    renderFederationList,
    loadModelList,
    loadFederatedGeometry,
    addFederatedModel,
    openFederatedLayer,
    switchModel,
    chooseModelFiles
  };
}
