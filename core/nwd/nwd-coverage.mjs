import { sameAssembly } from './nwd-assembly.mjs';
import { exactTagKey as nameKey } from '../catalog/tag-identity.mjs';

export function verifyNwdSelections(session, candidates, contentHash) {
  const selected = [];
  for (const [code, ref] of candidates) {
    if (ref.revision && ref.revision !== contentHash) continue;
    const node = session.treeNode(ref.id);
    if (!node || node.name !== ref.name || !node.totalCount) continue;
    if (session.treePath(ref.id).map(n => n.name).join(' › ') !== ref.path) continue;
    if (ref.end != null && ref.end !== node.end) continue;
    if (ref.parts && !sameAssembly(session,code,ref)) continue;
    if (ref.end != null && !ref.parts && node.totalCount !== ref.geometry) continue;
    if (ref.scope && ref.scope !== 'Вся модель' && !session.treePath(ref.id).some(n=>n.name.trim().toLowerCase()===ref.scope.trim().toLowerCase())) continue;
    if (ref.property) {
      const info = session.nodeProperties(ref.id);
      if (info.parent || !info.groups.some(group => group.name === ref.property.group &&
        group.properties.some(p => p.name === ref.property.name && p.value === ref.property.value))) continue;
    }
    selected.push(code);
  }
  return selected;
}

// Read-only report. Never expand a reviewed subset to its parent branch.
export function resolveNwdRegistry(session, rows, hash) {
  const result = session.registryNodes(rows);
  if (!rows.some(row=>row.approved)) return result;
  const claims = new Map();
  const conflicts = new Set();
  for (const [i,row] of rows.entries()) {
    const {code,approved:ref} = row;
    if (ref) {
      result[i] = {code,ids:[],guids:[]};
      if (!hash || ref.revision !== hash || !ref.parts || ref.scope !== row.branch ||
          ref.geometry !== row.expected || !verifyNwdSelections(session,[[code,ref]],hash).length) continue;
      const [subset] = session.revisionGeometry([{code,ids:ref.parts}]);
      if (subset.ids.length !== row.expected) continue;
      result[i] = subset;
    }
    for (const id of result[i].ids) {
      if (claims.has(id)) {
        conflicts.add(i);
        conflicts.add(claims.get(id));
      } else claims.set(id,i);
    }
  }
  for (const i of conflicts) if (rows[i].approved) result[i] = {code:rows[i].code,ids:[],guids:[]};
  return result;
}

export function inspectNwdCoverage(session, query, contentHash) {
  const registry = session.registryNodes(query.registry).filter(row => row.ids.length)
    .map(({ code, ids }) => [code, ids.length]);
  const names = session.matchTreeNames(query.names).map(([name, id]) =>
    [name, id === null ? null : session.nodeState(id).totalCount]);
  const selected = verifyNwdSelections(session, query.selected, contentHash);
  const managed = (query.managed || []).map(({code, binding}) => {
    if (binding.revision !== contentHash) return [code, 'review'];
    if (binding.status === 'missing') return [code, 'missing'];
    const refs = binding.refs.map(ref => [code,ref]);
    return [code, refs.length && verifyNwdSelections(session,refs,contentHash).length === refs.length ? 'linked' : 'review'];
  });
  return { registry, names, selected, managed };
}

// Keep only small resolution summaries. Serialize distinct scans so large NWDs never
// coexist here; simultaneous requests for the same revision share the pending result.
export function createNwdCoverageReader(listModels, inspect) {
  const cache = new Map();
  let previous = Promise.resolve();
  return async (tags, matches) => {
    const unresolved = tags.filter(tag => !tag.geometryIds.length);
    const linked = new Set();
    const unverified = new Set();
    if (!unresolved.length) return { linked, unverified };
    const models = await listModels();
    const current = new Set(models.map(m => m.filename));
    for (const key of cache.keys()) if (!current.has(key)) cache.delete(key);
    const decisions = new Map(matches.map(row => [row.code, row]));
    const foundNames = new Map();
    const registered = new Map();
    const managedStatuses = new Map();
    let incomplete = false;
    for (const model of models) {
      const allowed = unresolved.filter(tag => !tag.nwdBindings?.some(b => b.models.includes(model.filename)));
      const allowedCodes = new Set(allowed.map(t=>t.code));
      const registry = allowed.filter(t => t.nwdBranch && (t.nwdName || t.category === 'Частичное'))
        .map(t => ({ code: t.code, name: t.nwdName || '', branch: t.nwdBranch, kind: t.category }));
      const names = [...new Set(allowed.map(t => nameKey(t.code)).filter(Boolean))];
      const managed = unresolved.flatMap(t => (t.nwdBindings || []).filter(b=>b.model===model.filename).map(binding=>({code:t.code,binding})));
      if (!allowed.length && !managed.length) continue;
      if (!model.revision) { incomplete = true; continue; }
      const selected = [];
      for (const { code, candidates, selected: index } of matches) {
        const ref = candidates[index];
        if (allowedCodes.has(code) && ref?.model === model.filename && ref.size === model.sizeBytes) selected.push([code, ref]);
      }
      const query = { registry, names, selected, ...(managed.length && {managed}) };
      const key = JSON.stringify([model.revision, query]);
      let entry = cache.get(model.filename);
      if (entry?.key !== key) {
        const result = previous.then(() => inspect(model, query, key));
        previous = result.catch(() => {});
        entry = { key, result };
        cache.set(model.filename, entry);
      }
      try {
        const result = await entry.result;
        for (const [code, count] of result.registry) registered.set(code, (registered.get(code) || 0) + count);
        const index = new Map(result.names);
        for (const tag of allowed) {
          const name=nameKey(tag.code);
          if (!index.has(name)) continue;
          if (!foundNames.has(tag.code)) foundNames.set(tag.code,new Map());
          const map = foundNames.get(tag.code);
          map.set(name,map.has(name) ? null : index.get(name));
        }
        for (const code of result.selected) linked.add(code);
        for (const [code,status] of result.managed || []) {
          if (status==='linked') linked.add(code);
          if (!managedStatuses.has(code)) managedStatuses.set(code,[]);
          managedStatuses.get(code).push(status);
        }
      } catch {
        incomplete = true;
        if (cache.get(model.filename) === entry) cache.delete(model.filename);
      }
    }
    for (const tag of unresolved) {
      if (linked.has(tag.code)) continue;
      const count = registered.get(tag.code);
      if (count && (tag.nwdExpected == null || count === tag.nwdExpected)) { linked.add(tag.code); continue; }
      if ((!tag.nwdBindings && decisions.has(tag.code)) || incomplete || count || (!tag.nwdBindings && tag.nwdBranch && (!models.length || tag.nwdExpected > 0))) {
        unverified.add(tag.code);
        continue;
      }
      // A branch-qualified registry entry cannot silently fall back to another partition.
      const nameHits = !tag.nwdBranch && foundNames.get(tag.code);
      const countByName = nameHits && nameHits.get(nameKey(tag.code));
      if (countByName === null) unverified.add(tag.code);
      if (countByName > 0) linked.add(tag.code);
      if (tag.nwdBindings && !linked.has(tag.code)) {
        const statuses = managedStatuses.get(tag.code) || [];
        if (statuses.length < tag.nwdBindings.length || statuses.some(s => s !== 'missing')) unverified.add(tag.code);
      }
    }
    return { linked, unverified };
  };
}
