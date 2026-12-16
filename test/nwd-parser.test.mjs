import assert from 'node:assert/strict';
import test from 'node:test';
import { constants, createDeflate, deflateSync } from 'node:zlib';
import {
  inflateZlib, readNwdContainer, LcObjectReader, readNwdAppearance, buildNwdRenderGeometry,
  parseGeometryRecord, decodeTokens, decodePacked, decodePaletteEntry, Cursor,
  parseDbCacheDirectory, readGuidStore, guidToIfcGlobalId, readNwdPropertyChunk,
  readHierarchy, readFragments, readGeometrySegment, locateModelSegments, parseNwdToModelData,
  estimateNwdComplexity, nwdComplexityError, NWD_MAX_TRIANGLES, NWD_MAX_RECORDS
} from '@kladis/nwd-parser';

// Синтетические байтовые векторы формата из MIT-тестов NwcIO (не данные Autodesk).
const hex = (s) => new Uint8Array(Buffer.from(s, 'hex'));
const R1 = hex('640000005E000000650000003C000000040000000C0000000000000000000000000000000000803F0000000000000000000000000000803F000000000000803F0000803F00000000000000006600000064000000FCFFFFFF00000000D4D4D4D4000000000100000004000000010000000000004000000000');
const R2 = hex('640000005E000000650000003C000000070000000F000000000000000000000000000000000000000000803F000000000000803F00000000000000000000803F0000803F0000000000000000000000000000803F03424400000000006600000064000000F9FFFFFF01000000E649E6490000E649D5D5D5D500810000000000000300000003000000030000000000806D0900000002804303');
const R3 = hex('640000005F000000650000003C00000006000000090000000000000000000000000000000000803F00000000000000000000803F0000803F0000000002F00000434300000000000000000000660000003A00000002160000FAFFFFFF01000000FF1122330084000002000000040000000200000000000042');
const R5 = hex('640000005E000000650000003C000000040000000C0000000000000000000000000000000000803F0000000000000000000000000000803F000000000000803F0000803F00000000000000006600000064000000FCFFFFFF010000000000817F0082000000000000010000000400000001000000000000400000000000000000');
const R6 = hex('640000005F000000650000003C00000002000000060000000000000000000000000000000000204100000000000000000000000000000000660000003A00000002160000FEFFFFFF02000000FF0000FFFF0000FF0100000002000000010000000000008000000000');
const R7 = hex('640000005F000000650000003C000000040000000C0000000000000000000000000000000000803F0000000000000000000000000000803F000000000000803F0000803F000000000000000000000000660000003A00000002160000FCFFFFFF04000000FF0000FFFF0000FFFF00FF00FF00FF00020000000200000002000000000000A000000000');

const HEADER = '#LcUStream-V1.1 binary double release C lichunk-008\n';

function u8(...parts) {
  return Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));
}

test('inflateZlib раскрывает zlib-поток и возвращает точную длину сжатых данных', () => {
  const payload = Buffer.from('Hello Navisworks stream reader! '.repeat(500), 'utf8');
  for (const level of [1, 6, 9]) {
    const compressed = deflateSync(payload, { level });
    const result = inflateZlib(compressed, 0);
    assert.deepEqual(Buffer.from(result.data), payload, `level ${level}`);
    assert.equal(result.consumed, compressed.length, `level ${level}`);
  }
});

test('inflateZlib раскрывает пустой и несжимаемый потоки', () => {
  const empty = deflateSync(Buffer.alloc(0));
  assert.equal(inflateZlib(empty, 0).data.length, 0);
  const random = Buffer.from(Array.from({ length: 70000 }, (_, i) => (i * 2654435761) >>> 24 & 0xff));
  const compressed = deflateSync(random, { level: 0 });
  const result = inflateZlib(compressed, 0);
  assert.deepEqual(Buffer.from(result.data), random);
  assert.equal(result.consumed, compressed.length);
});

