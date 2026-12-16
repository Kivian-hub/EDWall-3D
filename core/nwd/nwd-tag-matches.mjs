import { TagSetError } from '../catalog/tag-sets.mjs';
import { nwdCodeMatchQuality, nwdIdentityProperty, nwdPropertyCodeKey } from './nwd-tag-matcher.mjs';

function matchQuality(code, candidate) {
  if (candidate.parts) return 2; // checked against actual occurrences by the revision worker
  if (!candidate.property) return nwdCodeMatchQuality(code, candidate.name);
  if (nwdPropertyCodeKey(code) === nwdPropertyCodeKey(candidate.property.value)) return 3;
}

export function pruneMismatchedNwdCodes(db) {
  const remove = db.prepare('DELETE FROM nwd_tag_matches WHERE tag_code = ?');
  const update = db.prepare('UPDATE nwd_tag_matches SET candidates_json = ?, selected = ?, candidate_count = ? WHERE tag_code = ?');
  const rows = db.prepare('SELECT tag_code, candidates_json, selected FROM nwd_tag_matches').all();
  for (const { tag_code: code, candidates_json, selected } of rows) {
    const candidates = JSON.parse(candidates_json);
    const kept = candidates.filter((candidate) => matchQuality(code, candidate) !== undefined);
    if (!kept.length) remove.run(code);
    else if (kept.length !== candidates.length) {
      const index = kept.indexOf(candidates[selected]);
      update.run(JSON.stringify(kept), index < 0 ? null : index, kept.length, code);
    }
  }
}

export function reviewLegacyNwdSelections(db) {
  const rows = db.prepare('SELECT tag_code,candidates_json,selected FROM nwd_tag_matches WHERE selected IS NOT NULL').all();
  const clear = db.prepare('UPDATE nwd_tag_matches SET selected=NULL WHERE tag_code=?');
  const log = db.prepare('INSERT INTO nwd_match_history(code,action,reason,candidate_json,at) VALUES (?,?,?,?,?)');
  for (const row of rows) {
    const candidate=JSON.parse(row.candidates_json)[row.selected];
    if (!candidate || !candidate.geometry || (candidate.property && !nwdIdentityProperty(candidate.property))) {
      clear.run(row.tag_code);
      log.run(row.tag_code,'review','У старой связи нет проверенного поля обозначения или геометрии.',
        JSON.stringify(candidate || null),new Date().toISOString());
    }
  }
}

export function reviewLegacyTagIdentity(db) {
  const rows = db.prepare('SELECT tag_code,candidates_json,selected FROM nwd_tag_matches WHERE selected IS NOT NULL').all();
  const manual = db.prepare("SELECT action FROM nwd_match_history WHERE code=? AND action IN ('confirm','revoke') ORDER BY id DESC LIMIT 1");
  const clear = db.prepare('UPDATE nwd_tag_matches SET selected=NULL WHERE tag_code=?');
  const log = db.prepare('INSERT INTO nwd_match_history(code,action,reason,candidate_json,at) VALUES (?,?,?,?,?)');
  for (const row of rows) {
    if (manual.get(row.tag_code)?.action === 'confirm') continue;
    const ref = JSON.parse(row.candidates_json)[row.selected];
    const quality = ref && matchQuality(row.tag_code, ref);
    if (quality === 0 || quality === 1 || (quality === 3 && nwdIdentityProperty(ref.property))) continue;
    clear.run(row.tag_code);
    log.run(row.tag_code, 'review', 'Старая автоматическая связь требует проверки исходного обозначения.',
      JSON.stringify(ref ?? null), new Date().toISOString());
  }
}

