import './workspace.css';
import './snapshot-report.css';
import { onLanguageChange, setupLanguage, setupSettings, t } from './i18n.js';
import { initTheme } from './themes.js';
import { createViewer } from './viewer.js';
import { apiFetch } from './transport.js';
import { viewerRegistry, applyViewerSelect, normalizeViewerState, parseViewerHash, serializeViewerHash } from '../core/snapshot/viewer-state.mjs';
import { fillAllNeighborhood, SNAPSHOT_NEIGHBORHOOD_LIMIT } from '../core/snapshot/neighborhood-all.mjs';

let data;
let manifest;
let registry;
let viewer;
let dom;
let ready = false;
let state;
let revision = 0;
let queue = Promise.resolve();
let ids = [];
let region = null;
let allowedParentOrigins = new Set();
let parentOrigin = null;
let lastNeighbors = 0;
let nwdMatches = new Map();
let nwdTemporary = [];
let possibleNeighbors = 0;
let keepTemporaryOnce = false;
let lastStatusState = { kind: 'loading' };
let activeDocPreview = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function option(value, text) { const node = el('option', '', text); node.value = String(value); return node; }
function decodeBase64(value) {
  const binary = atob(String(value));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
function status(text) {
  const node = document.getElementById('snapshot-report-status');
  if (node) node.textContent = text;
}
function post(message) {
  const target = parentOrigin || (/^https?:$/.test(location.protocol) ? location.origin : '');
  if (!target) return;
  try { window.parent.postMessage(message, target); } catch {}
}

function renderStatus() {
  if (!dom) return;
  let text = '';
  if (lastStatusState.kind === 'loading') text = t('snapshotReport.loading');
  else if (lastStatusState.kind === 'overview') text = t('snapshotReport.overviewHint');
  else if (lastStatusState.kind === 'highlighted') {
    text = t('snapshotReport.highlighted', {
      tag: lastStatusState.tag,
      count: lastStatusState.count,
      total: lastStatusState.total,
      neighbors: lastStatusState.neighbors,
      side: lastStatusState.side
    });
    if (lastStatusState.possibleNeighbors > lastStatusState.neighbors) {
      text += ' · ' + t('snapshotReport.neighborBudgetPartial', {
        loaded: lastStatusState.neighbors,
        total: lastStatusState.possibleNeighbors
      });
    }
  } else if (lastStatusState.kind === 'key') {
    text = t(lastStatusState.key, lastStatusState.vars);
  } else if (lastStatusState.kind === 'raw') {
    text = lastStatusState.text;
  }
  status(text);
  if (dom.resetOverview) dom.resetOverview.hidden = !lastStatusState.recoverable;
}

function renderSnapshotDocuments() {
  if (!dom?.docsBody || !dom?.docsPanel) return;
  const row = state?.tag ? registry?.get(state.tag) : null;
  const docs = Array.isArray(row?.documents) ? row.documents : [];
  dom.docsSummary.textContent = docs.length
    ? t('viewer.linkedDocuments') + ' (' + docs.length + ')'
    : t('viewer.linkedDocuments');
  dom.docsBody.replaceChildren();
  if (!docs.length) {
    activeDocPreview = null;
    dom.docsBody.append(el('p', 'snapshot-doc-empty', t('viewer.noLinkedDocuments')));
    return;
  }
  if (activeDocPreview && !docs.includes(activeDocPreview)) activeDocPreview = null;
  if (activeDocPreview) {
    const card = el('div', 'snapshot-doc-preview');
    const backBtn = el('button', 'secondary-action', t('documents.previewBack'));
    backBtn.type = 'button';
    backBtn.id = 'snapshot-doc-preview-back';
    backBtn.onclick = () => { activeDocPreview = null; renderSnapshotDocuments(); dom.docsSummary.focus({ preventScroll: true }); };
    const title = el('h3', '', activeDocPreview.name + ' · ' + t('documents.version', { revision: activeDocPreview.revision }));
    const metaText = activeDocPreview.page != null
      ? t('documents.page', { page: activeDocPreview.page }) + (activeDocPreview.location ? ' · ' + activeDocPreview.location : '')
      : (activeDocPreview.location || '');
    card.append(backBtn, title);
    if (metaText) card.append(el('p', 'snapshot-doc-meta', metaText));
    card.append(el('p', 'snapshot-doc-tag', state.tag));
    dom.docsBody.append(card);
    return;
  }
  for (const doc of docs) {
    const label = doc.page != null
      ? t('documents.openAnchor', { file: doc.name, page: doc.page })
      : doc.location ? t('documents.openLocation', { file: doc.name, location: doc.location }) : doc.name;
    const btn = el('button', 'secondary-action snapshot-doc-btn', label);
    btn.type = 'button';
    btn.onclick = () => {
      activeDocPreview = doc;
      post({ type: 'tectum:document', tag: state.tag, documentId: doc.id, name: doc.name, page: doc.page, location: doc.location });
      renderSnapshotDocuments();
      document.getElementById('snapshot-doc-preview-back')?.focus({ preventScroll: true });
    };
    dom.docsBody.append(btn);
  }
}

function updateLocalizedChrome() {
  if (!dom || !manifest) return;
  document.title = t('snapshotReport.title') + ' · ' + manifest.snapshotId + ' r' + manifest.revision;
  dom.heading.textContent = t('snapshotReport.title');
  const tagPart = state?.tag ? ' · ' + state.tag : '';
  dom.badge.textContent = t('viewer.snapshotBadge', { rev: manifest.revision }) + tagPart + ' · ' + t('common.readOnly');
  dom.meta.textContent = t('snapshotReport.meta', {
    snapshotId: manifest.snapshotId, revision: manifest.revision, createdAt: manifest.createdAt
  });
  dom.counts.textContent = t('snapshotReport.counts', manifest.counts);
  dom.toolsSummary.textContent = t('viewer.toolsSummary');
  dom.tagLabel.textContent = t('snapshotReport.tag');
  dom.sideLabel.textContent = t('snapshotReport.side');
  dom.modeLabel.textContent = t('snapshotReport.modeLabel');
  dom.viewLabel.textContent = t('snapshotReport.viewLabel');
  dom.opacityLabel.textContent = t('snapshotReport.opacity');
  if (dom.tag.options[0]) dom.tag.options[0].textContent = t('snapshotReport.overview');
  for (const opt of dom.side.options) opt.textContent = t('viewer.distance', { value: opt.value });
  for (const opt of dom.mode.options) opt.textContent = t('snapshotReport.mode.' + opt.value);
  for (const opt of dom.view.options) opt.textContent = t('snapshotReport.view.' + opt.value);
  dom.fit.textContent = t('scene.focus');
  dom.cube.textContent = t('snapshotReport.showCube');
  dom.allCube.textContent = t('snapshotReport.allInCube');
  dom.back.textContent = t('viewer.backToReport');
  dom.resetOverview.textContent = t('viewer.resetOverview');
  dom.scene.setAttribute('aria-label', t('viewer.sceneAria'));
  renderSnapshotDocuments();
  renderStatus();
}

function returnToReport(message) {
  post(message);
  const target = new URLSearchParams(location.search).get('return');
  if (target && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(target)) location.assign(target);
  else if (window.parent === window && document.referrer && history.length > 1) history.back();
}

function hasReportReturn() {
  const target = new URLSearchParams(location.search).get('return');
  return window.parent !== window || Boolean(document.referrer && history.length > 1) ||
    Boolean(target && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(target));
}

function buildChrome() {
  document.documentElement.classList.add('snapshot-report-mode');
  document.body.classList.add('snapshot-report-mode');
  const root = el('div'); root.id = 'snapshot-report-root';
  const header = el('header', 'snapshot-report-head');
  const titleGroup = el('div', 'snapshot-report-title-group');
  const heading = el('h1', '', t('snapshotReport.title'));
  const badge = el('span', 'snapshot-report-badge'); badge.id = 'snapshot-report-badge';
  const meta = el('p', 'snapshot-report-meta');
  const counts = el('p', 'snapshot-report-counts');
  titleGroup.append(heading, badge, meta, counts);
  const actions = el('div', 'snapshot-report-actions'); actions.id = 'snapshot-report-actions';
  const back = el('button', 'secondary-action', t('viewer.backToReport'));
  back.type = 'button'; back.id = 'snapshot-report-back';
  back.hidden = !hasReportReturn();
  back.onclick = () => returnToReport({
    type: 'tectum:back', snapshotId: manifest.snapshotId, revision: manifest.revision, tag: state?.tag || ''
  });
  actions.append(back);
  header.append(titleGroup, actions);

  const toolsPanel = el('details', 'snapshot-tools-panel');
  toolsPanel.id = 'snapshot-tools-panel';
  toolsPanel.open = window.innerWidth > 560;
  const toolsSummary = el('summary', '', t('viewer.toolsSummary'));
  const controls = el('div', 'snapshot-report-controls');
  const addField = (labelText, control) => {
    const wrap = el('label', 'snapshot-report-field');
    const span = el('span', '', labelText);
    wrap.append(span, control);
    return { wrap, span };
  };
  const tag = el('select'); tag.id = 'snapshot-report-tag';
  tag.append(option('', t('snapshotReport.overview')));
  for (const row of data.tags) tag.append(option(row.code, row.code + (row.name ? ' — ' + row.name : '')));
  const tagField = addField(t('snapshotReport.tag'), tag);
  const side = el('select'); side.id = 'snapshot-report-side';
  for (const value of [10, 20, 40]) side.append(option(value, String(value) + ' m'));
  const sideField = addField(t('snapshotReport.side'), side);
  const mode = el('select'); mode.id = 'snapshot-report-mode';
  for (const value of ['context', 'isolate', 'overview']) mode.append(option(value, t('snapshotReport.mode.' + value)));
  const modeField = addField(t('snapshotReport.modeLabel'), mode);
  const view = el('select'); view.id = 'snapshot-report-view';
  for (const value of ['iso', 'top', 'front', 'right']) view.append(option(value, t('snapshotReport.view.' + value)));
  const viewField = addField(t('snapshotReport.viewLabel'), view);
  const opacity = el('input'); opacity.id = 'snapshot-report-opacity'; opacity.type = 'range'; opacity.min = '6'; opacity.max = '80';
  const opacityValue = el('output'); opacityValue.id = 'snapshot-report-opacity-value';
  const opacityField = addField(t('snapshotReport.opacity'), opacity);
  const fit = el('button', 'secondary-action', t('scene.focus'));
  fit.type = 'button'; fit.id = 'snapshot-report-fit'; fit.disabled = true;
  const cube = el('button', 'secondary-action', t('snapshotReport.showCube'));
  cube.type = 'button'; cube.id = 'snapshot-report-show-cube'; cube.disabled = true;
  const allCube = el('button', 'secondary-action', t('snapshotReport.allInCube'));
  allCube.type = 'button'; allCube.id = 'snapshot-report-all-cube'; allCube.disabled = true;
  tagField.wrap.classList.add('snapshot-report-tag-picker');
  header.append(tagField.wrap);
  controls.append(sideField.wrap, modeField.wrap, viewField.wrap, opacityField.wrap, opacityValue, fit, cube, allCube);

  const docsPanel = el('details', 'snapshot-docs-panel'); docsPanel.id = 'snapshot-docs-panel';
  const docsSummary = el('summary', '', t('viewer.linkedDocuments'));
  const docsBody = el('div', 'snapshot-docs-body'); docsBody.id = 'snapshot-docs-body';
  docsPanel.append(docsSummary, docsBody);
  toolsPanel.append(toolsSummary, controls, docsPanel);

  const scene = el('main', 'snapshot-report-scene');
  scene.id = 'snapshot-report-scene';
  scene.setAttribute('aria-label', t('viewer.sceneAria'));

  const footer = el('footer', 'snapshot-report-footer');
  const statusNode = el('p', 'snapshot-report-status', t('snapshotReport.loading'));
  statusNode.id = 'snapshot-report-status';
  statusNode.setAttribute('role', 'status');
  const resetOverview = el('button', 'secondary-action', t('viewer.resetOverview'));
  resetOverview.type = 'button'; resetOverview.id = 'snapshot-report-reset-overview'; resetOverview.hidden = true;
  resetOverview.onclick = () => useState(parseViewerHash(''));
  footer.append(statusNode, resetOverview);

  root.append(header, toolsPanel, scene, footer);
  document.body.replaceChildren(root);
  setupLanguage('#snapshot-report-actions');
  setupSettings('#snapshot-report-actions');
  initTheme(actions);
  return {
    heading, badge, meta, counts, back, toolsPanel, toolsSummary,
    tag, tagLabel: tagField.span, side, sideLabel: sideField.span,
    mode, modeLabel: modeField.span, view, viewLabel: viewField.span,
    opacity, opacityLabel: opacityField.span, opacityValue,
    fit, cube, allCube, docsPanel, docsSummary, docsBody,
    scene, resetOverview
  };
}

function renderUnavailableRevision(revHint, error = null) {
  const description = () => error?.code === 'SNAPSHOT_DUPLICATE_TAG'
    ? t('viewer.duplicateTag', { tag: error.tag })
    : t('viewer.revisionMissing', { rev: revHint });
  document.documentElement.classList.add('snapshot-report-mode');
  document.body.classList.add('snapshot-report-mode');
  const root = el('div'); root.id = 'snapshot-report-root';
  const header = el('header', 'snapshot-report-head');
  const title = el('h1', '', t('snapshotReport.title'));
  const actions = el('div', 'snapshot-report-actions'); actions.id = 'snapshot-report-actions';
  header.append(title, actions);
  const main = el('main', 'snapshot-report-error-view');
  main.setAttribute('aria-label', t('viewer.sceneAria'));
  const msg = el('p', 'snapshot-report-status', description());
  msg.id = 'snapshot-report-status'; msg.setAttribute('role', 'alert');
  const row = el('div', 'snapshot-report-error-actions');
  const retry = el('button', 'secondary-action', t('common.apply'));
  retry.type = 'button'; retry.id = 'snapshot-report-retry';
  retry.onclick = () => location.reload();
  const back = el('button', 'secondary-action', t('viewer.backToReport'));
  back.type = 'button'; back.id = 'snapshot-report-back';
  back.hidden = !hasReportReturn();
  back.onclick = () => returnToReport({ type: 'tectum:back', revision: revHint });
  row.append(retry, back);
  main.append(msg, row);
  root.append(header, main);
  document.body.replaceChildren(root);
  setupLanguage('#snapshot-report-actions');
  setupSettings('#snapshot-report-actions');
  initTheme(actions);
  onLanguageChange(() => {
    title.textContent = t('snapshotReport.title');
    main.setAttribute('aria-label', t('viewer.sceneAria'));
    msg.textContent = description();
    retry.textContent = t('common.apply');
    back.textContent = t('viewer.backToReport');
  });
  post({ type: 'tectum:error', code: error?.code || 'SNAPSHOT_REVISION_UNAVAILABLE' });
}

function syncControls(domRef) {
  domRef.tag.value = state.tag;
  domRef.side.value = String(state.side); domRef.mode.value = state.mode; domRef.view.value = state.view;
  domRef.opacity.value = String(state.opacity); domRef.opacityValue.value = state.opacity + '%';
  domRef.side.disabled = state.mode !== 'context';
  domRef.fit.disabled = !ids.length;
  domRef.cube.disabled = state.mode !== 'context' || !state.tag;
  domRef.allCube.disabled = state.mode !== 'context' || !state.tag || !nwdMatches.get(state.tag)?.length || lastNeighbors >= possibleNeighbors;
  const tagPart = state?.tag ? ' · ' + state.tag : '';
  domRef.badge.textContent = t('viewer.snapshotBadge', { rev: manifest.revision }) + tagPart + ' · ' + t('common.readOnly');
}
function writeHash() { try { history.replaceState(null, '', serializeViewerHash(state)); } catch {} }
function useState(next) {
  state = next;
  activeDocPreview = null;
  syncControls(dom);
  renderSnapshotDocuments();
  writeHash();
  refresh();
}

async function update(ticket) {
  if (!ready || ticket !== revision) return;
  try {
    if (keepTemporaryOnce) keepTemporaryOnce = false;
    else {
      for (const temp of nwdTemporary) await viewer.unloadNwdGeometry(temp.session, { ids: temp.ids });
      nwdTemporary = [];
    }
    possibleNeighbors = 0;
    if (ticket !== revision) return;
    const row = registry.get(state.tag);
    if (state.tag && !row) {
      const error = new Error(t('viewer.missingTag', { tag: state.tag }));
      error.code = 'SNAPSHOT_TAG_NOT_FOUND';
      error.i18nKey = 'viewer.missingTag';
      error.i18nVars = { tag: state.tag };
      error.recoverable = true;
      throw error;
    }
    ids = row?.geometryIds || [];
    if (row && !ids.length) {
      const error = new Error(t('viewer.noGeometry', { tag: state.tag }));
      error.code = 'SNAPSHOT_TAG_NO_GEOMETRY';
      error.i18nKey = 'viewer.noGeometry';
      error.i18nVars = { tag: state.tag };
      error.recoverable = true;
      throw error;
    }
    if (row && nwdMatches.has(state.tag)) {
      for (const match of nwdMatches.get(state.tag)) {
        const missing = match.ids.filter((id, index) => !viewer.hasGeometry(match.guids[index]));
        if (missing.length) await viewer.loadNwdGeometry(match.session, { ids: missing });
      }
    }
    if (ticket !== revision) return;
    region = null;
    if (row && state.mode === 'context') {
      region = viewer.selectionCube(ids, state.side);
      if (!region) {
        const error = new Error(t('snapshotReport.noBounds'));
        error.code = 'SNAPSHOT_TAG_NO_BOUNDS';
        error.i18nKey = 'snapshotReport.noBounds';
        error.recoverable = true;
        throw error;
      }
      possibleNeighbors = 0;
      for (const match of nwdMatches.get(state.tag) || []) {
        const plan = await viewer.reportNeighborhood(match.session, region, match.ids);
        if (ticket !== revision) return;
        possibleNeighbors += plan.total;
        if (plan.fresh.length) {
          nwdTemporary.push({ session: match.session, ids: plan.fresh });
          await viewer.loadNwdGeometry(match.session, { ids: plan.fresh });
          if (ticket !== revision) return;
        }
      }
    }
    const display = viewer.present(ids, { region, isolate: state.mode === 'isolate', showShell: Boolean(region), dimOpacity: state.opacity / 100 });
    if (ids.length && display.picked !== ids.length) {
      const error = new Error(t('snapshotReport.partialGeometry'));
      error.code = 'SNAPSHOT_TAG_PARTIAL_GEOMETRY';
      error.i18nKey = 'snapshotReport.partialGeometry';
      error.recoverable = true;
      throw error;
    }
    lastNeighbors = display.visible - display.picked;
    const totalNeighbors = Math.max(possibleNeighbors, lastNeighbors);
    const modelTriangles = viewer.getLoadedModels().reduce((sum, model) => sum + (Number(model.triangles) || 0), 0);
    window.__TECTUM_SNAPSHOT_REPORT_DIAGNOSTICS__ = {
      tag: state.tag || '', ids: ids.length, picked: display.picked, visible: display.visible,
      neighbors: lastNeighbors, loaded: lastNeighbors, possibleNeighbors, total: totalNeighbors, triangles: modelTriangles
    };
    const frameIds = state.mode === 'overview' ? [] : ids;
    viewer.fit(frameIds, { resetDirection: true, includeRegion: false });
    if (state.view !== 'iso') {
      viewer.setViewPreset(state.view, frameIds);
      viewer.fit(frameIds, { includeRegion: false });
    }
    lastStatusState = state.tag
      ? { kind: 'highlighted', tag: state.tag, count: display.picked, total: ids.length, neighbors: lastNeighbors, side: state.side, possibleNeighbors }
      : { kind: 'overview' };
    renderStatus();
    post({ type: 'tectum:context', tag: state.tag, neighbors: lastNeighbors, loaded: lastNeighbors, total: totalNeighbors });
    syncControls(dom);
  } catch (error) {
    lastStatusState = error.i18nKey
      ? { kind: 'key', key: error.i18nKey, vars: error.i18nVars, recoverable: Boolean(error.recoverable) }
      : { kind: 'raw', text: error.message, recoverable: Boolean(error.recoverable) };
    renderStatus();
    syncControls(dom);
    post({ type: 'tectum:error', code: error.code || 'SNAPSHOT_VIEWER_ERROR' });
  }
}
function refresh() { const ticket = ++revision; if (!ready) return; queue = queue.catch(() => {}).then(() => update(ticket)); }

async function loadAllInCube() {
  if (!ready || state.mode !== 'context' || !state.tag || !region || lastNeighbors >= possibleNeighbors) return;
  const matches = nwdMatches.get(state.tag) || [];
  if (!matches.length) return;
  if (!window.confirm(t('snapshotReport.allInCubeConfirm', { count: possibleNeighbors, side: state.side }))) return;
  const ticket = revision;
  dom.allCube.disabled = true;
  lastStatusState = { kind: 'key', key: 'snapshotReport.allInCubeLoading' };
  renderStatus();
  try {
    const result = await fillAllNeighborhood({ viewer, matches, box: region, isCurrent: () => ticket === revision,
      addTemporary: entry => nwdTemporary.push(entry) });
    if (ticket !== revision || result.cancelled) return;
    keepTemporaryOnce = true;
    refresh();
  } catch (error) {
    if (ticket !== revision) return;
    lastStatusState = error.code === SNAPSHOT_NEIGHBORHOOD_LIMIT
      ? { kind: 'key', key: 'snapshotReport.allInCubeLimit', recoverable: true }
      : { kind: 'raw', text: error.message, recoverable: true };
    renderStatus();
    syncControls(dom);
  }
}

export async function startSnapshotReportViewer() {
  for (const origin of Array.isArray(window.__TECTUM_VIEWER_PARENT_ORIGINS__) ? window.__TECTUM_VIEWER_PARENT_ORIGINS__ : []) {
    try { const parsed = new URL(origin); if (parsed.origin === origin && /^https?:$/.test(parsed.protocol)) allowedParentOrigins.add(origin); } catch {}
  }
  if (/^https?:$/.test(location.protocol)) allowedParentOrigins.add(location.origin);
  try { if (document.referrer && allowedParentOrigins.has(new URL(document.referrer).origin)) parentOrigin = new URL(document.referrer).origin; } catch {}

  data = window.__TECTUM_SNAPSHOT_REPORT__;
  if (!data && window.__TECTUM_SNAPSHOT_REPORT_URL__) {
    try {
      const response = await apiFetch(new URL(window.__TECTUM_SNAPSHOT_REPORT_URL__, location.href).href, { cache: 'no-store' });
      if (!response.ok) {
        const match = location.pathname.match(/\/r\/[^/]+\/([^/]+)\//);
        if (response.status === 404) {
          renderUnavailableRevision(match ? match[1] : '?');
          return;
        }
        throw new Error('HTTP ' + response.status);
      }
      data = await response.json();
    } catch (error) {
      const match = location.pathname.match(/\/r\/[^/]+\/([^/]+)\//);
      renderUnavailableRevision(match ? match[1] : (error.message || '?'));
      return;
    }
  }
  if (!data) return;
  manifest = data.manifest;
  try {
    registry = viewerRegistry(data.tags);
  } catch (error) {
    renderUnavailableRevision(manifest?.revision ?? '?', error);
    return;
  }
  dom = buildChrome();
  let initialViewerError = null;
  try { state = parseViewerHash(location.hash); } catch (error) {
    initialViewerError = error;
    state = parseViewerHash('');
    lastStatusState = { kind: 'key', key: 'report.invalidViewerState', recoverable: true };
  }
  updateLocalizedChrome();
  onLanguageChange(() => updateLocalizedChrome());
  if (initialViewerError) post({ type: 'tectum:error', code: initialViewerError.code || 'SNAPSHOT_VIEWER_INVALID_STATE' });
  dom.tag.onchange = () => useState(normalizeViewerState({ ...state, tag: dom.tag.value, mode: dom.tag.value ? (state.mode === 'overview' ? 'context' : state.mode) : 'overview' }));
  dom.side.onchange = () => useState(normalizeViewerState({ ...state, side: Number(dom.side.value) }));
  dom.mode.onchange = () => useState(normalizeViewerState({ ...state, mode: dom.mode.value }));
  dom.view.onchange = () => useState(normalizeViewerState({ ...state, view: dom.view.value }));
  dom.opacity.oninput = () => { dom.opacityValue.value = dom.opacity.value + '%'; };
  dom.opacity.onchange = () => useState(normalizeViewerState({ ...state, opacity: Number(dom.opacity.value) }));
  window.addEventListener('hashchange', () => {
    try { useState(parseViewerHash(location.hash)); }
    catch (error) {
      lastStatusState = { kind: 'key', key: 'report.invalidViewerState', recoverable: true };
      renderStatus();
      post({ type: 'tectum:error', code: error.code || 'SNAPSHOT_VIEWER_INVALID_STATE' });
    }
  });
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || !allowedParentOrigins.has(event.origin)) return;
    parentOrigin = event.origin;
    try { const next = applyViewerSelect(state, event.data); if (next) useState(next); }
    catch (error) { post({ type: 'tectum:error', code: error.code || 'SNAPSHOT_VIEWER_ERROR' }); }
  });
  syncControls(dom);
  renderSnapshotDocuments();
  const reportModels = Array.isArray(data.models) ? data.models : (data.model ? [data.model] : []);
  if (!reportModels.length) {
    lastStatusState = { kind: 'key', key: 'snapshotReport.noModel', recoverable: false };
    renderStatus();
    post({ type: 'tectum:error', code: 'SNAPSHOT_NO_MODEL' });
    return;
  }
  try {
    // HTTP no-store does not cover IndexedDB meshes, branch pages or NWD indexes.
    viewer = createViewer(dom.scene, () => {}, { persistentCache: false });
    dom.fit.onclick = () => { if (ids.length) viewer.fit(ids, { includeRegion: false }); };
    dom.cube.onclick = () => { if (ids.length) viewer.fit(ids, { includeRegion: true }); };
    dom.allCube.onclick = () => { void loadAllInCube(); };
    const nwdRows = data.tags.filter(tag => tag.nwdBranch).map(tag => ({
      code: tag.code, branch: tag.nwdBranch, name: tag.nwdName || '',
      kind: tag.category === '\u0427\u0430\u0441\u0442\u0438\u0447\u043d\u043e\u0435' ? '\u0427\u0430\u0441\u0442\u0438\u0447\u043d\u043e\u0435' : '\u0422\u043e\u0447\u043d\u043e\u0435', expected: tag.nwdExpected || 0
    }));
    for (let index = 0; index < reportModels.length; index++) {
      const model = reportModels[index];
      let modelUrl = 'snapshot://' + model.filename;
      let attUrl = '';
      const loadOptions = { onProgress(message) { lastStatusState = { kind: 'raw', text: message }; renderStatus(); } };
      if (model.base64) {
        const blobs = new Map();
        blobs.set(modelUrl, new Blob([decodeBase64(model.base64)], { type: 'application/octet-stream' }));
        if (model.attBase64) {
          attUrl = modelUrl + '.att';
          blobs.set(attUrl, new Blob([decodeBase64(model.attBase64)], { type: 'application/octet-stream' }));
        }
        loadOptions.fetchModel = async (input) => {
          const key = typeof input === 'string' ? input : (input?.url || String(input));
          const blob = blobs.get(key);
          return blob ? new Response(blob, { status: 200, headers: { 'content-type': 'application/octet-stream' } })
            : new Response(null, { status: 404 });
        };
      } else if (model.url) {
        loadOptions.fetchModel = (url, options) => apiFetch(url, { ...options, cache: 'no-store' });
        modelUrl = new URL(model.url, location.href).href;
        if (model.attUrl) attUrl = new URL(model.attUrl, location.href).href;
      }
      if (attUrl) loadOptions.attUrl = attUrl;
      const isNwd = model.format === 'nwd';
      await viewer.loadModel('snapshot-model-' + index, { url: modelUrl, format: model.format }, new Map(),
        isNwd ? { ...loadOptions, spatialIndex: true } : loadOptions);
      if (isNwd && nwdRows.length) {
        const sessions = viewer.getNwdSessions();
        const session = sessions[sessions.length - 1];
        const resolved = await viewer.registryNwdNodes(session, nwdRows);
        for (const match of resolved) {
          const entry = registry.get(match.code); if (!entry || !match.guids?.length) continue;
          entry.geometryIds = [...new Set([...(entry.geometryIds || []), ...match.guids])];
          const list = nwdMatches.get(match.code) || [];
          list.push({ session, ids: match.ids, guids: match.guids });
          nwdMatches.set(match.code, list);
        }
      }
    }
    ready = true;
    refresh();
    post({ type: 'tectum:ready' });
    window.__TECTUM_SNAPSHOT_REPORT_READY__ = true;
  } catch (error) {
    lastStatusState = { kind: 'key', key: 'snapshotReport.failed', vars: { message: error.message || String(error) } };
    renderStatus();
    post({ type: 'tectum:error', code: error.code || 'SNAPSHOT_VIEWER_OPEN_FAILED' });
  }
}
