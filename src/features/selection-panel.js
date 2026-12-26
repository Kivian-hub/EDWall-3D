import { button, element, rows, nwdRefKey, countNwdRanges } from './dom-helpers.js';
import { t } from '../i18n.js';

export function createSelectionPanelController(ctx) {
  function renderSelection({ activate = false } = {}) {
    ctx.selectionPanel.replaceChildren();
    ctx.selectionPanel.hidden = !ctx.checkedSelection && !ctx.checkedNwd.size && !ctx.activeGroup && !ctx.activeTag && !ctx.activeNwd;
    ctx.get('scene-selection-actions').hidden = Boolean(ctx.report) || ctx.selectionPanel.hidden;
    ctx.get('clear-scene-selection').disabled = ctx.selectionPanel.hidden;
    if (!ctx.modelReady) {
      ctx.get('isolate').hidden = true;
      ctx.setSelectionEnabled(false);
      ctx.get('scene-save-set').hidden = ctx.get('scene-neighborhood').hidden = true;
    }
    // Keep the active object and the checked set in the same scroll area.
    const grouped = Boolean(ctx.checkedSelection || ctx.checkedNwd.size || ctx.activeGroup);
    const content = ctx.get('detail-content');
    const first = grouped ? ctx.selectionPanel : ctx.card;
    if (content.firstElementChild !== first) content.prepend(first);
    ctx.selectionPanel.classList.toggle('single-object', !grouped);
    if (activate) content.scrollTop = 0;
    ctx.syncDetailVisibility();
    if (ctx.selectionPanel.hidden) return;
    const set = ctx.savedSets.find((item) => item.id === ctx.activeSetId);
    const chosen = ctx.selectedTags();
    const actions = element('div', undefined, 'selection-actions');
    if (ctx.activeGroup) {
      ctx.selectionPanel.append(element('h3', ctx.activeGroup), rows([
        [t('main.tagsInSelection'), chosen.length], [t('main.withGeometry'), chosen.filter(ctx.hasSearchGeometry).length]
      ]));
    } else {
      const bulk = ctx.bulkSearchGeometry?.revision === ctx.selectionRevision ? ctx.bulkSearchGeometry : null;
      const title = bulk ? (bulk.source === 'frame' ? t('main.selectionIn3d') : t('main.searchResults')) :
        ctx.queryResult ? t('main.conditionalSelection') : t('main.manualSelection');
      const single = !ctx.checkedSelection && !ctx.checkedNwd.size && (ctx.activeNwd?.node.name || ctx.activeTag?.code);
      if (!single || set) ctx.selectionPanel.append(element('h3', set?.name ?? title));
      const chosenCodes = ctx.checkedNwd.size ? new Set(ctx.checkedSelection) : new Set(chosen.map(({ code }) => code));
      const changed = set && (set.codes.length !== chosenCodes.size ||
        set.codes.some((code) => !chosenCodes.has(code)) ||
        (set.nwdNodes?.length ?? 0) !== ctx.checkedNwd.size ||
        set.nwdNodes?.some((ref) => Boolean(ctx.checkedNwd.get(nwdRefKey(ref))?.excluded) !== Boolean(ref.excluded) ||
          !ctx.checkedNwd.has(nwdRefKey(ref))));
      const tagSuffix = chosen.length ? t('main.tagsCountSuffix', { count: chosen.length }) : '';
      const count = single && ctx.activeNwd ? t('main.nwdNodesCount', { count: ctx.activeNwd.node.end - ctx.activeNwd.node.id + 1 }) : bulk ? t('main.objects3dCount', { count: bulk.ids.length }) + tagSuffix
        : ctx.checkedNwd.size
        ? t('main.nwdElementsAndBranches', { count: countNwdRanges(ctx.checkedNwdRanges) }) + tagSuffix
        : t('main.tagsInSelectionCount', { count: chosen.length });
      ctx.selectionPanel.append(element('p', count +
        (changed ? t('main.selectionChangedSuffix') : ''), 'selection-count'));
      const missing = chosen.filter((tag) => !ctx.hasSearchGeometry(tag)).length;
      if (missing) ctx.selectionPanel.append(element('p', t('main.withoutGeometryDash', { count: missing }), 'selection-count'));
    }
    if (ctx.queryResult?.rules.length) {
      ctx.selectionPanel.append(element('p', ctx.describeRules(ctx.queryResult.rules), 'selection-count'));
      actions.append(button(set?.rules ? t('main.editSetConditions') : t('main.editConditions'),
        'secondary-action', () => ctx.openRuleEditor(ctx.queryResult.rules, set?.rules ? set : undefined)));
    }
    const hasObjects = ctx.bulkSearchGeometry?.revision === ctx.selectionRevision && ctx.bulkSearchGeometry.ids.length;
    const saveNew = button(ctx.report ? t('main.saveSetInEDWall') : t('main.saveToSet'),
      ctx.report ? 'secondary-action' : 'detail-action', () => ctx.openSetDialog('create'));
    saveNew.disabled = !ctx.setsReady || (!chosen.length && !ctx.checkedNwd.size && !hasObjects && !ctx.activeNwd);
    if (set && !set.rules) {
      const update = button(t('main.saveChanges'), 'detail-action', () => ctx.openSetDialog('update', set));
      update.disabled = !chosen.length && !ctx.checkedNwd.size && !hasObjects;
      actions.append(update);
    }
    const nwdCount = countNwdRanges(ctx.checkedNwdRanges);
    const paintCodes = (nwdCount ? chosen.filter(({ code }) => ctx.checkedSelection?.has(code)) : chosen).map(({ code }) => code);
    const paint = button(t('main.colorSelection'), 'secondary-action', () => {
      const nwdRanges = [...ctx.checkedNwdRanges].flatMap(([key, ranges]) => {
        const [model, size] = JSON.parse(key);
        return ranges.map((range) => ({ model, size, ...range }));
      });
      const label = [nwdCount ? t('main.nwdNodesCount', { count: nwdCount }) : '', paintCodes.length ? t('main.tagsCountLong', { count: paintCodes.length }) : '']
        .filter(Boolean).join(' · ');
      ctx.modelColors.open({ codes: paintCodes, nwdRanges }, label);
    });
    paint.disabled = !paintCodes.length && !nwdCount;
    actions.append(paint);
    const exportSelection = button(ctx.nwdExportPending ? t('main.exportingXlsx') : t('main.exportXlsx'), 'secondary-action', () => {
      if (nwdCount) void ctx.exportNwdXlsx(chosen);
      else void ctx.exportTagsXlsx(chosen.map(({ code }) => code));
    });
    exportSelection.disabled = ctx.nwdExportPending || (!chosen.length && !nwdCount);
    actions.append(exportSelection);
    if (ctx.report) actions.append(button(t('main.saveToMetabase'), 'detail-action', ctx.report.openSets));
    if (!saveNew.disabled && (ctx.checkedSelection || ctx.checkedNwd.size || ctx.activeGroup || ctx.report || !ctx.modelReady)) {
      saveNew.title = t('main.currentSelectionTooltip', { tags: chosen.length, nwd: nwdCount });
      actions.prepend(saveNew);
    }
    if (ctx.report) actions.append(button(t('main.clearSelection'), 'secondary-action', ctx.resetSelection));
    if (set) actions.append(button(t('main.deleteSet'), 'secondary-action danger-action', () => ctx.openSetDialog('delete', set)));
    ctx.selectionPanel.append(actions);
  }

  return { renderSelection };
}
