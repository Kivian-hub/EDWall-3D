import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import {
  ModelSource, isModelSource, NwdLimitError, NwdParseBudget,
  inflateZlib, parseNwd, readNwdContainer,
  NWD_DEFAULT_MAX_OUTPUT_BYTES, NWD_DEFAULT_MAX_STREAMS, NWD_DEFAULT_MAX_DECODE_STEPS
} from '../index.mjs';

const fixture = readFileSync(new URL('../../../test/fixtures/native-sample.nwc', import.meta.url));
const headerOnly = new TextEncoder().encode('#LcUStream-V1.1 binary double release C lichunk-008\n');

test('ModelSource reloads its sliding window and preserves random access', () => {
  const bytes = Uint8Array.from({ length: 1024 }, (_, i) => (i * 37 + 11) & 0xff);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const reads = [];
  const source = new ModelSource(bytes.length, (offset, length) => {
    reads.push([offset, length]);
    return bytes.subarray(offset, offset + length);
  }, 64);
  assert.equal(source.length, 1024);
  assert.equal(source.byteLength, 1024);
  assert.equal(source.windowSize, 64);
  assert.equal(source.window(0, 4), 0);
  for (const offset of [0, 4, 60, 64, 127, 128, 500, 900, 1020]) {
    assert.equal(source.getUint32(offset), view.getUint32(offset, false), 'uint32 @' + offset);
  }
  for (const offset of [0, 63, 64, 511, 1020]) {
    assert.equal(source.getFloat32(offset), view.getFloat32(offset, false), 'float32 @' + offset);
  }
  assert.equal(source.at(1023), bytes[1023]);
  assert.equal(source.at(1024), undefined);
  assert.deepEqual(source.subarray(1000, 1024), bytes.subarray(1000, 1024));
  assert.equal(source.subarray(1000, 5000).length, 24);
  assert.throws(() => source.window(-1, 1), /outside the model file/);
  assert.throws(() => source.window(1023, 2), RangeError);
  assert.equal(source.getUint32(0), view.getUint32(0, false));
  assert.ok(reads.length > 3, 'the window must be reloaded more than once');
  for (const [offset, length] of reads) assert.ok(length <= 64 && offset + length <= bytes.length);
});

test('ModelSource reports incomplete reads instead of returning stale data', () => {
  const short = new ModelSource(100, () => new Uint8Array(4), 16);
  assert.throws(() => short.window(0, 4), /could not be read completely/);
  assert.equal(isModelSource(short), true);
  assert.equal(isModelSource({}), false);
});

test('parseNwd accepts a ModelSource whose window is much smaller than the file', () => {
  let reads = 0;
  const source = new ModelSource(fixture.length, (offset, length) => {
    reads++;
    return fixture.subarray(offset, offset + length);
  }, 128);
  const windowed = parseNwd(source);
  const direct = parseNwd(fixture);
  assert.deepEqual(windowed.stats, direct.stats);
  assert.deepEqual(windowed.elements, direct.elements);
  assert.deepEqual(windowed.geometries[0].verts, direct.geometries[0].verts);
  assert.deepEqual(windowed.parts[0].matrix, direct.parts[0].matrix);
  assert.ok(reads > 4, 'a 128-byte window must refresh several times for the fixture');
});

test('empty, malformed and truncated headers fail instead of returning an empty model', () => {
  assert.throws(() => parseNwd(new Uint8Array(0)), /LcUStream container header not found/);
  assert.throws(() => parseNwd(new TextEncoder().encode('not a Navisworks model')), /LcUStream container header not found/);
  assert.throws(() => readNwdContainer(new TextEncoder().encode('#LcUStream-V1.1 binary double release C lichunk-008')),
    /LcUStream container header not found/);
  assert.throws(() => parseNwd(headerOnly), /does not contain a model/i);
  assert.throws(() => parseNwd(fixture.subarray(0, Math.floor(fixture.length / 2))), /DbCache/);
  const badMagic = Uint8Array.from(fixture);
  badMagic[0] = 0x58;
  assert.throws(() => parseNwd(badMagic), /DbCache/);
  const corrupt = Uint8Array.from(fixture);
  const middle = Math.floor(corrupt.length / 2);
  for (let i = middle; i < middle + 32; i++) corrupt[i] ^= 0xff;
  assert.throws(() => parseNwd(corrupt), /stream|zlib|DbCache|inflate/i);
  assert.equal(parseNwd(fixture).stats.triangles, 12, 'the parser stays usable after rejected input');
});

test('parse budgets raise NwdLimitError and stop decompression before unbounded allocation', () => {
  assert.equal(NWD_DEFAULT_MAX_OUTPUT_BYTES, 512 * 1024 * 1024);
  assert.equal(NWD_DEFAULT_MAX_STREAMS, 10000);
  assert.equal(NWD_DEFAULT_MAX_DECODE_STEPS, 200000000);
  const zeros = deflateSync(Buffer.alloc(4 * 1024 * 1024));
  const isOutputLimit = (error) => error instanceof NwdLimitError && error instanceof RangeError &&
    error.code === 'NWD_LIMIT_EXCEEDED' && error.limitName === 'maxOutputBytes' && error.actual > error.limit;
  assert.throws(() => inflateZlib(zeros, 0, { maxOutputBytes: 256 * 1024 }), isOutputLimit);
  assert.throws(() => parseNwd(fixture, { maxStreams: 1 }),
    (error) => error instanceof NwdLimitError && error.limitName === 'maxStreams');
  assert.throws(() => parseNwd(fixture, { maxDecodeSteps: 10 }),
    (error) => error instanceof NwdLimitError && error.limitName === 'maxDecodeSteps');
  const budget = new NwdParseBudget({ maxOutputBytes: 512 });
  assert.throws(() => parseNwd(fixture, { budget }),
    (error) => error instanceof NwdLimitError && error.limitName === 'maxOutputBytes');
  assert.ok(budget.outputBytes <= 512);
  assert.equal(parseNwd(fixture).stats.triangles, 12);
});
