import { readNwdRefs, TagSetError } from './tag-sets.mjs';
import { readViewStyle } from '../ifc/model-colors.mjs';

function validVector(value) {
  return Array.isArray(value) && value.length === 3 &&
    value.every((coordinate) => Number.isFinite(coordinate) && Math.abs(coordinate) <= 1e9);
}

function validSection(section) {
  if (section === undefined) return undefined;
  if (typeof section !== 'object' || section === null) throw new TagSetError(400, 'Некорректные параметры сечения.');
  const clean = {};
  for (const axis of ['x', 'y', 'z', 'minX', 'minY', 'minZ']) {
    if (section[axis] === undefined) continue;
    const val = Number(section[axis]);
    if (!Number.isFinite(val) || val < 0 || val > 100) throw new TagSetError(400, 'Некорректные параметры сечения.');
    clean[axis] = Math.round(val);
  }
  return Object.keys(clean).length ? clean : undefined;
}

function parseState(raw) {
  const { codes, camera, isolate, showShell, style, section, hiddenCodes, projection, dimOpacity, activeModels } = raw ?? {};
  const { position, target, near } = camera ?? {};
  if (!validVector(position) || !validVector(target) || position.every((item, i) => item === target[i]) ||
      !Number.isFinite(near) || near < 0.0001 || near > 100 ||
      typeof isolate !== 'boolean' || typeof showShell !== 'boolean' ||
      !Array.isArray(codes) || codes.some((code) => typeof code !== 'string' || !code.trim())) {
    throw new TagSetError(400, 'Некорректные параметры 3D-вида.');
  }
  const state = {
    codes: [...new Set(codes)],
    camera: { position, target, near },
    isolate,
    showShell
  };
  if (raw.measurements !== undefined) {
    const { revision, points } = raw.measurements ?? {};
    if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision) ||
        !Array.isArray(points) || !points.length || points.length > 400 || !points.every(validVector)) {
      throw new TagSetError(400, 'Некорректные параметры 3D-вида.');
    }
    state.measurements = {revision, points};
  }
  const nwdNodes = readNwdRefs(raw.nwdNodes);
  if (nwdNodes.length) state.nwdNodes = nwdNodes;
  if (style !== undefined) state.style = readViewStyle(style);
  const parsedSection = validSection(section);
  if (parsedSection) state.section = parsedSection;
  if (Array.isArray(hiddenCodes)) {
    const cleanHidden = [...new Set(hiddenCodes.filter((c) => typeof c === 'string' && c.trim()))];
    if (cleanHidden.length) state.hiddenCodes = cleanHidden;
  }
  if (projection === 'ortho' || projection === 'perspective') state.projection = projection;
  if (Number.isFinite(dimOpacity) && dimOpacity >= 0.05 && dimOpacity <= 0.9) {
    state.dimOpacity = Math.round(dimOpacity * 100) / 100;
  }
  if (Array.isArray(activeModels)) {
    const cleanModels = [...new Set(activeModels.filter((m) => typeof m === 'string' && m.trim()).map((m) => m.trim()))].slice(0, 40);
    if (cleanModels.length) state.activeModels = cleanModels;
  }
  return state;
}

export function savedViewQueries(db) {
  const list = db.prepare('SELECT id, name, state_json FROM saved_views ORDER BY id');
  const find = db.prepare('SELECT id, name, state_json FROM saved_views WHERE id = ?');
  const insert = db.prepare('INSERT INTO saved_views (name, name_key, state_json) VALUES (?, ?, ?) RETURNING id');
  const updateRow = db.prepare('UPDATE saved_views SET name = ?, name_key = ?, state_json = ? WHERE id = ?');
  const hasName = db.prepare('SELECT id FROM saved_views WHERE name_key = ?');
  const remove = db.prepare('DELETE FROM saved_views WHERE id = ?');

  return {
    list: () => list.all().map(({ state_json, ...view }) => ({ ...view, state: JSON.parse(state_json) })),
    save(value) {
      const name = typeof value?.name === 'string' ? value.name.trim().normalize('NFC') : '';
      if (!name || name.length > 80) throw new TagSetError(400, 'Введите название вида длиной до 80 символов.');
      const state = parseState(value.state);
      const key = name.toLocaleLowerCase('ru');
      if (hasName.get(key)) throw new TagSetError(409, 'Вид с таким названием уже существует.');
      const { id } = insert.get(name, key, JSON.stringify(state));
      return { id, name, state };
    },
    update(id, value) {
      const existing = find.get(id);
      if (!existing) throw new TagSetError(404, 'Вид не найден.');
      const name = value?.name !== undefined
        ? (typeof value.name === 'string' ? value.name.trim().normalize('NFC') : '')
        : existing.name;
      if (!name || name.length > 80) throw new TagSetError(400, 'Введите название вида длиной до 80 символов.');
      const state = value?.state !== undefined ? parseState(value.state) : JSON.parse(existing.state_json);
      const key = name.toLocaleLowerCase('ru');
      const duplicate = hasName.get(key);
      if (duplicate && duplicate.id !== id) throw new TagSetError(409, 'Вид с таким названием уже существует.');
      updateRow.run(name, key, JSON.stringify(state), id);
      return { id, name, state };
    },
    remove(id) {
      if (!remove.run(id).changes) throw new TagSetError(404, 'Вид не найден.');
    }
  };
}