function candidateRef(value) {
  const { model, size, id, name, path, geometry, property } = value ?? {};
  if (typeof model !== 'string' || !model.trim() || model.length > 1024 ||
      !Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(id) || id < 1 ||
      typeof name !== 'string' || (!name.trim() && !property) || name.length > 1024 ||
      typeof path !== 'string' || path.length > 32767 ||
      !Number.isSafeInteger(geometry) || geometry < (property ? 0 : 1)) {
    throw new TagSetError(400, 'Некорректная ссылка на объект NWD.');
  }
  const ref = { model, size, id, name, path, geometry };
  if (value.revision != null) {
    if (!/^[a-f0-9]{64}$/.test(value.revision)) throw new TagSetError(400,'Некорректная контрольная сумма NWD.');
    ref.revision=value.revision;
  }
  for (const key of ['scope','nativeGuid','cls']) {
    if (value[key]!=null) {
      if (typeof value[key]!=='string' || value[key].length>1024) throw new TagSetError(400,'Некорректные признаки кандидата.');
      ref[key]=value[key];
    }
  }
  if (value.end != null) {
    if (!Number.isSafeInteger(value.end) || value.end < id) throw new TagSetError(400,'Неверная граница узла.');
    ref.end = value.end;
  }
  if (value.parts != null) {
    if (property || !ref.revision || !['equipment','numbered','alt'].includes(value.assembly) ||
        !Array.isArray(value.parts) || value.parts.length !== geometry || geometry > 10000 ||
        value.parts.some((n,i) => !Number.isSafeInteger(n) || n < id || (i && n <= value.parts[i-1])) ||
        !Number.isSafeInteger(value.total) || value.total < geometry)
      throw new TagSetError(400, 'Некорректный состав сборки NWD.');
    Object.assign(ref,{assembly:value.assembly,parts:value.parts,total:value.total});
  }
  if (!property) return ref;
  const { group, name: label, value: code } = property;
  if (typeof group !== 'string' || group.length > 1024 || typeof label !== 'string' || label.length > 1024 ||
      !nwdPropertyCodeKey(code) || (typeof code === 'string' && code.length > 32767)) {
    throw new TagSetError(400, 'Некорректное свойство объекта NWD.');
  }
  return { ...ref, property: { group, name: label, value: code } };
}