test('inflateZlib раскрывает поток со смещением и проверяет adler32', () => {
  const payload = Buffer.from('offset payload'.repeat(1000));
  const compressed = deflateSync(payload);
  const framed = u8([0, 1, 2], compressed, [9, 9]);
  const result = inflateZlib(framed, 3);
  assert.deepEqual(Buffer.from(result.data), payload);
  assert.equal(result.consumed, compressed.length);
  const corrupt = Buffer.from(compressed);
  corrupt[corrupt.length - 1] ^= 0xff;
  assert.throws(() => inflateZlib(corrupt, 0), /adler|checksum/i);
});
test('inflateZlib rejects decompression output beyond maxOutputBytes before allocating it', () => {
  const bomb = deflateSync(Buffer.alloc(8 * 1024 * 1024));
  assert.ok(bomb.length < 100 * 1024, 'test bomb should be highly compressed');
  assert.throws(() => inflateZlib(bomb, 0, { maxOutputBytes: 1024 * 1024 }), (error) => {
    assert.equal(error.name, 'NwdLimitError');
    assert.equal(error.limitName, 'maxOutputBytes');
    assert.equal(error.limit, 1024 * 1024);
    assert.ok(error.actual > error.limit);
    return true;
  });
  const ok = deflateSync(Buffer.from('ok'.repeat(1000)));
  assert.equal(inflateZlib(ok, 0, { maxOutputBytes: 1024 * 1024 }).data.length, 2000);
});

test('parseNwdToModelData honors the shared output budget before model validation', () => {
  const file = u8(HEADER, deflateSync(Buffer.alloc(800 * 1024, 65)));
  assert.throws(() => parseNwdToModelData(file, { maxOutputBytes: 64 * 1024 }), (error) => {
    assert.equal(error.name, 'NwdLimitError');
    assert.equal(error.limitName, 'maxOutputBytes');
    return true;
  });
  assert.throws(() => inflateZlib(deflateSync(Buffer.alloc(5000, 65)), 0, { maxDecodeSteps: 10 }), (error) => {
    assert.equal(error.name, 'NwdLimitError');
    assert.equal(error.limitName, 'maxDecodeSteps');
    return true;
  });
});

test('readNwdContainer shares one output and stream budget across the whole file', () => {
  const a = deflateSync(Buffer.alloc(700 * 1024, 97));
  const b = deflateSync(Buffer.alloc(700 * 1024, 98));
  const file = u8(HEADER, a, b);
  assert.throws(() => readNwdContainer(file, { maxOutputBytes: 1024 * 1024 }), /maxOutputBytes/);
  assert.throws(() => readNwdContainer(file, { maxStreams: 1 }), /maxStreams/);
  const good = readNwdContainer(file, { maxOutputBytes: 2 * 1024 * 1024, maxStreams: 2 });
  assert.equal(good.streams.length, 2);
  assert.equal(good.streams[0].data.length, 700 * 1024);
  assert.equal(good.streams[1].data[0], 98);
});


test('inflateZlib сохраняет границы stored-блоков и соседних потоков после чтения кода Хаффмана', async () => {
  const first = Buffer.from('fragment'.repeat(10000));
  const second = Buffer.from('next fragment'.repeat(1000));
  const stream = createDeflate({ strategy: constants.Z_FIXED });
  const chunks = [];
  stream.on('data', (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve, reject) => {
    stream.once('end', resolve);
    stream.once('error', reject);
  });
  stream.write(first);
  // A sync flush inserts an empty stored block after the fixed-Huffman block.
  stream.flush(constants.Z_SYNC_FLUSH, () => stream.end(second));
  await finished;
  const compressed = Buffer.concat(chunks);
  const next = deflateSync(Buffer.from('next stream'));
  const framed = Buffer.concat([compressed, next]);
  const decoded = inflateZlib(framed);
  assert.deepEqual(Buffer.from(decoded.data), Buffer.concat([first, second]));
  assert.equal(decoded.consumed, compressed.length);
  assert.equal(Buffer.from(inflateZlib(framed, decoded.consumed).data).toString(), 'next stream');
});

test('readNwdContainer читает секции, потоки и пропуски между ними', () => {
  const p1 = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const p2 = Buffer.from('Hello Navisworks stream reader!');
  const p3 = Buffer.from('third stream payload'.repeat(20));
  const c1 = deflateSync(p1);
  const c2 = deflateSync(p2);
  const c3 = deflateSync(p3);
  const gap = Buffer.alloc(5000);
  const file = u8(HEADER, c1, gap, c2, HEADER.replace('lichunk-008', 'lizlib'), c3);
  const container = readNwdContainer(file);
  assert.equal(container.streams.length, 3);
  assert.deepEqual(Buffer.from(container.streams[0].data), p1);
  assert.deepEqual(Buffer.from(container.streams[1].data), p2);
  assert.deepEqual(Buffer.from(container.streams[2].data), p3);
  assert.equal(container.streams[0].fileOffset, HEADER.length);
  assert.equal(container.streams[0].compressedLength, c1.length);
  assert.equal(container.streams[1].fileOffset, HEADER.length + c1.length + gap.length);
  assert.equal(container.streams[0].sectionIndex, 0);
  assert.equal(container.streams[2].sectionIndex, 1);
});

