import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ModelSource, isModelSource, decodeTextAuto, isRvmBytes,
  parseAtt, parseRvm, parseRvmToModelData
} from '../index.mjs';

const encoder = new TextEncoder();

const rvmText = [
  'HEAD', '     1     2', 'EDWall-3D RVM test', 'Streaming sample', '16 Dec 2026', 'Tester',
  'MODL', '     1     1', 'PROJECT', 'MODEL',
  'CNTB', '     1     2', '/SITE-1', '         0.0         0.0         0.0', '     1',
  'CNTB', '     1     2', '/PUMP-101', '         0.0         0.0         0.0', '     1',
  'PRIM', '     1     1', '     2',
  '  1.0  0.0  0.0  0.0', '  0.0  1.0  0.0  0.0', '  0.0  0.0  1.0  0.0', '  0.0  0.0  0.0  1.0',
  '     0.0     0.0     0.0     1.0     1.0     1.0', '     2.0     1.0     1.0',
  'CNTE', '     1     2', 'CNTE', '     1     2', 'END:', '     1     2'
].join('\n');
const rvmBytes = encoder.encode(rvmText);
const attText = 'NEW /SITE-1\n  TYPE := SITE\n  REGION := NORTH\nNEW PUMP-101\n  TYPE := PUMP\n  DESCR := Feed water\nEND\nEND\n';
const attBytes = encoder.encode(attText);

function cp1251(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) out[i] = code;
    else if (code >= 0x410 && code <= 0x44f) out[i] = code - 0x410 + 0xc0;
    else if (code === 0x401) out[i] = 0xa8;
    else if (code === 0x451) out[i] = 0xb8;
    else throw new Error('character is not mapped by the test encoder');
  }
  return out;
}

test('ModelSource sliding window works with the RVM ModelSource copy', () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => (i * 29 + 7) & 0xff);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let reads = 0;
  const source = new ModelSource(bytes.length, (offset, length) => {
    reads++;
    return bytes.subarray(offset, offset + length);
  }, 32);
  for (const offset of [0, 31, 32, 63, 128, 252]) {
    assert.equal(source.getUint32(offset), view.getUint32(offset, false), 'uint32 @' + offset);
  }
  assert.deepEqual(source.subarray(240, 256), bytes.subarray(240, 256));
  assert.equal(source.at(255), bytes[255]);
  assert.equal(source.at(256), undefined);
  assert.throws(() => source.window(255, 2), RangeError);
  assert.ok(reads > 1);
  assert.equal(isModelSource(source), true);
});

test('parseRvmToModelData reads through a ModelSource sliding window', () => {
  let reads = 0;
  const source = new ModelSource(rvmBytes.length, (offset, length) => {
    reads++;
    return rvmBytes.subarray(offset, offset + length);
  }, 64);
  const windowed = parseRvmToModelData(source, { attInput: attBytes });
  const direct = parseRvmToModelData(rvmBytes, { attInput: attBytes });
  assert.deepEqual(windowed.stats, direct.stats);
  assert.deepEqual(windowed.elements, direct.elements);
  assert.deepEqual(windowed.geometries[0].verts, direct.geometries[0].verts);
  assert.deepEqual(windowed.extraMeta, direct.extraMeta);
  assert.equal(windowed.stats.triangles, 12);
});

test('ATT is decoded as UTF-8, UTF-16LE and Windows-1251', () => {
  const base = 'NEW /PUMP-101\n  DESCR := ';
  const word = '\u041d\u0430\u0441\u043e\u0441';
  const tail = '\nEND\n';
  const text = base + word + tail;
  const utf8 = encoder.encode(text);
  assert.equal(parseAtt(utf8).nodes[0].attrs.DESCR, word);
  const utf8Bom = new Uint8Array(3 + utf8.length);
  utf8Bom.set([0xef, 0xbb, 0xbf]);
  utf8Bom.set(utf8, 3);
  assert.equal(parseAtt(utf8Bom).nodes[0].attrs.DESCR, word);
  const utf16le = new Uint8Array(2 + text.length * 2);
  utf16le[0] = 0xff; utf16le[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    utf16le[2 + i * 2] = code & 0xff;
    utf16le[3 + i * 2] = code >> 8;
  }
  assert.equal(parseAtt(utf16le).nodes[0].attrs.DESCR, word);
  assert.equal(decodeTextAuto(utf16le).includes(word), true);
  const cpBytes = cp1251(text);
  assert.equal(parseAtt(cpBytes).nodes[0].attrs.DESCR, word);
  assert.equal(decodeTextAuto(cpBytes).includes(word), true);
});

test('ATT pairing produces English Parent.* metadata keys and counts attNodes', () => {
  const parsed = parseRvm(rvmBytes);
  assert.equal(parsed.model.project, 'PROJECT');
  assert.equal(parsed.rootGroups.length, 1);
  assert.equal(parsed.rootGroups[0].children[0].primitives[0].kind, 2);
  const model = parseRvmToModelData(rvmBytes, { attInput: attBytes, coordinateToOrigin: false });
  assert.equal(model.stats.attNodes, 2);
  const psets = model.extraMeta[model.elements[0][0]].psets;
  assert.equal(psets['RVM.Path'], '/SITE-1/PUMP-101');
  assert.equal(psets['ATT.TYPE'], 'PUMP');
  assert.equal(psets['ATT.DESCR'], 'Feed water');
  assert.equal(psets['Parent.Name'], 'SITE-1');
  assert.equal(psets['Parent.TYPE'], 'SITE');
  assert.equal(psets['Parent.REGION'], 'NORTH');
  assert.ok(!Object.keys(psets).some((key) => /\u0420\u043e\u0434\u0438\u0442\u0435\u043b/.test(key)));
});

test('truncated and malformed RVM input is rejected instead of yielding an empty model', () => {
  assert.equal(isRvmBytes(new Uint8Array(0)), false);
  assert.throws(() => parseRvm(new Uint8Array(0)), /Expected a valid AVEVA RVM file/);
  assert.throws(() => parseRvm(encoder.encode('NOPE')), /Expected a valid AVEVA RVM file/);
  assert.throws(() => parseRvmToModelData(rvmBytes.subarray(0, 10)), /Expected a valid AVEVA RVM file/);
  const headerOnly = encoder.encode('HEAD\n     1     2\n');
  assert.equal(parseRvm(headerOnly).rootGroups.length, 0);
  assert.throws(() => parseRvmToModelData(headerOnly), /No displayable geometry found/);
  const partial = encoder.encode('HEAD\n     1     2\nT\nN\nD\nU\nMODL\n     1     1\nP\nM\nCNTB\n     1     2\n/G\n 0 0 0\n 1\nPRIM\n     1     1\n     2\n');
  assert.equal(parseRvm(partial).rootGroups[0].primitives.length, 1);
  assert.throws(() => parseRvmToModelData(partial), /No displayable geometry found/);
  assert.equal(parseRvmToModelData(rvmBytes).stats.triangles, 12);
});
