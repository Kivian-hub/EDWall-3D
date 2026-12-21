import { bindDialogFocusReturn, currentLanguage, onLanguageChange, t } from './i18n.js';
import { readSnapshotCounts } from '../core/snapshot/counts.mjs';
import { buildSnapshotReportBundle, snapshotReportPayload } from '../core/snapshot/report-bundle.mjs';
import { buildSnapshotManifest, createSnapshotId, snapshotManifestDigest, snapshotViewerUrl, validateSnapshotId } from '../core/snapshot/manifest.mjs';
import { buildSnapshotArchive, readSnapshotArchive } from '../core/snapshot/archive.mjs';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { singleFileReportFits } from '../core/snapshot/report-policy.mjs';

// Captured before the authoring UI starts mutating the document. A snapshot
// report reuses this single-file Portable shell, then enters report-only mode.
const INITIAL_DOCUMENT_HTML = typeof document === 'undefined' ? '' : '<!doctype html>\n' + document.documentElement.outerHTML;

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function blobBytes(blob) {
  if (blob instanceof Uint8Array) return blob;
  return blob.arrayBuffer().then(value => new Uint8Array(value));
}

function logicalModelPath(filename, root) {
  let path = String(filename).replace(/^mem\//, '').replace(/\\/g, '/');
  if (!path.startsWith(root + '/')) path = root + '/' + path.split('/').pop();
  return path;
}

function snapshotReportTemplate(script) {
  const marker = /<script>\s*window\.__PORTABLE_MODE__\s*=\s*true\s*;\s*<\/script>/;
  if (!marker.test(INITIAL_DOCUMENT_HTML)) throw new Error('Portable report template marker is missing.');
  // The read-only snapshot has no PDF frame. Drop the author's blob exception.
  return INITIAL_DOCUMENT_HTML.replace(/frame-src (?:'self' )?blob:(?="|;)/, "frame-src 'none'").replace(marker, () => script);
}

export function buildSnapshotReportDocument(input) {
  const payload = snapshotReportPayload(input);
  const serialized = JSON.stringify(payload).replaceAll('<', '\\u003c');
  return snapshotReportTemplate('<script>window.__PORTABLE_MODE__ = false; window.__TECTUM_SNAPSHOT_REPORT__ = ' + serialized + ';</script>');
}

export function buildSnapshotHostedReportDocument() {
  return snapshotReportTemplate('<script>window.__PORTABLE_MODE__ = false; window.__TECTUM_SNAPSHOT_REPORT_URL__ = "./viewer-data.json";</script>');
}

function readSeries(catalog) {
  const saved = catalog.settings.get('snapshot.series', null);
  if (!saved || !Number.isSafeInteger(saved.nextRevision) || saved.nextRevision < 1) return null;
  try { validateSnapshotId(saved.snapshotId); } catch { return null; }
  return { snapshotId: saved.snapshotId, nextRevision: saved.nextRevision };
}

async function collectSnapshotEntries(runtime, dbBytes) {
  const store = runtime.store;
  const catalog = runtime.getCatalog();
  const files = [{ path: 'project.sqlite', bytes: dbBytes }];
  const seen = new Set(files.map(file => file.path.toLowerCase()));
  const add = (path, bytes) => {
    if (seen.has(path.toLowerCase())) throw new Error('Snapshot file path is duplicated: ' + path);
    seen.add(path.toLowerCase());
    files.push({ path, bytes });
  };
  for (const model of await store.listModelFiles(true)) {
    add(logicalModelPath(model.filename, 'models'), await blobBytes(await store.readModelFile(model.filename)));
    if (model.attFilename) {
      add(logicalModelPath(model.attFilename, 'models'), await blobBytes(await store.readModelAttFile(model.attFilename)));
    }
  }
  for (const entry of await store.listRegistryFiles()) {
    add(logicalModelPath(entry.path, 'registry'), await blobBytes(await store.readRegistryFile(entry.path)));
  }
  for (const attachment of catalog.attachments.listAll()) {
    const name = String(attachment.filename).replace(/^attachments\//, '');
    add('attachments/' + name, await blobBytes(await store.readAttachment(attachment.filename)));
  }
  for (const blob of catalog.documents.externalBlobs?.() ?? []) add('document-blobs/' + blob.checksum, blob.bytes);
  return files;
}

export async function publishSnapshot({ runtime, now = () => new Date(), seed } = {}) {
  const catalog = runtime?.getCatalog?.();
  if (!runtime?.isReady || !catalog) throw new Error(t('snapshot.notReady'));
  await runtime.saveNow();
  const dbBytes = catalog.exportBytes();
  const SQL = await runtime.getSqlJs();
  const frozen = openSqlJsDatabase(SQL, dbBytes);
  let counts;
  try {
    if (frozen.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('Snapshot database failed quick_check.');
    counts = readSnapshotCounts(frozen);
  } finally { frozen.close(); }
  const files = await collectSnapshotEntries(runtime, dbBytes);
  const previousSeries = readSeries(catalog);
  const snapshotId = previousSeries?.snapshotId ?? createSnapshotId(runtime.store.getState().projectName, seed);
  const revision = previousSeries?.nextRevision ?? 1;
  const createdAt = (now instanceof Date ? now : now()).toISOString();
  const manifest = buildSnapshotManifest({ snapshotId, revision, createdAt, source: 'Portable HTML', counts, files });
  const archive = await buildSnapshotArchive(manifest, files);
  await readSnapshotArchive(archive);
  const allTags = catalog.tags();
  const documentsByTag = Object.create(null);
  for (const row of allTags) {
    const seen = new Set();
    const items = [];
    const addAnchor = (id, { name, revision, page = null }) => {
      const key = JSON.stringify([id, revision, page]);
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ id, name, revision, page });
    };
    for (const mention of catalog.documents?.mentions?.(row.code) ?? []) addAnchor(mention.id, mention);
    for (const link of catalog.documents?.links?.(row.code) ?? []) addAnchor(link.documentId, link);
    if (items.length) documentsByTag[row.code] = items;
  }
  const reportInput = { manifest, files, tags: allTags, documentsByTag, language: currentLanguage() };
  let reportDocument = null;
  let reportTooLarge = false;
  try {
    const candidate = buildSnapshotReportDocument(reportInput);
    if (singleFileReportFits(candidate)) reportDocument = candidate;
    else reportTooLarge = true;
  }
  catch (error) { console.warn('Snapshot report document was not created:', error); }
  let reportBundle = null;
  try { reportBundle = await buildSnapshotReportBundle(reportInput, buildSnapshotHostedReportDocument()); }
  catch (error) { console.warn('Snapshot report bundle was not created:', error); }
  const manifestSha256 = snapshotManifestDigest(manifest);
  const storedPath = await runtime.store.writeSnapshotRevision?.(manifest, files, reportDocument) ?? null;
  const oldLast = catalog.settings.get('snapshot.last', null);
  try {
    catalog.settings.set('snapshot.series', { snapshotId, nextRevision: revision + 1 });
    catalog.settings.set('snapshot.last', { snapshotId, revision, createdAt, manifestSha256, archiveBytes: archive.byteLength, counts, storedPath });
    await runtime.saveNow();
  } catch (error) {
    if (previousSeries) catalog.settings.set('snapshot.series', previousSeries);
    else catalog.settings.set('snapshot.series', null);
    if (oldLast) catalog.settings.set('snapshot.last', oldLast);
    else catalog.settings.set('snapshot.last', null);
    try { await runtime.saveNow(); } catch {}
    throw error;
  }
  return { manifest, manifestSha256, archive, storedPath, reportDocument, reportTooLarge,
    reportFilename: 'tectum-report-' + snapshotId + '-r' + revision + '.html',
    reportBundle, reportBundleFilename: 'tectum-report-bundle-' + snapshotId + '-r' + revision + '.zip',
    filename: 'tectum-snapshot-' + snapshotId + '-r' + revision + '.zip' };
}

let dialog = null;
let state = null;
let setupDone = false;

function buildDialog() {
  dialog = document.createElement('dialog');
  dialog.id = 'snapshot-dialog';
  dialog.className = 'set-dialog snapshot-dialog';
  dialog.addEventListener('cancel', () => { state = null; });
  bindDialogFocusReturn(dialog);
  document.body.append(dialog);
  return dialog;
}

function renderDialog() {
  if (!dialog) return;
  const wrap = node('div', 'snapshot-dialog-body');
  const heading = node('h2', 'settings-section-title', t('snapshot.title'));
  heading.id = 'snapshot-dialog-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  wrap.append(heading, node('p', 'settings-hint', t('snapshot.intro')));
  const catalog = state?.runtime?.getCatalog?.();
  if (catalog && !state?.result) {
    const series = readSeries(catalog);
    wrap.append(node('p', 'settings-hint', series
      ? t('snapshot.next', { snapshotId: series.snapshotId, revision: series.nextRevision })
      : t('snapshot.first')));
    const last = catalog.settings.get('snapshot.last', null);
    if (last?.revision) wrap.append(node('p', 'settings-hint', t('snapshot.last', { revision: last.revision, date: last.createdAt })));
  }
  if (state?.busy) wrap.append(node('p', 'network-notice', t('snapshot.working')));
  if (state?.error) {
    const error = node('p', 'network-notice is-error', t('snapshot.failed', { message: state.error.message || String(state.error) }));
    error.setAttribute('role', 'alert');
    wrap.append(error);
  }
  if (state?.result) {
    const result = state.result;
    const success = node('p', 'network-notice', t('snapshot.success', { snapshotId: result.manifest.snapshotId, revision: result.manifest.revision }));
    success.id = 'snapshot-success';
    success.setAttribute('role', 'status');
    wrap.append(success);
    const list = node('dl', 'snapshot-facts');
    for (const [label, value] of [
      [t('snapshot.created'), result.manifest.createdAt],
      [t('snapshot.countsLabel'), t('snapshot.counts', result.manifest.counts)],
      [t('snapshot.digestLabel'), result.manifestSha256],
    ]) {
      list.append(node('dt', '', label), node('dd', '', value));
    }
    wrap.append(list);
    if (result.storedPath) wrap.append(node('p', 'settings-hint', t('snapshot.savedInProject', { path: result.storedPath })));
    if (result.reportTooLarge) wrap.append(node('p', 'network-notice', t('snapshot.reportTooLarge')));
    if (result.reportDocument) {
      const report = node('button', 'secondary-action', t('snapshot.downloadReport'));
      report.type = 'button'; report.id = 'snapshot-download-report';
      report.addEventListener('click', () => state.runtime.store.downloadBytes(new TextEncoder().encode(state.result.reportDocument), state.result.reportFilename, 'text/html'));
      wrap.append(report);
    }
    if (result.reportBundle) {
      const bundle = node('button', 'secondary-action', t('snapshot.downloadReportBundle'));
      bundle.type = 'button'; bundle.id = 'snapshot-download-report-bundle';
      bundle.addEventListener('click', () => state.runtime.store.downloadBytes(state.result.reportBundle, state.result.reportBundleFilename, 'application/zip'));
      wrap.append(bundle);
      wrap.append(node('p', 'settings-hint', t('snapshot.viewerUrl', { url: snapshotViewerUrl(result.manifest.snapshotId, result.manifest.revision) })));
    }
    const files = node('details', 'snapshot-files');
    files.append(node('summary', '', t('snapshot.filesHeading', { count: result.manifest.files.length })));
    const fileList = node('ul', 'snapshot-file-list');
    for (const file of result.manifest.files) {
      fileList.append(node('li', '', t('snapshot.fileLine', { path: file.path, bytes: file.bytes, sha256: file.sha256 })));
    }
    files.append(fileList);
    wrap.append(files);
  }
  const actions = node('div', 'set-dialog-actions');
  if (state?.result) {
    const again = node('button', 'secondary-action', t('snapshot.downloadAgain'));
    again.type = 'button';
    again.addEventListener('click', () => state.runtime.store.downloadBytes(state.result.archive, state.result.filename, 'application/zip'));
    actions.append(again);
  } else {
    const publish = node('button', 'detail-action', t('snapshot.publish'));
    publish.type = 'button';
    publish.id = 'snapshot-publish-confirm';
    publish.disabled = Boolean(state?.busy);
    publish.addEventListener('click', () => void runPublish());
    actions.append(publish);
  }
  const close = node('button', 'secondary-action', t('common.close'));
  close.type = 'button';
  close.id = 'snapshot-close';
  close.addEventListener('click', () => dialog.close());
  actions.append(close);
  wrap.append(actions);
  dialog.replaceChildren(wrap);
}

async function runPublish() {
  if (state?.busy) return;
  state.busy = true; state.error = null; state.result = null;
  renderDialog();
  try {
    const result = await publishSnapshot({ runtime: state.runtime, now: state.now, seed: state.seed });
    state.result = result;
    state.runtime.store.downloadBytes(result.archive, result.filename, 'application/zip');
    window.dispatchEvent(new CustomEvent('tectum:snapshot-published', { detail: result.manifest }));
  } catch (error) { state.error = error; }
  state.busy = false;
  renderDialog();
}

export function setupSnapshotWorkspace({ runtime, toaster } = {}) {
  if (setupDone || !runtime || typeof document === 'undefined') return;
  if (typeof window !== 'undefined' && window.__TECTUM_DEMO__) return;
  const host = document.getElementById('catalog-content-tree');
  if (!host) return;
  setupDone = true;
  const opener = node('button', 'secondary-action', t('snapshot.open'));
  opener.type = 'button';
  opener.id = 'snapshot-publish-open';
  opener.setAttribute('aria-haspopup', 'dialog');
  opener.addEventListener('click', () => {
    if (!runtime.isReady) { toaster?.show(t('snapshot.notReady')); return; }
    if (!dialog) buildDialog();
    state = { runtime, busy: false, error: null, result: null };
    renderDialog();
    dialog.showModal();
  });
  host.prepend(opener);
  onLanguageChange(() => {
    opener.textContent = t('snapshot.open');
    if (dialog?.open) renderDialog();
  });
}
