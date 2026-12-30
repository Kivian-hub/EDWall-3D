import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { Box3, Vector3 } from 'three';
import { openNwdSession } from '../core/nwd/nwd-session.mjs';
import {
  packNwdSessionIndex, unpackNwdSessionIndex, saveFolderNwdSessionIndex, readFolderNwdSessionIndex,
  cacheNwdSessionIndex, pruneFolderNwdSessionCache,
  INDEX_VERSION, FOLDER_INDEX_FORMAT, FOLDER_CACHE_ENTRIES
} from '../src/nwd-session-cache.js';
import { nwdTagMatcher } from '../core/nwd/nwd-tag-matcher.mjs';
import { locateModelSegments, parseDbCacheDirectory, parseNwdToModelData, readNwdContainer } from '@edwall-3d/nwd-parser';
import { nwdOverviewBounds } from '../src/nwd-view-bounds.js';
import { fitsReportCube } from '../core/dataset/report-cube.mjs';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';

const fixture = fileURLToPath(new URL('./fixtures/native-sample.nwc', import.meta.url));
const bytes = readFileSync(fixture);

test('сохранённый индекс NWD восстанавливает дерево, свойства и геометрию пустой сцены', async () => {
  const source = nwdWithProperties({ linkedBranchDepth: 1 });
  let index;
  const fresh = openNwdSession(source, { onIndex: (value) => { index = value; } });
  const packed = await packNwdSessionIndex(index, source.byteLength);
  assert.ok(packed);
  const cachedIndex = await unpackNwdSessionIndex(packed, source.byteLength);
  assert.ok(cachedIndex);
  assert.equal(await unpackNwdSessionIndex(packed, source.byteLength + 1), null);
  assert.equal(await unpackNwdSessionIndex({ ...packed, version: 0 }, source.byteLength), null);
  assert.equal(await unpackNwdSessionIndex({ ...packed, version: 2 }, source.byteLength), null);
  assert.equal(await unpackNwdSessionIndex({ ...packed, blob: packed.blob.slice(0, -1) }, source.byteLength), null);
  const corrupt = new Blob([new Uint8Array([0]), packed.blob.slice(1)]);
  await assert.rejects(unpackNwdSessionIndex({ ...packed, blob: corrupt }, source.byteLength));
  const progress = [];
  const restored = openNwdSession(source, { cachedIndex, onProgress: (message) => progress.push(message) });
  assert.ok(progress.includes('Сохранённый индекс Navisworks загружен.'));
  assert.deepEqual(restored.stats, fresh.stats);
  assert.deepEqual(restored.coordinationMatrix, fresh.coordinationMatrix);
  assert.deepEqual(restored.treeChildren(0), fresh.treeChildren(0));
  assert.deepEqual(restored.matchImportedTags(['V-101', 'Сталь']), fresh.matchImportedTags(['V-101', 'Сталь']));
  assert.equal(restored.loadedTriangles, 0);
  assert.deepEqual(restored.load([0]), fresh.load([0]));
});

test('Excel matching accepts formatting differences but preserves letters and digits in NWD tag codes', () => {
  const matcher = nwdTagMatcher(['1140-UX-001', '1140-UP-010', '1140-UР-001', '1140_up_001', '1140-HO-034', '1140-UP-002']);
  for (const [id, name] of [
    [1, '/1140-UP-001'], [2, 'Valve 1140-HO-034 relocated'],
    [3, '/1140-UP-002'], [4, '/1140-UP-002']
  ]) {
    matcher.visit(name, () => ({ id, name }));
  }
  assert.deepEqual(matcher.matches().map(({ code, count, candidates }) =>
    [code, count, candidates.map(({ id, safe }) => [id, safe])]), [
    ['1140_up_001', 1, [[1, false]]],
    ['1140-HO-034', 1, [[2, false]]],
    ['1140-UP-002', 2, [[3, true], [4, true]]]
  ]);
});

test('only literal codes and the known NWD path prefix qualify for an automatic name match', () => {
  for (const [name, safe] of [
    ['PV-001', true], ['/-PV-001', true], ['/PV-001', true],
    [' PV-001', false], ['PV-001 ', false], ['/PV-001 ', false],
    ['PV.001', false], ['PV001', false], ['pv-001', false], ['PV_001', false]
  ]) {
    const matcher = nwdTagMatcher(['PV-001']);
    matcher.visit(name, () => ({ id: 1 }));
    assert.equal(matcher.matches()[0].candidates[0].safe, safe, name);
  }
});

test('NWD property fallback finds whole values on their owning objects, including repeated occurrences', () => {
  const session = openNwdSession(nwdWithProperties({ linkedBranchDepth: 1 }));
  const matches = session.matchImportedTags(['V-101', 'Сталь', 'таль', 'ZONE', '0']);
  const byCode = new Map(matches.map((match) => [match.code, match]));
  assert.ok(byCode.get('V-101').score < 3);
  assert.equal(byCode.has('таль'), false);
  assert.deepEqual(byCode.get('Сталь').candidates.map(({ path, property }) => [path, property.name]), [
    ['TestPlant › V-101', 'Материал'], ['Linked group 1 › TestPlant › V-101', 'Материал']
  ]);
  assert.deepEqual(byCode.get('ZONE').candidates.map(({ path }) => path), ['TestPlant', 'Linked group 1 › TestPlant']);
  assert.equal(byCode.get('0').count, 2);
  assert.deepEqual(session.matchImportedTags([' Сталь','Сталь ']), []);
  const scoped = session.matchImportedTags(['Сталь'], 'Linked group 1');
  assert.deepEqual(scoped.map(({ count }) => count), [1]);
  assert.equal(session.loadedTriangles, 0);
});

