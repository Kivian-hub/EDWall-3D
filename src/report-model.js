import { currentLanguage, onLanguageChange, setupLanguage, setupSettings, t } from './i18n.js';
import { createViewer } from './viewer.js';
import { setupReportWorkspace } from './report-workspace.js';
import { apiFetch } from './transport.js';
import { setupNetworkModeSettings } from './network-settings.js';
import { viewerRegistry, applyViewerSelect, parseViewerHash, serializeViewerHash } from '../core/snapshot/viewer-state.mjs';

import './workspace.css';
import edwallLightLogo from './brand/edwall-light.svg?inline';
import edwallDarkLogo from './brand/edwall-dark.svg?inline';
import { initTheme } from './themes.js';
initTheme(document.querySelector('.report-actions'));
function syncReportBrandLogo() {
  const logo = document.getElementById('report-brand-logo');
  if (!logo) return;
  logo.src = document.documentElement.dataset.theme === 'dark' ? edwallDarkLogo : edwallLightLogo;
}
syncReportBrandLogo();
window.addEventListener('tectum:theme', syncReportBrandLogo);

const el = (id) => document.getElementById(id);
const isNwd = ['nwd'].includes(new URLSearchParams(location.search).get('model'));
let customModelName = isNwd ? 'plant.nwd' : '';
function currentModelName() { return customModelName || t('reportModel.ifcModelName'); }
function syncHeaderTitle() {
  const titleName = currentModelName();
  el('title').textContent = code ? titleName + ' · ' + code : titleName;
  document.title = titleName + ' · EDWall-3D';
  el('scene').querySelector('canvas')?.setAttribute('aria-label', titleName);
}
const status = el('status');
const resetOverviewBtn = el('viewer-reset-overview');
const backReportBtn = el('viewer-back-report');
const docsPanel = el('viewer-docs-panel');
const docsBody = el('viewer-docs-body');
el('retry').onclick = () => location.reload();
let viewer;
let lastStatus = { kind: 'loading' };
let lastMeasure = null;
let currentDocAnchors = [];
let docsAvailable = true;
try {
  viewer = createViewer(el('scene'), () => {});
  syncHeaderTitle();
} catch {
  lastStatus = { kind: 'key', key: 'reportModel.open3dFailed' };
  status.textContent = t('reportModel.open3dFailed');
  el('retry').hidden = false;
}
const modeButtons = [...el('modes').querySelectorAll('button')];
let registry, nodes, session;
let ready = false, revision = 0, appliedRevision = -1;
let queue = Promise.resolve();
let mode = 'overview', code = '', ids = [], region = null, possible = null;
let viewerState = parseViewerHash('');
let temporary = [];
let measuring = false;
let lastNeighbors = 0;
let parentOrigin = null;
const allowedParentOrigins = new Set();
if (location.origin && location.origin !== 'null') allowedParentOrigins.add(location.origin);
for (const origin of Array.isArray(window.__TECTUM_VIEWER_PARENT_ORIGINS__) ? window.__TECTUM_VIEWER_PARENT_ORIGINS__ : []) {
  try { const parsed = new URL(origin); if (parsed.origin === origin && /^https?:$/.test(parsed.protocol)) allowedParentOrigins.add(origin); } catch {}
}
try {
  const referrerOrigin = document.referrer ? new URL(document.referrer).origin : '';
  if (allowedParentOrigins.has(referrerOrigin)) parentOrigin = referrerOrigin;
} catch {}
const model = isNwd ? { url: '/nwd/plant.nwd', format: 'nwd' }
  : { url: '/model.ifc', meshUrl: '/api/models/default/mesh', format: 'ifc' };
let workspace;

function postViewerMessage(message) {
  try { window.parent.postMessage(message, parentOrigin || location.origin); } catch {}
}
function postViewerContext() {
  if (!ready) return;
  postViewerMessage({ type: 'tectum:context', tag: code, neighbors: lastNeighbors,
    loaded: lastNeighbors, total: Math.max(possible ?? 0, lastNeighbors) });
}

