import { buildSnapshotManifest, serializeSnapshotManifest, SnapshotError, validateSnapshotManifest } from './manifest.mjs';
import { isReportModelPath } from './report-policy.mjs';

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  return btoa(binary);
}

function reportTag(row, anchors) {
  const tag = { code: row.code, name: row.displayName || row.ifcName || '', geometryIds: row.geometryIds || [] };
  if (row.nwdBranch) {
    tag.nwdBranch = row.nwdBranch;
    tag.nwdName = row.nwdName || '';
    tag.nwdExpected = row.nwdExpected ?? 0;
    if (row.category === '\u0427\u0430\u0441\u0442\u0438\u0447\u043d\u043e\u0435') tag.category = row.category;
  }
  if (Array.isArray(anchors) && anchors.length) {
    tag.documents = anchors.map(({ id, name, revision, page }) => ({ id, name, revision, page: page ?? null }));
  }
  return tag;
}

// Both report formats use the same allowlist. Never copy the backup manifest,
// free-form document text, link notes or the author's project settings.
export function snapshotReportPayload({ manifest, files, tags, documentsByTag = {}, language = 'en' }, external = false) {
  const report = validateSnapshotManifest(manifest);
  const entries = report.files.filter(file => isReportModelPath(file.path));
  const byName = new Map(entries.map(file => [file.path.toLowerCase(), file]));
  const bytesByPath = new Map(files.map(file => [file.path, file.bytes]));
  const selected = new Set();
  const asset = file => {
    selected.add(file);
    return external ? './models/' + encodeURIComponent(file.path.slice('models/'.length)) : bytesToBase64(bytesByPath.get(file.path));
  };
  const models = entries.filter(file => !/\.att$/i.test(file.path)).map(file => {
    const filename = file.path.slice('models/'.length);
    const format = filename.slice(-3).toLowerCase();
    const model = { filename, format, [external ? 'url' : 'base64']: asset(file) };
    if (format === 'rvm') {
      const att = byName.get(file.path.slice(0, -4).toLowerCase() + '.att');
      if (att) model[external ? 'attUrl' : 'attBase64'] = asset(att);
    }
    return model;
  });
  report.files = entries.filter(file => selected.has(file));
  return {
    language, manifest: report, models,
    // Retain the hosted single-model alias without duplicating embedded bytes.
    ...(external ? { model: models[0] ?? null } : {}),
    tags: tags.map(row => reportTag(row, documentsByTag[row.code]))
  };
}

export async function buildSnapshotReportBundle(input, viewerHtml) {
  const payload = snapshotReportPayload(input, true);
  const modelManifest = payload.manifest;
  const byPath = new Map(input.files.map(file => [file.path, file.bytes]));
  // The inner index describes only models. The outer manifest covers both
  // viewer files as well, without a self-referential checksum.
  const files = [
    ...modelManifest.files.map(({ path }) => ({ path, bytes: byPath.get(path) })),
    { path: 'viewer.html', bytes: viewerHtml },
    { path: 'viewer-data.json', bytes: JSON.stringify(payload) }
  ];
  const manifest = buildSnapshotManifest({ ...modelManifest, files });
  const stored = new Map(manifest.files.map(file => [file.path, file]));
  for (const file of modelManifest.files) {
    const entry = stored.get(file.path);
    if (entry.sha256 !== file.sha256 || entry.bytes !== file.bytes) {
      throw new SnapshotError('SNAPSHOT_ARCHIVE_CHECKSUM', 'Model differs from frozen snapshot: ' + file.path);
    }
  }
  const prefix = 'r/' + manifest.snapshotId + '/' + manifest.revision + '/';
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const file of files) zip.file(prefix + file.path, file.bytes, { createFolders: false });
  zip.file(prefix + 'snapshot.json', serializeSnapshotManifest(manifest), { createFolders: false });
  return zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
}