test('NWD search geometry includes a matched branch once and works without initially loaded geometry', () => {
  const session = openNwdSession(bytes);
  const filter = session.filterTree('TestPlant', [session.elementInfo(0).occ]);
  assert.deepEqual(filter.geometryPlan(), {
    batches: [[0]], triangles: 12, guids: [session.elementInfo(0).guid]
  });
  assert.equal(session.loadedTriangles, 0);
  session.load([0]);
  assert.deepEqual(filter.geometryPlan(), {
    batches: [], triangles: 0, guids: [session.elementInfo(0).guid]
  });
});

test('NWD preserves depth when a shared subtree is referenced below level 255', () => {
  const session = openNwdSession(nwdWithProperties({ extraLevels: 130, linkedBranchDepth: 130 }));
  const path = session.treePath(session.stats.nodes - 1);
  assert.equal(path.length, 262);
  assert.equal(path.at(-1).name, 'V-101');
  for (const [index, { depth }] of path.entries()) assert.equal(depth, index + 1);
});

test('neighbours may span exactly two cube sides on each world axis', () => {
  for (const side of [10, 20, 40]) {
    const limit = side * 2;
    assert.ok(fitsReportCube(limit, limit, limit, side));
    for (const axis of [0, 1, 2]) {
      const plate = [1, 1, 1];
      plate[axis] = limit + 0.01;
      assert.equal(fitsReportCube(...plate, side), false);
    }
  }
});

test('report cube finds unloaded geometry in render coordinates, excludes the tag and respects the upload budget', () => {
  const session = openNwdSession(bytes, { spatialIndex: true });
  const cube = [-5, -5, -5, 5, 5, 5];
  const all = session.reportNeighborhood(cube, [], 1, true);
  assert.deepEqual(all, { batches: [[0]], triangles: 12, total: 1 });
  const translated = [1,0,0,0, 0,1,0,0, 0,0,1,0, 25,0,0,1];
  assert.equal(session.reportNeighborhood(cube, [], 1, true, translated).total, 0);
  assert.equal(session.reportNeighborhood([20,-5,-5,30,5,5], [], 1, true, translated).total, 1);
  assert.deepEqual(session.reportNeighborhood(cube, []), { fresh: [0], total: 1 });
  const tinyCube = [-0.001, -0.001, -0.001, 0.001, 0.001, 0.001];
  assert.deepEqual(session.reportNeighborhood(tinyCube, []), { fresh: [], total: 0 });
  assert.deepEqual(session.reportNeighborhood(cube, [0]), { fresh: [], total: 0 });
  assert.deepEqual(session.reportNeighborhood(cube, [], 1), { fresh: [], total: 1 });
  assert.deepEqual(session.reportNeighborhood([200, 200, 200, 201, 201, 201], []), { fresh: [], total: 0 });
  session.load([0]);
  assert.deepEqual(session.reportNeighborhood(cube, [], 1, true), { batches: [], triangles: 0, total: 1 });
  assert.deepEqual(session.reportNeighborhood(cube, []), { fresh: [], total: 1 });
  session.unload([0]);
  assert.deepEqual(session.reportNeighborhood(cube, []), { fresh: [0], total: 1 });
});

test('SQL report tags resolve to selectable geometry only inside their declared NWD branch', () => {
  const session = openNwdSession(bytes);
  const rows = [
    { code: 'full', branch: 'TestPlant', name: 'V-101', kind: 'Точное' },
    { code: 'V-101', branch: 'TestPlant', name: '', kind: 'Частичное' },
    { code: 'other', branch: 'OtherPlant', name: 'V-101', kind: 'Точное' }
  ];
  const guid = session.elementInfo(0).guid;
  assert.deepEqual(session.registryNodes(rows), [
    { code: 'full', ids: [0], guids: [guid] },
    { code: 'V-101', ids: [0], guids: [guid] },
    { code: 'other', ids: [], guids: [] }
  ]);
  assert.equal(session.loadedTriangles, 0);
});

test('NWD overview frames the main installation when a few source objects are kilometres away', () => {
  const box = (x, y = 0) => new Box3(new Vector3(x, y, 0), new Vector3(x + 1, y + 1, 1));
  const site = Array.from({ length: 300 }, (_, i) => box(i % 100));
  const longPipe = new Box3(new Vector3(30, 0, 0), new Vector3(210, 1, 1));
  const remote = [box(-5000), box(5600), box(50, 2500)];
  const bounds = nwdOverviewBounds([...site, longPipe, ...remote]);
  assert.deepEqual(bounds.min.toArray(), [0, 0, 0]);
  assert.deepEqual(bounds.max.toArray(), [210, 1, 1]);
  assert.deepEqual(remote.map(({ min }) => min.toArray()), [[-5000, 0, 0], [5600, 0, 0], [50, 2500, 0]]);
});

test('NWD overview keeps all extents when multiple installations have significant geometry', () => {
  const boxes = Array.from({ length: 200 }, (_, i) => {
    const x = i < 160 ? i % 40 : 5000 + i % 40;
    return new Box3(new Vector3(x, 0, 0), new Vector3(x + 1, 1, 1));
  });
  assert.equal(nwdOverviewBounds(boxes).max.x, 5040);
});

function withFragmentData(edit) {
  const container = readNwdContainer(bytes);
  const fragment = locateModelSegments(container).fragments;
  const raw = Buffer.from(fragment.data);
  const compressed = deflateSync(edit(raw));
  const directory = container.streams.find(({ sectionIndex }) => sectionIndex === 1);
  const table = Buffer.from(directory.data);
  const delta = compressed.length - fragment.compressedLength;
  let pos = 8;
  for (const { offset, length } of parseDbCacheDirectory(table).entries) {
    const nameLength = table.readInt32LE(pos);
    pos = (pos + 8 + ((nameLength + 3) & ~3) + 7) & ~7;
    if (offset === fragment.fileOffset) table.writeBigInt64LE(BigInt(length + delta), pos + 8);
    if (offset > fragment.fileOffset) table.writeBigInt64LE(BigInt(offset + delta), pos);
    pos += 24;
  }
  return Buffer.concat([bytes.subarray(0, fragment.fileOffset), compressed,
    bytes.subarray(fragment.fileOffset + fragment.compressedLength, directory.fileOffset), deflateSync(table)]);
}