test('readNwdContainer отклоняет файл без заголовка LcUStream', () => {
  assert.throws(() => readNwdContainer(Buffer.from('ISO-10303-21;')), /LcUStream/);
});

const near = (actual, expected, eps = 1e-5) => {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= eps, `компонента ${i}: ${actual[i]} != ${expected[i]}`);
  }
};

test('parseGeometryRecord R1: квад, осевые нормали D4, два треугольника (16 и 8 бит)', () => {
  for (const bits of [16, 8]) {
    const g = parseGeometryRecord(R1, bits);
    assert.equal(g.isLines, false);
    assert.deepEqual(g.vertices, [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]]);
    assert.deepEqual(g.indices, [0, 1, 2, 2, 1, 3]);
    assert.deepEqual(g.lineIndices, []);
    for (const n of g.normals) near(n, [0, 0, 1]);
    near(g.bounds.min, [0, 0, 0]);
    near(g.bounds.max, [1, 1, 0]);
    assert.equal(g.primitiveCount, 2);
  }
});

test('parseGeometryRecord R2: VMAP, палитра нормалей, три стрипа с перезапуском чётности', () => {
  const g = parseGeometryRecord(R2, 16);
  assert.deepEqual(g.vertices, [[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  assert.deepEqual(g.indices, [0, 1, 2, 2, 1, 3, 4, 5, 6]);
  for (let r = 0; r < 4; r++) near(g.normals[r], [0, 0, -1]);
  for (let r = 4; r < 7; r++) near(g.normals[r], [0.57735, 0.57735, 0.57735]);
  near(g.bounds.min, [0, 0, 0]);
  near(g.bounds.max, [1, 1, 1]);
  assert.equal(g.primitiveCount, 3);
  assert.throws(() => parseGeometryRecord(R2, 8));
});

test('parseGeometryRecord R3: полилинии без неявного замыкания', () => {
  const g = parseGeometryRecord(R3, 16);
  const result = buildNwdRenderGeometry(g);
  assert.equal(result.mode, 'lines');
  assert.deepEqual([...result.inds], g.lineIndices);
  assert.equal(result.triangles, 0);
  assert.equal(g.isLines, true);
  assert.deepEqual(g.vertices, [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0], [1, 0, 0], [1, 1, 0]]);
  assert.deepEqual(g.lineIndices, [0, 1, 1, 2, 2, 3, 4, 5]);
  assert.deepEqual(g.indices, []);
  assert.equal(g.normals, null);
  assert.equal(g.primitiveCount, 4);
});

test('parseGeometryRecord R5: 8-битная палитра нормалей, диагональ', () => {
  const g = parseGeometryRecord(R5, 8);
  for (const n of g.normals) near(n, [0.707107, -0.707107, 0], 1e-6);
  assert.throws(() => parseGeometryRecord(R5, 16));
});

test('parseGeometryRecord R6/R7: отрезки и палитра цветов', () => {
  const g6 = parseGeometryRecord(R6, 16);
  assert.deepEqual(g6.vertices, [[0, 0, 0], [10, 0, 0]]);
  assert.deepEqual(g6.lineIndices, [0, 1]);
  const g7 = parseGeometryRecord(R7, 16);
  assert.deepEqual(g7.lineIndices, [0, 1, 2, 3]);
  assert.equal(g7.primitiveCount, 2);
});

test('сводка геометрии сохраняет количество треугольников и габариты полного разбора', () => {
  for (const [record, normalBits] of [[R1, 16], [R2, 16], [R3, 16], [R5, 8], [R6, 16], [R7, 16]]) {
    const full = parseGeometryRecord(record, normalBits);
    assert.deepEqual(parseGeometryRecord(record, normalBits, { summary: true }), {
      bounds: full.bounds, triangles: full.indices.length / 3,
      ...(full.isLines || full.isPoints || full.isText ? { nonSolid: true } : {})
    });
  }
  assert.throws(() => parseGeometryRecord(R5, 16, { summary: true }));
});

test('decodeTokens: run, copy, repeat, axis и E-форма', () => {
  const run = (h, count, fresh, axis, expected) => {
    const c = new Cursor(hex(h));
    const values = decodeTokens(c, count, fresh, axis);
    assert.deepEqual(values, expected);
    assert.equal(c.pos, h.length / 2);
  };
  run('0480', 6, 5, false, [0, 1, 2, 3, 4, 4]);
  run('0242', 4, 3, false, [0, 1, 2, 1]);
  run('D0D1D5', 3, 0, true, [-1, -2, -6]);
  const c = new Cursor(hex('3F00E040'));
  assert.deepEqual(decodeTokens(c, 66, 65, false), [...Array(65).keys(), 1]);
  assert.equal(c.pos, 4);
});

test('decodeTokens: нарушения правил отклоняются', () => {
  const bad = (h, count, fresh, axis, rule) => {
    assert.throws(() => decodeTokens(new Cursor(hex(h)), count, fresh, axis), new RegExp(rule));
  };
  bad('D0D1D5', 3, 0, false, 'lead byte is undefined');
  bad('0040', 2, 1, false, 'back-reference distance');
  bad('80', 1, 0, false, 'repeat has no previous value');
  bad('01', 1, 2, false, 'token passes the count');
  bad('00', 1, 2, false, 'tokens do not introduce exactly the fresh values');
  bad('00F1', 2, 1, true, 'lead byte is undefined');
  bad('0081', 2, 1, false, 'token passes the count');
  bad('00E000', 2, 1, false, 'back-reference distance');
});

test('decodePacked: MSB-first упаковка любой ширины', () => {
  const words = (arr) => {
    const b = new Uint8Array(arr.length * 4);
    const dv = new DataView(b.buffer);
    arr.forEach((w, i) => dv.setUint32(i * 4, w, true));
    return b;
  };
  const run = (arr, count, width, expected) => {
    const c = new Cursor(words(arr));
    assert.deepEqual(decodePacked(c, count, width), expected);
    assert.equal(c.pos, arr.length * 4);
  };
  run([0x6D800000], 3, 3, [3, 3, 3]);
  run([0x49E649E6, 0x49E60000], 3, 16, [18918, 18918, 18918]);
  run([0x7FFF0000, 0], 3, 16, [32767, 0, 0]);
  run([0x80010000, 0], 3, 16, [32769, 0, 0]);
  run([0x7F810000], 3, 8, [127, 129, 0]);
  run([0x80000000], 3, 8, [128, 0, 0]);
  run([0xfffffffe, 0xaaaaaaa8, 0xc0000000], 3, 31, [0x7fffffff, 0x2aaaaaaa, 0x18000000]);
  assert.throws(() => decodePacked(new Cursor(words([0x6D800001])), 3, 3), /unused packed bit/);
});

test('decodePaletteEntry: знаковые B-битные компоненты, нормализация, ноль', () => {
  near(decodePaletteEntry(18918, 18918, 18918, 16), [0.57735, 0.57735, 0.57735]);
  near(decodePaletteEntry(32767, 0, 0, 16), [1, 0, 0]);
  near(decodePaletteEntry(32769, 0, 0, 16), [-1, 0, 0]);
  near(decodePaletteEntry(0, 0, 0, 16), [0, 0, 0]);
  near(decodePaletteEntry(127, 129, 0, 8), [0.707107, -0.707107, 0], 1e-6);
  near(decodePaletteEntry(128, 0, 0, 8), [-1, 0, 0]);
});

const D1 = hex('FFFFFFFF020000001D00000063616368655C4C634F704E77644C6F676963616C4869657261726368790000000100000000100000000000002C0100000000000000000000000000001300000063616368655C4C634F704775696453746F72650001000000000000002C1100000000000078000000000000000000000000000000');
const H1 = hex('0100000000000000640000000200000065000000350000000100000041000000660000003400000001000000410000000B0000004C635465737447726F7570000000000000000000010000006700000028000000FFFFFFFF0000000000000200000000000000F03F00000000000000400000000000000840020000006800000016000000020000004C3100006900000034000000020000004C310000FFFFFFFF0000000000000000000000006A00000016000000020000004C320000010000006900000000000000000000000100000001000000670000006B00000035000000010000004200000001000000660000000000000000000000000000000100000001000000650000000100000000000000');
const F1 = hex('02000000640000000D00000000000000000000000000F03F02000000040000000000000002000000650000000F000000000000000000244000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000F03F66000000370000000100000067000000360000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000680000005D0000000000000000000000000000000000803F0000803F0000000000000000000000000000E03F000000000000E03F0000000000000000000000000700000001000000690000000D00000000000000000000000000F03F020000000400000000000000070000006A00000010000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000F03F000000000000F0BF01000000660000000100000068000000');

test('parseDbCacheDirectory: записи D1 с именами, флагами и смещениями', () => {
  const dir = parseDbCacheDirectory(D1);
  assert.equal(dir.entries.length, 2);
  assert.ok(dir.entries[0].name.endsWith('LcOpNwdLogicalHierarchy'));
  assert.ok(dir.entries[1].name.endsWith('LcOpGuidStore'));
  assert.equal(dir.entries[0].flags, 1);
  assert.equal(dir.entries[0].offset, 0x1000);
  assert.equal(dir.entries[0].length, 0x12c);
  assert.equal(dir.entries[1].offset, 0x112c);
  assert.equal(dir.entries[1].length, 0x78);
  assert.equal(parseDbCacheDirectory(new Uint8Array(4)), null);
});

test('readGuidStore и guidToIfcGlobalId: Windows-layout GUID → 22 символа IFC', () => {
  const guidBytes = new Uint8Array(16);
  const dv = new DataView(guidBytes.buffer);
  dv.setUint32(0, 0x11111111, true);
  dv.setUint16(4, 0x2222, true);
  dv.setUint16(6, 0x3333, true);
  guidBytes.set([0x44, 0x44, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55], 8);
  const store = new Uint8Array(8 + 16);
  const sdv = new DataView(store.buffer);
  sdv.setInt32(0, 1, true);
  sdv.setInt32(4, 1, true);
  store.set(guidBytes, 8);
  const guids = readGuidStore(store);
  assert.equal(guids.length, 1);
  const ifc = guidToIfcGlobalId(guids[0]);
  assert.equal(ifc.length, 22);
  assert.ok(/^[0-3][0-9A-Za-z_$]{21}$/.test(ifc));
  assert.equal(guidToIfcGlobalId(guids[0]), ifc);
});

test('readHierarchy H1: разворот DAG в preorder с повторным обходом поддерева', () => {
  const nodes = readHierarchy(H1, { rootName: 'Model' });
  assert.deepEqual(nodes.map((n) => n.name), ['Model', 'A', 'L1', 'L2', 'B', 'A', 'L1', 'L2']);
  assert.deepEqual(nodes.map((n) => n.tag), [0, 53, 22, 22, 53, 53, 22, 22]);
  assert.deepEqual(nodes.map((n) => n.class), ['Model', 'LcTestGroup', '', '', 'LcTestGroup', 'LcTestGroup', '', '']);
  assert.equal(nodes[0].children.length, 2);
  assert.equal(nodes[5].parent, nodes[4]);
  assert.notEqual(nodes[1], nodes[5]);
});

test('компактный индекс хранит только прямых детей между соседними ветвями', async () => {
  const { readHierarchyCompact } = await import('../core/nwd/nwd-session.mjs');
  const { occ } = readHierarchyCompact(H1, []);
  const childIds = (id) => Array.from(occ.children?.subarray(occ.childStart[id], occ.childStart[id + 1]) ?? []);
  assert.deepEqual(childIds(0), [1, 4]);
  assert.deepEqual(childIds(1), [2, 3]);
  assert.deepEqual(childIds(4), [5]);
  assert.deepEqual(childIds(5), [6, 7]);
});

test('readFragments F1: позы, масштаб -1, общие ссылки на геометрию', () => {
  const frags = readFragments(F1);
  assert.equal(frags.length, 2);
  assert.equal(frags[0].seq, 2);
  assert.equal(frags[0].record, 1);
  assert.equal(frags[0].primitiveCount, 2);
  near(frags[0].translation, [10, 0, 0]);
  assert.equal(frags[0].scale, 1);
  assert.equal(frags[1].seq, 7);
  assert.equal(frags[1].record, 1);
  near(frags[1].translation, [0, 0, 0]);
  assert.equal(frags[1].scale, -1);
  near(frags[0].bounds.min, [0, 0, 0]);
  near(frags[0].bounds.max, [1, 1, 0]);
});

test('parseNwdToModelData: native NWC (футы Revit) → P3DM с правильной позой и GUID', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const bytes = await readFile(fileURLToPath(new URL('./fixtures/native-sample.nwc', import.meta.url)));
  const model = parseNwdToModelData(bytes, { coordinateToOrigin: false });
  assert.equal(model.elements.length, 1);
  assert.equal(model.extraMeta[model.elements[0][0]].name, 'V-101');
  assert.equal(model.elements[0][0], '0H4H4H8Y8pCqH4LLLLLLLL');
  assert.equal(model.stats.triangles, 12);
  assert.equal(model.parts.length, 1);
  const m = model.parts[0].matrix;
  // Поза — чистый перенос (10, 20, 0) м → Y-up (10, 0, -20); линейная часть 0.3048 (футы → метры).
  near([...m.slice(0, 3)], [0.3048, 0, 0], 1e-6);
  near([...m.slice(12, 15)], [10, 0, -20], 1e-4);
  const g = model.geometries[model.parts[0].gIdx];
  const v0 = [g.verts[0], g.verts[1], g.verts[2]];
  const world = [
    m[0] * v0[0] + m[4] * v0[1] + m[8] * v0[2] + m[12],
    m[1] * v0[0] + m[5] * v0[1] + m[9] * v0[2] + m[13],
    m[2] * v0[0] + m[6] * v0[1] + m[10] * v0[2] + m[14]
  ];
  near(world, [9, -1, -19], 1e-4);
});

// Минимальная иерархия с партицией класса 32 и одним светом с активом (класс 185).
// extraDouble=false — вариант AVEVA lcldrvm из реального plant.nwd (без завершающего
// double у последнего света); true — вариант, который читает NwcIO.
function buildPartitionHierarchy(extraDouble, light = 27, version = 448, legacyRoot = false, nested = false) {
  const parts = [];
  let pos = 0;
  const push = (b) => { parts.push(b); pos += b.length; };
  const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v, 0); push(b); };
  const str = (s) => {
    if (s === null) { i32(-1); return; }
    const b = Buffer.from(s, 'utf8');
    i32(b.length);
    push(b);
    const pad = (4 - (b.length % 4)) % 4;
    if (pad) push(Buffer.alloc(pad));
  };
  const f64 = (v) => {
    if (pos % 8 === 4) i32(0);
    const b = Buffer.alloc(8);
    b.writeDoubleLE(v, 0);
    push(b);
  };
  if (!legacyRoot) i32(0); // optional block directory
  i32(100);               // implicit root
  i32(1);                 // top count
  if (nested) {
    i32(101); i32(53); str('Container'); i32(0);
    i32(0); i32(0); i32(0); i32(1);
  }
  i32(nested ? 102 : 101); i32(32);      // partition node
  str('TEST');            // partition internal string
  str('Part');            // name
  i32(nested ? 103 : 102); i32(52);      // username
  str('UI'); str('LcOaPartition');
  i32(0);                 // hidden
  i32(0);                 // x
  i32(0);                 // attribute count
  i32(0);                 // children count
  i32(2);                 // trailer marker
  i32(1);                 // light count
  i32(nested ? 104 : 103); i32(light);
  i32(light === 28 ? 0 : 1);
  i32(nested ? 105 : 104); i32(185);     // asset
  str('{}'); str(null); i32(0);
  for (let i = 0; i < ({27:12,28:17,29:22})[light]; i++) f64(0.5);
  if (extraDouble) f64(0.3);
  for (let i = 0; i < 3; i++) f64(0.3);
  i32(0);
  str('LcNwcLoaderPlugin:lcldrvm');
  i32(version); i32(0); i32(1);
  for (let i = 0; i < 6; i++) f64(1);
  i32(1); str(null); i32(0); str(null);
  for (let i = 0; i < 7; i++) f64(0);
  if (version !== 238) i32(0);
  if (version !== 405 && version !== 238) i32(0);
  i32(1);                 // hierarchy tail
  while (pos % 8 !== 0) push(Buffer.alloc(1));
  return Buffer.concat(parts);
}

