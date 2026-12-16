import { currentLanguage, setupLanguage, setupSettings } from './i18n.js';
import { createViewer } from './viewer.js';
import { setupReportWorkspace } from './report-workspace.js';

import { initTheme } from './themes.js';
import themeStyles from './themes.css?inline';

// The local report host only serves HTML, JS and the IFC runtime.
const style = document.createElement('style');
style.textContent = themeStyles;
document.head.append(style);
initTheme(document.querySelector('.report-actions'), { fallback: 'dark' });

const el = (id) => document.getElementById(id);
const isNwd = ['nwd'].includes(new URLSearchParams(location.search).get('model'));
const name = isNwd ? 'plant.nwd' : 'Техническое помещение · IFC';
el('title').textContent = name;
document.title = name + ' · Kladis 3D';
const status = el('status');
el('retry').onclick = () => location.reload();
let viewer;
try {
  viewer = createViewer(el('scene'), () => {});
  el('scene').querySelector('canvas').setAttribute('aria-label', name);
} catch {
  status.textContent = 'Не удалось открыть 3D-сцену. Проверьте поддержку WebGL 2 и аппаратное ускорение браузера.';
  el('retry').hidden = false;
}
const modeButtons = [...el('modes').querySelectorAll('button')];
let registry, nodes, session;
let ready = false, revision = 0, appliedRevision = -1;
let queue = Promise.resolve();
let mode = 'overview', code = '', ids = [], region = null, possible = null;
let temporary = [];
let measuring = false;
const model = isNwd ? { url: '/nwd/plant.nwd', format: 'nwd' }
  : { url: '/model.ifc', meshUrl: '/api/models/default/mesh', format: 'ifc' };
let workspace;