test('NWD places affine fragments using the stored images of the three local axes', () => {
  const affine = withFragmentData((raw) => {
    assert.equal(raw.readInt32LE(44), 14);
    raw.writeInt32LE(17, 44);
    const axes = Buffer.alloc(56);
    [[0, 2, 0], [-3, 0, 0], [0.5, 0, 1]].forEach((axis, i) =>
      axis.forEach((value, j) => axes.writeFloatLE(value, 16 * i + 4 * j)));
    axes.writeFloatLE(1, 48);
    return Buffer.concat([raw.subarray(0, 48), axes, raw.subarray(48)]);
  });
  for (const model of [openNwdSession(affine).loadInitial(1000000), parseNwdToModelData(affine)]) {
    const matrix = model.parts[0].matrix;
    // Local X maps to +2 north, Z-up becomes Y-up, and the fixture uses feet.
    const expected = [[0, 0, -2], [0.5, 1, 0], [3, 0, 0]];
    expected.forEach((axis, i) => axis.forEach((value, j) => {
      assert.ok(Math.abs(matrix[4 * i + j] - value * 0.3048) < 1e-6,
        `axis ${i}, component ${j}: ${matrix[4 * i + j]} != ${value * 0.3048}`);
    }));
  }
});

test('NWD preserves diffuse RGB and opacity on full, partial and repeated loads', () => {
  const tinted = withFragmentData((raw) => {
    assert.equal(raw.readInt32LE(88), 54);
    for (const [index, value] of [[3, 1], [4, 0.25], [5, 0], [13, 0.75]]) raw.writeFloatLE(value, 92 + 4 * index);
    return raw;
  });
  const expected = 0xff400040;
  assert.equal(parseNwdToModelData(tinted).parts[0].rgba, expected);
  const session = openNwdSession(tinted);
  assert.deepEqual(session.nodeProperties(session.elementInfo(0).occ).sourceColors, [expected]);
  assert.equal(session.loadInitial(100).parts[0].rgba, expected);
  session.unload([0]);
  assert.equal(session.load([0]).parts[0].rgba, expected);
});

test('NWD places every indexed position and its normal in the P3DM vertex layout', () => {
  for (const model of [openNwdSession(bytes).loadInitial(1000000), parseNwdToModelData(bytes)]) {
    const { verts, inds } = model.geometries[0];
    const vertices = verts.length / 6;
    assert.ok(Number.isInteger(vertices));
    assert.ok(inds.every((index) => index < vertices), 'Triangle indices must reference complete XYZ + normal vertices');
    for (let i = 0; i < verts.length; i += 6) {
      assert.ok(Math.abs(Math.hypot(verts[i + 3], verts[i + 4], verts[i + 5]) - 1) < 1e-5);
    }
  }
});

test('openNwdSession: компактный индекс, группы и бюджетная загрузка совпадают с полным разбором', () => {
  const session = openNwdSession(bytes);
  assert.equal(session.stats.elements, 1);
  assert.equal(session.stats.records, 1);
  assert.equal(session.stats.triangles, 12);
  const roots = session.treeChildren(0, 0, 10);
  assert.equal(roots.length, 1);
  assert.equal(roots[0].name, 'TestPlant');
  assert.equal(roots[0].hasChildren, true);
  const leaves = session.treeChildren(roots[0].id, 0, 10);
  assert.equal(leaves.length, 1);
  assert.equal(leaves[0].name, 'V-101');
  assert.equal(leaves[0].isElement, true);
  assert.equal(leaves[0].tris, 12);

  const info = session.elementInfo(0);
  assert.equal(info.name, 'V-101');
  assert.match(info.guid, /^[0-3][0-9A-Za-z_$]{21}$/);
  assert.equal(info.tris, 12);
  assert.equal(info.loaded, false);

  const model = session.loadInitial(1000000);
  assert.equal(model.stats.triangles, 12);
  assert.equal(model.parts.length, 1);
  assert.equal(session.loadedTriangles, 12);
  assert.equal(session.elementInfo(0).loaded, true);
  assert.equal(model.extraMeta[info.guid].psets['NWD.Guid'], '0H4H4H8Y8pCqH4LLLLLLLL');

  const unloaded = session.unload([0]);
  assert.deepEqual(unloaded.guids, [info.guid]);
  assert.equal(session.loadedTriangles, 0);
  assert.equal(session.elementInfo(0).loaded, false);
  session.load([0]);

  const full = parseNwdToModelData(bytes);
  assert.equal(model.stats.triangles, full.stats.triangles);
  assert.equal(model.parts.length, full.parts.length);
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-4, `${i}: ${v} != ${b[i]}`));
  near([...model.parts[0].matrix], [...full.parts[0].matrix]);
  near([...model.geometries[0].verts.slice(0, 9)], [...full.geometries[0].verts.slice(0, 9)]);
  near(model.coordinationMatrix, full.coordinationMatrix);

  // Повторная загрузка того же элемента не добавляет геометрию.
  const again = session.load([0]);
  assert.equal(again.stats.triangles, 0);
  assert.equal(session.loadedTriangles, 12);
});

test('openNwdSession: начальная загрузка и ветка не превышают бюджет', () => {
  const session = openNwdSession(bytes);
  assert.deepEqual(session.selectInitial(5), []);
  assert.deepEqual(session.subtreeElements(0, 0), []);
  assert.deepEqual(session.selectInitial(12), [0]);
});

