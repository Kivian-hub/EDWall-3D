import { t } from '../i18n.js';
import { autoLinkTagsToElements } from '../../core/catalog/tag-linker.mjs';

export function createRegistryActions(ctx) {
  async function runAutoLink({ targetTags = null, notify = true } = {}) {
    const loadedElements = ctx.viewer?.getAllElementsMeta?.() || [];
    const elements = loadedElements.filter(({ nwdOccurrence }) => nwdOccurrence == null);
    if (!elements.length) return { matchedTags: 0, matchedElements: 0 };
    const pool = targetTags || ctx.tags;
    const hasUnlinked = pool.some((t) => !t.geometryIds || !t.geometryIds.length);
    if (!hasUnlinked) return { matchedTags: 0, matchedElements: 0 };

    let savedRules = [];
    try {
      const res = await ctx.read('/api/link-rules');
      if (!Array.isArray(res.rules)) throw new Error(t('main.invalidRules'));
      savedRules = res.rules;
    } catch (error) {
      ctx.toaster.show(t('main.rulesReadFailed'));
      return { matchedTags: 0, matchedElements: 0, skipped: true };
    }

    const auto = autoLinkTagsToElements({ tags: pool, elements, savedRules });
    return applyAutoLinks(auto,notify);
  }

  async function applyAutoLinks(auto,notify=false) {
    if (!auto.links.length) return { matchedTags: 0, matchedElements: 0 };
    const applied = await ctx.write('/api/geometry/apply-links', 'POST', { links: auto.links, replaceExisting: false });
    if (applied.skipped) {
      auto.matchedTags = auto.matchedElements = applied.linked;
      ctx.toaster.show(t('main.partialAlreadyLinked', { count: applied.skipped }));
    }
    const { tags: latest } = await ctx.read('/api/tags');
    ctx.setRegistry(latest);
    ctx.renderTree();
    ctx.renderSelection();
    ctx.renderCard();
    ctx.showModel();
    if (notify) {
      ctx.toaster.show(t('main.autoLinkedToast', { tags: auto.matchedTags, elements: auto.matchedElements }));
    }
    return auto;
  }

  async function showImportedRegistry({ kind, set, tableId, tags: importedTags, stats }, nwdBranch = '', plan) {
    if (kind === 'table-source') {
      ctx.toaster.show(t('main.sourceSavedRows', { count: stats.rows }));
      await ctx.excelTables.openRow(tableId);
      return;
    }
    if (kind === 'nwd-export') {
      const message = [t('main.tableNodesCount', { count: stats.objects }), t('main.propertyRowsCount', { count: stats.properties })];
      const display = ctx.get('excel-result');
      display.textContent = message.join(' · ');
      display.hidden = false;
      ctx.toaster.show(display.textContent);
      void ctx.excelTables.openRow(tableId, 2);
      return;
    }
    for (const tag of importedTags) ctx.tagsByCode.set(tag.code, tag);
    ctx.setRegistry([...ctx.tagsByCode.values()].sort((a, b) => a.code.localeCompare(b.code, 'ru', { numeric: true })));
    ctx.search.value = '';
    ctx.clearExactResults();
    ctx.renderTree();
    if (set) {
      ctx.rememberSet(set);
      ctx.applySavedSet(set);
      ctx.toaster.show(t('main.setSavedToast', { name: set.name }));
    }
    ctx.excelTables.remember(tableId);

    let autoLinked = 0;
    let nwd = { linked: 0, pending: 0, found: new Set() };
    if (ctx.nwdTreeViews.size) {
      const result = ctx.get('excel-result');
      result.textContent = t('main.searchingTagCodesNwd');
      result.hidden = false;
    }
    try {
      nwd = plan ? await ctx.applyNwdProposals(importedTags,plan.proposed) : await ctx.matchImportedNwdTags(importedTags, nwdBranch);
      const auto = plan ? await applyAutoLinks(plan.auto) :
        await runAutoLink({ targetTags: importedTags.filter(({ code }) => !nwd.found.has(code)), notify: false });
      autoLinked = auto.matchedTags;
      if (autoLinked > 0 && set) {
        ctx.applySavedSet(set);
      }
    } catch (error) {
      if (error.name !== 'AbortError') ctx.toaster.show(t('main.autoLinkFailed', { message: error.message }));
    }

    const remainingWithout = Math.max(0, stats.withoutGeometry - autoLinked - nwd.linked - nwd.pending);
    const result = ctx.get('excel-result');
    const parts = [t('main.importedTagsCount', { count: stats.total })];
    if (autoLinked > 0) parts.push(t('main.autoLinkedTo3d', { count: autoLinked }));
    if (nwd.linked) parts.push(t('main.linkedWithNwd', { count: nwd.linked }));
    if (nwd.pending) parts.push(t('main.pendingNwdReview', { count: nwd.pending }));
    parts.push(t('main.withoutGeometryCount', { count: remainingWithout }));
    if (stats.conflicts) parts.push(t('main.conflictingFieldsCount', { count: stats.conflicts }));
    if (stats.noTag || stats.invalidTags) parts.push(t('main.rowsWithoutRecognizedTag', { count: stats.noTag + stats.invalidTags }));
    result.textContent = parts.join(', ') + '.';
    result.hidden = false;
    if (!set) await ctx.excelTables.openRow(tableId);
    if (autoLinked > 0) {
      ctx.toaster.show(t('main.importCompleteAutoLinked', { linked: autoLinked, total: stats.total }));
    }
  }

  return {
    showImportedRegistry, runAutoLink
  };
}
