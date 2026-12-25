import { TagSetError } from '../catalog/tag-sets.mjs';
import { classifyRevision } from './nwd-revision-compare.mjs';
import { revisionCounts } from './nwd-revision-store.mjs';

export function createNwdRevisionService(catalog, resolveEdition, inspect, token) {
  const previews = new Map();
  const verified = new Set();
  const evidenceKey = (ref, hash, code) =>
    JSON.stringify([
      ref.model,
      hash,
      ref.size,
      ref.id,
      ref.name,
      ref.path,
      ref.property?.group,
      ref.property?.name,
      ref.property?.value, ref.scope, ref.end, ref.parts, ref.assembly, ref.total, ref.geometry, code
    ]);
  function remember(ref, hash, code) {
    verified.add(evidenceKey(ref, hash, code));
    if (verified.size > 10000) verified.delete(verified.values().next().value);
  }
  let tail = Promise.resolve();
  function serial(run) {
    const task = tail.then(run);
    tail = task.catch(() => {});
    return task;
  }
  function source() {
    const tags = catalog
      .tags()
      .map(({ code, ifcName, nwdBranch, nwdName, nwdExpected, category, nwdBindings }) => ({
        code,
        ifcName,
        nwdBranch,
        nwdName,
        nwdExpected,
        category,
        nwdBindings
      }));
    return { tags, matches: catalog.nwdTagMatches.list() };
  }
  const info = ({ model, size, sha256 }) => ({ model, size, sha256 });
  async function editions({ beforeModel, afterModel }) {
    if (!beforeModel || !afterModel || beforeModel === afterModel)
      throw new TagSetError(400, 'Выберите два разных файла выпусков NWD.');
    const before = await resolveEdition(beforeModel);
    const after = await resolveEdition(afterModel);
    return [before, after];
  }
  return {
    verify: (refs) =>
      serial(async () => {
        const files = new Map();
        for (const [code, ref] of refs) {
          if (!ref?.revision) continue;
          if (!files.has(ref.model)) files.set(ref.model, []);
          files.get(ref.model).push([code, ref]);
        }
        for (const [filename, claims] of files) {
          const model = await resolveEdition(filename);
          if (claims.some(([, ref]) => ref.revision !== model.sha256 || ref.size !== model.size))
            throw new TagSetError(409, 'Кандидат относится к другой ревизии модели.');
          const verify = claims.filter(([code, ref]) => !verified.has(evidenceKey(ref, model.sha256, code)));
          if (!verify.length) continue;
          const valid = await inspect(model, { model: info(model), verify });
          if (valid.length !== verify.length || (await resolveEdition(filename)).sha256 !== model.sha256)
            throw new TagSetError(409, 'Кандидат не подтверждён геометрией и свойствами текущей ревизии.');
          for (const [code, ref] of verify) remember(ref, model.sha256, code);
        }
      }),
    compare: (body) =>
      serial(async () => {
        const [a, b] = await editions(body);
        const before = info(a),
          after = info(b);
        const input = source();
        const basis = JSON.stringify(input);
        const oldRows = await inspect(a, { ...input, model: before });
        let nextRows;
        if (a.sha256 === b.sha256) {
          nextRows = oldRows.map((r) => ({
            ...r,
            refs: r.refs.map((ref) => ({ ...ref, model: b.model, size: b.size, revision: b.sha256 }))
          }));
        } else nextRows = await inspect(b, { ...input, model: after, previous: oldRows });
        const [freshA, freshB] = await editions(body);
        if (freshA.sha256 !== a.sha256 || freshB.sha256 !== b.sha256 || JSON.stringify(source()) !== basis)
          throw new TagSetError(409, 'Файлы или реестр изменились во время сравнения.');
        for (const row of [...oldRows, ...nextRows]) for (const ref of row.refs) remember(ref, ref.revision, row.code);
        const rows = classifyRevision(before, after, oldRows, nextRows);
        const comparisonId = token();
        const report = { before, after, rows, counts: revisionCounts(rows), comparisonId };
        previews.set(comparisonId, { report, basis });
        while (previews.size > 4) previews.delete(previews.keys().next().value);
        return report;
      }),
    apply: (body) =>
      serial(async () => {
        const preview = previews.get(body.comparisonId);
        if (!preview) throw new TagSetError(409, 'Предпросмотр устарел. Повторите сравнение.');
        const { report, basis } = preview;
        const [a, b] = await editions(body);
        if (
          report.before.model !== a.model ||
          report.after.model !== b.model ||
          report.before.sha256 !== a.sha256 ||
          report.after.sha256 !== b.sha256 ||
          a.sha256 !== body.beforeHash ||
          b.sha256 !== body.afterHash
        )
          throw new TagSetError(409, 'Версия файла изменилась. Повторите сравнение.');
        const latest = catalog.nwdRevisions.latest();
        if (latest?.comparisonId === report.comparisonId) return latest;
        if (JSON.stringify(source()) !== basis)
          throw new TagSetError(409, 'Реестр или привязки изменились. Повторите сравнение.');
        return catalog.nwdRevisions.apply(report);
      }),
    decide: (body) =>
      serial(async () => {
        const report = catalog.nwdRevisions.get(body.reportId);
        if (!report || (await resolveEdition(report.after.model)).sha256 !== body.afterHash)
          throw new TagSetError(409, 'Текущая модель отличается от ревизии привязки.');
        return catalog.nwdRevisions.decide(body);
      })
  };
}