test('openNwdSession: состояние ветки и память учитываются при переключении', () => {
  const session = openNwdSession(bytes);
  const [branch] = session.treeChildren(0);
  assert.equal(branch.totalCount, 1);
  assert.equal(branch.loadedCount, 0);
  session.load([0, 0]);
  assert.equal(session.loadedTriangles, 12);
  assert.equal(session.treeChildren(0)[0].loadedCount, 1);
  assert.deepEqual(session.subtreeElements(branch.id, Infinity, true), [0]);
  session.unload([0]);
  assert.equal(session.treeChildren(0)[0].loadedCount, 0);
  assert.equal(session.loadedTriangles, 0);
});

test('NWD coverage distinguishes selected geometry, stale and ambiguous links and absent objects', async () => {
  const { createNwdCoverageReader, inspectNwdCoverage } = await import('../core/nwd/nwd-coverage.mjs');
  const session = openNwdSession(nwdWithProperties({ linkedBranchDepth: 1 }));
  const filename = 'plant.nwd';
  const model = { filename, sizeBytes: 100, revision: 'a' };
  const read = createNwdCoverageReader(async () => [model], (_, query) => inspectNwdCoverage(session, query));
  const ref = { model: filename, size: 100, id: 2, name: 'V-101', path: 'TestPlant › V-101',
    property: { group: 'PDMS', name: 'Материал', value: 'Сталь' } };
  const cases = [
    ['valid', ref], ['wrong path', { ...ref, path: 'Another › V-101' }],
    ['wrong value', { ...ref, property: { ...ref.property, value: 'Unknown' } }],
    ['wrong size', { ...ref, size: 101 }], ['empty node', { ...ref, id: 5, path: 'Linked group 1 › TestPlant › V-101' }]
  ];
  const decisions = cases.map(([code, candidate]) => ({ code, selected: 0, candidates: [candidate] }));
  const tags = ['V-101', 'Linked group 1', 'unknown tag', ...cases.map(([code]) => code)].map(code => ({ code, geometryIds: [] }));
  tags.push({ code: 'different branch', geometryIds: [], nwdBranch: 'Deleted partition', nwdName: 'V-101', nwdExpected: 1 });
  const { linked, unverified } = await read(tags, decisions);
  assert.deepEqual([...linked], ['valid']);
  assert.deepEqual([...unverified].sort(), ['V-101', 'wrong path', 'wrong value', 'wrong size', 'empty node', 'different branch'].sort());
  assert.deepEqual(session.matchTreeNames(['linked group 1']), [], 'a unique empty branch has no searchable geometry');
});

test('concurrent NWD coverage readers share their scan, reuse warm results and detect changed input', async () => {
  const { createNwdCoverageReader, inspectNwdCoverage } = await import('../core/nwd/nwd-coverage.mjs');
  const model = { filename: 'test.nwd', sizeBytes: bytes.byteLength, revision: '1' };
  let scans = 0;
  const read = createNwdCoverageReader(async () => [model], (_, query) => {
    scans++;
    return inspectNwdCoverage(openNwdSession(bytes), query);
  });
  const tags = [{ code: 'V-101', geometryIds: [] }];
  await Promise.all([read(tags, []), read(tags, [])]);
  await read(tags, []);
  assert.equal(scans, 1);
  model.revision = '2';
  await read(tags, []);
  assert.equal(scans, 2);
  await read([...tags, { code: 'T-002', geometryIds: [] }], []);
  assert.equal(scans, 3);
});

test('property matching treats material and equipment type as candidates for review', () => {
  const session = openNwdSession(nwdWithProperties());
  for (const code of ['Сталь', 'ZONE']) {
    const [match] = session.matchImportedTags([code], '', 'properties');
    assert.equal(match.count, 1);
    assert.equal(match.candidates[0].safe, false);
  }
  const [match] = session.matchImportedTags(['V-101'], '', 'properties');
  assert.equal(match.candidates[0].safe, true);
});

test('revision transfer requires independent identity evidence for every occurrence', async () => {
  const { classifyRevision } = await import('../core/nwd/nwd-revision-compare.mjs');
  const ref={id:2,name:'P-101',cls:'Pump',path:'Area A › P-101',geometry:1,nativeGuid:'source GUID',nativeUnique:true,basis:'name'};
  const before={sha256:'A'}, after={sha256:'B'};
  const status=(old,now,trusted=true)=>classifyRevision(before,after,[{code:'P-101',refs:old,trusted}],
    [{code:'P-101',refs:now}])[0].status;
  assert.equal(status([ref],[{...ref,id:9,path:'Area B › P-101'}]),'transferred');
  assert.equal(status([ref],[{...ref,id:2,nativeGuid:'different GUID'}]),'review');
  const shared={...ref,nativeUnique:false};
  assert.equal(status([shared],[{...shared,id:7}]),'review');
  assert.equal(status([ref],[{...ref,nativeGuid:null}]),'review');
  const identical = candidates => classifyRevision(before,before,[{code:'P-101',refs:[ref],trusted:true}],
    [{code:'P-101',refs:candidates}])[0];
  assert.equal(identical([ref]).status,'unchanged');
  assert.deepEqual(identical([{...ref,id:9}]).accepted,[]);
  assert.deepEqual(identical([ref,ref]).accepted,[]);
  assert.equal(status([shared],[{...shared,path:'Area B › P-101'}]),'review');
  assert.equal(status([shared],[shared,{...shared,id:4}]),'review');
  assert.equal(status([shared, {...shared,id:5}],[shared,{...shared,id:6}]),'review');
  const pathOnly={...ref,nativeGuid:null};
  assert.equal(status([pathOnly],[{...pathOnly,id:7}]),'transferred');
  assert.equal(status([pathOnly],[{...pathOnly,id:7,path:'Other › P-101'}]),'review');
  assert.equal(status([ref],[]),'missing');
  assert.equal(status([],[],false),'review');
});
test('К2: NWD background bindings respect case, punctuation and literal names',()=>{
 const session=openNwdSession(bytes);
 assert.deepEqual(session.matchTreeNames(['v-101']),[]);
 assert.equal(session.matchTreeNames(['V-101']).length,1);
 const rows=['v-101','V101','V.101','V-0101','V-101'].map(code=>({code,branch:'TestPlant',kind:'Частичное'}));
 assert.deepEqual(session.registryNodes(rows).map(r=>r.ids.length),[0,0,0,0,1]);
});

