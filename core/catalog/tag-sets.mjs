import { nwdCheckedRanges } from '../../src/nwd-checked-ranges.js';

const ERROR_CODES = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  500: 'INTERNAL_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE'
};

export function httpErrorCode(status) {
  return ERROR_CODES[status] || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');
}

export class TagSetError extends Error {
  constructor(status, message, code = httpErrorCode(status)) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function readNwdRefs(value = []) {
  if (!Array.isArray(value) || value.some((ref) =>
    typeof ref?.model !== 'string' || !ref.model.trim() ||
    typeof ref.name !== 'string' || !ref.name.trim() ||
    !Number.isSafeInteger(ref.id) || ref.id < 1 ||
    !Number.isSafeInteger(ref.size) || ref.size < 1 ||
    (ref.revision != null && (typeof ref.revision !== 'string' || !ref.revision || ref.revision.length > 128)) ||
    (ref.end != null && (!Number.isSafeInteger(ref.end) || ref.end < ref.id)) ||
    (ref.excluded != null && typeof ref.excluded !== 'boolean'))) {
    throw new TagSetError(400, 'Некорректные ссылки на элементы NWD.');
  }
  return [...new Map(value.map(({ model, name, id, size, end, excluded, revision }) =>
    [JSON.stringify([model, size, id]), { model, name, id, size, ...(revision && { revision }), ...(end != null && { end }), ...(excluded && { excluded }) }])).values()];
}

// Keep subtree boundaries, including nested exclusions, so the user can
// still uncheck one sibling without affecting its neighbours after a merge.
function unionBranches(before, added) {
  const events = new Map();
  for (const [side, refs] of [before, added].entries()) {
    for (const ref of refs) {
      const end = ref.end ?? ref.id;
      const event = events.get(ref.id) ?? { ref, end, changes:[] };
      if (event.end !== end) return null; // A single search hit and its entire branch.
      event.changes.push([side, !ref.excluded]);
      events.set(ref.id, event);
    }
  }
  const stack = [], merged = [];
  for (const {ref, end, changes} of [...events.values()].sort((a,b) => a.ref.id - b.ref.id)) {
    while (stack.length && stack.at(-1).end < ref.id) stack.pop();
    const parent = stack.at(-1);
    if (parent && end > parent.end) return null;
    const selected = parent ? [...parent.selected] : [false, false];
    for (const [side, enabled] of changes) selected[side] = enabled;
    const included = selected.some(Boolean);
    if (included !== (parent?.included ?? false)) {
      const {excluded, ...node} = ref;
      merged.push(included ? node : { ...node, excluded:true });
    }
    stack.push({ end, selected, included });
  }
  return merged;
}

// Combine effective node ranges separately for each model. Exclusions in one
// selection must never subtract objects already present in the other.
export function mergeNwdRefs(existing = [], incoming = []) {
  if (!incoming.length) return existing;
  const models = new Map();
  for (const [side, refs] of [existing, incoming].entries()) {
    for (const ref of refs) {
      const key = JSON.stringify([ref.model, ref.size]);
      if (!models.has(key)) models.set(key, [[], []]);
      models.get(key)[side].push(ref);
    }
  }
  return [...models.values()].flatMap(([before, added]) => {
    if (!before.length || !added.length) return [...before, ...added];
    const all = [...before, ...added];
    const versions = new Set(all.map(ref => ref.revision).filter(Boolean));
    if (versions.size > 1) throw new TagSetError(409, 'Узлы относятся к разным версиям модели NWD.');
    const branches = unionBranches(before, added);
    if (branches) return branches;
    // Different range lengths for the same root require disjoint segments.
    const byId = new Map(all.map(ref => [ref.id, ref]));
    const old = nwdCheckedRanges(before);
    const merged = [];
    for (const range of [...old, ...nwdCheckedRanges(added)].sort((a,b) => a.start - b.start)) {
      const last = merged.at(-1);
      if (last && last.end + 1 >= range.start) last.end = Math.max(last.end, range.end);
      else merged.push({ ...range });
    }
    if (merged.length === old.length && old.every((r,i) => r.start === merged[i].start && r.end === merged[i].end))
      return before;
    const {model, size} = before[0];
    const [revision] = versions;
    return merged.map(({start, end}) => ({
      model, size, id:start, end, name:byId.get(start)?.name ?? '#' + start,
      ...(revision && {revision})
    }));
  });
}

export function tagSetQueries(db, resolveRules) {
  const list = db.prepare('SELECT id, name, rules_json, nwd_nodes_json FROM tag_sets ORDER BY name_key, id');
  const find = db.prepare('SELECT id, name, rules_json, nwd_nodes_json FROM tag_sets WHERE id = ?');
  const findByName = db.prepare('SELECT id FROM tag_sets WHERE name_key = ?');
  const members = db.prepare('SELECT tag_code AS code FROM tag_set_members WHERE set_id = ? ORDER BY position');
  const tag = db.prepare('SELECT code FROM tags WHERE code = ?');
  const insert = db.prepare('INSERT INTO tag_sets (name, name_key, rules_json, nwd_nodes_json) VALUES (?, ?, ?, ?) RETURNING id');
  const rename = db.prepare('UPDATE tag_sets SET name = ?, name_key = ?, rules_json = ?, nwd_nodes_json = ? WHERE id = ?');
  const clear = db.prepare('DELETE FROM tag_set_members WHERE set_id = ?');
  const add = db.prepare('INSERT INTO tag_set_members (set_id, tag_code, position) VALUES (?, ?, ?)');
  const geometry = db.prepare('SELECT ids FROM tag_set_geometry WHERE set_id = ?');
  const setGeometry = db.prepare('INSERT OR REPLACE INTO tag_set_geometry VALUES (?, ?)');
  const clearGeometry = db.prepare('DELETE FROM tag_set_geometry WHERE set_id = ?');
  const remove = db.prepare('DELETE FROM tag_sets WHERE id = ?');

  function withMembers({ rules_json, nwd_nodes_json, ...set }) {
    const resolved = rules_json === null ? null : resolveRules(JSON.parse(rules_json));
    const codes = new Set(resolved?.codes);
    for (const {code} of members.all(set.id)) codes.add(code);
    const nwdNodes = JSON.parse(nwd_nodes_json);
    const ids = geometry.get(set.id)?.ids;
    return { ...set, ...(resolved && { rules: resolved.rules }), ...(ids && { geometryIds: JSON.parse(ids) }),
      codes:[...codes], ...(nwdNodes.length && { nwdNodes }) };
  }

  function save(value, id) {
    const append = value?.appendTo != null;
    if (append) {
      if (id !== undefined || !Number.isSafeInteger(value.appendTo) || value.appendTo < 1 || value.rules)
        throw new TagSetError(400, 'Выберите существующий набор.');
      id = value.appendTo;
    }
    let name = typeof value?.name === 'string' ? value.name.trim().normalize('NFC') : '';
    if (!append && (!name || name.length > 80)) throw new TagSetError(400, 'Введите название длиной до 80 символов.');
    const dynamic = Object.hasOwn(value, 'rules');
    let nwdNodes = readNwdRefs(dynamic ? undefined : value.nwdNodes);
    const ids = dynamic ? [] : value.geometryIds ?? [];
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 512))
      throw new TagSetError(400, 'Некорректный идентификатор объекта модели.');
    let geometryIds = [...new Set(ids)];
    const inputs = value.codes ?? [];
    if (!dynamic && (!Array.isArray(inputs) || (!inputs.length && !nwdNodes.length && !geometryIds.length)
      || inputs.some((code) => typeof code !== 'string' || !code.trim()))) {
      throw new TagSetError(400, 'Добавьте хотя бы один тег или элемент модели.');
    }

