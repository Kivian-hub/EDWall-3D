import { TagSetError } from '../catalog/tag-sets.mjs';

const validColor = (color) => typeof color === 'string' && /^#[\da-f]{6}$/i.test(color);
const validCode = (code) => typeof code === 'string' && code.trim() && code.length <= 300;
const maxColors = 20000;

export const nwdModelKey = ({ model, size }) => JSON.stringify([model, size]);

function readNwdRanges(value, withColor = false) {
  if (!Array.isArray(value) || value.length > maxColors || value.some((range) =>
    typeof range?.model !== 'string' || !range.model.trim() || range.model.length > 1024 ||
    !Number.isSafeInteger(range.size) || range.size < 1 ||
    !Number.isSafeInteger(range.start) || range.start < 1 ||
    !Number.isSafeInteger(range.end) || range.end < range.start || range.end > 0x7fffffff ||
    (withColor && !validColor(range.color)))) {
    throw new TagSetError(400, 'Некорректные диапазоны окраски NWD.');
  }
  return value.map(({ model, size, start, end, color }) =>
    ({ model, size, start, end, ...(withColor && { color: color.toLowerCase() }) }));
}

export function groupNwdColors(ranges) {
  const groups = new Map();
  for (const range of ranges) {
    const key = nwdModelKey(range);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(range);
  }
  for (const group of groups.values()) group.sort((a, b) => a.start - b.start);
  return groups;
}

export function recolorNwd(previous, targets, color) {
  const groups = groupNwdColors(previous);
  for (const [key, targetsForModel] of groupNwdColors(targets)) {
    const desired = [];
    for (const target of targetsForModel) {
      const tail = desired.at(-1);
      if (tail && target.start <= tail.end + 1) tail.end = Math.max(tail.end, target.end);
      else desired.push({ ...target });
    }
    const existing = groups.get(key) ?? [];
    const next = [];
    const append = (range) => {
      const tail = next.at(-1);
      if (tail && tail.end + 1 === range.start && tail.color === range.color) tail.end = range.end;
      else next.push({ ...range });
    };
    let index = 0;
    let current = existing[index++];
    for (const target of desired) {
      while (current && current.end < target.start) {
        append(current);
        current = existing[index++];
      }
      while (current && current.start <= target.end) {
        if (current.start < target.start) append({ ...current, end: target.start - 1 });
        if (current.end > target.end) {
          current = { ...current, start: target.end + 1 };
          break;
        }
        current = existing[index++];
      }
      if (color) append({ ...target, color });
    }
    while (current) {
      append(current);
      current = existing[index++];
    }
    groups.set(key, next);
  }
  return [...groups.values()].flat();
}

export function readViewStyle(style) {
  if (typeof style?.statusMode !== 'boolean' || !Array.isArray(style.colors) ||
      style.colors.length > maxColors || style.colors.some((entry) => !validCode(entry?.code) || !validColor(entry.color))) {
    throw new TagSetError(400, 'Некорректные настройки окраски.');
  }
  const colors = new Map(style.colors.map(({ code, color }) => [code.trim(), color.toLowerCase()]));
  const nwdColors = readNwdRanges(style.nwdColors ?? [], true);
  return { statusMode: style.statusMode, colors: [...colors].map(([code, color]) => ({ code, color })),
    ...(style.nwdColors && { nwdColors }) };
}

export function modelColorQueries(db, sheetCodes) {
  const list = db.prepare('SELECT tag_code AS code, color FROM model_colors ORDER BY tag_code');
  const find = db.prepare('SELECT code FROM tags WHERE code = ?');
  const assign = db.prepare(`INSERT INTO model_colors (tag_code, color) VALUES (?, ?)
    ON CONFLICT(tag_code) DO UPDATE SET color = excluded.color`);
  const remove = db.prepare('DELETE FROM model_colors WHERE tag_code = ?');
  const readNwd = db.prepare("SELECT value_json FROM project_settings WHERE key = 'nwd-colors'");
  const writeNwd = db.prepare(`INSERT INTO project_settings (key, value_json) VALUES ('nwd-colors', ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`);
  const listNwd = () => JSON.parse(readNwd.get()?.value_json ?? '[]');

  return {
    list: () => list.all(),
    listNwd,
    paint(value) {
      const { color, codes, tableId, nwdRanges = [] } = value ?? {};
      if (color !== null && !validColor(color)) throw new TagSetError(400, 'Выберите цвет модели.');
      const ranges = readNwdRanges(nwdRanges);
      let targets;
      if (Number.isSafeInteger(tableId) && tableId > 0 && codes === undefined && !ranges.length) {
        targets = sheetCodes(tableId);
        if (!targets) throw new TagSetError(404, 'Лист Excel не найден.');
      } else if (tableId === undefined && codes === undefined && ranges.length) {
        targets = [];
      } else if (tableId === undefined && Array.isArray(codes) && codes.length <= maxColors && codes.every(validCode)) {
        targets = codes;
      } else {
        throw new TagSetError(400, 'Укажите один тег, выборку или лист Excel.');
      }
      if (!targets.length && !ranges.length) throw new TagSetError(400, 'В выбранных строках нет тегов.');
      db.exec('BEGIN IMMEDIATE');
      try {
        const changed = [];
        const paint = color?.toLowerCase() ?? null;
        const seen = new Set();
        for (const input of targets) {
          const record = find.get(input.trim());
          if (!record) throw new TagSetError(400, 'Тег отсутствует в реестре: ' + input);
          const { code } = record;
          if (seen.has(code)) continue;
          seen.add(code);
          if (paint) assign.run(code, paint);
          else remove.run(code);
          changed.push({ code, color: paint });
        }
        const prevNwd = listNwd();
        const nwdColors = ranges.length ? recolorNwd(prevNwd, ranges, paint) : prevNwd;
        if (ranges.length) writeNwd.run(JSON.stringify(nwdColors));
        db.exec('COMMIT');
        return { colors: list.all(), changed, nwdColors };
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  };
}