test('NWD geometry budget defaults to safe 5M and accepts only explicit RAM-tier choices', async () => {
  const budget = await import('../src/nwd-geometry-budget.js');
  const saved = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) };
  try {
    assert.equal(budget.NWD_GEOMETRY_BUDGET_SAFE, 5000000);
    assert.equal(budget.NWD_GEOMETRY_BUDGET_8GB, 10000000);
    assert.equal(budget.NWD_GEOMETRY_BUDGET_16GB, 20000000);
    assert.equal(budget.NWD_GEOMETRY_BUDGET_32GB, 40000000);
    assert.equal(budget.NWD_GEOMETRY_BUDGET_MAX, 40000000);
    assert.equal(budget.readNwdGeometryBudget(), 5000000, 'a fresh browser starts at the safe limit');
    assert.equal(budget.maximumNwdGeometryEnabled(), false);
    assert.equal(budget.writeNwdGeometryBudget(10), 5000000, 'only an explicit tier value raises the limit');
    assert.equal(budget.writeNwdGeometryBudget(10000000), 10000000);
    assert.equal(budget.readNwdGeometryBudget(), 10000000);
    assert.equal(budget.maximumNwdGeometryEnabled(), true);
    assert.equal(budget.writeNwdGeometryBudget(20000000), 20000000);
    assert.equal(budget.writeNwdGeometryBudget(40000000), 40000000);
    assert.equal(budget.writeNwdGeometryBudget(25000000), 5000000, 'values outside the tier table fall back to safe');
    assert.equal(budget.formatNwdGeometryBudget(5000000), '5 000 000');
    assert.equal(budget.isNwdMemoryError(new RangeError('Array buffer allocation failed')), true);
    assert.equal(budget.isNwdMemoryError(new Error('bad file')), false);
  } finally {
    if (saved === undefined) delete globalThis.localStorage; else globalThis.localStorage = saved;
  }
});

test('oversize NWD estimate is refused under the active 5M/10M budget before decoding', async () => {
  const budget = await import('../src/nwd-geometry-budget.js');
  assert.equal(budget.nwdComplexityRefusal({ estTriangles: 1000, records: 10 }), null);
  assert.equal(budget.nwdComplexityRefusal({ estTriangles: 8000000, records: 5000 }, 10000000), null);
  const safe = budget.nwdComplexityRefusal({ estTriangles: 67000000, records: 788771 });
  assert.equal(safe.code, 'NWD_MODEL_TOO_LARGE');
  assert.deepEqual(safe.details, { triangles: 67, records: 788771, limit: 5 });
  assert.equal(budget.nwdComplexityRefusal({ estTriangles: 8000000, records: 5000 }, 5000000).details.limit, 5);
  assert.equal(budget.nwdComplexityRefusal({ estTriangles: 1000, records: 400001 }, 10000000).code, 'NWD_MODEL_TOO_LARGE');
});

test('NWD detail level persists safe choices and simplification reduces only triangle indices', async () => {
  const budget = await import('../src/nwd-geometry-budget.js');
  const saved = globalThis.localStorage; const store = new Map();
  globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) };
  try {
    assert.equal(budget.readNwdDetailLevel(), 1);
    assert.equal(budget.writeNwdDetailLevel(0.5), 0.5);
    assert.equal(budget.readNwdDetailLevel(), 0.5);
    assert.equal(budget.writeNwdDetailLevel(99), 1);
    assert.deepEqual(budget.NWD_DETAIL_LEVELS, [1, 0.5, 0.25]);
  } finally { if (saved === undefined) delete globalThis.localStorage; else globalThis.localStorage = saved; }
  const lod = await import('../src/nwd-lod.js'); await lod.prepareNwdLod();
  const n = 40, verts = new Float32Array(n * n * 6), inds = [];
  for (let i = 0; i < n * n; i++) { verts[i * 6] = i % n; verts[i * 6 + 1] = Math.floor(i / n); verts[i * 6 + 5] = 1; }
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) { const a = y * n + x, b = a + 1, c = a + n, d = c + 1; inds.push(a, c, b, b, c, d); }
  const original = { verts, inds: Uint32Array.from(inds) };
  const simplified = lod.simplifyNwdGeometry(original, 0.25);
  assert.ok(simplified.inds.length < original.inds.length / 2);
  assert.equal(simplified.verts, verts);
  assert.equal(original.inds.length, inds.length);
  assert.equal(lod.simplifyNwdGeometry(original, 1), original);
});

test('simplified load cost is charged to the budget and source costs restore on unload', () => {
  const session = openNwdSession(bytes);
  const ids = session.selectInitial(Infinity);
  const original = session.stats.triangles;
  assert.ok(ids.length && original > 0);
  session.commitLoad(ids, Math.floor(original / 2));
  assert.ok(session.loadedTriangles <= Math.floor(original / 2));
  assert.ok(session.loadedTriangles < original);
  session.unload(ids);
  assert.equal(session.loadedTriangles, 0);
  assert.equal(session.elemTris.reduce((a, b) => a + b, 0), original);
  session.commitLoad(ids);
  assert.equal(session.loadedTriangles, original);
});