function controls() {
  el('tools').disabled = el('modes').disabled = !ready;
  for (const b of modeButtons) {
    b.disabled = !registry?.has(code) && b.dataset.mode !== 'overview';
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  el('side').disabled = el('opacity').disabled = mode !== 'context';
  el('focus-tag').disabled = !registry?.has(code);
}
function renderStatus() {
  if (lastStatus.kind === 'chooseTag') {
    status.textContent = t('viewer.empty');
  } else if (lastStatus.kind === 'highlighted') {
    let text = t('reportModel.highlighted', { code: lastStatus.code, picked: lastStatus.picked, total: lastStatus.total });
    if (lastStatus.hasRegion) {
      text += t('reportModel.cubeSummary', { side: lastStatus.side, neighbors: lastStatus.neighbors });
      if (lastStatus.possible !== null && lastStatus.neighbors < lastStatus.possible) {
        text += t('reportModel.boundCandidates', { possible: lastStatus.possible });
      }
    }
    status.textContent = text;
  } else if (lastStatus.kind === 'key') {
    status.textContent = t(lastStatus.key, lastStatus.vars);
  } else if (lastStatus.kind === 'raw') {
    status.textContent = lastStatus.text;
  }
  if (resetOverviewBtn) resetOverviewBtn.hidden = !lastStatus.recoverable;
}

function renderViewerDocs() {
  if (!docsPanel || !docsBody) return;
  if (!code || !currentDocAnchors.length) {
    docsPanel.hidden = true;
    docsBody.replaceChildren();
    return;
  }
  docsBody.replaceChildren();
  for (const doc of currentDocAnchors) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'viewer-doc-anchor';
    btn.textContent = doc.page != null
      ? t('documents.openAnchor', { file: doc.name, page: doc.page })
      : doc.location ? t('documents.openLocation', { file: doc.name, location: doc.location }) : doc.name;
    btn.onclick = () => {
      postViewerMessage({ type: 'tectum:document', tag: code, documentId: doc.id, name: doc.name, page: doc.page, location: doc.location });
      if (doc.excerpt) {
        let ex = btn.nextElementSibling;
        if (!ex || !ex.classList.contains('viewer-doc-excerpt')) {
          ex = document.createElement('p');
          ex.className = 'viewer-doc-excerpt';
          ex.textContent = [doc.location, doc.excerpt].filter(Boolean).join(' · ');
          btn.after(ex);
        } else {
          ex.hidden = !ex.hidden;
        }
      }
    };
    docsBody.append(btn);
  }
  docsPanel.hidden = false;
}

async function loadViewerDocs(tagCode) {
  currentDocAnchors = [];
  renderViewerDocs();
  if (isNwd || !tagCode || !docsAvailable) return;
  try {
    const resp = await apiFetch('/api/documents?tag=' + encodeURIComponent(tagCode));
    if (resp.status === 404) { docsAvailable = false; return; }
    if (!resp.ok) return;
    const payload = await resp.json();
    if (tagCode !== code) return;
    currentDocAnchors = (payload.mentions || []).map((m) => ({
      id: m.id, name: m.name, revision: m.revision, page: m.page ?? null, location: m.location || '', excerpt: m.excerpt || ''
    }));
    renderViewerDocs();
  } catch {}
}