test('readHierarchy: трейлер партиции AVEVA — последний свет с активом без завершающего double', () => {
  for (const extraDouble of [false, true]) {
    const nodes = readHierarchy(buildPartitionHierarchy(extraDouble), { rootName: 'Model' });
    assert.equal(nodes.length, 2);
    assert.equal(nodes[1].name, 'Part');
    assert.equal(nodes[1].tag, 32);
  }
});

test('NWD nested partition under a named container without class metadata', () => {
  const nodes = readHierarchy(buildPartitionHierarchy(false, 27, 448, false, true));
  assert.equal(nodes[1].name, 'Container');
  assert.equal(nodes[2].name, 'Part');
});

test('NWD reads partition lights of classes 28 and 29 with embedded assets', () => {
  for (const light of [28,29]) assert.equal(readHierarchy(buildPartitionHierarchy(false, light))[1].name, 'Part');
});

test('NWD v405 has a shorter partition trailer', () => {
  assert.equal(readHierarchy(buildPartitionHierarchy(false, 27, 405))[1].name, 'Part');
});

test('NWD inline tab can omit its category pointer while retaining field names', () => {
  const words = [0,100,1,101,53,-1,102,52,1,84,1,84,0,0,1,
    103,86,-1,0,0,1,1,102,2,64,0,1,0];
  const result = readHierarchy(new Uint8Array(Int32Array.from(words).buffer), {emit: () => {}, captureProperties:true});
  assert.deepEqual(result.inlineTabs[0].properties, [{name:'T', value:64}]);
});

