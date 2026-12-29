import { exactTagKey } from '../core/catalog/tag-identity.mjs';

const normalize = value => exactTagKey(String(value ?? ''));


function indexRevision(elements, registry, owners) {
  const ids = new Map();
  const codes = new Map();
  const facts = new Map();
  for (const { id, tag, name, duplicate, sourceId, facts: details } of elements) {
    if (details) facts.set(id, details);
    if (duplicate && sourceId) ids.set(sourceId, 2);
    ids.set(id, duplicate ? 2 : (ids.get(id) ?? 0) + 1);
    const key = [tag, name].map(normalize).find((value) => registry.has(value));
    if (!key || (owners.has(id) && owners.get(id) !== key)) continue;
    if (!codes.has(key)) codes.set(key, new Set());
    codes.get(key).add(id);
  }
  return { ids, codes, facts };
}

export function compareRevisionLinks(tags, beforeElements, afterElements) {
  const registry = new Set(tags.map(({ code }) => normalize(code)));
  const owners = new Map(tags.flatMap(({ code, geometryIds }) => geometryIds.map((id) => [id, normalize(code)])));
  const a = indexRevision(beforeElements, registry, owners);
  const b = indexRevision(afterElements, registry, owners);
  let retained = 0;
  const differences = [];
  for (const { code, geometryIds } of tags) {
    const key = normalize(code);
    const before = geometryIds.filter((id) => a.ids.has(id));
    if (!before.length) before.push(...(a.codes.get(key) ?? []));
    const same = before.filter((id) => b.ids.has(id));
    const namesInB = b.codes.get(key) ?? [];
    const registeredInB = geometryIds.filter((id) => b.ids.has(id));
    const candidates = [...new Set([...registeredInB, ...namesInB])].filter((id) => !same.includes(id));
    const after = [...same, ...candidates];
    const lost = before.length - same.length;
    let status;
    const changes = new Set();
    function compareFacts(oldId, newId) {
      const left = a.facts.get(oldId), right = b.facts.get(newId);
      if (!left && !right) return;
      for (const key of ['shape', 'position', 'attributes', 'classification']) {
        if (left?.[key] == null || right?.[key] == null) changes.add('unverified');
        else if (left[key] !== right[key]) changes.add(key);
      }
    }
    for (const id of same) compareFacts(id, id);
    if (before.some((id) => a.ids.get(id) > 1) || after.some((id) => b.ids.get(id) > 1) ||
        (before.length && !geometryIds.some((id) => a.ids.has(id)) && before.length > 1) ||
        candidates.length > Math.max(lost, 1)) {
      status = '\u041d\u0435\u043e\u0434\u043d\u043e\u0437\u043d\u0430\u0447\u043d\u043e\u0435 \u0441\u043e\u0432\u043f\u0430\u0434\u0435\u043d\u0438\u0435';
    } else if (!before.length) {
      status = after.length ? '\u041d\u0430\u0439\u0434\u0435\u043d \u0432 \u0440\u0435\u0432\u0438\u0437\u0438\u0438 B' : '\u041d\u0435\u0442 \u0432 \u043e\u0431\u0435\u0438\u0445 \u0440\u0435\u0432\u0438\u0437\u0438\u044f\u0445';
    } else if (!lost && !candidates.length) {
      if (!changes.size) {
        retained++;
        continue;
      }
      status = 'Изменились сведения об объекте';
    } else if (!lost) {
      status = '\u0414\u043e\u043f\u043e\u043b\u043d\u0438\u0442\u0435\u043b\u044c\u043d\u044b\u0439 \u043a\u0430\u043d\u0434\u0438\u0434\u0430\u0442';
    } else if (lost === 1 && candidates.length === 1) {
      // An identifier change does not imply that the candidate kept its shape or properties.
      compareFacts(before.find(id => !b.ids.has(id)), candidates[0]);
      status = '\u0418\u0437\u043c\u0435\u043d\u0438\u043b\u0441\u044f GlobalId';
    } else if (candidates.length) {
      status = '\u041d\u0435\u043e\u0434\u043d\u043e\u0437\u043d\u0430\u0447\u043d\u043e\u0435 \u0441\u043e\u0432\u043f\u0430\u0434\u0435\u043d\u0438\u0435';
    } else {
      status = same.length ? '\u0427\u0430\u0441\u0442\u044c \u0441\u0432\u044f\u0437\u0435\u0439 \u043f\u043e\u0442\u0435\u0440\u044f\u043d\u0430' : '\u041d\u0435\u0442 \u0432 \u0440\u0435\u0432\u0438\u0437\u0438\u0438 B';
    }
    differences.push({ code, status, before, after, ...(changes.size && { changes: [...changes] }) });
  }
  return { retained, differences, beforeCount: beforeElements.length, afterCount: afterElements.length };
}
