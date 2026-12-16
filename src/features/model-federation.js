import { formatBytes } from '../portal-ui.js';
import { apiFetch, isPortableMode, projectPrefix } from '../transport.js';
import { button, element, fileStem, modelFormatLabel } from './dom-helpers.js';
import { t } from '../i18n.js';
import { formatNwdGeometryBudget, readNwdGeometryBudget } from '../nwd-geometry-budget.js';

export function createModelFederationController(ctx) {
  const { get } = ctx;

  function activeModelTypes() {
    const selected = ctx.availableModels.filter((model) => ctx.federatedUrls.has(model.url));
    const formats = new Set(selected.map((model) => modelFormatLabel(model.format)));
    const attributes = ['IFC', 'RVM'].filter((format) => formats.has(format)).join(' и ');
    return { selected, attributes, ifc: formats.has('IFC'), navis: ['NWD', 'NWC', 'NWF'].some((f) => formats.has(f)) };
  }

  function syncModelPanel() {
    const { selected, attributes, ifc, navis } = activeModelTypes();
    get('model-layer-count').textContent = ctx.availableModels.length
      ? 'Включено ' + selected.length + ' из ' + ctx.availableModels.length : 'Пока нет слоёв';
    get('model-nwd-tools').hidden = !navis;
    get('links-nwd').hidden = !navis && get('nwd-review-open').hidden;
    get('links-revisions').hidden = !navis;
    get('nwd-find-candidates').hidden = !navis || Boolean(ctx.report);
    get('model-attribute-tools').hidden = !attributes;
    get('model-attribute-heading').textContent = 'Элементы ' + attributes;
    get('audit-open').hidden = !ifc;
    get('link-wizard-open').textContent = get('links-ifc').textContent = 'Связать с ' + (attributes || 'моделью');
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
      metaEl.textContent = `Диск: модели ${formatBytes(storage.ifcBytes)} · кэш ${formatBytes(storage.meshBytes)}`;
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
              ctx.toaster.show('Должна оставаться хотя бы одна активная модель.');
              return;
            }
            ctx.federatedUrls.delete(m.url);
            ctx.viewer?.unloadModel(m.url);
            syncModelPanel();
            ctx.syncNwdTree();
            ctx.showModel();
          }
        } finally {
          cb.disabled = false;
        }
      });
      lbl.append(cb, element('span', m.name));
      top.append(lbl);
      if (!m.builtin) {
        const del = button('×', 'mini-del-btn', async () => {
          const fmt = modelFormatLabel(m.format);
          const ok = await ctx.confirmDialog({
            title: `Удалить ${fmt}-модель`,
            message: `Удалить модель «${m.name}» с диска? Восстановить файл после удаления нельзя.`,
            confirmLabel: 'Удалить',
            danger: true
          });
          if (!ok) return;
          try {
            await ctx.read('/api/models/' + m.id, { method: 'DELETE' });
            if (ctx.federatedUrls.has(m.url)) {
              ctx.federatedUrls.delete(m.url);
              ctx.viewer?.unloadModel(m.url);
              ctx.syncNwdTree();
            }
            ctx.toaster.show('Модель удалена: ' + m.name);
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
        del.title = 'Удалить модель';
        top.append(del);
      }
      const meta = element('div', undefined, 'model-fed-meta');
      const fmtLabel = modelFormatLabel(m.format);
      const statusText = m.meshStatus === 'ready'
        ? `Кэш ${formatBytes(m.meshSizeBytes)}`
        : m.meshStatus === 'client' ? 'В браузере'
          : m.meshStatus === 'processing' ? 'Оптимизация…' : m.meshStatus === 'error' ? 'Ошибка кэша' : 'Ожидание';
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
        attBtn.title = m.hasAtt ? 'Заменить файл атрибутов .att для этой RVM-модели' : 'Прикрепить файл атрибутов .att к этой RVM-модели';
        meta.append(attBtn);
      }
      const opRow = element('label', undefined, 'model-fed-opacity');
      const opOut = document.createElement('output');
      const opacity = Math.round(100 * (ctx.viewer?.getModelOpacity(m.url) ?? 1));
      opOut.textContent = opacity + '%';
      opRow.append(element('span', 'Прозрачность'));
      const opRange = document.createElement('input');
      opRange.type = 'range';
      opRange.min = '15';
      opRange.max = '100';
      opRange.value = String(opacity);
      opRange.setAttribute('aria-label', 'Прозрачность слоя ' + m.name);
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

  async function loadModelList() {
    const select = get('ifc-model-select');
    try {
      const { models, storage } = await ctx.read('/api/models');
      ctx.availableModels = models;
      if (select) {
        select.replaceChildren(...models.map((m) => new Option(m.name, m.url)));
        select.value = ctx.activeModelUrl;
      }
      renderFederationList(storage);
    } catch {
      const metaEl = get('model-storage-meta');
      if (metaEl) metaEl.textContent = 'Не удалось загрузить список 3D-моделей.';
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
    ctx.setSceneProgress('Загрузка слоя ' + m.name + '…', 5);
    try {
      if (ctx.cachedNavigationLayers.delete(m.url) && ctx.viewer.getLoadedModels().some((layer) => layer.key === m.url)) {
        ctx.viewer.setModelVisibility(m.url, true);
      } else {
        await loadFederatedGeometry(m);
      }
      if (loads !== ctx.pendingLayerLoads) return false;
      ctx.federatedUrls.add(m.url);
      if (!ctx.modelReady) {
        ctx.modelReady = true;
        ctx.connection.textContent = 'Модель загружена';
        ctx.connection.dataset.state = 'ready';
        ctx.resetButton.disabled = false;
        for (const id of [
          'measure-toggle', 'ortho-toggle', 'xray-toggle', 'sec-x', 'sec-y', 'sec-z', 'sec-x-min', 'sec-y-min', 'sec-z-min',
          'sec-around', 'screenshot-btn', 'dim-opacity', 'ifc-model-select', 'ifc-upload-btn'
        ]) {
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
      ctx.toaster.show('Подключён слой: ' + m.name);
      if (loading.link) await ctx.runAutoLink({ notify: true }).catch(() => {});
      return true;
    } catch (error) {
      if (error.name === 'AbortError' || loads !== ctx.pendingLayerLoads) return false;
      ctx.setSceneProgress('Не удалось открыть модель: ' + error.message, 0);
      ctx.toaster.show('Не удалось открыть модель: ' + error.message);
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
    ctx.pendingLayerLoads = new Map();
    const target = ctx.availableModels.find((m) => m.url === url);
    ctx.setSceneProgress('Переключение 3D-модели…', 5);
    try {
      ctx.viewer.clear();
      ctx.syncNwdTree();
      ctx.federatedUrls = new Set([url]);
      const classByGuid = new Map(ctx.tags.flatMap((tag) => tag.geometryIds.map((id) => [id, tag.ifcClass])));
      await ctx.viewer.loadModel(url, { url, meshUrl: target?.meshUrl, attUrl: target?.attUrl || '', format: target?.format || '' }, classByGuid, ctx.modelLoadProgress);
      ctx.setSceneProgress('', 100);
      renderFederationList();
      ctx.syncNwdTree();
      if (!ctx.compactMode) ctx.openCatalogSection('tree');
      else ctx.renderTree();
      ctx.showModel({ overview: true });
      await ctx.runAutoLink({ notify: true }).catch(() => {});
      ctx.promptIfcImportForLayer(target?.name || '', url);
    } catch (error) {
      if (error.name === 'AbortError') return;
      ctx.setSceneProgress('Не удалось открыть модель: ' + error.message, 0);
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

  function uploadIfcWithProgress(file, onPct) {
    if (isPortableMode()) {
      return (async () => {
        const res = await apiFetch('/api/models', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Model-Name': encodeURIComponent(file.name)
          },
          body: file
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.error || `Ошибка загрузки IFC (${res.status}).`);
        return payload;
      })();
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', projectPrefix + '/api/models');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Model-Name', encodeURIComponent(file.name));
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onPct(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        let payload = {};
        try { payload = JSON.parse(xhr.responseText || '{}'); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(payload);
        else reject(new Error(payload.error || `Ошибка загрузки IFC (${xhr.status}).`));
      };
      xhr.onerror = () => reject(new Error('Сетевая ошибка при загрузке IFC.'));
      xhr.send(file);
    });
  }

  function uploadModelAttWithProgress(modelId, file, onPct) {
    const endpoint = `/api/models/${modelId}/att`;
    if (isPortableMode()) {
      return (async () => {
        const res = await apiFetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'X-File-Name': encodeURIComponent(file.name)
          },
          body: file
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.error || `Ошибка загрузки ATT (${res.status}).`);
        return payload;
      })();
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', projectPrefix + endpoint);
      xhr.setRequestHeader('Content-Type', 'text/plain; charset=utf-8');
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onPct?.(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        let payload = {};
        try { payload = JSON.parse(xhr.responseText || '{}'); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(payload);
        else reject(new Error(payload.error || `Ошибка загрузки ATT (${xhr.status}).`));
      };
      xhr.onerror = () => reject(new Error('Сетевая ошибка при загрузке ATT.'));
      xhr.send(file);
    });
  }

  async function attachAttToModel(targetModel, attFile) {
    if (!targetModel || !attFile) return;
    ctx.setSceneProgress(`Привязка атрибутов ${attFile.name} к ${targetModel.name}…`, 10);
    try {
      const updated = await uploadModelAttWithProgress(targetModel.id, attFile, (pct) => {
        ctx.setSceneProgress(`Отправка ${attFile.name}… ${pct}%`, pct);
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
      ctx.toaster.show(`Атрибуты ATT привязаны к «${fresh.name}»`);
    } catch (error) {
      ctx.setSceneProgress('', 0);
      ctx.selectionStatus.textContent = error.message;
      ctx.toaster.show(error.message);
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
      for (const file of modelFiles) {
        if (isPortableMode()) ctx.setSceneProgress(`Подключение файла ${file.name} (${formatBytes(file.size)})…`, null);
        else ctx.setSceneProgress(`Отправка ${file.name} (${formatBytes(file.size)})…`, 2);
        let payload = await uploadIfcWithProgress(file, (pct) => {
          ctx.setSceneProgress(`Отправка ${file.name} (${formatBytes(file.size)})… ${pct}%`, pct);
        });

        if (payload.format === 'rvm' && attFiles.length) {
          const stem = fileStem(file.name);
          const pairedAtt = attFiles.find((a) => !usedAtts.has(a) && fileStem(a.name) === stem)
            || (modelFiles.length === 1 && attFiles.length === 1 && !usedAtts.has(attFiles[0]) ? attFiles[0] : null);
          if (pairedAtt) {
            usedAtts.add(pairedAtt);
            ctx.setSceneProgress(`Привязка атрибутов ${pairedAtt.name}…`, 5);
            payload = await uploadModelAttWithProgress(payload.id, pairedAtt, (pct) => {
              ctx.setSceneProgress(`Отправка ${pairedAtt.name}… ${pct}%`, pct);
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
          throw new Error('Сначала загрузите модель .rvm (или выберите файлы .rvm и .att вместе).');
        }
        for (const attFile of remainingAtts) {
          const stem = fileStem(attFile.name);
          const target = rvmModels.find((m) => fileStem(m.name) === stem)
            || (rvmModels.length === 1 ? rvmModels[0] : null);
          if (!target) {
            throw new Error(`Не найдена RVM-модель с именем «${stem}». Нажмите «+ ATT» на нужном слое.`);
          }
          await attachAttToModel(target, attFile);
        }
      }
    } catch (error) {
      ctx.setSceneProgress('', 0);
      ctx.selectionStatus.textContent = error.message;
      ctx.toaster.show(error.message);
    } finally {
      uploadButton.disabled = false;
      if (!ctx.modelReady && ctx.sceneProgressWrap.hidden) ctx.showFileStart(true);
    }
  });

  return {
    allFormats,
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