test('NWD keeps the attribute slots after a DWG entity handle and a material reference', () => {
  const words = [1,1,100,1,101,53,-1,102,52,-1,-1,0,0,3,
    103,66,-1,1,102,16777216,123,0,104,97,1,65,0,0,0,0,0,0,0,
    0,0,1];
  const result = readHierarchy(new Uint8Array(Int32Array.from(words).buffer), {emit: () => {}, captureProperties:true});
  assert.equal(result.externalSlots, 1);
  assert.equal(result.inlineTabs[0].properties[0].value, '123');
});

test('NWD plane metadata keeps subsequent property slots and entity handles aligned', () => {
  for (const fields of [[], [1,1,78,8,0,0,0,0,0,0]]) {
    const words = [100,98,-1,0,0,1,1,80,...(fields.length ? fields : [0]),
      101,66,-1,102,52,1,72,1,72,0];
    if (words.length % 2) words.push(0);
    words.push(5557,0);
    const tabs = readNwdPropertyChunk(new Uint8Array(Int32Array.from(words).buffer), 2, [1]);
    assert.equal(tabs.get(1).properties[0].value,'5557');
  }
});

test('estimateNwdComplexity: дешёвая оценка по директории и TOC без полного разбора', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const bytes = await readFile(fileURLToPath(new URL('./fixtures/native-sample.nwc', import.meta.url)));
  const est = estimateNwdComplexity(bytes);
  assert.ok(est);
  assert.equal(est.records, 1);
  assert.ok(est.estTriangles >= 1 && est.estTriangles < 1000);
  assert.ok(est.geometryBytes > 0);
});

