import { setI18nText, t } from '../i18n.js';
import { matchesExportedNode, modelsForNwdRow } from '../../core/excel/excel-nwd-workbook.mjs';
import { nwdModelKey } from '../../core/ifc/model-colors.mjs';
import { mergeNwdTagMatches } from '../../core/nwd/nwd-tag-matcher.mjs';
import { resultBadge } from '../project-search.js';
import { nwdFields } from '../soma-card.js';
import { isNwdMemoryError } from '../nwd-geometry-budget.js';
import { button, element, groupNwdRanges, nwdCheckState, nwdNodeIcon, nwdRefKey, rows, treeEyeIcon } from './dom-helpers.js';

export function createNwdWorkspaceController(ctx) {
  const { get } = ctx;
  let nwdBindingRevision = 0;

  function registryNwdGuids(code) {
    const linked = (ctx.nwdRegistryMatches.get(code) ?? []).flatMap(({ guids }) => guids);
    const location = ctx.nwdTagLocations.get(code);
    if (!location || !isCurrentNwdView(location.view)) return linked;
    const { view, nodeId } = location;
    const active = ctx.activeNwd;
    const native = active?.view === view && active.node.id === nodeId
      ? active.guids
      : ctx.viewer.loadedNwdGuids(view.session, nodeId);
    return linked.length ? [...new Set([...linked, ...native])] : native;
  }

  async function loadRegistryNwdGeometry(codes, current) {
    const targets = new Set();
    for (const code of codes) {
      const match = ctx.importedNwdMatches.get(code);
      const candidate = match?.candidates[match.selected];
      if (candidate?.parts && ![...ctx.nwdTreeViews.values()].some((v) => v.filename === candidate.model)) targets.add(candidate.model);
    }
    for (const code of codes) for (const binding of ctx.tagsByCode.get(code)?.nwdBindings || []) {
      if (binding.refs.length && ![...ctx.nwdTreeViews.values()].some((v) => v.filename === binding.model)) targets.add(binding.model);
    }
    if (targets.size && ctx.modelReady && !ctx.openingModel) {
      for (const filename of targets) {
        const target = ctx.availableModels.find((m) => m.filename === filename);
        if (target && current()) await ctx.addFederatedModel(target, { link: false });
      }
      if (current()) await syncNwdTagBindings();
    }
    const byView = new Map();
    for (const code of codes) {
      for (const { view, ids, guids } of ctx.nwdRegistryMatches.get(code) ?? []) {
        if (!isCurrentNwdView(view) || guids.every((guid) => ctx.viewer.hasGeometry(guid))) continue;
        if (!byView.has(view)) byView.set(view, []);
        byView.get(view).push(...ids);
      }
    }
    for (const [view, ids] of byView) {
      if (!current() || !isCurrentNwdView(view)) return;
      const plan = await ctx.viewer.nwdSearchGeometry(view.session, undefined, [], ids);
      if (plan.overLimit) throw new Error(t('nwdWorkspace.limitFreeForModel', { filename: view.filename }));
      await ctx.viewer.loadNwdSearchGeometry(view.session, plan, current, ctx.report ? 0 : ctx.nextScenePreviewGeneration());
      if (current() && isCurrentNwdView(view)) await refreshNwdGeometryRows(view);
    }
  }

  function nwdNodeRef(view, node) {
    return {
      model: view.filename,
      size: view.session.size,
      id: node.id,
      name: node.name,
      end: node.end,
      ...(view.session.contentHash && { revision: view.session.contentHash })
    };
  }

  async function openExcelNwdRow(kind, values, related, current) {
    if (related.length > 1) throw new Error(t('nwdWorkspace.duplicateExportRows'));
    return showNwdSourceNode(values[0], values[1], current, (node) => matchesExportedNode(kind, values, node) &&
      related.every((record) => matchesExportedNode('objects', record, node)));
  }

  async function showNwdSourceNode(file, id, current, matches, { allowEmpty = false, parts } = {}) {
    await ctx.openingProject;
    if (!current()) return;
    if (ctx.linkingTagCode) throw new Error(t('nwdWorkspace.finishLinking'));
    const models = modelsForNwdRow(file, ctx.availableModels.filter((m) => ['nwd', 'nwc', 'nwf'].includes(m.format)));
    if (!models.length) throw new Error(t('nwdWorkspace.addModelToProject', { file }));
    if (models.length > 1) throw new Error(t('nwdWorkspace.multipleModels'));
    const model = models[0];
    const getView = () => [...ctx.nwdTreeViews.values()].find((v) => v.session.modelKey === model.url);
    if (!getView()) {
      if (!await ctx.addFederatedModel(model, { link: false })) throw new Error(t('nwdWorkspace.openLayerFailed', { name: model.name }));
      if (!current()) return;
    }
    const view = getView();
    if (!view) throw new Error(t('nwdWorkspace.originalTreeUnavailable'));
    const stillCurrent = () => {
      if (!current()) return false;
      if (!isCurrentNwdView(view)) throw new Error(t('nwdWorkspace.layerClosed'));
      return true;
    };
    const [exported] = await ctx.viewer.exportNwdNodes(view.session, [id]);
    if (!stillCurrent()) return;
    if (!matches(exported, view)) throw new Error(t('nwdWorkspace.rowMismatch'));
    const [node] = await ctx.viewer.nwdStates(view.session, [id], true);
    if (!stillCurrent()) return;
    if (!node.totalCount) {
      if (!allowEmpty) throw new Error(t('nwdWorkspace.nodeWithoutGeometry'));
      ctx.openCatalogSection('tree');
      await selectNwdLocation({ session: view.session, nodeId: id }, { reveal: true, current });
      return;
    }
    if (parts) {
      const [selection] = await view.session.worker.call('nwRevisionGeometry', { rows: [{ code: '', ids: parts }] });
      if (!stillCurrent()) return;
      if (selection.guids.length !== parts.length) throw new Error(t('nwdWorkspace.assemblyChanged'));
      const plan = await ctx.viewer.nwdSearchGeometry(view.session, undefined, [], selection.ids);
      if (plan.overLimit) throw new Error(t('nwdWorkspace.noGeometryLimit'));
      await ctx.viewer.loadNwdSearchGeometry(view.session, plan, stillCurrent, ctx.nextScenePreviewGeneration());
      if (!stillCurrent()) return;
      await refreshNwdGeometryRows(view);
      if (!stillCurrent()) return;
      ctx.resetSelection({ overview: false });
      ctx.resetSections();
      ctx.viewer.setModelVisibility(model.url, true);
      ctx.showModel();
      const display = ctx.viewer.present(selection.guids, { isolate: true, showShell: true });
      if (display.picked !== parts.length) throw new Error(t('nwdWorkspace.showAssemblyFailed'));
      ctx.viewer.fit(selection.guids, { resetDirection: true });
      ctx.selectionStatus.textContent = t('nwdWorkspace.previewDetails', { count: display.picked });
      if (ctx.compactMode) ctx.setDrawer('none');
      return;
    }
    if (node.loadedCount < node.totalCount) {
      const plan = await ctx.viewer.nwdSearchGeometry(view.session, undefined, [id], []);
      if (!stillCurrent()) return;
      if (plan.overLimit) throw new Error(t('nwdWorkspace.nodeGeometryExceedsLimit'));
      await ctx.viewer.loadNwdSearchGeometry(view.session, plan, stillCurrent, ctx.report ? 0 : ctx.nextScenePreviewGeneration());
      if (!stillCurrent()) return;
      await refreshNwdGeometryRows(view);
    }
    const { guids } = await ctx.viewer.nwdSelection(view.session, id);
    if (!stillCurrent()) return;
    if (!guids.length || !guids.every((guid) => ctx.viewer.hasGeometry(guid))) throw new Error(t('nwdWorkspace.nodeGeometryNotLoaded'));
    const selected = new Set(guids);
    if (ctx.viewer.getLoadedModels().some((layer) => layer.key === model.url && !layer.visible)) {
      ctx.viewer.setModelVisibility(model.url, true);
    }
    for (const guid of guids) {
      view.hidden.delete(guid);
      ctx.hiddenGeometry.delete(guid);
    }
    for (const code of ctx.hiddenCodes) {
      if ([...(ctx.tagsByCode.get(code)?.geometryIds ?? []), ...registryNwdGuids(code)].some((guid) => selected.has(guid))) {
        ctx.hiddenCodes.delete(code);
      }
    }
    ctx.resetSelection({ overview: false });
    ctx.resetSections();
    await selectNwdLocation({ session: view.session, nodeId: id }, { focus: true, reveal: true, current });
    if (!stillCurrent()) return;
    if (ctx.activeNwd?.view !== view || ctx.activeNwd.node.id !== id) throw new Error(t('nwdWorkspace.selectNodeFailed'));
    if (ctx.compactMode) ctx.setDrawer('none');
  }

  function nwdRangesFor(view) {
    return ctx.checkedNwdRanges.get(nwdModelKey({ model: view.filename, size: view.session.size })) ?? [];
  }

  function setCheckedNwd(refs = []) {
    ctx.checkedNwd = new Map(refs.map((ref) => [nwdRefKey(ref), ref]));
    ctx.checkedNwdRanges = groupNwdRanges(ctx.checkedNwd.values());
    ctx.checkedNwdGuids = [];
  }

  function setNwdMatches(matches) {
    ctx.importedNwdMatches = new Map(matches.map(({ code, ...value }) => [code, value]));
    ctx.nwdMatchReview.update(matches);
    ctx.syncModelPanel();
  }

  async function matchImportedNwdTags(registry, branch, previewOnly = false) {
    const previous = ctx.importedNwdMatches;
    const views = [...ctx.nwdTreeViews.values()];
    const codes = registry.filter(({ code, geometryIds }) => !geometryIds.length && previous.get(code)?.selected == null)
      .map(({ code }) => code);
    const merged = new Map();
    if (views.length && codes.length) {
      const assertCurrent = () => {
        if (previous !== ctx.importedNwdMatches || views.some((view) => !isCurrentNwdView(view))) {
          throw new DOMException(t('nwdWorkspace.modelChanged'), 'AbortError');
        }
      };
      const byView = await Promise.all(views.map(({ session }) => ctx.viewer.matchImportedNwdTags(session, codes, branch, 'name')));
      assertCurrent();
      const named = new Set(byView.flatMap((matches) => matches.filter((match) => match.score === 0).map((match) => match.code)));
      const remaining = codes.filter((code) => !named.has(code));
      if (remaining.length) {
        const found = await Promise.allSettled(views.map(({ session }) =>
          ctx.viewer.matchImportedNwdTags(session, remaining, branch, 'properties')));
        assertCurrent();
        const complete = found.every(({ status }) => status === 'fulfilled');
        const failed = [];
        for (const [index, result] of found.entries()) {
          if (result.status === 'rejected') {
            failed.push(views[index].filename);
            continue;
          }
          for (const match of result.value) {
            if (!complete) for (const candidate of match.candidates) candidate.safe = false;
            byView[index].push(match);
          }
        }
        if (failed.length) {
          for (const matches of byView) {
            for (const match of matches) if (match.score !== 0) {
              for (const candidate of match.candidates) candidate.safe = false;
            }
          }
          ctx.toaster.show(t('nwdWorkspace.readPropertiesFailed', { names: failed.join(', ') }));
        }
      }
      for (const [index, matches] of byView.entries()) {
        const view = views[index];
        for (const { code, score, count, candidates } of matches) {
          const next = {
            code,
            score,
            count,
            candidates: candidates.map((candidate) => ({
              ...candidate,
              model: view.filename,
              size: view.session.size,
              revision: view.session.contentHash,
              scope: branch || t('nwdWorkspace.entireModel')
            }))
          };
          merged.set(code, mergeNwdTagMatches(merged.get(code), next));
        }
      }
      const key = (ref) => JSON.stringify([ref.model, ref.size, ref.id]);
      const claimed = new Map();
      const claim = (candidateKey) => {
        claimed.set(candidateKey, (claimed.get(candidateKey) || 0) + 1);
      };
      for (const item of merged.values()) {
        for (const ref of item.candidates) if (ref.safe) claim(key(ref));
      }
      for (const match of previous.values()) {
        if (match.selected == null) continue;
        claim(key(match.candidates[match.selected]));
      }
      const importing = new Set(codes);
      for (const [code, { view, nodeId }] of ctx.nwdTagLocations) {
        if (!importing.has(code) && !previous.has(code)) {
          claim(key({ model: view.filename, size: view.session.size, id: nodeId }));
        }
      }
      const proposals = [...merged.values()].map(({ code, count, candidates }) => {
        const claimCount = claimed.get(key(candidates[0]));
        return {
          code,
          count,
          candidates,
          selected: count === 1 && candidates[0].safe && claimCount === 1 ? 0 : null
        };
      });
      if (previewOnly) return proposals;
      return applyNwdProposals(registry, proposals);
    }
    return previewOnly ? [] : applyNwdProposals(registry, []);
  }

  async function applyNwdProposals(registry, proposals) {
    if (proposals.length) {
      const { matches } = await ctx.write('/api/nwd-tag-matches', 'POST', { matches: proposals });
      setNwdMatches(matches);
      await syncNwdTagBindings();
    }
    const found = new Set();
    let linked = 0, pending = 0;
    for (const { code } of registry) {
      const match = ctx.importedNwdMatches.get(code);
      if (!match) continue;
      found.add(code);
      if (match.selected == null) pending++;
      else linked++;
    }
    return { linked, pending, found };
  }

  async function syncNwdTagBindings() {
    const revision = ++nwdBindingRevision;
    const views = [...ctx.nwdTreeViews.values()];
    if (!views.length) {
      ctx.indexingNwdLinks = false;
      ctx.nwdTagLocations.clear();
      ctx.nwdRegistryMatches.clear();
      ctx.unverifiedNwdCodes = new Set(ctx.tags.filter((t) => t.nwdBranch || ctx.importedNwdMatches.has(t.code)).map((t) => t.code));
      ctx.excelTables.refreshGeometry();
      ctx.datasetWorkspace.refreshCoverage();
      return;
    }
    ctx.indexingNwdLinks = true;
    const key = (name) => name?.trim().normalize('NFC');
    const names = [...new Set(ctx.tags.map((tag) => key(tag.code)).filter(Boolean))].sort();
    const namesKey = JSON.stringify(names);
    try {
      const results = await Promise.all(views.map(async (view) => {
        const inManagedModel = (tag) => tag.nwdBindings?.some((b) => b.models.includes(view.filename));
        const registryRows = ctx.report ? [] : ctx.tags.filter((tag) => !inManagedModel(tag) && tag.nwdBranch && (tag.nwdName || tag.category === '\u0427\u0430\u0441\u0442\u0438\u0447\u043d\u043e\u0435'))
          .map((tag) => ({ code: tag.code, name: tag.nwdName, branch: tag.nwdBranch, kind: tag.category }));
        const managed = ctx.tags.flatMap((t) => (t.nwdBindings || [])
          .filter((b) => b.model === view.filename && b.revision === view.session.contentHash && b.refs.length)
          .map((b) => ({ code: t.code, ids: b.refs.map((ref) => ref.id) })));
        const registryKey = JSON.stringify([registryRows, managed]);
        if (view.nameKey !== namesKey) {
          view.nameKey = namesKey;
          view.nameMatches = ctx.viewer.matchNwdNames(view.session, names).then((matches) => new Map(matches)).catch((error) => {
            if (view.nameKey === namesKey) view.nameKey = undefined;
            throw error;
          });
        }
        if (view.registryKey !== registryKey) {
          view.registryKey = registryKey;
          view.registryMatches = Promise.all([
            registryRows.length ? ctx.viewer.registryNwdNodes(view.session, registryRows) : [],
            managed.length ? view.session.worker.call('nwRevisionGeometry', { rows: managed }) : []
          ]).then((groups) => groups.flat()).catch((error) => {
            if (view.registryKey === registryKey) view.registryKey = undefined;
            throw error;
          });
        }
        const selected = [];
        for (const [code, match] of ctx.importedNwdMatches) {
          const ref = match.candidates[match.selected];
          if (ref?.model === view.filename && ref.size === view.session.size && !inManagedModel(ctx.tagsByCode.get(code) || {})) selected.push([code, ref]);
        }
        const verified = selected.length ? view.session.worker.call('nwVerifySelections', { candidates: selected }) : [];
        const [byName, byRegistry, valid] = await Promise.all([view.nameMatches, view.registryMatches, verified]);
        const groups = selected.filter(([code, ref]) => ref.parts && valid.includes(code))
          .map(([code, ref]) => ({ code, ids: ref.parts }));
        if (!groups.length) return [byName, byRegistry, valid];
        const picked = await view.session.worker.call('nwRevisionGeometry', { rows: groups });
        const keys = new Set(groups.map((row) => row.code));
        return [byName, [...byRegistry.filter((row) => !keys.has(row.code)), ...picked], valid.filter((code) => !keys.has(code))];
      }));
      if (revision !== nwdBindingRevision) return;
      const indexes = results.map(([namesList]) => namesList);
      const registry = new Map();
      for (const [index, [, matches]] of results.entries()) {
        const view = views[index];
        view.registryGuids = new Set(matches.flatMap(({ guids }) => guids));
        for (const { code, ids, guids } of matches) {
          if (!ids.length) continue;
          if (!registry.has(code)) registry.set(code, []);
          registry.get(code).push({ view, ids, guids });
        }
      }
      const unverified = new Set();
      for (const tag of ctx.tags) {
        if (tag.nwdBindings?.length) {
          if (!registry.has(tag.code) && tag.nwdBindings.some((b) => b.status !== 'missing' ||
            !views.some((v) => v.filename === b.model && v.session.contentHash === b.revision))) unverified.add(tag.code);
          continue;
        }
        if (!tag.nwdBranch || tag.nwdExpected == null) continue;
        const count = (registry.get(tag.code) || []).reduce((sum, entry) => sum + entry.ids.length, 0);
        if (count !== tag.nwdExpected) {
          unverified.add(tag.code);
          registry.delete(tag.code);
        }
      }
      for (const view of views) {
        view.registryGuids.clear();
        view.registryTagByGuid = new Map();
      }
      for (const [code, entries] of registry) {
        for (const { view, guids } of entries) for (const guid of guids) {
          view.registryGuids.add(guid);
          const owner = view.registryTagByGuid.get(guid);
          view.registryTagByGuid.set(guid, owner === undefined || owner?.code === code ? ctx.tagsByCode.get(code) : null);
        }
      }
      const confirmedViews = new Map();
      for (const [i, result] of results.entries()) {
        for (const code of result[2]) confirmedViews.set(code, views[i]);
      }
      const merged = new Map();
      const unique = (name, tag) => {
        let found;
        for (const [idx, index] of indexes.entries()) {
          if (tag.nwdBindings?.some((b) => b.models.includes(views[idx].filename))) continue;
          if (!index.has(name)) continue;
          const nodeId = index.get(name);
          if (nodeId == null || found) return null;
          const view = views[idx];
          found = { view, session: view.session, nodeId };
        }
        return found;
      };
      for (const view of views) view.tagByNode.clear();
      const explicit = new Map();
      for (const tag of ctx.tags) {
        const direct = tag.geometryIds.map(nwdLocationFor).filter((loc) => loc &&
          !tag.nwdBindings?.some((b) => b.models.includes(ctx.nwdTreeViews.get(loc.session)?.filename)));
        const first = direct[0];
        if (first && (!ctx.report || direct.length === tag.geometryIds.length) &&
            direct.every(({ session, nodeId }) => session === first.session && nodeId === first.nodeId)) {
          explicit.set(tag.code, { ...first, view: ctx.nwdTreeViews.get(first.session) });
        }
        if (!explicit.has(tag.code)) {
          const match = ctx.importedNwdMatches.get(tag.code);
          const ref = match?.candidates[match.selected];
          const view = confirmedViews.get(tag.code);
          if (view) explicit.set(tag.code, { view, session: view.session, nodeId: ref.id });
        }
      }
      for (const tag of [...ctx.tags.filter(({ code }) => explicit.has(code)), ...ctx.tags.filter(({ code }) => !explicit.has(code))]) {
        if (ctx.report && tag.geometryIds.length > 1 && !explicit.has(tag.code)) continue;
        const reviewed = ctx.importedNwdMatches.get(tag.code);
        if (reviewed?.candidates[reviewed.selected]?.parts && registry.has(tag.code)) continue;
        if (!explicit.has(tag.code) && !tag.nwdBindings?.length && ctx.importedNwdMatches.has(tag.code)) {
          unverified.add(tag.code);
          continue;
        }
        if (!explicit.has(tag.code) && tag.nwdBranch && !registry.has(tag.code)) continue;
        const location = explicit.get(tag.code) ?? unique(key(tag.code), tag);
        if (location === null) unverified.add(tag.code);
        if (!location?.view || location.view.tagByNode.has(location.nodeId)) continue;
        location.view.tagByNode.set(location.nodeId, tag);
        merged.set(tag.code, location);
      }
      ctx.nwdTagLocations = merged;
      ctx.nwdRegistryMatches = registry;
      ctx.unverifiedNwdCodes = unverified;
      ctx.modelLinksUnavailable = false;
      for (const view of views) {
        for (const row of view.searchResults?.rows.values() ?? []) row.paint();
      }
      if (ctx.checkedNwd.size) ctx.renderSelection();
      if (ctx.checkedNwd.size || ctx.checkedSelection?.size) void refreshCheckedNwd();
    } catch (error) {
      if (revision === nwdBindingRevision && error.name !== 'AbortError') {
        ctx.modelLinksUnavailable = true;
        ctx.toaster.show(t('nwdWorkspace.matchTagsFailed', { message: error.message }));
      }
    } finally {
      if (revision === nwdBindingRevision) {
        ctx.indexingNwdLinks = false;
        ctx.renderTree();
        ctx.excelTables.refreshGeometry();
        ctx.datasetWorkspace.refreshCoverage();
        ctx.resolveDeferredTag();
      }
    }
  }

  async function refreshCheckedNwd({ load = false, focus = false } = {}) {
    const revision = ctx.selectionRevision;
    const views = [...ctx.nwdTreeViews.values()];
    const findView = (ref) => views.find(({ filename, session }) => filename === ref.model && session.size === ref.size);
    const unresolved = new Map();
    for (const ref of ctx.checkedNwd.values()) {
      if (ref.end != null) continue;
      const view = findView(ref);
      if (!view) continue;
      if (!unresolved.has(view)) unresolved.set(view, []);
      unresolved.get(view).push(ref);
    }
    const targets = new Map();
    for (const code of ctx.checkedSelection ?? []) {
      const location = ctx.nwdTagLocations.get(code);
      if (!location || !isCurrentNwdView(location.view)) continue;
      const { view, nodeId: id } = location;
      targets.set(nwdRefKey({ model: view.filename, size: view.session.size, id }), { view, id });
    }
    const geometry = new Set();
    try {
      for (const [view, refs] of unresolved) {
        const nodes = await ctx.viewer.nwdStates(view.session, refs.map(({ id }) => id), true);
        if (revision !== ctx.selectionRevision || !isCurrentNwdView(view)) return;
        for (const [index, ref] of refs.entries()) {
          const node = nodes[index];
          if (node?.name === ref.name) ctx.checkedNwd.set(nwdRefKey(ref), { ...ref, end: node.end });
          else ctx.checkedNwd.delete(nwdRefKey(ref));
        }
      }
      if (unresolved.size) {
        ctx.checkedNwdRanges = groupNwdRanges(ctx.checkedNwd.values());
        ctx.renderSelection();
      }
      if (ctx.report && load && ctx.checkedSelection?.size) await ctx.report.loadCodes([...ctx.checkedSelection]);
      if (load && ctx.checkedSelection?.size) {
        await loadRegistryNwdGeometry(ctx.checkedSelection, () => revision === ctx.selectionRevision);
      }
      for (const { view, id } of targets.values()) {
        if (revision !== ctx.selectionRevision || !isCurrentNwdView(view)) return;
        let result = await ctx.viewer.nwdSelection(view.session, id, true);
        const node = result.path.at(-1);
        if (!node) continue;
        if (load && node.loadedCount < node.totalCount && revision === ctx.selectionRevision && !view.busy) {
          setNwdGeometryBusy(view, true);
          try {
            await ctx.viewer.loadNwdGeometry(view.session, { subtree: id, preview: ctx.report ? 0 : ctx.nextScenePreviewGeneration() });
            result = await ctx.viewer.nwdSelection(view.session, id);
            if (isCurrentNwdView(view)) await refreshNwdGeometryRows(view);
          } finally {
            if (isCurrentNwdView(view)) setNwdGeometryBusy(view, false);
          }
        }
        for (const guid of result.guids) geometry.add(guid);
      }
      if (revision !== ctx.selectionRevision) return;
      if (ctx.checkedNwd.size) {
        const rangesByModel = new Map(views.map((view) => [view.session.modelKey, nwdRangesFor(view)]));
        for (const guid of ctx.viewer.checkedNwdGuids((modelKey, id) =>
          nwdCheckState(rangesByModel.get(modelKey) ?? [], id))) geometry.add(guid);
      }
      ctx.checkedNwdGuids = [...geometry];
      ctx.syncTree();
      ctx.showModel({ focus });
    } catch (error) {
      if (revision === ctx.selectionRevision && error.name !== 'AbortError') ctx.toaster.show(t('nwdWorkspace.showSelectionFailed', { message: error.message }));
    }
  }

  function toggleNwdSelection(view, node, enabled) {
    const ref = nwdNodeRef(view, node);
    const modelKey = nwdModelKey(ref);
    let ancestor;
    for (const [key, other] of ctx.checkedNwd) {
      if (nwdModelKey(other) !== modelKey) continue;
      if (other.id >= ref.id && other.id <= ref.end) ctx.checkedNwd.delete(key);
      else if (other.id < ref.id && other.end >= ref.id && (!ancestor || other.id > ancestor.id)) ancestor = other;
    }
    const inherited = Boolean(ancestor && !ancestor.excluded);
    if (enabled !== inherited) {
      ctx.checkedNwd.set(nwdRefKey(ref), enabled ? ref : { ...ref, excluded: true });
    }
    if (!enabled && ctx.checkedSelection?.size) {
      const direct = ctx.tagByGuid.get(node.guid);
      if (direct) ctx.checkedSelection.delete(direct.code);
      for (const [id, tag] of view.tagByNode) {
        if (id >= ref.id && id <= ref.end) ctx.checkedSelection.delete(tag.code);
      }
    }
    ctx.checkedNwdRanges = groupNwdRanges(ctx.checkedNwd.values());
    ctx.finishManualSelection();
  }

  get('show-nwd-search-branches').addEventListener('click', showNwdSearchBranches);

  async function showNwdSearchBranches() {
    const action = get('show-nwd-search-branches');
    const status = get('nwd-branch-status');
    const query = ctx.search.value.trim();
    const views = [...ctx.nwdTreeViews.values()];
    if (!query || !views.length || action.disabled) return;
    if (views.some((view) => view.busy)) {
      status.textContent = t('nwdWorkspace.waitGeometrySwitch');
      return;
    }
    const current = () => ctx.nwdTreeViews.size === views.length && views.every(isCurrentNwdView);
    status.textContent = t('nwdWorkspace.checkingBranches');
    action.disabled = true;
    for (const view of views) setNwdGeometryBusy(view, true);
    let started = false;
    try {
      const plans = await Promise.all(views.map(({ session }) => ctx.viewer.findNwdBranches(session, query)));
      if (!current()) return;
      const branchCount = plans.reduce((sum, { branches }) => sum + branches, 0);
      if (!branchCount) {
        status.textContent = t('nwdWorkspace.noMatchingBranches');
        return;
      }
      const oversized = plans.findIndex(({ triangles }, index) => triangles > views[index].session.branchCap);
      if (oversized !== -1) {
        status.textContent = t('nwdWorkspace.branchTooLarge', { triangles: ctx.nwdNumber.format(plans[oversized].triangles), limit: ctx.nwdNumber.format(views[oversized].session.branchCap) });
        return;
      }
      const triangles = plans.reduce((sum, plan) => sum + plan.triangles, 0);
      const elements = plans.reduce((sum, plan) => sum + plan.elements, 0);
      const nwdKeys = new Set(views.map(({ session }) => session.modelKey));
      for (const { key } of ctx.viewer.getLoadedModels()) {
        if (nwdKeys.has(key)) continue;
        ctx.federatedUrls.delete(key);
        ctx.viewer.unloadModel(key);
      }
      if (!nwdKeys.has(ctx.activeModelUrl)) {
        ctx.activeModelUrl = views[plans.findIndex(({ branches }) => branches > 0)].session.modelKey;
        const select = get('ifc-model-select');
        if (select) select.value = ctx.activeModelUrl;
      }
      ctx.renderFederationList();
      started = true;
      status.textContent = t('nwdWorkspace.loadingFoundBranches');
      const message = t('nwdWorkspace.loadingFoundBranchesMessage');
      ctx.setSceneProgress(message, 1);
      let completed = 0;
      for (const [index, view] of views.entries()) {
        if (!current()) return;
        const plan = plans[index];
        await ctx.viewer.showNwdBranches(view.session, plan, (loaded) => {
          if (!current()) return;
          ctx.setSceneProgress(message, 1 + Math.floor(98 * (completed + loaded) / triangles));
          updateNwdTreeMeta(view);
        });
        completed += plan.triangles;
      }
      if (!current()) return;
      ctx.hiddenCodes.clear();
      for (const view of views) view.hidden.clear();
      ctx.showShell = true;
      ctx.resetSelection();
      ctx.updateSceneToolsBadge();
      status.textContent = t('nwdWorkspace.branchesAndElements', { branches: ctx.nwdNumber.format(branchCount), elements: ctx.nwdNumber.format(elements) });
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = t('nwdWorkspace.showAllBranchesFailed', { message: error.message });
    } finally {
      if (started && current()) {
        ctx.setSceneProgress('', 100);
        await Promise.allSettled(views.map((view) => refreshNwdGeometryRows(view)));
        ctx.showModel();
      }
      if (!current() || query !== ctx.search.value.trim()) status.textContent = '';
      for (const view of views.filter(isCurrentNwdView)) setNwdGeometryBusy(view, false);
      action.disabled = false;
    }
  }

  function syncNwdTree() {
    const sessions = ctx.viewer?.getNwdSessions().filter((session) => !ctx.cachedNavigationLayers.has(session.modelKey)) ?? [];
    get('nwd-full-extent').hidden = !sessions.length;
    let changed = false;
    for (const [session, view] of ctx.nwdTreeViews) {
      if (sessions.includes(session)) continue;
      clearTimeout(view.searchResults?.timer);
      ctx.nwdTreeViews.delete(session);
      view.section.remove();
      if (ctx.activeNwd?.view === view) {
        ctx.activeNwd = undefined;
        ctx.renderCard();
      }
      changed = true;
    }
    for (const session of sessions) {
      if (ctx.nwdTreeViews.has(session)) continue;
      const section = element('section', undefined, 'tree-group nwd-section');
      const model = ctx.availableModels.find((item) => item.url === session.modelKey);
      const meta = element('span', undefined, 'nwd-info');
      if (sessions.length === 1) meta.id = 'nwd-tree-meta';
      const heading = element('div', undefined, 'nwd-heading');
      const modelName = model?.name || t('nwdWorkspace.nwdModelDefault');
      const body = element('div', undefined, 'nwd-model-body');
      const root = element('div', undefined, 'nwd-root');
      const setExpanded = (expanded) => {
        body.hidden = !expanded;
        modelToggle.setAttribute('aria-expanded', String(expanded));
      };
      const modelToggle = button(undefined, 'nwd-model-toggle', () => setExpanded(body.hidden));
      const arrow = element('span', undefined, 'nwd-model-arrow');
      arrow.setAttribute('aria-hidden', 'true');
      modelToggle.append(arrow, nwdNodeIcon('partition'), element('span', modelName, 'nwd-model-title'));
      heading.append(modelToggle, meta);
      if (session.rcsTiles) {
        const warning = element('p', t('nwdWorkspace.rcsPartial', { count: ctx.nwdNumber.format(session.rcsTiles) }), 'nwd-rcs-warning');
        warning.setAttribute('role', 'status');
        body.append(warning);
      }
      if (session.overBudget) {
        const warning = element('p', t('nwdWorkspace.hugeModelWarning'), 'nwd-rcs-warning');
        warning.setAttribute('role', 'status');
        body.append(warning);
      }
      body.append(root);
      const loadWarning = element('p', undefined, 'nwd-load-warning');
      loadWarning.setAttribute('role', 'alert');
      loadWarning.hidden = true;
      section.append(heading, loadWarning, body);
      setExpanded(true);
      const view = {
        session, section, body, root, meta, setExpanded, loadWarning, filename: model?.filename || session.modelKey,
        rows: new Map(), byGuid: new Map(), tagByNode: new Map(), hidden: new Set(), enabledRoots: new Set(), busy: false
      };
      ctx.nwdTreeViews.set(session, view);
      updateNwdTreeMeta(view);
      void readNwdTreePage(view, root, 0, 0);
      changed = true;
    }
    if (changed) {
      ctx.nwdTagLocations = new Map([...ctx.nwdTagLocations].filter(([, { view }]) => isCurrentNwdView(view)));
      for (const [code, matches] of ctx.nwdRegistryMatches) {
        const current = matches.filter(({ view }) => isCurrentNwdView(view));
        if (current.length) ctx.nwdRegistryMatches.set(code, current);
        else ctx.nwdRegistryMatches.delete(code);
      }
      ctx.renderTree();
      void syncNwdTagBindings();
    }
  }

  function updateNwdTreeMeta(view) {
    const { loadedTriangles, cap } = view.session;
    view.meta.textContent = ctx.nwdNumber.format(loadedTriangles) + ' / ' + ctx.nwdNumber.format(cap);
    view.meta.hidden = true;
    view.section.querySelector('.nwd-model-toggle').title = t('nwdWorkspace.trianglesTooltip', { value: view.meta.textContent });
  }

  function isCurrentNwdView(view) {
    return ctx.nwdTreeViews.get(view.session) === view;
  }

  function renderNwdSearch(view, query, extraIds, geometryOnly = false, attribute) {
    const previous = view.searchResults;
    const filtering = Boolean(query || attribute);
    const signature = filtering ? JSON.stringify([query, extraIds, geometryOnly, attribute]) : '';
    if (signature === (previous?.signature ?? '')) return;
    clearTimeout(previous?.timer);
    previous?.container.remove();
    view.searchResults = undefined;
    view.root.hidden = filtering;
    if (!filtering) {
      if (previous) void ctx.viewer.nwdSearch(view.session, '').catch(() => {});
      return;
    }
    const container = element('div');
    const status = element('p', t('nwdWorkspace.searchingModel'), 'tree-empty');
    status.setAttribute('role', 'status');
    const root = element('div', undefined, 'nwd-root');
    container.append(status, root);
    view.body.append(container);
    view.setExpanded(true);
    const results = { query, extraIds, geometryOnly, attribute, signature, container, root, status, rows: new Map() };
    view.searchResults = results;
    results.timer = setTimeout(() => readNwdSearchTree(view, results), 120);
  }

  async function readNwdSearchTree(view, results) {
    const isCurrent = () => isCurrentNwdTree(view, results);
    if (view.searchRequest) await view.searchRequest.catch(() => {});
    if (!isCurrent()) return;
    const request = ctx.viewer.nwdSearch(view.session, results.query, results.extraIds, results.geometryOnly, results.attribute);
    view.searchRequest = request;
    try {
      const { filterId, count, geometryCount, firstId } = await request;
      if (!isCurrent()) return;
      results.filterId = filterId;
      results.count = count;
      results.geometryCount = geometryCount;
      ctx.updateProjectSearchActions();
      results.status.textContent = count
        ? t('nwdWorkspace.nwdMatches', { count: ctx.nwdNumber.format(count) })
        : t('nwdWorkspace.nwdNoMatches');
      if (count) await readNwdTreePage(view, results.root, 0, 0, undefined, results);
      if (results.attribute && firstId !== null && isCurrent()) {
        const { path } = await ctx.viewer.nwdSelection(view.session, firstId, true, filterId);
        await revealNwdPath(view, path, ctx.selectionRevision, results, false);
      }
    } catch (error) {
      if (!isCurrent()) return;
      results.geometryCount = 0;
      ctx.updateProjectSearchActions();
      results.status.textContent = t('nwdWorkspace.searchFailed', { message: error.message });
    } finally {
      if (view.searchRequest === request) view.searchRequest = undefined;
    }
  }

  function isCurrentNwdTree(view, results) {
    return isCurrentNwdView(view) && (!results || view.searchResults === results);
  }

  function insertNwdRow(view, container, node, results) {
    const index = results?.rows ?? view.rows;
    const existing = index.get(node.id);
    if (existing) {
      if (node.searchMatch) existing.name.classList.add('nwd-search-match');
      return existing;
    }
    const entry = nwdNodeRow(view, node, results);
    index.set(node.id, entry);
    if (!results && node.guid) view.byGuid.set(node.guid, entry);
    const more = container.lastElementChild?.classList.contains('nwd-more') ? container.lastElementChild : null;
    const last = more ? more.previousElementSibling : container.lastElementChild;
    const next = Number(last?.dataset.nwdId) > node.id
      ? [...container.children].find((child) => Number(child.dataset.nwdId) > node.id)
      : more;
    container.insertBefore(entry.wrap, next ?? null);
    return entry;
  }

  async function readNwdTreePage(view, container, parentId, offset, previousButton, results) {
    if (previousButton) previousButton.disabled = true;
    try {
      const { nodes, nextOffset } = await ctx.viewer.nwdTree(view.session, parentId, offset, 200, results?.filterId);
      if (!isCurrentNwdTree(view, results)) return false;
      previousButton?.remove();
      let foundTag = false;
      for (const node of nodes) {
        const tag = ctx.tagByGuid.get(node.guid);
        if (!results && tag && !view.rows.has(node.id) && !ctx.nwdTagLocations.has(tag.code)) foundTag = true;
        const entry = insertNwdRow(view, container, node, results);
        if (!results?.attribute && results?.count === 1 && node.searchAncestor) void entry.expand(true);
      }
      if (foundTag) void syncNwdTagBindings();
      if (nextOffset != null) {
        const more = button(t('nwdWorkspace.showMore'), 'secondary-action nwd-more', () =>
          readNwdTreePage(view, container, parentId, nextOffset, more, results));
        container.append(more);
      }
      syncNwdSelection();
      return true;
    } catch (error) {
      if (previousButton) previousButton.disabled = false;
      if (isCurrentNwdTree(view, results) && error.name !== 'AbortError') ctx.toaster.show(t('nwdWorkspace.expandTreeFailed', { message: error.message }));
      return false;
    }
  }

  async function revealNwdPath(view, path, revision, results, scrollToRow = true) {
    if (!isCurrentNwdTree(view, results)) return;
    view.setExpanded(true);
    let container = results?.root ?? view.root;
    let entry;
    const pending = [];
    for (const node of path) {
      if (entry) pending.push(entry.expand(true));
      entry = insertNwdRow(view, container, node, results);
      container = entry.kids;
    }
    syncNwdSelection();
    await Promise.all(pending);
    if (!scrollToRow || !entry || revision !== ctx.selectionRevision || !isCurrentNwdTree(view, results)) return;
    if (view.searchResults && !results) return;
    const scroll = entry.wrap.closest('.catalog-scroll');
    if (!scroll?.clientHeight) return;
    const item = entry.name.getBoundingClientRect();
    const viewport = scroll.getBoundingClientRect();
    scroll.scrollTop += item.top - viewport.top - (scroll.clientHeight - item.height) / 2;
    const horizontal = view.body.getBoundingClientRect();
    if (item.right > horizontal.right) view.body.scrollLeft += item.right - horizontal.right;
    else if (item.left < horizontal.left) view.body.scrollLeft -= horizontal.left - item.left;
  }

  function nwdLocationFor(guid) {
    const loaded = ctx.viewer?.getNwdLocation(guid);
    if (loaded) return loaded;
    for (const view of ctx.nwdTreeViews.values()) {
      const entry = view.byGuid.get(guid);
      if (entry) return { session: view.session, nodeId: entry.node.id };
    }
    return null;
  }

  async function revealNwdLocation({ session, nodeId }, revision) {
    const view = ctx.nwdTreeViews.get(session);
    if (!view) return;
    try {
      const results = view.searchResults;
      const { path, inSearch } = await ctx.viewer.nwdSelection(session, nodeId, true, results?.filterId);
      if (revision === ctx.selectionRevision) await revealNwdPath(view, path, revision, inSearch ? results : undefined);
    } catch (error) {
      if (revision === ctx.selectionRevision && isCurrentNwdView(view)) {
        ctx.toaster.show(t('nwdWorkspace.showInTreeFailed', { message: error.message }));
      }
    }
  }

  async function selectNwdLocation({ session, nodeId }, { focus = false, reveal = true, multi = false, current = () => true } = {}) {
    const view = ctx.nwdTreeViews.get(session);
    if (!view) return;
    const revision = ++ctx.selectionRevision;
    try {
      const results = view.searchResults;
      const { path, guids, inSearch } = await ctx.viewer.nwdSelection(session, nodeId, true, reveal ? results?.filterId : undefined);
      if (!current() || revision !== ctx.selectionRevision || !isCurrentNwdView(view)) return;
      const node = path.at(-1);
      if (!node) return;
      const byTag = view.registryTagByGuid?.get(node.guid) ?? view.tagByNode.get(nodeId) ?? ctx.tagByGuid.get(node.guid);
      if (ctx.linkingTagCode) {
        if (node.guid && ctx.viewer.hasGeometry(node.guid)) await ctx.chooseGeometry(node.guid);
        else ctx.toaster.show(t('nwdWorkspace.selectWithGeometry'));
        return;
      }
      if (multi) {
        if (!ctx.checkedNwd.size && !ctx.checkedSelection?.size) {
          if (ctx.activeNwd) setCheckedNwd([nwdNodeRef(ctx.activeNwd.view, ctx.activeNwd.node)]);
          else if (ctx.activeTag) ctx.checkedSelection = new Set([ctx.activeTag.code]);
        }
        const checked = nwdCheckState(nwdRangesFor(view), node.id, node.end) === true ||
          (!node.hasChildren && ctx.checkedSelection?.has(byTag?.code));
        toggleNwdSelection(view, node, !checked);
        return;
      }
      const chosen = { view, node, guids, path };
      if (!ctx.checkedNwd.size && !ctx.checkedSelection?.size) {
        ctx.checkedSelection = undefined;
        ctx.activeSetId = undefined;
        ctx.isolated = false;
      }
      if (byTag) {
        await ctx.chooseTag(byTag.code, focus, false, chosen, current);
        if (reveal && ctx.activeNwd === chosen) void revealNwdPath(view, path, ctx.selectionRevision, inSearch ? results : undefined);
        ctx.syncSavedSets();
        return;
      }
      ctx.activeNwd = chosen;
      ctx.activeTag = undefined;
      ctx.activeGroup = undefined;
      ctx.tagLink();
      ctx.syncTree();
      ctx.syncSavedSets();
      ctx.renderSelection();
      ctx.renderCard({ activate: true });
      ctx.showModel({ focus });
      if (reveal) void revealNwdPath(view, path, revision, inSearch ? results : undefined);
      if (ctx.compactMode && ctx.activeDrawer === 'catalog') ctx.setDrawer(node.totalCount ? 'none' : 'detail');
      return true;
    } catch (error) {
      if (revision === ctx.selectionRevision && isCurrentNwdView(view)) ctx.toaster.show(t('nwdWorkspace.selectObjectFailed', { message: error.message }));
    }
  }

  function syncNwdSelection() {
    for (const item of ctx.activeNwdRows) item.removeAttribute('aria-current');
    ctx.activeNwdRows.clear();
    for (const view of ctx.nwdTreeViews.values()) {
      const ranges = nwdRangesFor(view);
      for (const row of nwdGeometryRows(view)) {
        const tag = view.registryTagByGuid?.get(row.node.guid) ?? view.tagByNode.get(row.node.id) ?? ctx.tagByGuid.get(row.node.guid);
        const state = nwdCheckState(ranges, row.node.id, row.node.end);
        row.checkbox.checked = state === true || (state === false && Boolean(ctx.checkedSelection?.has(tag?.code)));
        row.checkbox.indeterminate = state === 'mixed';
        row.updateHint(tag?.code);
      }
    }
    if (ctx.activeNwd) {
      const row = ctx.activeNwd.view.rows.get(ctx.activeNwd.node.id)?.name;
      if (row) ctx.activeNwdRows.add(row);
      const result = ctx.activeNwd.view.searchResults?.rows.get(ctx.activeNwd.node.id)?.name;
      if (result) ctx.activeNwdRows.add(result);
    } else if (ctx.activeTag) {
      for (const view of ctx.nwdTreeViews.values()) {
        for (const guid of ctx.activeTag.geometryIds) {
          const row = view.byGuid.get(guid)?.name;
          if (row) ctx.activeNwdRows.add(row);
        }
      }
    }
    for (const item of ctx.activeNwdRows) item.setAttribute('aria-current', 'true');
    for (const view of ctx.nwdTreeViews.values()) {
      for (const row of nwdGeometryRows(view)) row.paint();
    }
  }

  function renderNwdProperties(selection) {
    const section = element('section', undefined, 'excel-card');
    const body = element('div');
    body.textContent = t('nwdWorkspace.readingProperties');
    section.append(element('h4', t('nwdWorkspace.nwdAttributes')), body);
    ctx.card.append(section);

    selection.properties ??= ctx.viewer.nwdProperties(selection.view.session, selection.node.id);
    void selection.properties.then(({ groups, parent, sourceColors }) => {
      if (!section.isConnected || ctx.activeNwd !== selection) return;
      body.replaceChildren();
      if (sourceColors?.length) {
        const colors = element('div', undefined, 'nwd-source-colors');
        colors.append(element('span', t('nwdWorkspace.colorInNwd')));
        for (const rgba of sourceColors) {
          const hex = '#' + (rgba >>> 8).toString(16).padStart(6, '0').toUpperCase();
          const alpha = rgba & 255;
          const value = element('span', hex + (alpha < 255 ? t('nwdWorkspace.opacitySuffix', { percent: Math.round(100 * (1 - alpha / 255)) }) : ''));
          value.style.setProperty('--source-color', hex);
          colors.append(value);
        }
        body.append(colors);
      }
      if (parent) body.append(element('p', t('nwdWorkspace.parentProperties', { parent }), 'excel-source'));
      if (!groups.length) body.append(element('p', t('nwdWorkspace.noAttributes'), 'excel-source'));
      for (const [index, group] of groups.entries()) {
        const details = element('details', undefined, 'card-extra-details');
        details.open = index === 0;
        details.append(element('summary', group.name || t('nwdWorkspace.properties')), rows(group.properties.map(({ name, value }) =>
          [name || t('nwdWorkspace.property'), value === '' || value == null ? '—' : value]
        )));
        body.append(details);
      }
    }).catch((error) => {
      if (!section.isConnected || ctx.activeNwd !== selection) return;
      body.textContent = t('nwdWorkspace.readAttributesFailed', { message: error.message });
    });
  }

  function renderNwdCard(selection) {
    const { path, node, guids } = selection;
    if (path.length > 1) {
      const breadcrumbs = element('nav', path.slice(0, -1).map((item) => item.name).join(' › '), 'card-breadcrumbs');
      breadcrumbs.setAttribute('aria-label', t('nwdWorkspace.objectPath'));
      ctx.card.append(breadcrumbs);
    }
    const show = button(t('nwdWorkspace.showOnModel'), 'detail-action', () => ctx.viewer.fit(guids));
    show.disabled = !guids.length;
    ctx.card.append(element('h3', node.name), show, rows([
      [t('nwdWorkspace.nwdClass'), node.cls],
      [t('nwdWorkspace.elementsLoaded'), node.totalCount ? t('nwdWorkspace.loadedOf', { loaded: node.loadedCount, total: node.totalCount }) : undefined],
      [t('nwdWorkspace.modelGuid'), node.nativeGuid]
    ]));
    if (!node.totalCount) ctx.card.append(element('p', t('nwdWorkspace.nodeNoGeometryObjects'), 'empty-card'));
    if (ctx.soma.active) ctx.standardCard({ element: JSON.stringify([selection.view.filename, selection.view.session.contentHash, node.id]), category: node.cls },
      () => nwdFields(selection, ctx.viewer));
    else renderNwdProperties(selection);
  }

  function nwdGeometryRows(view) {
    return [...view.rows.values(), ...(view.searchResults?.rows.values() ?? [])];
  }

  function setNwdGeometryBusy(view, busy) {
    view.busy = busy;
    if (busy) view.root.setAttribute('aria-busy', 'true');
    else view.root.removeAttribute('aria-busy');
    for (const row of nwdGeometryRows(view)) row.paint();
  }

  async function refreshNwdGeometryRows(view, extraNodes = []) {
    updateNwdTreeMeta(view);
    const updatedNodes = [...extraNodes, ...nwdGeometryRows(view).map((row) => row.node)];
    const states = await ctx.viewer.nwdStates(view.session, [...new Set(updatedNodes.map(({ id }) => id))]);
    if (!isCurrentNwdView(view)) return;
    const byId = new Map(states.map((state) => [state.id, state]));
    for (const node of updatedNodes) Object.assign(node, byId.get(node.id));
    for (const row of nwdGeometryRows(view)) row.paint();
  }

  function warnIncomplete(view, node) {
    view.incompleteNode = node;
    const params = {
      name: node.name, loaded: ctx.nwdNumber.format(node.loadedCount), total: ctx.nwdNumber.format(node.totalCount)
    };
    setI18nText(view.loadWarning, 'nwdWorkspace.incompleteGeometry', params);
    view.loadWarning.hidden = false;
    ctx.toaster.show(t('nwdWorkspace.incompleteGeometry', params));
  }

  function eyeLoadsBranch(view, node) {
    return !node.loadedCount || (node.loadedCount < node.totalCount && !view.enabledRoots.has(node.id));
  }

  async function changeNwdGeometry(view, node) {
    if (ctx.clearingScene || view.busy || !isCurrentNwdView(view)) return;
    const turnOn = eyeLoadsBranch(view, node);
    if (turnOn) {
      ctx.selectionStatus.textContent = node.totalCount
        ? t('tree.branch.progress', { current: node.loadedCount, total: node.totalCount })
        : t('nwdWorkspace.loadingGeometry');
    }
    setNwdGeometryBusy(view, true);
    try {
      const target = { subtree: node.id };
      if (turnOn) {
        let loaded = node.loadedCount;
        // A simplified mesh can free budget after a batch is committed.
        // Keep loading on the same click until the branch is complete or stalls.
        while (isCurrentNwdView(view)) {
          const stats = await ctx.viewer.loadNwdGeometry(view.session, target);
          if (!isCurrentNwdView(view) || stats?.memoryLimited) break;
          const [state] = await ctx.viewer.nwdStates(view.session, [node.id]);
          if (!state || state.loadedCount <= loaded || state.loadedCount === state.totalCount ||
              view.session.loadedTriangles >= view.session.branchCap) break;
          loaded = state.loadedCount;
          ctx.selectionStatus.textContent = t('tree.branch.progress', { current: loaded, total: state.totalCount });
        }
        view.enabledRoots.add(node.id);
      } else {
        await ctx.viewer.unloadNwdGeometry(view.session, target);
        for (const id of view.enabledRoots) if (id >= node.id && id <= node.end) view.enabledRoots.delete(id);
      }
      if (!isCurrentNwdView(view)) return;
      await refreshNwdGeometryRows(view, [node, ...(ctx.activeNwd?.view === view ? [ctx.activeNwd.node] : [])]);
      if (!isCurrentNwdView(view)) return;
      if (turnOn && node.loadedCount < node.totalCount) warnIncomplete(view, node);
      else if (view.incompleteNode && node.id <= view.incompleteNode.id && node.end >= view.incompleteNode.end) {
        view.incompleteNode = undefined;
        view.loadWarning.hidden = true;
      }
      let focus = false;
      const selection = ctx.activeNwd;
      if (selection?.view === view) {
        const { guids } = await ctx.viewer.nwdSelection(view.session, selection.node.id);
        if (!isCurrentNwdView(view)) return;
        if (selection === ctx.activeNwd) {
          focus = turnOn && !selection.guids.length && guids.length > 0;
          selection.guids = guids;
          ctx.renderCard();
        }
      }
      ctx.syncTree();
      ctx.showModel({ focus });
      if (ctx.checkedNwd.size || ctx.checkedSelection?.size) void refreshCheckedNwd({ focus });
    } catch (error) {
      if (isCurrentNwdView(view) && error.name !== 'AbortError') {
        if (turnOn && (error.code === 'NWD_MEMORY' || isNwdMemoryError(error))) warnIncomplete(view, node);
        else ctx.toaster.show(t('nwdWorkspace.toggleGeometryFailed', { message: error.message }));
      }
    } finally {
      if (isCurrentNwdView(view)) setNwdGeometryBusy(view, false);
    }
  }

  function nwdNodeRow(view, node, results) {
    const wrap = element('div', undefined, 'nwd-branch');
    wrap.dataset.nwdId = node.id;
    const row = element('div', undefined, 'nwd-row');
    const kids = element('div', undefined, 'nwd-children');
    kids.hidden = true;
    const name = button(undefined, 'tag-button nwd-name', (event) => {
      const multi = event.ctrlKey || event.metaKey || event.shiftKey;
      const open = () => selectNwdLocation({ session: view.session, nodeId: node.id }, { focus: true, reveal: false, multi });
      if (multi) void open();
      else void ctx.navigateFromCatalog(open, { section: 'tree', trigger: event.currentTarget });
    });
    name.append(nwdNodeIcon(node.kind), element('span', node.name));
    const nodeTitle = node.cls ? node.name + ' (' + node.cls + ')' : node.name;
    if (node.searchMatch) name.classList.add('nwd-search-match');
    let loading;
    let loadedKids = false;
    const exp = node.hasChildren ? button(undefined, 'tree-toggle nwd-exp', () => expand(kids.hidden)) : null;
    function expand(expanded) {
      if (!exp) return;
      kids.hidden = !expanded;
      exp.setAttribute('aria-expanded', String(expanded));
      exp.setAttribute('aria-label', (expanded ? t('nwdWorkspace.collapseLabel') : t('nwdWorkspace.expandLabel')) + node.name);
      if (expanded && !loadedKids && !loading) {
        loading = readNwdTreePage(view, kids, node.id, 0, undefined, results).then((ok) => {
          loadedKids = ok;
          loading = null;
        });
      }
      return loading;
    }
    const marker = element('span', undefined, 'nwd-exp-placeholder');
    marker.setAttribute('aria-hidden', 'true');
    const label = element('label', undefined, 'tag-check');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
      checkbox.setAttribute('aria-label', t('nwdWorkspace.addToSelection', { name: node.name }));
    checkbox.addEventListener('change', () => toggleNwdSelection(view, node, checkbox.checked));
    label.append(checkbox);
    const content = element('div', undefined, 'nwd-label');
    const stateContainer = element('span', undefined, 'tree-row-states');
    content.append(name, stateContainer);
    let badge;
    row.append(exp || marker, label, content);
    expand(false);

    const toggle = node.totalCount ? button(undefined, 'secondary-action nwd-geometry', () => changeNwdGeometry(view, node)) : null;
    if (toggle) {
      toggle.append(treeEyeIcon());
      row.append(toggle);
    }

    let linkedCode, countHint = '';
    function updateHint(code) {
      linkedCode = code;
      ctx.soma.mark(name, code || '');
      const tagHint = code && code !== node.name ? t('nwdWorkspace.tagSuffix', { code }) : '';
      const title = nodeTitle + tagHint + countHint;
      if (name.title !== title) name.title = title;
    }

    function isNodeHidden() {
      if (!node.loadedCount) return false;
      if (node.guid && (view.hidden.has(node.guid) || ctx.hiddenGeometry.has(node.guid))) return true;
      if (linkedCode && ctx.hiddenCodes.has(linkedCode)) return true;
      if (linkedCode) {
        const linkedGuids = [...(ctx.tagsByCode.get(linkedCode)?.geometryIds ?? []), ...registryNwdGuids(linkedCode)]
          .filter((guid) => ctx.viewer?.hasGeometry?.(guid));
        if (linkedGuids.length && linkedGuids.every((guid) => view.hidden.has(guid) || ctx.hiddenGeometry.has(guid))) return true;
      }
      if (ctx.activeNwd?.view === view && ctx.activeNwd.node.id === node.id && ctx.activeNwd.guids.length) {
        const loadedGuids = ctx.activeNwd.guids.filter((guid) => ctx.viewer?.hasGeometry?.(guid));
        if (loadedGuids.length && loadedGuids.every((guid) => view.hidden.has(guid) || ctx.hiddenGeometry.has(guid))) return true;
      }
      return false;
    }

    function paint() {
      if (results && node.searchMatch) {
        const linked = ctx.tagByGuid.get(node.guid) || view.tagByNode.has(node.id) || view.registryGuids?.has(node.guid);
        const kind = node.totalCount ? (linked ? 'linked' : 'model') : 'data';
        if (badge?.dataset.kind !== kind) {
          const next = resultBadge(kind);
          if (badge) badge.replaceWith(next);
          else content.append(next);
          badge = next;
        }
      }
      const isSelected = name.getAttribute('aria-current') === 'true' || checkbox.checked;
      const isHidden = isNodeHidden();
      const isUnloaded = node.totalCount > 0 && node.loadedCount === 0;
      const isNoLink = (node.totalCount === 0 && !node.hasChildren) || (ctx.tags.length > 0 && !node.hasChildren && !linkedCode);
      row.dataset.selected = String(isSelected);
      row.dataset.hidden = String(isHidden);
      row.dataset.unloaded = String(isUnloaded);
      row.dataset.noLink = String(isNoLink);
      const statePills = [];
      const stateLabels = [];
      const addPill = (cls, key) => {
        const text = t(key);
        const pill = element('span', text, 'tree-state-pill ' + cls);
        pill.dataset.state = cls.replace(/^is-/, '');
        statePills.push(pill);
        stateLabels.push(text);
      };
      if (isSelected) addPill('is-selected', 'tree.selected');
      if (isHidden) addPill('is-hidden', 'tree.hidden');
      if (isUnloaded) addPill('is-unloaded', 'tree.unloaded');
      if (node.loadedCount > 0 && node.loadedCount < node.totalCount) addPill('is-partial', 'nwdWorkspace.incomplete');
      if (isNoLink) addPill('is-unlinked', 'registry.link.none');
      stateContainer.replaceChildren(...statePills);

      const summary = node.hasChildren && node.totalCount
        ? t('nwdWorkspace.loadedElementsSummary', { loaded: ctx.nwdNumber.format(node.loadedCount), total: ctx.nwdNumber.format(node.totalCount) })
        : '';
      countHint = summary ? '\n' + summary : '';
      const descParts = [...stateLabels, ...(summary ? [summary] : [])];
      if (descParts.length) name.setAttribute('aria-description', descParts.join(' · '));
      else name.removeAttribute('aria-description');
      if (toggle && summary) toggle.setAttribute('aria-description', summary);
      updateHint(linkedCode);
      if (!toggle) return;
      const loads = eyeLoadsBranch(view, node);
      const action = (loads ? t('nwdWorkspace.enableVerb') : t('nwdWorkspace.disableVerb')) +
        (node.hasChildren ? t('nwdWorkspace.branchNoun') : t('nwdWorkspace.elementNoun')) + node.name;
      const state = !node.loadedCount ? 'false' : node.loadedCount === node.totalCount ? 'true' : 'mixed';
      toggle.disabled = view.busy;
      toggle.setAttribute('aria-label', action);
      toggle.setAttribute('aria-pressed', state);
      toggle.dataset.loadAction = loads ? t('tree.branch.load', { name: node.name }) : t('tree.branch.unload', { name: node.name });
      toggle.title = toggle.dataset.loadAction + (loads ? t('nwdWorkspace.showOnModelHint') : t('nwdWorkspace.unloadHint')) + countHint;
    }
    const entry = { node, name, checkbox, paint, updateHint, expand, wrap, kids };
    paint();
    wrap.append(row, kids);
    return entry;
  }

  return {
    registryNwdGuids,
    loadRegistryNwdGeometry,
    nwdNodeRef,
    openExcelNwdRow,
    showNwdSourceNode,
    nwdRangesFor,
    setCheckedNwd,
    setNwdMatches,
    matchImportedNwdTags,
    applyNwdProposals,
    syncNwdTagBindings,
    refreshCheckedNwd,
    toggleNwdSelection,
    syncNwdTree,
    updateNwdTreeMeta,
    isCurrentNwdView,
    renderNwdSearch,
    revealNwdPath,
    nwdLocationFor,
    revealNwdLocation,
    selectNwdLocation,
    syncNwdSelection,
    renderNwdCard,
    refreshNwdGeometryRows,
    setNwdGeometryBusy,
    renderNwdProperties,
    nwdGeometryRows
  };
}
