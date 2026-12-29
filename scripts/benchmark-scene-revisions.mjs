// node scripts/benchmark-scene-revisions.mjs <new evidence directory> [--smoke]
// Explicitly measure application parsing and reuse, not filesystem cold start or GPU presentation.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem, release } from 'node:os';
import { join, resolve } from 'node:path';
import { IfcAPI } from 'web-ifc';
import { ifcGeometrySettings, readIfcModel } from '../core/ifc/ifc-model.mjs';
import { blobWriter } from '../core/ifc/p3dm-writer.mjs';
import { decodeMeshStream } from '../src/mesh-loader.js';
import { openNwdSession } from '../core/nwd/nwd-session.mjs';
import { packNwdSessionIndex, unpackNwdSessionIndex } from '../src/nwd-session-cache.js';
import { gridPosition, ifcGrid, nwdGrid, sceneSizes } from '../test/scene-load-fixture.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const rounded = n => Number(n.toFixed(4));

function check(model, count) {
  assert.equal(model.elements.length, count);
  assert.equal(model.parts.length, count);
  assert.equal(model.stats.triangles, count * 12);
  assert.equal(new Set(model.elements.map(row => row[0])).size, count);
  const xyz = model.parts.map(p => {
    const matrix = p.matrix.elements || p.matrix;
    assert.ok(matrix.every(Number.isFinite));
    const geometry = model.geometries[p.gIdx];
    assert.equal((geometry.inds || geometry.index.array).length, 36);
    return matrix.slice(12, 15);
  });
  const map = new Map(model.parts.map((p, i) => [p.elemIdx, xyz[i]]));
  assert.equal(map.size, count);
  for (let i = 0; i < count; i++) {
    const [x, y] = gridPosition(i, count);
    const pos = map.get(i);
    const origin = map.get(0);
    assert.ok(Math.abs(pos[0]-origin[0]-x) < 0.001 && Math.abs(pos[2]-origin[2]+y) < 0.001
      && Math.abs(pos[1]-origin[1]) < 0.001, 'incorrect position for element ' + i);
  }
  const meshes = model.geometries.map(g => [g.inds || g.index.array, g.verts || g.attributes.position.array]);
  return hash(JSON.stringify([model.elements, model.parts, meshes, model.meta || model.extraMeta]));
}

async function convert(bytes, type) {
  if (type === 'ifc') {
    const api = new IfcAPI();
    await api.Init();
    const id = api.OpenModel(bytes, ifcGeometrySettings(bytes, 16, true));
    assert.ok(id >= 0);
    const writer = blobWriter();
    try {
      const model = readIfcModel(api, id, { emitGeometry: writer.emitGeometry });
      const { p3dm } = writer.finish(model);
      return { model: await decodeMeshStream(p3dm), prepare: () => p3dm,
        reopen: cached => decodeMeshStream(cached) };
    } finally { api.CloseModel(id); }
  }
  let index;
  const session = openNwdSession(bytes, { onIndex: value => { index = value; } });
  return {
    model: session.loadInitial(5000000),
    prepare: () => packNwdSessionIndex(index, bytes.length),
    async reopen(cached) {
      const cachedIndex = await unpackNwdSessionIndex(cached, bytes.length);
      assert.ok(cachedIndex);
      return openNwdSession(bytes, { cachedIndex }).loadInitial(5000000);
    }
  };
}

async function sample(file, type, count) {
  const cpu = process.cpuUsage();
  const start = performance.now();
  const bytes = readFileSync(file);
  const source = hash(bytes);
  const scene = await convert(bytes, type);
  const parsed = performance.now();
  const used = process.cpuUsage(cpu);
  const peak = process.resourceUsage().maxRSS;
  const cache = await scene.prepare();
  const cached = performance.now();
  const reuseCpu = process.cpuUsage();
  const reopened = await scene.reopen(cache);
  const end = performance.now();
  const reuse = process.cpuUsage(reuseCpu);
  const peakBoth = process.resourceUsage().maxRSS;
  const result = check(scene.model, count);
  assert.equal(check(reopened, count), result);
  return { count, type, source, bytes: bytes.length, result, triangles: scene.model.stats.triangles,
    coldMs: rounded(parsed - start), prepareMs: rounded(cached - parsed), warmMs: rounded(end - cached),
    coldCpuMs: (used.user + used.system)/1000, warmCpuMs: (reuse.user + reuse.system)/1000,
    peakMiB: peak/1024, combinedPeakMiB: peakBoth/1024 };
}

function summarize(rows) {
  const metrics = {};
  for (const field of ['coldMs','prepareMs','warmMs','coldCpuMs','warmCpuMs','peakMiB','combinedPeakMiB']) {
    const sorted = rows.map(r => r[field]).sort((a,b) => a-b);
    const middle = Math.floor(sorted.length/2);
    metrics[field] = { median: rounded((sorted[middle] + sorted[sorted.length-1-middle])/2), max: sorted.at(-1) };
    if (rows.length >= 30) metrics[field].p95 = sorted[Math.ceil(0.95 * sorted.length)-1];
  }
  return metrics;
}

if (process.argv[2] === '--child') {
  console.log(JSON.stringify(await sample(process.argv[3], process.argv[4], Number(process.argv[5]))));
} else {
  assert.ok(process.argv[2], 'Supply a fresh output directory');
  const dir = resolve(process.argv[2]);
  mkdirSync(dir);
  const smoke = process.argv.includes('--smoke');
  const report = { node: process.version, webIfc: JSON.parse(readFileSync(new URL('../node_modules/web-ifc/package.json', import.meta.url))).version,
    cpu: cpus()[0].model, logical: cpus().length, memory: totalmem(), os: release(), profiles: [] };
  for (const count of sceneSizes) for (const type of ['ifc','nwd']) {
    const file = join(dir, 'equipment-' + count + '.' + type);
    writeFileSync(file, (type === 'ifc' ? ifcGrid : nwdGrid)(count));
    // Read through the OS page cache before starting each new process.
    const source = hash(readFileSync(file));
    const rows = [];
    for (let i=0; i<(smoke ? 1 : 35); i++) {
      assert.equal(hash(readFileSync(file)), source);
      const child = spawnSync(process.execPath, [import.meta.filename, '--child', file, type, count],
        { encoding: 'utf8', windowsHide: true, timeout: 120000 });
      if (child.stderr) process.stderr.write(child.stderr);
      if (child.error) throw child.error;
      assert.equal(child.status, 0, child.stdout);
      const row = JSON.parse(child.stdout);
      assert.equal(row.source, source);
      if (rows.length) assert.equal(row.result, rows[0].result);
      rows.push(row);
      appendFileSync(join(dir, 'measurements.jsonl'), JSON.stringify({ run:i+1, exit:child.status, ...row })+'\n');
    }
    const stats = { type, count, bytes:rows[0].bytes, source, result:rows[0].result, runs:rows.length,
      first:summarize(rows.slice(0,5)), measured:smoke ? null : summarize(rows.slice(5)) };
    report.profiles.push(stats);
    console.log(JSON.stringify(stats));
  }
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(report,null,2));
}