test('nwdComplexityError: отказ сверхбольшим моделям понятной ошибкой, малые пропускает', () => {
  assert.equal(nwdComplexityError(null), null);
  assert.equal(nwdComplexityError({ estTriangles: 1000, records: 10 }), null);
  const err = nwdComplexityError({ estTriangles: 47000000, records: 1002393 });
  assert.ok(err instanceof Error);
  assert.ok(err.message.includes('слишком крупная'));
  assert.ok(err.message.includes('47'));
  assert.ok(err.message.includes('Разделите модель'));
  assert.ok(nwdComplexityError({ estTriangles: 100, records: NWD_MAX_RECORDS + 1 }));
});

test('readGeometrySegment: TOC, нарезка записей по чанкам, выбор ширины нормалей', () => {
  const rec = R1;
  const chunkData = rec;
  const toc = new Uint8Array(16);
  const tdv = new DataView(toc.buffer);
  tdv.setInt32(0, 1, true);
  tdv.setInt32(4, 1, true);
  tdv.setInt32(8, deflateSync(chunkData).length, true);
  tdv.setInt32(12, rec.length, true);
  const records = readGeometrySegment([{ data: chunkData, compressedLength: deflateSync(chunkData).length }], toc);
  assert.equal(records.length, 1);
  assert.deepEqual([...records[0].indices], [0, 1, 2, 2, 1, 3]);
});
test('NWD accepts an empty legacy GUID table only when both words are zero', () => {
  assert.deepEqual(readGuidStore(new Uint8Array(8)), []);
  assert.throws(() => readGuidStore(new Uint8Array(24)));
  assert.throws(() => readGuidStore(hex('0000000001000000')));
});

