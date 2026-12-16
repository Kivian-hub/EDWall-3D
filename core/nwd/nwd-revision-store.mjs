import { TagSetError } from '../catalog/tag-sets.mjs';

export const nwdRevisionSchema = `
CREATE TABLE IF NOT EXISTS nwd_revision_reports (
  id INTEGER PRIMARY KEY, family_id INTEGER, version INTEGER NOT NULL DEFAULT 1,
  before_model TEXT NOT NULL, after_model TEXT NOT NULL, before_hash TEXT NOT NULL, after_hash TEXT NOT NULL,
  report_json TEXT NOT NULL CHECK(json_valid(report_json)),
  UNIQUE(before_model,after_model,before_hash,after_hash)
) STRICT;
CREATE TABLE IF NOT EXISTS nwd_match_history (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL REFERENCES tags(code) ON DELETE CASCADE,
  action TEXT NOT NULL, reason TEXT NOT NULL, candidate_json TEXT NOT NULL, at TEXT NOT NULL
) STRICT;`;

export function revisionCounts(rows) {
  const counts = { unchanged: 0, transferred: 0, review: 0, missing: 0 };
  for (const row of rows) counts[row.status]++;
  return counts;
}

export function nwdRevisionStore(db) {
  const last = db.prepare('SELECT * FROM nwd_revision_reports ORDER BY id DESC LIMIT 1');
  const find = db.prepare('SELECT * FROM nwd_revision_reports WHERE id=?');
  const pair = db.prepare(
    'SELECT * FROM nwd_revision_reports WHERE before_model=? AND after_model=? AND before_hash=? AND after_hash=?'
  );
  const current = db.prepare(
    'SELECT * FROM nwd_revision_reports WHERE id IN (SELECT max(id) FROM nwd_revision_reports GROUP BY family_id) ORDER BY id'
  );
  const insert = db.prepare(
    'INSERT INTO nwd_revision_reports(family_id,before_model,after_model,before_hash,after_hash,report_json) VALUES (?,?,?,?,?,?) RETURNING id'
  );
  const family = db.prepare('UPDATE nwd_revision_reports SET family_id=id WHERE id=? AND family_id IS NULL');
  const save = db.prepare(
    'UPDATE nwd_revision_reports SET report_json=?,version=version+1 WHERE id=? AND version=?'
  );
  const decode = (row) => (row ? { ...JSON.parse(row.report_json), reportId: row.id, version: row.version } : null);
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = action();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    latest: () => decode(last.get()),
    get: (id) => decode(find.get(id)),
    currentReports: () => current.all().map(decode),
    apply(report) {
      return transaction(() => {
        const { before, after } = report;
        const prior = pair.get(before.model, after.model, before.sha256, after.sha256);
        const active = current.all();
        if (prior) {
          if (!active.some((row) => row.id === prior.id))
            throw new TagSetError(409, 'Этот выпуск уже заменён более новым.');
          return decode(prior);
        }
        const owner = active.find((row) => JSON.parse(row.report_json).models.includes(before.model));
        if (owner && (owner.after_model !== before.model || owner.after_hash !== before.sha256))
          throw new TagSetError(409, 'Для этого выпуска уже применена более новая ревизия.');
        if (active.some((row) => JSON.parse(row.report_json).models.includes(after.model) && row.id !== owner?.id))
          throw new TagSetError(409, 'Новый файл уже принадлежит другой последовательности выпусков.');
        const models = [
          ...new Set([...(owner ? JSON.parse(owner.report_json).models : []), before.model, after.model])
        ];
        const id = insert.get(
          owner?.family_id ?? null,
          before.model,
          after.model,
          before.sha256,
          after.sha256,
          JSON.stringify({ ...report, models })
        ).id;
        family.run(id);
        return decode(find.get(id));
      });
    },
    decide({ reportId, version, afterHash, code, ids, action = 'confirm', reason = '' }) {
      return transaction(() => {
        const active = current.all().find((r) => r.id === reportId);
        const report = decode(active);
        if (!report || report.version !== version || report.after.sha256 !== afterHash)
          throw new TagSetError(409, 'Отчёт изменился. Обновите сравнение.');
        const row = report.rows.find((r) => r.code === code);
        if (
          !row ||
          !['confirm', 'reject', 'revoke'].includes(action) ||
          !Array.isArray(ids) ||
          ids.some((id) => !row.candidates.some((r) => r.id === id)) ||
          new Set(ids).size !== ids.length ||
          (action !== 'revoke' && !ids.length) ||
          typeof reason !== 'string' ||
          reason.length > 2000 ||
          (action !== 'confirm' && !reason.trim())
        )
          throw new TagSetError(400, 'Выберите кандидата и укажите причину решения.');
        const rejected = new Set(row.rejected || []);
        if (action === 'confirm') {
          if (ids.some((id) => rejected.has(id))) throw new TagSetError(409, 'Кандидат был отклонён.');
          row.accepted = ids;
          row.status = 'transferred';
          row.reason = reason.trim() || 'Инженер подтвердил привязку к объектам.';
        } else if (action === 'reject') {
          for (const id of ids) rejected.add(id);
          row.accepted = row.accepted.filter((id) => !rejected.has(id));
          row.status = row.accepted.length ? 'transferred' : 'review';
          row.reason = reason.trim();
        } else {
          row.accepted = [];
          row.status = 'review';
          row.reason = reason.trim();
        }
        row.rejected = [...rejected];
        row.history.push({ action, reason: reason.trim(), ids: [...ids], at: new Date().toISOString() });
        report.counts = revisionCounts(report.rows);
        if (!save.run(JSON.stringify(report), reportId, version).changes)
          throw new TagSetError(409, 'Отчёт изменился.');
        return decode(find.get(reportId));
      });
    },
    bindings() {
      const bindings = new Map();
      for (const report of current.all().map(decode))
        for (const row of report.rows) {
          if (!row.before.length && !row.candidates.length && row.status !== 'missing') continue;
          if (!bindings.has(row.code)) bindings.set(row.code, []);
          const ids = new Set(row.accepted);
          bindings
            .get(row.code)
            .push({
              models: report.models,
              model: report.after.model,
              revision: report.after.sha256,
              status: row.status,
              refs: row.candidates.filter((ref) => ids.has(ref.id))
            });
        }
      return bindings;
    }
  };
}