function controls() {
  el('tools').disabled = el('modes').disabled = !ready;
  for (const b of modeButtons) {
    b.disabled = !registry?.has(code) && b.dataset.mode !== 'overview';
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  el('side').disabled = el('opacity').disabled = mode !== 'context';
  el('focus-tag').disabled = !registry?.has(code);
}
function paint() {
  const display = viewer.present(ids, { region, isolate: mode === 'isolate',
    showShell: isNwd || Boolean(region), dimOpacity: Number(el('opacity').value) / 100 });
  if (ids.length && display.picked !== ids.length) throw new Error('Часть геометрии выбранного тега недоступна.');
  const neighbors = display.visible - display.picked;
  status.dataset.neighbors = neighbors;
  status.textContent = ids.length ? code + ' · Подсвечено ' + display.picked + ' из ' + ids.length : 'Выберите тег в отчёте';
  if (region) {
    status.textContent += ' · Куб ' + el('side').value + ' м · Соседних объектов: ' + neighbors;
    if (possible !== null && neighbors < possible) status.textContent += ' (кандидатов по габаритам: ' + possible + ')';
  }
}
function frame() {
  viewer.fit(mode === 'overview' ? [] : ids, { resetDirection: true });
  el('view').value = 'iso';
}
async function releaseTemporary() {
  if (temporary.length) await viewer.unloadNwdGeometry(session, { ids: temporary });
  temporary = [];
}
async function update(ticket) {
  if (!ready || ticket !== revision) return;
  try {
    await releaseTemporary();
    if (ticket !== revision) return;
    ids = []; region = null; possible = null;
    delete status.dataset.node;
    const row = registry.get(code);
    if (code && !row) throw new Error('Тег отсутствует в реестре.');
    if (row && isNwd) {
      const match = nodes.get(code);
      if (!match?.ids.length || match.ids.length !== row.expected) throw new Error('Состав геометрии отличается от реестра.');
      temporary = match.ids.filter((_, i) => !viewer.hasGeometry(match.guids[i]));
      if (temporary.length) await viewer.loadNwdGeometry(session, { ids: temporary });
      if (ticket !== revision) return;
      ids = match.guids;
      status.dataset.node = match.ids.join(',');
    } else if (row) {
      ids = row.geometryIds ?? [];
    }
    if (row && !ids.length) throw new Error('У тега нет геометрии.');
    if (row && mode === 'context') {
      region = viewer.selectionCube(ids, Number(el('side').value));
      if (!region) throw new Error('Не найдены габариты объекта.');
      if (session) {
        const plan = await viewer.reportNeighborhood(session, region, nodes.get(code).ids);
        if (ticket !== revision) return;
        possible = plan.total;
        if (plan.fresh.length) {
          temporary.push(...plan.fresh);
          await viewer.loadNwdGeometry(session, { ids: plan.fresh });
          if (ticket !== revision) return;
        }
      }
    }
    paint();
    frame();
    appliedRevision = ticket;
  } catch (error) {
    if (ticket !== revision) return;
    await releaseTemporary();
    if (ticket !== revision) return;
    ids = []; region = null; mode = 'overview';
    paint(); frame(); controls();
    status.textContent = error.message;
  }
}
function refresh() {
  const ticket = ++revision;
  controls();
  if (!ready || workspace?.active) return;
  status.textContent = code ? 'Подготовка вида · ' + code : 'Общий вид…';
  queue = queue.catch(() => {}).then(() => update(ticket));
}
function readTag() {
  try { code = decodeURIComponent(location.hash.slice(1)); }
  catch { code = location.hash.slice(1); }
  if (code === 'null' && !registry?.has(code)) code = '';
  mode = code ? 'context' : 'overview';
  if (workspace?.active) { workspace.tagChanged(); return; }
  endMeasurements();
  refresh();
}
function measureFeedback(value) {
  el('clear-measure').disabled = !value;
  el('distance').textContent = value?.distance !== undefined
    ? 'Расстояние: ' + value.distance.toLocaleString(currentLanguage() === 'en' ? 'en-US' : 'ru', { maximumFractionDigits: 3 }) + ' м'
    : measuring ? (value?.pending ? 'Укажите вторую точку' : 'Укажите первую точку') : '';
}
function endMeasurements() {
  measuring = false;
  viewer.setMeasureMode(false);
  viewer.clearMeasurements();
  el('measure').setAttribute('aria-pressed', 'false');
  measureFeedback(null);
}
el('measure').onclick = () => {
  measuring = !measuring;
  viewer.setMeasureMode(measuring, measureFeedback);
  el('measure').setAttribute('aria-pressed', String(measuring));
  if (measuring) el('scene').querySelector('details').open = false;
  measureFeedback(viewer.getMeasurements().at(-1));
};
el('clear-measure').onclick = () => viewer.clearMeasurements();
for (const b of modeButtons) b.onclick = () => {
  if (mode === b.dataset.mode) { frame(); return; }
  mode = b.dataset.mode;
  endMeasurements();
  refresh();
};
el('side').onchange = () => { endMeasurements(); refresh(); };
el('opacity').oninput = () => {
  el('percent').value = el('opacity').value + '%';
  if (region && ids.length && appliedRevision === revision) paint();
};
el('projection').onchange = () => viewer.setProjection(el('projection').value);
el('focus-tag').onclick = () => { if (ids.length) viewer.fit(ids, { includeRegion: false }); };
el('view').onchange = () => viewer.setViewPreset(el('view').value, mode === 'overview' ? [] : ids);
if (viewer) window.addEventListener('hashchange', readTag);

async function open() {
  const response = await fetch(isNwd ? '/nwd/registry' : '/api/tags');
  if (!response.ok) throw new Error('Не удалось открыть реестр');
  const data = await response.json();
  if (isNwd && data.modelName) {
    el('title').textContent = data.modelName;
    el('scene').querySelector('canvas').setAttribute('aria-label', data.modelName);
  }
  registry = new Map(data.tags.map((row) => [row.code, row]));
  await viewer.loadModel(model.url, model, new Map(), { spatialIndex: isNwd,
    onProgress(message) { status.textContent = message; } });
  if (isNwd) {
    status.textContent = 'Сопоставление тегов с ветками модели…';
    [session] = viewer.getNwdSessions();
    const matches = await viewer.registryNwdNodes(session, data.tags);
    nodes = new Map(matches.map((row) => [row.code, row]));
    status.dataset.resolved = matches.filter((row) => row.ids.length && row.ids.length === registry.get(row.code).expected).length;
  }
  ready = true;
  workspace = setupReportWorkspace({
    viewer, model: { ...model, name: data.modelName || name, filename: data.modelName || (isNwd ? 'plant.nwd' : 'model.ifc'), sizeBytes: session?.size || 0 },
    tags: data.tags.map(row => ({ ...row, geometryIds: isNwd ? nodes.get(row.code)?.guids || [] : row.geometryIds })),
    getCode: () => code, isNwd, version: isNwd ? data.version : 'ifc:default',
    getContext: () => ({ side: Number(el('side').value), mode, opacity: Number(el('opacity').value) }),
    setContext(settings) {
      if (settings.side != null) el('side').value = String(settings.side);
      if (settings.opacity != null) {
        el('opacity').value = String(settings.opacity);
        el('percent').value = el('opacity').value + '%';
      }
      if (settings.mode && registry.has(code)) mode = settings.mode;
    },
    async prepare() { await queue; endMeasurements(); },
    async loadCodes(codes) {
      if (!session) return;
      const missing = new Set();
      for (const tag of codes) {
        const match = nodes.get(tag);
        match?.ids.forEach((id, i) => { if (!viewer.hasGeometry(match.guids[i])) missing.add(id); });
      }
      if (missing.size) await viewer.loadNwdGeometry(session, { ids: [...missing] });
    },
    resume() {
      viewer.attach(el('scene'));
      viewer.resetSections();
      viewer.setProjection(el('projection').value);
      endMeasurements();
      refresh();
    }
  });
  readTag();
}
if (viewer) open().catch((err) => {
  status.textContent = 'Ошибка открытия модели · ' + err.message;
  el('retry').hidden = false;
});

setupLanguage('.report-actions');
setupSettings('.report-actions');
