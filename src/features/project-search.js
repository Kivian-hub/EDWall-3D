import { button, element } from './dom-helpers.js';
import { t } from '../i18n.js';
import { resultBadge } from '../project-search.js';

export function createProjectSearchController(ctx) {
  function renderIndexedSearch(withText, refined) {
    const container = ctx.get('project-index-search-results');
    const coverage = ctx.get('project-search-coverage');
    const models = ctx.indexSearch?.models ?? [];
    coverage.hidden = !withText;
    if (withText) {
      const sources = [t('main.registryTagsShort', { count: ctx.filteredTags.length }), t('main.tableRowsShort', { count: ctx.excelSearch?.total ?? (ctx.exactFailure ? t('main.unavailable') : '…') })];
      const stateNames = { ready: t('main.indexReady'), queued: t('main.indexQueued'), building: t('main.indexBuilding'), error: t('main.indexError') };
      if (ctx.indexSearchError) sources.push(t('main.nwdSearchUnavailable', { message: ctx.indexSearchError }));
      else if (!ctx.indexSearch) sources.push(t('main.checkingNwdSources'));
      else if (models.length) {
        sources.push(t('main.nwdNodesShort', { count: ctx.indexSearch.total }) + (ctx.indexSearch.complete ? '' : t('main.incompleteIndexSuffix')));
        for (const m of models) sources.push((m.modelName || m.model) + ' — ' + (stateNames[m.status] || m.status) +
          (m.status === 'building' ? ' ' + Math.round(m.progress || 0) + '%' : '') +
          (m.status === 'error' && m.error ? ' · ' + m.error : ''));
      }
      const otherModels = ctx.availableModels.filter(m => !['nwd','nwc','nwf'].includes(m.format));
      if (otherModels.length) sources.push(t('main.otherModelsOpen', { open: otherModels.length - remainingSearchModels().length, total: otherModels.length }));
      if (refined) sources.push(t('main.filtersApplied'));
      const summary = sources.join(' · ');
      if (coverage.textContent !== summary) coverage.textContent = summary;
    }
    container.replaceChildren();
    const failures = models.some(m => m.status === 'error') || ctx.indexSearchError;
    container.hidden = !withText || (!ctx.indexSearch?.items?.length && !failures && !models.length);
    if (container.hidden) return;
    const fields = [...new Set(models.flatMap(m => m.fields || []))];
    if (fields.length) {
      const details = element('details', undefined, 'project-row-context');
      details.append(element('summary', t('main.nwdSearchFields')), element('p', [t('main.nodeName'), t('main.nodeId'), 'GUID NWD', ...fields].join(' · ')));
      container.append(details);
    }
    if (failures) container.append(button(t('main.retryNwdSearch'), 'secondary-action', () =>
      void fetchIndexedSearch(ctx.search.value.trim(), ctx.exactRevision, 0, true)));
    if (!ctx.indexSearch?.items?.length || refined) return;
    container.prepend(element('h3', t('main.nwdNodesAndProperties', { count: ctx.indexSearch.total }), 'project-source-name'));
    for (const hit of ctx.indexSearch.items) {
      const row = element('div', undefined, 'project-source-row');
      const open = button(hit.name || '#' + hit.id, 'tag-button', event => ctx.openSearchHit(event.currentTarget,
        current => ctx.showNwdSourceNode(hit.model, hit.id, current, (node, view) =>
          hit.revision === view.session.contentHash && node?.name === hit.name && node.path === hit.path, { allowEmpty: true })));
      open.dataset.nwdHit = hit.model + '#' + hit.id;
      const value = String(hit.value ?? '').slice(0, 150);
      open.append(element('span', [hit.modelName || hit.model, '#' + hit.id, hit.field, value].filter(Boolean).join(' · '), 'project-row-context'));
      open.title = hit.path || '';
      row.append(open);
      container.append(row);
    }
    if (ctx.indexSearch.complete && ctx.indexSearch.items.length < ctx.indexSearch.total) container.append(button(t('main.showMoreNodes'), 'secondary-action',
      event => { event.currentTarget.disabled = true; void fetchIndexedSearch(ctx.search.value.trim(), ctx.exactRevision, ctx.indexSearch.items.length); }));
  }

  async function fetchIndexedSearch(query, revision, offset = 0, retry = false) {
    clearTimeout(ctx.indexTimer);
    try {
      const params = new URLSearchParams({ q: query, offset: String(offset), limit: '50' });
      if (retry) params.set('retry', '1');
      const page = await ctx.read('/api/nwd-search?' + params);
      if (revision !== ctx.exactRevision) return;
      ctx.indexSearchError = '';
      ctx.indexSearch = offset ? { ...page, items: [...ctx.indexSearch.items, ...page.items] } : page;
      if (!page.complete && page.models.some(m => m.status === 'queued' || m.status === 'building')) {
        ctx.indexTimer = setTimeout(() => fetchIndexedSearch(query, revision), 1400);
      }
    } catch (error) {
      if (revision !== ctx.exactRevision) return;
      ctx.indexSearchError = error.message;
    }
    // Polling must preserve a focused hit in the other sources and the open tree.
    renderIndexedSearch(ctx.catalogSection === 'search', ctx.searchPanel.active());
    updateProjectSearchActions();
  }

  function renderProjectSearch(active, withText, refined) {
    renderIndexedSearch(withText, refined);
    const similar = ctx.get('project-similar-search-results');
    similar.replaceChildren();
    similar.hidden = !withText || refined || !ctx.similarResults.length;
    if (!similar.hidden) {
      similar.append(element('h3', t('main.similarTagsCount', { count: ctx.similarResults.length }), 'project-source-name'));
      for (const hit of ctx.similarResults) {
        const item = button(hit.code, 'tag-button', () => {
          ctx.search.value = hit.code;
          ctx.search.dispatchEvent(new Event('input'));
          ctx.search.focus();
        });
        ctx.soma.mark(item,hit.code);
        item.title = t('main.searchExactCode', { code: hit.code });
        item.append(element('span', t('main.similarSpelling', { field: ctx.reasonFieldLabels[hit.field] || hit.field, value: hit.value }), 'project-row-context'));
        similar.append(item);
      }
    }
    const modelList = ctx.get('project-model-search-results');
    modelList.replaceChildren();
    modelList.hidden = !active || !ctx.rawModelMatches.length;
    if (!modelList.hidden) {
      modelList.append(element('h3', t('main.modelOnlyCount', { count: ctx.rawModelMatches.length }), 'project-source-name'));
      let shown = 0;
      const more = button(t('main.showMore'), 'secondary-action', append);
      modelList.append(more);
      function append() {
        for (const { guid, key, name, field, value } of ctx.rawModelMatches.slice(shown, shown + 50)) {
          const row = element('div', undefined, 'project-source-row');
          const item = button(name, 'tag-button', event => ctx.openSearchHit(event.currentTarget, () => {
            ctx.viewer.setModelVisibility(key, true);
            commitProjectSelection([], [guid], false);
          }));
          item.append(element('span', field + ' · ' + value.slice(0, 140), 'project-row-context'));
          row.append(item, resultBadge('model'));
          modelList.insertBefore(row, more);
        }
        shown += 50;
        more.hidden = shown >= ctx.rawModelMatches.length;
      }
      append();
    }
    const excelList = ctx.get('project-excel-search-results');
    excelList.replaceChildren();
    const rows = (ctx.excelSearch?.rows ?? []).filter(({ code }) =>
      !refined || (ctx.tagsByCode.has(code) && ctx.searchPanel.accepts(ctx.tagsByCode.get(code))));
    excelList.hidden = !withText || !(rows.length || ctx.excelSearch?.total && refined);
    if (!excelList.hidden) {
      const title = refined ? t('main.tableRows') : t('main.tableRowsCount', { count: ctx.excelSearch.total });
      excelList.append(element('h3', title, 'project-source-name'));
      for (const { tableId, name, source, rowNumber, sheet, column, letter, code, value } of rows) {
        const row = element('div', undefined, 'project-source-row');
        const open = button(t('main.nameRowNumber', { name, rowNumber }), 'tag-button', event => ctx.openSearchHit(event.currentTarget, () => {
          if (ctx.compactMode && ctx.activeDrawer === 'catalog') ctx.setDrawer('none');
          return ctx.excelTables.openRow(tableId, rowNumber);
        }));
        open.dataset.sourceRow = tableId + '/' + rowNumber;
        const context = [source, sheet, letter ? letter + rowNumber : '', column, String(value ?? '').slice(0, 140)].filter(Boolean).join(' · ');
        if (context) open.append(element('span', context, 'project-row-context'));
        row.append(open);
        if (code && ctx.tagsByCode.has(code)) row.append(resultBadge(ctx.searchGeometryKind(ctx.tagsByCode.get(code))));
        excelList.append(row);
      }
      if (ctx.excelSearch.rows.length < ctx.excelSearch.total) {
        excelList.append(button(t('main.showMoreRows'), 'secondary-action', () => void loadMoreSearchRows()));
      }
    }
    ctx.get('project-search-actions').hidden = !active;
    updateProjectSearchActions();
  }

  async function loadMoreSearchRows() {
    const revision = ctx.exactRevision;
    const page = ctx.excelSearch;
    const more = ctx.get('project-excel-search-results').querySelector('.secondary-action');
    more.disabled = true;
    try {
      const params = new URLSearchParams({ q: ctx.search.value.trim(), scope: 'project', excelOffset: page.rows.length });
      const { excel } = await ctx.read('/api/search?' + params);
      if (revision !== ctx.exactRevision || ctx.excelSearch !== page) return;
      ctx.excelSearch = { ...excel, rows: [...page.rows, ...excel.rows] };
      ctx.renderTree();
      ctx.get('project-excel-search-results').querySelector('.secondary-action')?.focus();
    } catch (error) {
      if (revision === ctx.exactRevision) ctx.toaster.show(error.message);
    } finally {
      more.disabled = false;
    }
  }

  function remainingSearchModels() {
    const loaded = new Set(ctx.viewer?.getLoadedModels().map(({ key }) => key) ?? []);
    return ctx.availableModels.filter(({ url, format }) => !loaded.has(url) && !['nwd', 'nwc', 'nwf'].includes(format));
  }

  function updateProjectSearchActions() {
    const actions = ctx.get('project-search-actions');
    const other = ctx.get('search-other-models');
    const remaining = remainingSearchModels().length;
    other.hidden = actions.hidden || !remaining || !ctx.modelReady;
    other.disabled = ctx.searchingOtherModels || ctx.searchBulkBusy;
    other.textContent = t('main.searchDisabledModels', { count: remaining });
    const nwd = [...ctx.nwdTreeViews.values()].map(view => view.searchResults).filter(Boolean);
    const waiting = ctx.openingModel || ctx.indexingNwdLinks || ctx.exactPending || nwd.some(result => result.geometryCount === undefined);
    const canApply = Boolean(ctx.rawModelMatches.length || ctx.filteredTags.some(ctx.hasSearchGeometry) ||
      nwd.some(result => result.geometryCount));
    const disabled = actions.hidden || !ctx.modelReady || !canApply || waiting || ctx.searchBulkBusy || ctx.searchingOtherModels;
    const save = ctx.get('search-save-set');
    const includeIndex = ctx.search.value.trim() && !ctx.searchPanel.active();
    const indexed = includeIndex ? ctx.indexSearch?.total ?? 0 : 0;
    const building = includeIndex && !ctx.indexSearchError && (!ctx.indexSearch ||
      ctx.indexSearch.models.some(m => ['queued','building'].includes(m.status)));
    save.hidden = Boolean(ctx.report);
    save.disabled = actions.hidden || ctx.exactPending || Boolean(ctx.exactFailure) || ctx.searchPanel.waiting() ||
      !ctx.setsReady || ctx.searchingOtherModels || building || !(ctx.filteredTags.length || ctx.rawModelMatches.length || indexed);
    save.title = t('main.searchSaveTitle', { tags: ctx.filteredTags.length, untagged: ctx.rawModelMatches.length, nwd: indexed });
    ctx.get('search-highlight-all').disabled = disabled;
    ctx.get('search-isolate-all').disabled = disabled;
    const message = ctx.searchBulkMessage || (ctx.searchBulkBusy ? t('main.preparingMatchedGeometry')
      : ctx.searchingOtherModels ? t('main.openingRemainingModels')
      : waiting ? t('main.searchingProject') : ctx.exactFailure ||
        (!canApply ? (ctx.modelLinksUnavailable ? t('main.linkCheckUnavailable') : t('main.noGeometryForGroupSelection')) : ''));
    const status = ctx.get('project-search-status');
    status.hidden = actions.hidden || !message;
    if (status.textContent !== message) status.textContent = message;
  }

  async function includeOtherSearchModels() {
    if (ctx.searchingOtherModels) return;
    ctx.searchingOtherModels = true;
    updateProjectSearchActions();
    try {
      for (const model of remainingSearchModels()) {
        if (!await ctx.addFederatedModel(model, { link: false })) break;
      }
    } finally {
      ctx.searchingOtherModels = false;
      ctx.renderTree();
    }
  }

  function commitProjectSelection(codes, ids, isolate, { focus = true, source } = {}) {
    for (const code of codes) ctx.hiddenCodes.delete(code);
    for (const guid of ids) ctx.hiddenGeometry.delete(guid);
    for (const view of ctx.nwdTreeViews.values()) {
      for (const guid of ids) view.hidden.delete(guid);
    }
    ctx.selectionRevision++;
    ctx.activeTag = ctx.activeGroup = ctx.activeNwd = ctx.activeSetId = undefined;
    ctx.checkedSelection = new Set(codes);
    ctx.setCheckedNwd();
    ctx.bulkSearchGeometry = { revision: ctx.selectionRevision, ids, source };
    ctx.isolated = isolate;
    if (ctx.report) ctx.report.setContext({ mode: ctx.isolated ? 'isolate' : 'context' });
    ctx.tagLink();
    ctx.syncTree();
    ctx.syncSavedSets();
    ctx.renderSelection({ activate: true });
    ctx.renderCard();
    ctx.showModel({ focus });
    if (ctx.compactMode && ctx.activeDrawer === 'catalog') ctx.setDrawer('none');
  }

  async function applyProjectSearch(isolate) {
    if (ctx.searchBulkBusy) return;
    const scope = ctx.searchScopeRevision;
    const selection = ctx.selectionRevision;
    const current = () => ctx.catalogSection === 'search' && scope === ctx.searchScopeRevision && selection === ctx.selectionRevision;
    const linked = ctx.filteredTags.filter(ctx.hasSearchGeometry);
    const codes = linked.map(({ code }) => code);
    const ids = new Set(ctx.rawModelMatches.map(({ guid }) => guid));
    ctx.searchBulkBusy = true;
    ctx.searchBulkMessage = '';
    updateProjectSearchActions();
    try {
      await ctx.releaseScenePreviews();
      if (!current()) return;
      const preview = ctx.report ? 0 : ++ctx.scenePreviewGeneration;
      const plans = await Promise.all([...ctx.nwdTreeViews.values()].map(async view => {
        const extra = codes.map(code => ctx.nwdTagLocations.get(code))
          .filter(location => location?.view === view).map(({ nodeId }) => nodeId);
        const elements = codes.flatMap(code => ctx.nwdRegistryMatches.get(code) ?? [])
          .filter(match => match.view === view).flatMap(({ ids }) => ids);
        const filterId = view.searchResults?.filterId;
        if (!filterId && !extra.length && !elements.length) return null;
        const plan = await ctx.viewer.nwdSearchGeometry(view.session, filterId, extra, elements);
        if (plan.overLimit || view.session.loadedTriangles + plan.triangles > view.session.branchCap) {
          throw new Error(t('main.searchGeometryLimit', { filename: view.filename }));
        }
        return { view, plan };
      }));
      if (!current()) return;
      if (ctx.report && codes.length) await ctx.report.loadCodes(codes);
      for (const entry of plans.filter(Boolean)) {
        if (!current() || !ctx.isCurrentNwdView(entry.view)) return;
        const { view, plan } = entry;
        ctx.setNwdGeometryBusy(view, true);
        try {
          await ctx.viewer.loadNwdSearchGeometry(view.session, plan, current, preview);
        } finally {
          if (ctx.isCurrentNwdView(view)) ctx.setNwdGeometryBusy(view, false);
        }
        if (!current()) return;
        await ctx.refreshNwdGeometryRows(view);
        for (const guid of plan.guids) ids.add(guid);
      }
      if (!current()) return;
      for (const tag of linked) {
        for (const guid of tag.geometryIds) if (ctx.viewer.hasGeometry(guid)) ids.add(guid);
      }
      if (ids.size) commitProjectSelection(codes, [...ids], isolate);
      else ctx.searchBulkMessage = t('main.foundTagsNotLinked');
    } catch (error) {
      if (current() && error.name !== 'AbortError') ctx.searchBulkMessage = error.message;
    } finally {
      ctx.searchBulkBusy = false;
      updateProjectSearchActions();
    }
  }

  return { fetchIndexedSearch, renderProjectSearch, updateProjectSearchActions, includeOtherSearchModels, commitProjectSelection, applyProjectSearch };
}