// Minimal in-memory FileSystemDirectoryHandle for the folder cache contract.
// It implements the same calls the browser store uses: directory and file
// handles, atomic write-on-close, recursive removal and async iteration.
function fakeFolder(name = 'root', hooks = {}, path = '') {
  const files = new Map();
  const childPath = (key) => (path ? path + '/' + key : key);
  function fileHandle(key, entry) {
    return {
      name: key, kind: 'file',
      async getFile() { return entry.file; },
      async createWritable() {
        if (hooks.failWrite?.(key, childPath(key))) throw new DOMException('disk full', 'QuotaExceededError');
        let parts = [];
        let state = 'open';
        return {
          async write(data) {
            if (state !== 'open') throw new Error('writable is closed');
            parts.push(data);
          },
          async close() {
            if (state !== 'open') throw new Error('writable is closed');
            if (hooks.failClose?.(key, childPath(key))) {
              state = 'aborted';
              throw new DOMException('disk full', 'QuotaExceededError');
            }
            entry.file = new File(parts, key);
            state = 'closed';
          },
          async abort() { state = 'aborted'; parts = []; }
        };
      }
    };
  }
  return {
    name, kind: 'directory', files,
    entries() {
      return (async function* () {
        for (const [key, entry] of files) yield [key, entry.dir ?? fileHandle(key, entry)];
      })();
    },
    async getDirectoryHandle(key, opts = {}) {
      const existing = files.get(key);
      if (existing?.dir) return existing.dir;
      if (existing) throw new DOMException('wrong type', 'TypeMismatchError');
      if (!opts.create) throw new DOMException('missing', 'NotFoundError');
      const child = fakeFolder(key, hooks, childPath(key));
      files.set(key, { dir: child });
      return child;
    },
    async getFileHandle(key, opts = {}) {
      const existing = files.get(key);
      if (existing?.file) return fileHandle(key, existing);
      if (existing) throw new DOMException('wrong type', 'TypeMismatchError');
      if (!opts.create) throw new DOMException('missing', 'NotFoundError');
      const entry = { file: new File([], key) };
      files.set(key, entry);
      return fileHandle(key, entry);
    },
    async removeEntry(key, opts = {}) {
      const existing = files.get(key);
      if (!existing) throw new DOMException('missing', 'NotFoundError');
      if (existing.dir && !opts.recursive) throw new DOMException('not empty', 'InvalidModificationError');
      files.delete(key);
    }
  };
}

function cacheKey(n) {
  return n.toString(16).padStart(64, '0');
}

function nwdSessionIndex(options = { linkedBranchDepth: 1 }) {
  const source = nwdWithProperties(options);
  let index;
  openNwdSession(source, { onIndex: (value) => { index = value; } });
  return { source, index };
}

async function folderNames(dir) {
  const names = [];
  for await (const [name] of dir.entries()) names.push(name);
  return names.sort();
}

async function nwdCacheRoot(folder, create = false) {
  const cache = await folder.getDirectoryHandle('cache', { create });
  return cache.getDirectoryHandle('nwd', { create });
}

async function hasNwdEntry(folder, hash) {
  try {
    const root = await nwdCacheRoot(folder);
    await root.getDirectoryHandle(hash);
    return true;
  } catch { return false; }
}

async function readFolderText(dir, name) {
  return await (await (await dir.getFileHandle(name)).getFile()).text();
}