test('NWD appearance 0x71 accepts a set flag before a geometry pointer', () => {
  const words = [0x71,100,54,0,1,101,93];
  const reader = new LcObjectReader(new Uint8Array(Int32Array.from(words).buffer), 'test');
  assert.equal(readNwdAppearance(reader, () => 123), 123);
  assert.ok(reader.nextIsPointer(93));
});

test('NWD legacy material assets consume nested schema pointers, leaving node data intact', () => {
  const words = [0,100,1,101,53,-1,102,52,-1,-1,0,0,1,103,200,-1,0,0,
    104,182,-1,-1,1, 2,0,1,65,1,1,0,1,
    105,183,-1,-1,-1,0, 0,0,0,0, 0,0,0, -1,-1,-1,
    1,106,22,1,66,1,102,0,0,0,1];
  if (words.length % 2) words.push(0);
  const nodes = readHierarchy(new Uint8Array(Int32Array.from(words).buffer));
  assert.equal(nodes[2].name, 'B');
});

test('NWD reads named DWG transforms and subsequent child nodes without losing alignment', () => {
  for (const [cls, count] of [[39,12],[40,3],[41,7]]) {
    const words = [0,100,1,101,53,-1,102,52,-1,-1,0,0,1,103,cls,-1,104,52,1,84,1,84,131072];
    if (words.length % 2) words.push(0);
    words.push(...Array(count*2).fill(0));
    if (cls === 39) words.push(0);
    words.push(1,105,22,1,65,1,102,0,0,0,1);
    if (words.length % 2) words.push(0);
    const nodes = readHierarchy(new Uint8Array(Int32Array.from(words).buffer));
    assert.equal(nodes[2].name, 'A');
  }
});