    const ownsTransaction = !db.isTransaction;
    if (ownsTransaction) db.exec('BEGIN IMMEDIATE');
    try {
      const previous = id === undefined ? null : find.get(id);
      if (id !== undefined && !previous) throw new TagSetError(404, 'Набор не найден.');
      // Read the destination inside the write transaction, never from a stale UI snapshot.
      if (append) {
        name = previous.name;
        nwdNodes = mergeNwdRefs(JSON.parse(previous.nwd_nodes_json), nwdNodes);
        geometryIds = [...new Set([...JSON.parse(geometry.get(id)?.ids ?? '[]'), ...geometryIds])];
      }
      if (previous && !append && dynamic !== (previous.rules_json !== null)) {
        throw new TagSetError(400, 'Тип сохранённого набора изменить нельзя.');
      }
      const nameKey = name.toLocaleLowerCase('ru');
      const existing = findByName.get(nameKey);
      if (existing && existing.id !== id) throw new TagSetError(409, 'Набор с таким названием уже существует.');

      const codes = new Set(append ? members.all(id).map(row => row.code) : []);
      if (dynamic && previous) {
        // Explicit additions to a legacy rule set survive edits to its rules or name.
        nwdNodes = JSON.parse(previous.nwd_nodes_json);
        geometryIds = JSON.parse(geometry.get(id)?.ids ?? '[]');
      }
      const matchRules = dynamic ? resolveRules(value.rules) : null;
      for (const input of new Set(dynamic ? [] : inputs)) {
        const match = tag.get(input.trim());
        if (!match) throw new TagSetError(400, 'Тег отсутствует в реестре: ' + input);
        codes.add(match.code);
      }

      const rulesJson = append ? previous.rules_json : matchRules ? JSON.stringify(matchRules.rules) : null;
      if (id === undefined) {
        id = insert.get(name, nameKey, rulesJson, JSON.stringify(nwdNodes)).id;
      } else {
        rename.run(name, nameKey, rulesJson, JSON.stringify(nwdNodes), id);
        if (!dynamic) clear.run(id);
      }
      if (geometryIds.length) setGeometry.run(id, JSON.stringify(geometryIds));
      else clearGeometry.run(id);
      let position = 0;
      for (const code of codes) add.run(id, code, position++);
      const saved = withMembers(find.get(id));
      if (ownsTransaction) db.exec('COMMIT');
      return saved;
    } catch (error) {
      if (ownsTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    list: () => list.all().map(withMembers),
    get(id) {
      const detail = find.get(id);
      if (!detail) throw new TagSetError(404, 'Набор не найден.');
      return withMembers(detail);
    },
    save,
    remove(id) {
      if (!remove.run(id).changes) throw new TagSetError(404, 'Набор не найден.');
    }
  };
}