async function writeFolderText(dir, name, text) {
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

test('NWD session index round-trips through cache/nwd/<hash>/index.json and its payload', async () => {
  const { source, index } = nwdSessionIndex();
  const folder = fakeFolder('project');
  const hash = cacheKey(1);
  assert.equal(await saveFolderNwdSessionIndex(folder, hash, source.byteLength, index), true);
  const root = await nwdCacheRoot(folder);
  assert.deepEqual(await folderNames(root), [hash]);
  const dir = await root.getDirectoryHandle(hash);
  const manifest = JSON.parse(await readFolderText(dir, 'index.json'));
  assert.equal(manifest.format, FOLDER_INDEX_FORMAT);
  assert.equal(manifest.hash, hash);
  assert.equal(manifest.sourceSize, source.byteLength);
  assert.equal(manifest.version, INDEX_VERSION);
  assert.equal(manifest.index.version, INDEX_VERSION);
  assert.ok(manifest.index.sourceSize === source.byteLength);
  assert.equal('inline' in manifest.index, false, 'the large inline tabs are not part of index.json');
  assert.match(manifest.payload.file, /^payload-[a-z0-9-]+\.bin$/i);
  assert.match(manifest.inline.file, /^inline-[a-z0-9-]+\.jsonl\.gz$/i);
  assert.deepEqual(await folderNames(dir), ['index.json', manifest.inline.file, manifest.payload.file].sort());
  const payload = await (await dir.getFileHandle(manifest.payload.file)).getFile();
  assert.equal(payload.size, manifest.payload.bytes);
  assert.ok(payload.size > 0);
  const inlineFile = await (await dir.getFileHandle(manifest.inline.file)).getFile();
  assert.equal(inlineFile.size, manifest.inline.bytes);
  const inlineLines = (await new Response(inlineFile.stream().pipeThrough(new DecompressionStream('gzip'))).text())
    .split('\n').filter(Boolean);
  assert.equal(inlineLines.length, manifest.inline.count);
  assert.equal(JSON.parse(inlineLines[0]).properties.length > 0, true);

  const cachedIndex = await readFolderNwdSessionIndex(folder, hash, source.byteLength);
  assert.ok(cachedIndex);
  const fresh = openNwdSession(source);
  const progress = [];
  const restored = openNwdSession(source, { cachedIndex, onProgress: (message) => progress.push(message) });
  assert.ok(progress.includes('Сохранённый индекс Navisworks загружен.'));
  assert.deepEqual(restored.stats, fresh.stats);
  assert.deepEqual(restored.coordinationMatrix, fresh.coordinationMatrix);
  assert.deepEqual(restored.treeChildren(0), fresh.treeChildren(0));
  assert.deepEqual(restored.matchImportedTags(['V-101', 'Сталь']), fresh.matchImportedTags(['V-101', 'Сталь']));
  assert.deepEqual(restored.load([0]), fresh.load([0]));

  // A different source size cannot match this content hash and drops the entry.
  assert.equal(await readFolderNwdSessionIndex(folder, hash, source.byteLength + 1), null);
  assert.equal(await hasNwdEntry(folder, hash), false);
});

test('NWD folder cache rejects and removes wrong hash, version, size, path and corrupt data', async () => {
  const { source, index } = nwdSessionIndex();
  const folder = fakeFolder('project');
  const hash = cacheKey(1);
  const save = async () => assert.equal(await saveFolderNwdSessionIndex(folder, hash, source.byteLength, index), true);
  const entry = async () => (await nwdCacheRoot(folder)).getDirectoryHandle(hash);
  const manifestOf = async () => JSON.parse(await readFolderText(await entry(), 'index.json'));
  const rewriteManifest = async (mutate) => {
    const dir = await entry();
    const manifest = await manifestOf();
    mutate(manifest);
    await writeFolderText(dir, 'index.json', JSON.stringify(manifest));
  };
  const readPayload = async () => {
    const dir = await entry();
    const manifest = await manifestOf();
    return new Uint8Array(await (await (await dir.getFileHandle(manifest.payload.file)).getFile()).arrayBuffer());
  };
  const writePayload = async (bytes) => {
    const dir = await entry();
    const manifest = await manifestOf();
    const handle = await dir.getFileHandle(manifest.payload.file, { create: true });
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
  };
  const rejectsAndRemoves = async (message) => {
    assert.equal(await readFolderNwdSessionIndex(folder, hash, source.byteLength), null, message);
    assert.equal(await hasNwdEntry(folder, hash), false, message + ': the entry is removed');
  };

  await save();
  assert.equal(await readFolderNwdSessionIndex(folder, cacheKey(2), source.byteLength), null);
  assert.equal(await hasNwdEntry(folder, hash), true, 'a lookup under another hash never touches this entry');

  await save();
  await rewriteManifest((manifest) => { manifest.hash = cacheKey(2); });
  await rejectsAndRemoves('manifest hash');

  await save();
  await rewriteManifest((manifest) => { manifest.index.version = INDEX_VERSION - 1; });
  await rejectsAndRemoves('layout version in the index');

  await save();
  await rewriteManifest((manifest) => { manifest.sourceSize += 1; manifest.index.sourceSize += 1; });
  await rejectsAndRemoves('source size equal in both manifest copies');

  await save();
  await rewriteManifest((manifest) => { manifest.index.sourceSize += 1; });
  await rejectsAndRemoves('source size desynchronised between manifest and index');

  await save();
  await rewriteManifest((manifest) => { manifest.payload.file = '../index.json'; });
  await rejectsAndRemoves('payload path escaping the hash directory');

  await save();
  await writePayload((await readPayload()).slice(0, -1));
  await rejectsAndRemoves('truncated payload');

  await save();
  await writePayload(new Uint8Array((await readPayload()).length));
  await rejectsAndRemoves('same-size corrupted gzip payload');

  await save();
  await rewriteManifest((manifest) => { manifest.inline.count += 1; });
  await rejectsAndRemoves('inline tab count does not match the manifest');

  await save();
  {
    const dir = await entry();
    const manifest = await manifestOf();
    const handle = await dir.getFileHandle(manifest.inline.file, { create: true });
    const writable = await handle.createWritable();
    await writable.write(new Uint8Array(manifest.inline.bytes));
    await writable.close();
  }
  await rejectsAndRemoves('same-size corrupted inline stream');

  await save();
  {
    const dir = await entry();
    await dir.removeEntry((await manifestOf()).inline.file);
  }
  await rejectsAndRemoves('missing inline stream');

  await save();
  await writeFolderText(await entry(), 'index.json', '{');
  await rejectsAndRemoves('malformed manifest JSON');

  await save();
  {
    const dir = await entry();
    await dir.removeEntry((await manifestOf()).payload.file);
  }
  await rejectsAndRemoves('missing payload file');

  // A manifest is the commit point: without it the payload is uncommitted and
  // must not be removed by a concurrent reader.
  await save();
  {
    const dir = await entry();
    await dir.removeEntry('index.json');
  }
  assert.equal(await readFolderNwdSessionIndex(folder, hash, source.byteLength), null);
  assert.equal(await hasNwdEntry(folder, hash), true, 'missing manifest is not deleted on read');
});

test('NWD folder cache stays within entry and byte budgets and removes stale content', async () => {
  const { source, index } = nwdSessionIndex();
  const folder = fakeFolder('project');
  const hashes = [cacheKey(1), cacheKey(2), cacheKey(3)];
  assert.equal(FOLDER_CACHE_ENTRIES, 2);
  for (const hash of hashes) {
    assert.equal(await saveFolderNwdSessionIndex(folder, hash, source.byteLength, index), true);
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
  const root = await nwdCacheRoot(folder);
  assert.deepEqual(await folderNames(root), hashes.slice(1).sort(), 'the oldest hash is evicted');

  // Saving the newest hash again drops unreferenced files from its directory.
  const current = await root.getDirectoryHandle(hashes[2]);
  await writeFolderText(current, 'stale.tmp', 'x');
  assert.equal(await saveFolderNwdSessionIndex(folder, hashes[2], source.byteLength, index), true);
  const currentFiles = await folderNames(current);
  assert.ok(currentFiles.includes('index.json'));
  assert.equal(currentFiles.includes('stale.tmp'), false);
  assert.equal(currentFiles.filter((name) => name.startsWith('payload-')).length, 1);
  assert.equal(currentFiles.filter((name) => name.startsWith('inline-')).length, 1);

  // Committed garbage and foreign names under cache/nwd are removed by prune.
  const badHash = cacheKey(4);
  const badDir = await root.getDirectoryHandle(badHash, { create: true });
  await writeFolderText(badDir, 'index.json', '{}');
  await root.getDirectoryHandle('not-a-hash', { create: true });
  const cleaned = await pruneFolderNwdSessionCache(folder);
  assert.ok(cleaned.removed.includes(badHash));
  assert.ok(cleaned.removed.includes('not-a-hash'));
  assert.deepEqual(await folderNames(root), hashes.slice(1).sort());

  // An interrupted write without a manifest is protected while fresh and is
  // removed once it is stale.
  const orphanHash = cacheKey(5);
  const orphanDir = await root.getDirectoryHandle(orphanHash, { create: true });
  await writeFolderText(orphanDir, 'payload-abcd1234.bin', 'partial');
  assert.equal((await pruneFolderNwdSessionCache(folder)).removed.includes(orphanHash), false);
  assert.equal(await hasNwdEntry(folder, orphanHash), true);
  const stale = await pruneFolderNwdSessionCache(folder, { orphanAgeMs: 0, now: Date.now() + 1000 });
  assert.equal(stale.removed.includes(orphanHash), true);
  assert.equal(await hasNwdEntry(folder, orphanHash), false);

  // The total-size bound is enforced independently of the entry count.
  const bounded = await pruneFolderNwdSessionCache(folder, { budget: 1 });
  assert.deepEqual(bounded.kept, []);
  assert.deepEqual(await folderNames(root), []);
});

test('NWD folder cache commits index.json last and keeps the previous pair on write failure', async () => {
  let failWrite = null;
  const folder = fakeFolder('project', { failWrite: (name) => Boolean(failWrite?.(name)) });
  const { source, index } = nwdSessionIndex();
  const hash = cacheKey(1);
  assert.equal(await saveFolderNwdSessionIndex(folder, hash, source.byteLength, index), true);
  const dir = await (await nwdCacheRoot(folder)).getDirectoryHandle(hash);
  const baselineManifest = await readFolderText(dir, 'index.json');
  const baselineFiles = await folderNames(dir);
  const baselinePayload = JSON.parse(baselineManifest).payload.file;
  const baselineInline = JSON.parse(baselineManifest).inline.file;

  failWrite = (name) => name === 'index.json';
  assert.equal(await saveFolderNwdSessionIndex(folder, hash, source.byteLength, index), false);
  assert.equal(await readFolderText(dir, 'index.json'), baselineManifest, 'a failed manifest commit leaves the old manifest');
  assert.deepEqual(await folderNames(dir), baselineFiles, 'the new payload is removed after a failed manifest commit');
  assert.ok(await readFolderNwdSessionIndex(folder, hash, source.byteLength));

  failWrite = (name) => /^payload-/.test(name);
  assert.equal(await saveFolderNwdSessionIndex(folder, hash, source.byteLength, index), false);
  assert.equal(await readFolderText(dir, 'index.json'), baselineManifest, 'a failed payload write never touches the manifest');
  assert.deepEqual(await folderNames(dir), baselineFiles);
  assert.ok(await readFolderNwdSessionIndex(folder, hash, source.byteLength));

  failWrite = null;
  assert.equal(await saveFolderNwdSessionIndex(folder, hash, source.byteLength, index), true);
  const nextManifest = JSON.parse(await readFolderText(dir, 'index.json'));
  assert.notEqual(nextManifest.payload.file, baselinePayload);
  assert.notEqual(nextManifest.inline.file, baselineInline);
  assert.deepEqual(await folderNames(dir), ['index.json', nextManifest.inline.file, nextManifest.payload.file].sort());
  assert.ok(await readFolderNwdSessionIndex(folder, hash, source.byteLength));
});

test('cacheNwdSessionIndex writes the folder copy even when IndexedDB is unavailable', async () => {
  assert.equal(typeof indexedDB, 'undefined');
  const { source, index } = nwdSessionIndex();
  const folder = fakeFolder('project');
  const hash = cacheKey(7);
  const saved = await cacheNwdSessionIndex(hash, source.byteLength, index, { folder });
  assert.equal(saved.indexeddb, false);
  assert.equal(saved.folder, true);
  assert.equal(saved.packed.version, INDEX_VERSION);
  assert.ok(await readFolderNwdSessionIndex(folder, hash, source.byteLength));

  // No-folder (Desktop/memory) callers keep the IndexedDB-only path and do not
  // fail when that browser store is unavailable either.
  const memoryOnly = await cacheNwdSessionIndex(cacheKey(8), source.byteLength, index);
  assert.equal(memoryOnly.indexeddb, false);
  assert.equal(memoryOnly.folder, false);
  assert.equal(memoryOnly.packed.version, INDEX_VERSION);
});


test('compact tag paths agree with the tree and exported occurrences without loading geometry', () => {
  const model = openNwdSession(nwdWithProperties({ linkedBranchDepth: 3 }));
  const matches = model.matchImportedTags(['V-101', 'Сталь', 'ZONE']);
  const refs = matches.flatMap(match => match.candidates);
  assert.ok(refs.length >= 3);
  for (const ref of refs) {
    const node = model.treeNode(ref.id);
    assert.equal(ref.path, model.treePath(ref.id).map(item => item.name).join(' › '));
    assert.equal(ref.path, model.exportNodes([ref.id])[0].path);
    assert.equal(ref.end, node.end);
    assert.equal(ref.cls, node.cls);
  }
  assert.deepEqual(model.matchImportedTags(['V-101'], 'absent'), []);
  assert.equal(model.loadedTriangles, 0);
});

test('геометрия ревизии не повторяет элементы пересекающихся ветвей NWD', () => {
  const session = openNwdSession(nwdWithProperties({ extraLevels: 4 }));
  const [whole, overlap, empty] = session.revisionGeometry([
    { code: 'A', ids: [1] },
    { code: 'A', ids: [0, 1, 2, 1, -1, 999999] },
    { code: 'B', ids: [] }
  ]);
  assert.ok(whole.ids.length);
  assert.equal(whole.guids.length, whole.ids.length);
  assert.deepEqual(overlap, whole);
  assert.deepEqual(empty, { code: 'B', ids: [], guids: [] });
});
