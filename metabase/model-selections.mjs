import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

const markerEn = 'Tectum 3D · selection v1\n';
const markerRu = 'Tectum 3D · выборка v1\n';
const legacyMarkers = ['Synapse · selection v1\n', 'Synapse · выборка v1\n', '3D Portal · выборка v1\n'];
const issue = (status, message) => Object.assign(new Error(message), { status });
const string = (s, max) => typeof s === 'string' && s.trim().length && s.length <= max && !/[\x00-\x1f]/.test(s);

function members(value) {
  const { codes, nwdNodes } = value || {};
  if (!Array.isArray(codes) || !Array.isArray(nwdNodes) || codes.length + nwdNodes.length > 5000 ||
    !codes.every(s => string(s, 512)) || !nwdNodes.every(n => n && string(n.model, 512) &&
      string(n.name, 2048) && Number.isSafeInteger(n.size) && n.size > 0 && Number.isSafeInteger(n.id) && n.id >= 0)) {
    throw issue(400, 'Некорректный состав выборки. Допускается до 5000 тегов и узлов.');
  }
  if (!codes.length && !nwdNodes.length) throw issue(400, 'Выберите теги или элементы в дереве.');
  return { codes: [...new Set(codes)], nwdNodes: [...new Map(nwdNodes.map(({ model, size, id, name }) =>
    [JSON.stringify([model, size, id]), { model, size, id, name }])).values()] };
}

function selectionSql(selection, engine, lang = 'ru') {
  const en = lang === 'en';
  // Encode text as data for each supported dialect, including quotes and backslashes in NWD names.
  const literal = value => {
    const hex = Buffer.from(value).toString('hex');
    return engine === 'sqlite' ? `CAST(X'${hex}' AS TEXT)` : `convert_from(decode('${hex}','hex'),'UTF8')`;
  };
  const rows = [
    ...selection.codes.map(code => [en ? 'Tag' : 'Тег', code, null, '']),
    ...selection.nwdNodes.map(n => [en ? 'NWD node' : 'Узел NWD', n.name, n.id, n.model])
  ].map(([type, name, id, model]) => `(${literal(type)},${literal(name)},${id ?? 'NULL'},${literal(model)})`);
  const cols = en ? '"Type","Tag or element","Node ID","Model"' : '"Тип","Тег или элемент","ID узла","Модель"';
  return `WITH selection(${cols}) AS (VALUES\n` + rows.join(',\n') +
    '\n) SELECT * FROM selection';
}

export function createModelRevision(source) {
  let cached;
  return async function revision(model) {
    if (model === 'ifc') return 'ifc:default'; // IFC selection membership uses registry codes.
    if (!source) throw issue(404, 'Файл модели NWD не настроен (TECTUM_NWD_FILE).');
    const info = await stat(source);
    const key = [info.ino, info.size, info.mtimeMs].join(':');
    if (cached?.key !== key) {
      const hash = async () => {
        const digest = createHash('sha256');
        for await (const part of createReadStream(source)) digest.update(part);
        return digest.digest('hex');
      };
      cached = { key, result: hash().catch(error => { cached = null; throw error; }) };
    }
    return cached.result;
  };
}

export function selectionRoutes({ revision, metabase, viewerOrigin, request }) {
  if (typeof request !== 'function') throw new Error('selectionRoutes requires an explicit request gateway.');
  return async function selections(req, res, model) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!['ifc','nwd'].includes(model)) throw issue(400, 'Неизвестная модель.');
      if (req.method !== 'GET' && (req.method !== 'POST' || req.headers.origin !== viewerOrigin ||
        !req.headers['content-type']?.startsWith('application/json'))) throw issue(403, 'Источник запроса не разрешён.');
      const session = /(?:^|;\s*)metabase\.SESSION=([^;\s]+)/.exec(req.headers.cookie || '')?.[1];
      if (!session) throw issue(401, 'Откройте дашборд под своей учётной записью Metabase. Для записи нужен общий хост с просмотрщиком.');
      async function api(path, body) {
        const result = await request(metabase + '/api' + path, { signal: AbortSignal.timeout(30000),
          method: body ? 'POST' : 'GET', headers: { 'X-Metabase-Session': session, 'Content-Type': 'application/json' },
          ...(body ? { body: JSON.stringify(body) } : {}) });
        if (!result.ok) throw issue(result.status, 'Metabase вернул HTTP ' + result.status +
          (result.status === 403 ? '. Проверьте права на коллекцию и создание SQL-вопросов.' : '.'));
        return result.json();
      }
      const user = await api('/user/current');
      const collection = Number(process.env.TECTUM_MB_COLLECTION_ID || user.personal_collection_id);
      if (!Number.isSafeInteger(collection) || collection < 1) throw issue(403, 'Недоступна коллекция для выборок.');
      const version = await revision(model);
      const expectedVersion = new URL(req.url, viewerOrigin).searchParams.get('version');
      if (expectedVersion !== version) throw issue(409, 'Модель обновилась. Перезагрузите дашборд для работы с выборками.');
      if (req.method === 'GET') {
        const items = [];
        for (let offset = 0; ; offset += 100) {
          const page = await api('/collection/' + collection + '/items?models=card&limit=100&offset=' + offset);
          for (const card of page.data) {
            const prefix = [markerEn, markerRu, ...legacyMarkers].find(m => card.description?.startsWith(m)) || '';
            if (!prefix) continue;
            try {
              const saved = JSON.parse(card.description.slice(prefix.length));
              if (saved.model === model && saved.version === version)
                items.push({ id: card.id, name: card.name, ...members(saved) });
            } catch { /* Questions edited outside the viewer may no longer describe a selection. */ }
          }
          if (page.data.length < 100 || offset + 100 >= page.total) break;
        }
        res.end(JSON.stringify({ items })); return;
      }
      const parts = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > 1024 * 1024) throw issue(413, 'Состав выборки превышает 1 МБ.');
        parts.push(part);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(parts)); } catch { throw issue(400, 'Некорректный формат выборки.'); }
      if (!string(input?.name, 150)) throw issue(400, 'Введите название длиной до 150 символов.');
      const selected = members(input);
      const lang = input?.lang === 'en' ? 'en' : 'ru';
      const databases = (await api('/database')).data;
      const configured = model === 'ifc'
        ? process.env.TECTUM_MB_IFC_DB_ID
        : process.env.TECTUM_MB_NWD_DB_ID;
      const db = databases.find(d => configured ? d.id === Number(configured) :
        (model === 'ifc' ? ['Tectum 3D', 'Реестр Tectum 3D', 'Реестр Synapse', 'Synapse', 'Реестр 3D Portal'].includes(d.name) : ['Tectum 3D · NWD', 'Synapse · NWD'].includes(d.name)));
      if (!db || !['sqlite', 'postgres'].includes(db.engine)) throw issue(400, 'Для выборок укажите доступную базу SQLite или PostgreSQL.');
      const marker = lang === 'en' ? markerEn : markerRu;
      const card = await api('/card', { name: input.name.trim(), collection_id: collection, display: 'table',
        description: marker + JSON.stringify({ model, version, ...selected }), visualization_settings: {},
        dataset_query: { database: db.id, type: 'native', native: { query: selectionSql(selected, db.engine, lang) } } });
      res.writeHead(201).end(JSON.stringify({ id: card.id, name: card.name }));
    } catch (error) {
      res.writeHead(error.status || 502).end(JSON.stringify({ error: error.status ? error.message : 'Не удалось связаться с Metabase или прочитать модель.' }));
    }
  };
}
