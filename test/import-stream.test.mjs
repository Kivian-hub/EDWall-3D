import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ModelSource} from '@tectum-3d/nwd-parser';
import {openNwdSession} from '../core/nwd/nwd-session.mjs';
import {parseAtt} from '@tectum-3d/rvm-parser';
import {blobWriter, p3dmWriter} from '../core/ifc/p3dm-writer.mjs';
import {decodeMeshStream, decodeP3DM, pullNwdGeometry} from '../src/mesh-loader.js';
import {contentSha256} from '../src/nwd-content-hash.js';

function source(bytes, limit) {
  return new ModelSource(bytes.length, (offset, size) => {
    assert.ok(size <= limit);
    return bytes.slice(offset, offset+size);
  }, limit);
}

test('a ranged NWD session can abandon a batch and reopen the original branch', () => {
  const data = readFileSync(new URL('./fixtures/native-sample.nwc',import.meta.url));
  const session = openNwdSession(source(data, 127));
  const ids = session.subtreeElements(0,Infinity);
  const partial = session.streamLoad(ids);
  assert.ok(!partial.records.next().done);
  partial.records.return();
  assert.equal(session.loadedTriangles,0);
  const full = session.load(ids);
  assert.equal(session.loadedTriangles,full.totalTriangles);
  assert.ok(full.totalTriangles > 0);
  assert.deepEqual(full,openNwdSession(data).load(ids));
});

test('ranged ATT reads preserve CRLF, UTF-8 boundaries and indentation', () => {
  const data = Buffer.from('NEW SITE /Цех\r\n  NEW EQUI /Насос\r\n    TAG = 0007\r\n');
  assert.deepEqual(parseAtt(source(data, 5)),parseAtt(data));
});

test('incremental SHA-256 includes the last partial word and every complete block', async () => {
  for (const n of [0,1,3,4,55,56,63,64,65,1048576,1048643]) {
    const bytes = randomBytes(n);
    assert.equal(await contentSha256(new Blob([bytes])),createHash('sha256').update(bytes).digest('hex'));
  }
});

function build() {
  const writer = blobWriter();
  const verts = new Float32Array(6*50000);
  verts.set([0.5,1,-3,-1,0,1]);
  const geometry = writer.emitGeometry({verts,inds:new Uint16Array([0,1,2]),indexBytes:2,triangles:1});
  const parts = [{elemIdx:0,gIdx:0,matrix:new Float32Array(16),rgba:0xff001100}];
  const extraMeta = { '001':{psets:{name:'Труба'.repeat(28000)}}, '002':{tag:'002'} };
  return writer.finish({geometries:[geometry],parts,elements:[['001','Item'],['002','Other']],extraMeta,totalTriangles:1}).p3dm;
}

test('P3DM v1 spans odd chunks, metadata groups and multi-page geometry', async () => {
  const blob = build();
  const raw = await blob.arrayBuffer();
  const legacy = JSON.parse(new TextDecoder().decode(new Uint8Array(raw,raw.byteLength-new DataView(raw).getUint32(20,true))));
  const expected = decodeP3DM(raw);
  assert.deepEqual({...expected.meta},legacy.meta);
  let pos = 0;
  const result = await decodeMeshStream(new ReadableStream({
    pull(controller) {
      if (pos >= raw.byteLength) return controller.close();
      const n = Math.min(1003,raw.byteLength-pos);
      controller.enqueue(new Uint8Array(raw,pos,n));
      pos += n;
    }
  }));
  assert.deepEqual(result.parts,expected.parts);
  assert.equal(result.parts[0].rgba,0xff001100);
  assert.deepEqual(result.meta,expected.meta);
  assert.deepEqual(result.geometries[0].index.array,new Uint16Array([0,1,2]));
  assert.deepEqual([...result.geometries[0].attributes.normal.array.slice(0,3)],[-127,0,127]);
  assert.deepEqual([...result.geometries[0].attributes.position.array.slice(0,3)],[0.5,1,-3]);
  const gz = blob.stream().pipeThrough(new CompressionStream('gzip')).pipeThrough(new DecompressionStream('gzip'));
  assert.deepEqual((await decodeMeshStream(gz)).meta,result.meta);
});

test('truncation, stale loads and write errors never yield a partial model', async () => {
  const blob = build();
  for (const n of [20, 1024000, blob.size-1]) await assert.rejects(decodeMeshStream(blob.slice(0,n)));
  let cancelled = false;
  await assert.rejects(decodeMeshStream(new ReadableStream({
    pull(c){c.enqueue(new Uint8Array(64));},cancel(){cancelled=true;}
  }),{assertCurrent(){throw Error('cancelled');}}),/cancelled/);
  assert.ok(cancelled);
  assert.throws(()=>p3dmWriter(()=>{throw Error('quota');}).finish({
    geometries:[],parts:[],elements:[],totalTriangles:0
  }), /quota/);
  let calls = 0;
  await assert.rejects(pullNwdGeometry({call(){calls++;return {batch:[]};}}, {}, () => {throw Error('stale');}),/stale/);
  assert.equal(calls,1);
  assert.equal((await decodeMeshStream(build())).stats.triangles,1);
});