test('NWD older hierarchy may start with the implicit root or omit both trailer flags', () => {
  assert.equal(readHierarchy(buildPartitionHierarchy(false, 27, 430, true))[1].name, 'Part');
  assert.equal(readHierarchy(buildPartitionHierarchy(false, 27, 238))[1].name, 'Part');
});

test('NWD points and label anchors retain their positions without inventing faces', () => {
  const points = buildNwdRenderGeometry({isPoints:true, vertices:[[2,3,4],[5,6,7]], indices:[]});
  assert.equal(points.mode, 'points');
  assert.deepEqual([...points.inds], [0,1]);
  const label = buildNwdRenderGeometry({isText:true, bounds:{min:[1,2,3],max:[3,4,5]}});
  assert.equal(label.mode, 'text');
  assert.deepEqual([...label.verts.slice(0,3)], [2,4,-3]);
  assert.equal(label.triangles, 0);
});

test('NWD ReCap voxel references stay separate from drawable surfaces', () => {
  const data = Buffer.alloc(104);
  const words = new Int32Array(data.buffer);
  words.set([100,181,6]);
  data.write('lcldrc',12);
  words[5]=3;
  data.write('VXL',24);
  words[7]=5;
  data.write('a.rcs',32);
  words[10]=1;
  words[17]=3;
  words[25]=4;
  const info = parseGeometryRecord(data,16,{summary:true});
  assert.equal(info.rcs,true);
  assert.equal(info.triangles,0);
  assert.throws(()=>parseGeometryRecord(data.subarray(0,75),16));
});

test('NWD constant UV palette is allowed with zero encoded bits', () => {
  const words = [...new Int32Array(R1.buffer,R1.byteOffset,R1.length/4)];
  words.splice(18,2,102,61,-4,0,0,0,0,0,1,0x8200,103);
  if (words.length%2) words.push(0);
  const r = parseGeometryRecord(new Uint8Array(Int32Array.from(words).buffer),16);
  assert.equal(r.indices.length,6);
});

test('NWD external document properties retain text fields', () => {
  const words = [100,92,-1,0,0,352,3,0x314443,-1,-1,-1,0,0,0,0,0,-1,-1,-1,-1];
  const group = readNwdPropertyChunk(new Uint8Array(Int32Array.from(words).buffer),1,[0]).get(0);
  assert.ok(group.properties.some(p=>p.value==='CD1'));
});