export function nwdTagMatchQueries(db) {
  const list = db.prepare('SELECT tag_code AS code, candidates_json, selected, candidate_count AS count FROM nwd_tag_matches ORDER BY tag_code');
  const find = db.prepare('SELECT candidates_json,selected FROM nwd_tag_matches WHERE tag_code = ?');
  const existing = db.prepare(`SELECT code,
    COALESCE(json_extract(attributes_json, '$.nwd_branch'), json_extract(attributes_json, '$."Ветка NWD"')) AS branch,
    COALESCE(json_extract(attributes_json, '$.nwd_branch_count'), json_extract(attributes_json, '$."Объектов в ветке"')) AS expected
    FROM tags WHERE code = ?`);
  const save = db.prepare(`INSERT INTO nwd_tag_matches (tag_code, candidates_json, selected, candidate_count) VALUES (?, ?, ?, ?)
    ON CONFLICT(tag_code) DO UPDATE SET candidates_json = excluded.candidates_json,
      selected = excluded.selected, candidate_count = excluded.candidate_count
    WHERE nwd_tag_matches.selected IS NULL`);
  const update = db.prepare('UPDATE nwd_tag_matches SET selected = ? WHERE tag_code = ?');
  const log = db.prepare('INSERT INTO nwd_match_history(code,action,reason,candidate_json,at) VALUES(?,?,?,?,?)');
  const histories = db.prepare('SELECT code,action,reason,candidate_json,at FROM nwd_match_history ORDER BY id');
  const manuallyReviewed = db.prepare("SELECT 1 AS reviewed FROM nwd_match_history WHERE code=? AND action <> 'auto' LIMIT 1");
  const located = ref => JSON.stringify([ref.model, ref.revision || ref.size, ref.id]);
  function result() {
    const byCode = new Map();
    for (const { code,candidate_json,...entry } of histories.all()) {
      if (!byCode.has(code)) byCode.set(code,[]);
      byCode.get(code).push({...entry,candidate:JSON.parse(candidate_json)});
    }
    return list.all().map(({ candidates_json, ...record }) => ({ ...record, candidates: JSON.parse(candidates_json),history:byCode.get(record.code)||[] }));
  }
  return {
    list: result,
    propose(records) {
      if (!Array.isArray(records)) throw new TagSetError(400, 'Передайте результаты сопоставления NWD.');
      db.exec('BEGIN IMMEDIATE');
      try {
        const claims = new Map();
        const recordClaim = (code, ref) => {
          const key = located(ref);
          if (!claims.has(key)) claims.set(key, new Set());
          claims.get(key).add(code);
        };
        for (const row of list.all()) {
          if (row.selected == null) continue;
          const selected = JSON.parse(row.candidates_json)[row.selected];
          if (selected) recordClaim(row.code, selected);
        }
        const drafts = [];
        for (const record of records) {
          const { code, candidates, selected, count } = record ?? {};
          const tag = typeof code === 'string' && existing.get(code);
          if (!tag || !Array.isArray(candidates) || !candidates.length ||
              (candidates.length > 12 && candidates.some((candidate) => !candidate?.property)) ||
              !Number.isSafeInteger(count) || count < candidates.length ||
              (selected !== null && (selected !== 0 || count !== 1))) {
            throw new TagSetError(400, 'Некорректный результат сопоставления NWD.');
          }
          const refs = candidates.map(candidateRef);
          const qualities = refs.map((candidate) => matchQuality(tag.code, candidate));
          if (qualities.some((quality) => quality === undefined) || (selected !== null && (!refs[selected].geometry ||
            qualities[selected] === 2 || (refs[selected].property && !nwdIdentityProperty(refs[selected].property))))) {
            throw new TagSetError(400, 'Коды тега и объекта NWD должны совпадать.');
          }
          const auto = selected !== null && !manuallyReviewed.get(tag.code);
          if (auto) recordClaim(tag.code, refs[selected]);
          drafts.push({ code:tag.code, refs, count, auto });
        }
        for (const { code, refs, count, auto } of drafts) {
          const selected = auto && claims.get(located(refs[0])).size === 1 ? 0 : null;
          const changed = save.run(code, JSON.stringify(refs), selected, count).changes;
          if (selected !== null && changed) {
            const kind = refs[0].property ? 'точное значение идентифицирующего свойства' :
              nwdCodeMatchQuality(code, refs[0].name) === 1 ? 'точное имя после служебного префикса NWD' : 'точное имя узла';
            log.run(code, 'auto', kind, JSON.stringify(refs[0]), new Date().toISOString());
          }
        }
        db.exec('COMMIT');
        return result();
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    confirm(value) { return decide([value]); },
    confirmMany(items) { return decide(items, true); }
  };

  function decide(items, batch = false) {
    if (!Array.isArray(items) || !items.length || items.length > 500)
      throw new TagSetError(400,'Выберите от 1 до 500 связей.');
    const used = new Set();
    db.exec('BEGIN IMMEDIATE');
    try {
      const owners = [];
      function claim(code, ref, check) {
        const ranges = ref.parts ? ref.parts.map(id => [id,id]) : [[ref.id, ref.end ?? ref.id]];
        if (check) {
          for (const old of owners) {
            if (old.model !== ref.model || old.code === code) continue;
            if (old.revision && ref.revision && ref.revision !== old.revision) continue;
            if (ranges.some(([from,to]) => old.ranges.some(([a,b]) => from <= b && a <= to)))
              throw new TagSetError(409,'Одна геометрия выбрана для тегов «'+old.code+'» и «'+code+'». Проверьте связи.');
          }
        }
        owners.push({code,model:ref.model,revision:ref.revision,ranges});
      }
      for (const row of list.all()) {
        if (row.selected != null) claim(row.code, JSON.parse(row.candidates_json)[row.selected], false);
      }
      const events = histories.all();
      for (const item of items) {
        const {code, candidate, action='confirm', reason=''} = item || {};
        if (batch && (action !== 'confirm' || !candidate?.revision || used.has(code)))
          throw new TagSetError(400,'Для каждого тега выберите один вариант из проверенной ревизии.');
        used.add(code);
        if (!['confirm','reject','revoke'].includes(action) || typeof reason!=='string' || reason.length>2000 ||
            (action!=='confirm' && !reason.trim())) throw new TagSetError(400,'Укажите причину решения.');
        const current = typeof code === 'string' && find.get(code);
        const tag = current && existing.get(code);
        if (!tag) throw new TagSetError(404,'Совпадение NWD не найдено.');
        const ref = candidateRef(candidate);
        const canonical = JSON.stringify(ref);
        const index = JSON.parse(current.candidates_json).findIndex(x=>JSON.stringify(candidateRef(x))===canonical);
        if (index < 0 || (action==='revoke' ? current.selected!==index : current.selected!=null))
          throw new TagSetError(409,'Совпадение уже изменено. Обновите список.');
        if (events.findLast(e=>e.code===code && e.candidate_json===canonical)?.action==='reject')
          throw new TagSetError(409,'Кандидат уже отклонён.');
        if (action==='confirm') {
          if (!ref.geometry) throw new TagSetError(400,'У кандидата отсутствует геометрия.');
          if (tag.branch && (ref.scope !== tag.branch || (Number.isInteger(tag.expected) && tag.expected !== ref.geometry)))
            throw new TagSetError(409,'Изменились ветка или количество деталей тега «'+code+'». Повторите поиск.');
          claim(code, ref, true);
        }
        update.run(action==='confirm'?index:null,code);
        log.run(code,action,reason.trim() || (batch?'Групповое подтверждение':''),
          canonical,new Date().toISOString());
      }
      db.exec('COMMIT');
      return result();
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
}