function paint() {
  const display = viewer.present(ids, { region, isolate: mode === 'isolate',
    showShell: isNwd || Boolean(region), dimOpacity: Number(el('opacity').value) / 100 });
  if (ids.length && display.picked !== ids.length) {
    const err = new Error(t('reportModel.partialGeometry'));
    err.i18nKey = 'reportModel.partialGeometry';
    throw err;
  }
  const neighbors = display.visible - display.picked;
  lastNeighbors = neighbors;
  status.dataset.neighbors = neighbors;
  if (ids.length) {
    lastStatus = { kind: 'highlighted', code, picked: display.picked, total: ids.length, hasRegion: Boolean(region), side: el('side').value, neighbors, possible };
  } else {
    lastStatus = { kind: 'chooseTag' };
  }
  renderStatus();
  syncHeaderTitle();
}
function frame() {
  viewer.fit(mode === 'overview' ? [] : ids, { resetDirection: true });
  el('view').value = viewerState.view;
  if (viewerState.view !== 'iso') viewer.setViewPreset(viewerState.view, mode === 'overview' ? [] : ids);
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
    if (code && !row) { const error = new Error(t('viewer.missingTag', { tag: code })); error.code = 'SNAPSHOT_TAG_NOT_FOUND'; error.i18nKey = 'viewer.missingTag'; error.i18nVars = { tag: code }; error.recoverable = true; throw error; }
    if (row && isNwd) {
      const match = nodes.get(code);
      if (!match?.ids.length || match.ids.length !== row.expected) { const err = new Error(t('reportModel.geometryMismatch')); err.i18nKey = 'reportModel.geometryMismatch'; err.recoverable = true; throw err; }
      temporary = match.ids.filter((_, i) => !viewer.hasGeometry(match.guids[i]));
      if (temporary.length) await viewer.loadNwdGeometry(session, { ids: temporary });
      if (ticket !== revision) return;
      ids = match.guids;
      status.dataset.node = match.ids.join(',');
    } else if (row) {
      ids = row.geometryIds ?? [];
    }
    if (row && !ids.length) { const error = new Error(t('viewer.noGeometry', { tag: code })); error.code = 'SNAPSHOT_TAG_NO_GEOMETRY'; error.i18nKey = 'viewer.noGeometry'; error.i18nVars = { tag: code }; error.recoverable = true; throw error; }
    if (row && mode === 'context') {
      region = viewer.selectionCube(ids, Number(el('side').value));
      if (!region) { const err = new Error(t('reportModel.noBounds')); err.i18nKey = 'reportModel.noBounds'; err.recoverable = true; throw err; }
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
    void loadViewerDocs(code);
    postViewerContext();
  } catch (error) {
    if (ticket !== revision) return;
    await releaseTemporary();
    if (ticket !== revision) return;
    ids = []; region = null; mode = 'overview';
    paint(); frame(); controls();
    lastStatus = error.i18nKey
      ? { kind: 'key', key: error.i18nKey, vars: error.i18nVars, recoverable: Boolean(error.recoverable) }
      : { kind: 'raw', text: error.message, recoverable: Boolean(error.recoverable) };
    renderStatus();
    void loadViewerDocs(code);
    postViewerMessage({ type: 'tectum:error', code: error.code || 'SNAPSHOT_VIEWER_ERROR' });
  }
}
function refresh() {
  const ticket = ++revision;
  controls();
  if (!ready || workspace?.active) return;
  lastStatus = code
    ? { kind: 'key', key: 'reportModel.preparingView', vars: { code } }
    : { kind: 'key', key: 'reportModel.overview' };
  renderStatus();
  queue = queue.catch(() => {}).then(() => update(ticket));
}
function writeViewerHash() {
  try { history.replaceState(null, '', serializeViewerHash(viewerState)); } catch {}
}
function applyViewerState(next) {
  viewerState = next;
  code = next.tag;
  mode = next.mode;
  el('side').value = String(next.side);
  el('opacity').value = String(next.opacity);
  el('percent').value = next.opacity + '%';
  el('view').value = next.view;
}
function readTag() {
  let next;
  try { next = parseViewerHash(location.hash); }
  catch (error) {
    lastStatus = { kind: 'key', key: 'report.invalidViewerState', recoverable: true };
    renderStatus();
    postViewerMessage({ type: 'tectum:error', code: error.code || 'SNAPSHOT_VIEWER_INVALID_STATE' });
    return;
  }
  if (next.tag === 'null' && !registry?.has(next.tag)) next = { ...next, tag: '', mode: 'overview' };
  applyViewerState(next);
  if (workspace?.active) { workspace.tagChanged(); return; }
  endMeasurements();
  refresh();
}
function measureFeedback(value) {
  lastMeasure = value;
  el('clear-measure').disabled = !value;
  el('distance').textContent = value?.distance !== undefined
    ? t('reportModel.distance', { value: value.distance.toLocaleString(currentLanguage() === 'en' ? 'en-US' : 'ru', { maximumFractionDigits: 3 }) })
    : measuring ? (value?.pending ? t('reportModel.pointB') : t('reportModel.pointA')) : '';
}
if (resetOverviewBtn) {
  resetOverviewBtn.onclick = () => {
    const next = parseViewerHash('');
    applyViewerState(next);
    writeViewerHash();
    endMeasurements();
    refresh();
  };
}
if (backReportBtn) {
  const hasReturnContext = window.parent !== window || Boolean(document.referrer) || new URLSearchParams(location.search).has('return');
  backReportBtn.hidden = !hasReturnContext;
  backReportBtn.onclick = () => {
    postViewerMessage({ type: 'tectum:back', tag: code });
    const ret = new URLSearchParams(location.search).get('return');
    if (ret && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(ret)) { location.assign(ret); return; }
    if (window.parent === window && document.referrer && history.length > 1) history.back();
  };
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
  viewerState = { ...viewerState, mode };
  writeViewerHash();
  endMeasurements();
  refresh();
};
el('side').onchange = () => {
  viewerState = { ...viewerState, side: Number(el('side').value) };
  writeViewerHash();
  endMeasurements(); refresh();
};
el('opacity').oninput = () => {
  viewerState = { ...viewerState, opacity: Number(el('opacity').value) };
  writeViewerHash();
  el('percent').value = el('opacity').value + '%';
  if (region && ids.length && appliedRevision === revision) paint();
};
el('projection').onchange = () => viewer.setProjection(el('projection').value);
el('focus-tag').onclick = () => { if (ids.length) viewer.fit(ids, { includeRegion: false }); };
el('view').onchange = () => {
  viewerState = { ...viewerState, view: el('view').value };
  writeViewerHash();
  viewer.setViewPreset(el('view').value, mode === 'overview' ? [] : ids);
};
if (viewer) window.addEventListener('hashchange', readTag);
if (viewer) window.addEventListener('message', (event) => {
  if (event.source !== window.parent || !allowedParentOrigins.has(event.origin)) return;
  parentOrigin = event.origin;
  let next;
  try { next = applyViewerSelect(viewerState, event.data); }
  catch (error) { postViewerMessage({ type: 'tectum:error', code: error.code || 'SNAPSHOT_VIEWER_ERROR' }); return; }
  if (!next) return;
  applyViewerState(next);
  writeViewerHash();
  endMeasurements();
  refresh();
});

