import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Plan 0.2-beta, edition 2 §11: these are measured baselines, not promises.
export const PLAN_BASELINE = Object.freeze({
  entryJs: 1_785_035,
  staticShell: 2_115_171,
  portableHtml: 11_137_232
});
export const BUDGET_RATIO = 1.10;

const repo = fileURLToPath(new URL('..', import.meta.url));

function assertInside(base, file) {
  if (!resolve(file).startsWith(resolve(base) + sep)) throw new Error('Budget asset escaped its build directory: ' + file);
  return file;
}

export function readWebPayload(htmlPath) {
  const html = readFileSync(htmlPath);
  const text = html.toString('utf8');
  const entry = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/i.exec(text)?.[1];
  if (!entry) throw new Error('No module entry in ' + htmlPath + ' (run the build first).');
  const base = resolve(htmlPath, '..');
  const entryFile = assertInside(base, resolve(base, entry.replace(/^\.?\//, '').split(/[?#]/)[0]));
  const styles = [...text.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/gi)].map(match => match[1]);
  const cssBytes = styles.reduce((sum, href) => sum + statSync(assertInside(base, resolve(base, href.replace(/^\.?\//, '').split(/[?#]/)[0]))).size, 0);
  const entryBytes = statSync(entryFile).size;
  return { htmlBytes: html.length, entryBytes, cssBytes, totalBytes: html.length + entryBytes + cssBytes, entryFile };
}

function percent(bytes, baseline) {
  return ((bytes / baseline - 1) * 100).toFixed(2) + '%';
}

export function inspectBudgets({ root = repo } = {}) {
  const main = resolve(root, 'dist', 'index.html');
  const demo = resolve(root, 'dist-demo', 'index.html');
  const viewer = resolve(root, 'dist-report', 'report-model.html');
  const portable = resolve(root, 'release', 'EDWall-3D-Portable', 'EDWall-3D.html');
  for (const [name, path, hint] of [['dist', main, 'npm run build:all'], ['dist-demo', demo, 'npm run build:demo'], ['Portable', portable, 'npm run build:all']]) {
    if (!existsSync(path)) throw new Error('Missing ' + name + ' artifact. Run ' + hint + '.');
  }
  const mainPayload = readWebPayload(main);
  const demoPayload = readWebPayload(demo);
  const viewerPayload = readWebPayload(viewer);
  const portableBytes = statSync(portable).size;
  // Count the four embedded gzip streams separately. Preserve the original
  // limit for the entire application, including the OCR adapter and UI.
  const html = readFileSync(portable, 'utf8');
  const streams = ['H4sIAAAAAAAC/+y9aXf', 'H4sIAAAAAAAC/8y9B4A', 'H4sIAAAAAAAC/8y8h3s', 'H4sIAAAAAAAC/8y7h5s'];
  const ocrBytes = streams.reduce((sum, start) => {
    const index = html.indexOf(start);
    if (index < 0) throw new Error('Missing Portable recognition data');
    return sum + html.slice(index).match(/^[a-zA-Z0-9+/=]+/)[0].length;
  }, 0);
  let portableRelative = relative(root, portable);
  const checks = [
    ['entry JS (dist)', mainPayload.entryBytes, PLAN_BASELINE.entryJs],
    ['entry JS (demo)', demoPayload.entryBytes, PLAN_BASELINE.entryJs],
    ['static shell (dist: HTML + entry JS + CSS)', mainPayload.totalBytes, PLAN_BASELINE.staticShell],
    ['static shell (demo: HTML + entry JS + CSS)', demoPayload.totalBytes, PLAN_BASELINE.staticShell],
    ['single-file Portable application', portableBytes - ocrBytes, PLAN_BASELINE.portableHtml],
    ['embedded OCR engine and language data', ocrBytes, 5_033_088]
  ];
  const result = checks.map(([name, bytes, baseline]) => ({ name, bytes, baseline, ratio: bytes / baseline, ok: bytes <= baseline * BUDGET_RATIO }));
  return { result, mainPayload, demoPayload, viewerPayload, portableBytes, portablePath: portableRelative };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { result, mainPayload, demoPayload, viewerPayload, portableBytes, portablePath } = inspectBudgets();
  console.log('WP2 M-6 budget gate (baseline = plan edition 2 §11, limit = baseline +10%):');
  for (const check of result) console.log('  ' + (check.ok ? 'OK  ' : 'FAIL') + ' ' + check.name + ': ' + check.bytes + ' B, ' + percent(check.bytes, check.baseline) + ' vs baseline ' + check.baseline + ' B (limit ' + Math.round(check.baseline * BUDGET_RATIO) + ' B)');
  console.log('  measured: dist entry=' + mainPayload.entryBytes + ' B, dist HTML=' + mainPayload.htmlBytes + ' B, CSS=' + mainPayload.cssBytes + ' B; demo entry=' + demoPayload.entryBytes + ' B; Portable=' + portablePath + ' ' + portableBytes + ' B');
  console.log('  measured Viewer: entry JS=' + viewerPayload.entryBytes + ' B; static shell=' + viewerPayload.totalBytes + ' B');
  if (result.some(check => !check.ok)) process.exitCode = 1;
}
