import { element } from '../features/dom-helpers.js';
import { t } from '../i18n.js';

export function createSceneSelection(ctx) {
  async function chooseTag(code, focus, reveal = false, nwdSelection, current = () => true) {
    const location = ctx.nwdTagLocations.get(code);
    if (!nwdSelection && location && ctx.isCurrentNwdView(location.view)) {
      if (focus && !ctx.report) {
        const pending = ++ctx.selectionRevision;
        const { view, nodeId } = location;
        const stillCurrent = () => current() && pending === ctx.selectionRevision && ctx.isCurrentNwdView(view);
        try {
          const [node] = await ctx.viewer.nwdStates(view.session, [nodeId], true);
          if (!stillCurrent()) return;
          if (node.loadedCount < node.totalCount) {
            ctx.selectionStatus.textContent = t('main.loadingTagGeometry');
            const plan = await ctx.viewer.nwdSearchGeometry(view.session, undefined, [nodeId], []);
            if (!stillCurrent()) return;
            if (plan.overLimit) throw new Error(t('main.tagGeometryLimit'));
            await ctx.viewer.loadNwdSearchGeometry(view.session, plan, stillCurrent, ++ctx.scenePreviewGeneration);
            if (!stillCurrent()) return;
            await ctx.refreshNwdGeometryRows(view);
            if (!stillCurrent()) return;
          }
        } catch (error) {
          if (stillCurrent()) ctx.toaster.show(error.message);
          if (!stillCurrent()) return;
        }
      }
      return ctx.selectNwdLocation(location, { focus, reveal: true, current });
    }
    const revision = ++ctx.selectionRevision;
    const selectedDuringIndexing = !nwdSelection && !ctx.report && (ctx.openingModel || ctx.indexingNwdLinks);
    try {
      const result = await ctx.read('/api/tags/' + encodeURIComponent(code));
      if (ctx.report && !nwdSelection) await ctx.report.loadCodes([code]);
      if (!nwdSelection && revision === ctx.selectionRevision) {
        await ctx.loadRegistryNwdGeometry([code], () => revision === ctx.selectionRevision);
      }
      if (!current() || revision !== ctx.selectionRevision || (nwdSelection && !ctx.isCurrentNwdView(nwdSelection.view))) return;
      ctx.activeNwd = nwdSelection;
      ctx.activeTag = result;
      ctx.activeGroup = undefined;
      if (!ctx.checkedSelection?.size && ctx.activeSetId === undefined) ctx.checkedSelection = undefined;
      if (!ctx.checkedSelection && !ctx.checkedNwd.size) ctx.isolated = false;
      ctx.tagLink(ctx.checkedSelection || ctx.checkedNwd.size ? undefined : result.code);
      if (reveal) {
        const branch = [...ctx.branches.values()].find(({ codes }) => codes.includes(result.code));
        branch?.reveal(result);
      }
      if (!nwdSelection) {
      let location;
        for (const id of result.geometryIds) {
          location = ctx.nwdLocationFor(id);
          if (location) break;
        }
        if (location) void ctx.revealNwdLocation(location, revision);
      }
      ctx.syncTree();
      ctx.renderSelection();
      ctx.renderCard({ activate: true });
      ctx.showModel({ focus: focus && !ctx.checkedSelection && !ctx.checkedNwd.size });
      if (ctx.compactMode && ctx.activeDrawer === 'catalog') ctx.setDrawer('none');
      if (selectedDuringIndexing) {
        ctx.deferredTag = { code, focus, reveal, revision };
        resolveDeferredTag();
      }
    } catch (error) {
      if (revision === ctx.selectionRevision) {
        ctx.card.replaceChildren(element('p', error.message, 'empty-card'));
      }
    }
  }

  function resolveDeferredTag() {
    if (!ctx.deferredTag || ctx.openingModel || ctx.indexingNwdLinks) return;
    const { code, focus, reveal, revision } = ctx.deferredTag;
    ctx.deferredTag = undefined;
    if (revision !== ctx.selectionRevision || ctx.activeTag?.code !== code) return;
    if (ctx.modelReady && (ctx.nwdTagLocations.has(code) || ctx.nwdRegistryMatches.has(code))) {
      void chooseTag(code, focus, reveal);
    } else {
      ctx.renderCard();
      ctx.showModel({ focus });
    }
  }

  async function chooseGeometry(guid, mods = {}) {
    if (ctx.clearingScene) return;
    if (ctx.linkingTagCode) {
      const code = ctx.linkingTagCode;
      ctx.linkingTagCode = null;
      try {
        await ctx.write('/api/tags/' + encodeURIComponent(code) + '/geometry', 'POST', { globalId: guid });
        const { tags: latest } = await ctx.read('/api/tags');
        ctx.setRegistry(latest);
        ctx.renderTree();
        await chooseTag(code, true, true);
        ctx.selectionStatus.textContent = t('main.objectLinkedTo', { guid, code });
        ctx.toaster.show(t('main.linkSaved', { code }));
      } catch (error) {
        ctx.selectionStatus.textContent = error.message;
      }
      return;
    }
    const location = ctx.viewer?.getNwdLocation(guid);
    const multi = mods.ctrlKey || mods.metaKey || mods.shiftKey;
    if (location) {
      await ctx.selectNwdLocation(location, { multi });
      return;
    }
    if (!ctx.tagByGuid.has(guid) || (multi && (ctx.bulkSearchGeometry?.revision === ctx.selectionRevision ||
        ctx.tagByGuid.get(guid).geometryIds.length > 1))) {
      const ids = new Set(multi ? ctx.selectedGeometryIds() : []);
      if (ids.has(guid)) ids.delete(guid);
      else ids.add(guid);
      if (ids.size) ctx.selectSceneRectangle([...ids], false);
      else ctx.resetSelection({ overview:false });
      return;
    }
    const revision = ++ctx.selectionRevision;
    try {
      const { code } = await ctx.read('/api/geometry/' + encodeURIComponent(guid));
      if (revision !== ctx.selectionRevision) return;
      if (multi) {
        if (!ctx.checkedSelection) {
          ctx.checkedSelection = new Set(ctx.activeTag ? [ctx.activeTag.code] : []);
        }
        const next = !ctx.checkedSelection.has(code);
        ctx.toggleManualTag(code, next);
        ctx.toaster.show(next ? t('main.addedToSelection', { code, count: ctx.checkedSelection.size }) : t('main.removedFromSelection', { code }));
        return;
      }
      await chooseTag(code, false, true);
      if (ctx.activeTag?.code === code && !ctx.checkedSelection && !ctx.checkedNwd.size && ctx.activeTag.geometryIds.length > 1) {
        ctx.bulkSearchGeometry = { revision:ctx.selectionRevision, ids:[guid], source:'pick' };
        ctx.showModel();
      }
    } catch (error) {
      if (revision === ctx.selectionRevision) ctx.selectionStatus.textContent = error.message;
    }
  }

  return {
    chooseGeometry, chooseTag, resolveDeferredTag
  };
}