async function open() {
  const response = await apiFetch(isNwd ? '/nwd/registry' : '/api/tags');
  if (!response.ok) throw new Error(t('reportModel.registryFailed'));
  const data = await response.json();
  if (isNwd && data.modelName) {
    customModelName = data.modelName;
    syncHeaderTitle();
  }
  registry = viewerRegistry(data.tags);
  await viewer.loadModel(model.url, model, new Map(), { spatialIndex: isNwd,
    onProgress(message) { lastStatus = { kind: 'raw', text: message }; renderStatus(); } });
  if (isNwd) {
    lastStatus = { kind: 'key', key: 'reportModel.mappingBranches' };
    renderStatus();
    [session] = viewer.getNwdSessions();
    const matches = await viewer.registryNwdNodes(session, data.tags);
    nodes = new Map(matches.map((row) => [row.code, row]));
    status.dataset.resolved = matches.filter((row) => row.ids.length && row.ids.length === registry.get(row.code).expected).length;
  }
  ready = true;
  workspace = setupReportWorkspace({
    viewer, model: { ...model, name: data.modelName || currentModelName(), filename: data.modelName || (isNwd ? 'plant.nwd' : 'model.ifc'), sizeBytes: session?.size || 0 },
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
  postViewerMessage({ type: 'tectum:ready' });
}
if (viewer) open().catch((err) => {
  lastStatus = err.code === 'SNAPSHOT_DUPLICATE_TAG'
    ? { kind: 'key', key: 'viewer.duplicateTag', vars: { tag: err.tag } }
    : { kind: 'key', key: 'reportModel.openModelFailed', vars: { message: err.message } };
  renderStatus();
  el('retry').hidden = false;
  postViewerMessage({ type: 'tectum:error', code: err.code || 'SNAPSHOT_VIEWER_OPEN_FAILED' });
});

setupLanguage('.report-actions');
setupSettings('.report-actions');
setupNetworkModeSettings('.report-actions');
onLanguageChange(() => {
  syncHeaderTitle();
  renderStatus();
  measureFeedback(lastMeasure);
  renderViewerDocs();
});
