import { t } from '../i18n.js';
import { mergeNwdTagMatches } from '../../core/nwd/nwd-tag-matcher.mjs';

export function createNwdBindings({
  ctx, isCurrentNwdView, setNwdMatches, refreshCheckedNwd, nwdLocationFor
}) {
  let nwdBindingRevision = 0;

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
        const verifiedCodes = new Set(valid);
        const groups = selected.filter(([code, ref]) => ref.parts && verifiedCodes.has(code))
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
        view.registryGuids = new Set();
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

  return {
    matchImportedNwdTags, applyNwdProposals, syncNwdTagBindings
  };
}
