import { exactTagKey } from '../core/catalog/tag-identity.mjs';

const normalize = value => exactTagKey(String(value ?? ''));


function indexRevision(elements, registry, owners) {
  const ids = new Map();
  const codes = new Map();
  for (const { id, tag, name, duplicate } of elements) {
    ids.set(id, duplicate ? 2 : (ids.get(id) ?? 0) + 1);
    const key = [tag, name].map(normalize).find((value) => registry.has(value));
    if (!key || (owners.has(id) && owners.get(id) !== key)) continue;
    if (!codes.has(key)) codes.set(key, new Set());
    codes.get(key).add(id);
  }
  return { ids, codes };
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
    if (before.some((id) => a.ids.get(id) > 1) || after.some((id) => b.ids.get(id) > 1) ||
        (before.length && !geometryIds.some((id) => a.ids.has(id)) && before.length > 1) ||
        candidates.length > Math.max(lost, 1)) {
      status = 'Неоднозначное совпадение';
    } else if (!before.length) {
      status = after.length ? 'Найден в ревизии B' : 'Нет в обеих ревизиях';
    } else if (!lost && !candidates.length) {
      retained++;
      continue;
    } else if (!lost) {
      status = 'Дополнительный кандидат';
    } else if (lost === 1 && candidates.length === 1) {
      status = 'Изменился GlobalId';
    } else if (candidates.length) {
      status = 'Неоднозначное совпадение';
    } else {
      status = same.length ? 'Часть связей потеряна' : 'Нет в ревизии B';
    }
    differences.push({ code, status, before, after });
  }
  return { retained, differences, beforeCount: beforeElements.length, afterCount: afterElements.length };
}
