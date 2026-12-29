import { mergeNwdTagMatches, nwdCodeMatchQuality, nwdIdentityProperty } from './nwd-tag-matcher.mjs';
import { verifyNwdSelections } from './nwd-coverage.mjs';

export function inspectRevision(session, { tags, matches, previous = [], model, verify }) {
  if (verify) return verifyNwdSelections(session, verify, model.sha256);
  const byCode = new Map(tags.map((tag) => [tag.code, new Map()]));
  const legacy = new Map(matches.map((value) => [value.code, value]));
  const prior = new Map(previous.map((row) => [row.code, row.refs]));
  const trusted = new Set();
  function add(code, ref, basis) {
    if (ref.geometry && !byCode.get(code).has(ref.id))
      byCode.get(code).set(ref.id, {
        ...ref,
        basis,
        model: model.model,
        size: model.size,
        revision: model.sha256
      });
  }
  const registry = tags
    .filter((t) => t.nwdBranch && (t.nwdName || t.category === 'Частичное'))
    .map((t) => ({ code: t.code, branch: t.nwdBranch, name: t.nwdName || '', kind: t.category }));
  const registryResults = new Map(session.registryNodes(registry).map((row) => [row.code, row.ids]));
  const ordinary = [];
  for (const tag of tags) {
    const binding = tag.nwdBindings?.find((b) => b.models.includes(model.model));
    const refs = binding?.model === model.model && binding.revision === model.sha256 ? binding.refs : [];
    const link = legacy.get(tag.code);
    const selected = link?.candidates[link.selected];
    const saved = binding
      ? refs
      : selected?.model === model.model &&
          selected.size === model.size &&
          (!selected.revision || selected.revision === model.sha256)
        ? [selected]
        : [];
    if (
      saved.length &&
      verifyNwdSelections(
        session,
        saved.map((ref) => [tag.code, ref]),
        model.sha256
      ).length === saved.length
    ) {
      for (const ref of saved)
        for (const part of ref.parts || [ref.id]) add(
          tag.code,
          { ...session.tagCandidate(part), ...(ref.property && { property: ref.property }) },
          'selected'
        );
      trusted.add(tag.code);
      continue;
    }
    if (binding || (selected?.model === model.model && !previous.length)) continue;
    const ids = registryResults.get(tag.code);
    if (ids?.length) {
      for (const e of ids) add(tag.code, session.tagCandidate(session.elementInfo(e).occ), 'registry');
      if (tag.nwdExpected == null || ids.length === tag.nwdExpected) trusted.add(tag.code);
    } else ordinary.push(tag.code);
  }
  const named = session.matchImportedTags(ordinary, '', 'name');
  const matchesByCode = new Map(named.map(row => [row.code, row]));
  const propertyCodes = ordinary.filter(
    (code) => matchesByCode.get(code)?.score !== 0 || prior.get(code)?.some((ref) => ref.property)
  );
  for (const row of session.matchImportedTags(propertyCodes, '', 'properties')) {
    matchesByCode.set(row.code, mergeNwdTagMatches(matchesByCode.get(row.code), row));
  }
  for (const row of matchesByCode.values()) {
    for (const ref of row.candidates) {
      if (ref.parts) {
        for (const id of ref.parts) add(row.code,session.tagCandidate(id),'token');
      } else add(row.code, ref, ref.property ? 'property' : row.score === 2 ? 'token' : 'name');
    }
    if (row.count === 1 && row.candidates[0].safe && !legacy.has(row.code)) trusted.add(row.code);
  }
  const guids = new Set(previous.flatMap((row) => row.refs.map((ref) => ref.nativeGuid).filter(Boolean)));
  for (const refs of byCode.values())
    for (const ref of refs.values()) if (ref.nativeGuid) guids.add(ref.nativeGuid);
  if (guids.size) {
    const byGuid = session.findNativeReferences(guids);
    for (const row of previous)
      for (const ref of row.refs) {
        for (const candidate of byGuid.get(ref.nativeGuid) || []) add(row.code, candidate, 'native');
      }
    for (const refs of byCode.values())
      for (const ref of refs.values()) {
        if (ref.nativeGuid) ref.nativeUnique = byGuid.get(ref.nativeGuid)?.length === 1;
      }
  }
  return tags.map(({ code }) => ({ code, trusted: trusted.has(code), refs: [...byCode.get(code).values()] }));
}

function sameIdentity(code, a, b) {
  if (a.nativeGuid || b.nativeGuid) {
    if (a.nativeGuid !== b.nativeGuid || a.cls !== b.cls) return false;
    return Boolean(a.cls && a.nativeUnique && b.nativeUnique);
  }
  if (!a.cls || a.cls !== b.cls || !a.path || a.path !== b.path || a.name !== b.name) return false;
  if (
    a.property &&
    b.property &&
    nwdIdentityProperty(a.property) &&
    a.property.name === b.property.name &&
    a.property.group === b.property.group &&
    a.property.value === b.property.value
  )
    return true;
  return nwdCodeMatchQuality(code, a.name) < 2 && nwdCodeMatchQuality(code, b.name) < 2;
}

export function classifyRevision(before, after, oldRows, newRows) {
  const next = new Map(newRows.map((row) => [row.code, row]));
  return oldRows.map((a) => {
    const candidates = next.get(a.code)?.refs || [];
    const result = { code: a.code, before: a.refs, candidates, accepted: [], history: [] };
    if (!candidates.length)
      return a.trusted && a.refs.length
        ? { ...result, status: 'missing', reasonKey: 'missing', reason: 'В новом выпуске объект по сохранённым признакам отсутствует.' }
        : { ...result, status: 'review', reasonKey: 'noSource', reason: 'В исходном выпуске нет проверенной привязки для сравнения.' };
    const oldIds = new Set(a.refs.map(ref => ref.id));
    const newIds = new Set(candidates.map(ref => ref.id));
    const oneToOne = a.trusted && a.refs.length === candidates.length &&
      oldIds.size === a.refs.length && newIds.size === candidates.length;
    const sameFile = before.sha256 && before.sha256 === after.sha256;
    if (oneToOne && sameFile && candidates.every(ref => oldIds.has(ref.id))) {
      return {
        ...result,
        status: 'unchanged',
        reasonKey: 'sameFile', reason: 'Совпадают полные SHA-256 файлов и проверенные исходные привязки.',
        accepted: candidates.map((r) => r.id)
      };
    }
    if (oneToOne && !sameFile && before.sha256 && after.sha256) {
      const paired = a.refs.map((old) => candidates.filter((item) => sameIdentity(a.code, old, item)));
      if (
        paired.every((pairs) => pairs.length === 1) &&
        new Set(paired.map((pairs) => pairs[0].id)).size === candidates.length
      ) {
        return {
          ...result,
          status: 'transferred',
          reasonKey: 'unique', reason: 'Каждому исходному объекту соответствует единственный объект по устойчивым признакам.',
          accepted: paired.map((pairs) => pairs[0].id)
        };
      }
    }
    return {
      ...result,
      status: 'review',
      reasonKey: 'changed', reason: 'Состав или признаки объектов изменились. Требуется выбор инженера.'
    };
  });
}
