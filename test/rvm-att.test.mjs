import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import {
  extractRvmRevisionElements,
  isAttBytes,
  isBinaryRvm,
  isRvmBytes,
  isTextRvm,
  parseAtt,
  parseRvm,
  parseRvmToModelData,
  stableRvmGuid
} from '@tectum-3d/rvm-parser';
import { autoLinkTagsToElements, computeTagLinks, scanIfcCandidateKeys } from '../core/catalog/tag-linker.mjs';
import { compareRevisionLinks } from '../src/ifc-revision-links.js';
import { startPortal } from '../server/server.mjs';

// ============================================================================
// Helper: Build valid big-endian binary AVEVA RVM buffers for testing
// ============================================================================

function encodeRvmString(str) {
  const utf8 = Buffer.from(str, 'utf8');
  const wordCount = Math.ceil(utf8.length / 4);
  const out = Buffer.alloc(4 + wordCount * 4);
  out.writeUInt32BE(wordCount, 0);
  utf8.copy(out, 4);
  return out;
}

function makeChunk(id, version, payloadBufs) {
  const payload = Buffer.concat(payloadBufs);
  const header = Buffer.alloc(24);
  for (let i = 0; i < 4; i++) {
    header.writeUInt32BE(id.charCodeAt(i), i * 4);
  }
  // nextOffset patched when assembling full buffer
  header.writeUInt32BE(0, 16);
  header.writeUInt32BE(version, 20);
  return Buffer.concat([header, payload]);
}

function assembleRvm(chunks) {
  const buffers = [];
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    const ch = Buffer.from(chunks[i]);
    const nextOffset = i < chunks.length - 1 ? offset + ch.length : 0;
    ch.writeUInt32BE(nextOffset, 16);
    buffers.push(ch);
    offset += ch.length;
  }
  return Buffer.concat(buffers);
}

function f32Buf(arr) {
  const b = Buffer.alloc(arr.length * 4);
  for (let i = 0; i < arr.length; i++) b.writeFloatBE(arr[i], i * 4);
  return b;
}

function u32Buf(arr) {
  const b = Buffer.alloc(arr.length * 4);
  for (let i = 0; i < arr.length; i++) b.writeUInt32BE(arr[i], i * 4);
  return b;
}

function primChunk(kind, matrix12, bbox6, paramBuf) {
  return makeChunk('PRIM', 1, [
    u32Buf([kind]),
    f32Buf(matrix12),
    f32Buf(bbox6),
    paramBuf
  ]);
}

function cntbChunk(name, translation = [0, 0, 0], materialId = 1) {
  return makeChunk('CNTB', 1, [
    encodeRvmString(name),
    f32Buf(translation),
    u32Buf([materialId])
  ]);
}

function cnteChunk() {
  return makeChunk('CNTE', 1, []);
}

function identityAt(tx, ty, tz) {
  return [
    1, 0, 0, tx,
    0, 1, 0, ty,
    0, 0, 1, tz
  ];
}

test('AVEVA PDMS/E3D: outer record marker, payload version and column-major transform', () => {
  for (const version of [1, 2]) {
    const chunks = [
      makeChunk('HEAD', version, ['AVEVA', 'Test', 'Date', 'User', ...(version === 2 ? ['UTF-8'] : [])].map(encodeRvmString)),
      makeChunk('MODL', 1, ['HDA', '/Test'].map(encodeRvmString)),
      cntbChunk('/P-001'),
      primChunk(2, [0,1,0, -1,0,0, 0,0,1, 10,20,30], [-1,-1,-1,1,1,1], f32Buf([2,2,2])),
      cnteChunk()
    ].map(ch => Buffer.concat([ch.subarray(0,20), u32Buf([1]), ch.subarray(20)]));
    const bytes = assembleRvm([...chunks, makeChunk('END:', 1, [])]);
    assert.equal(parseRvm(bytes).model.name, '/Test');
    const model = parseRvmToModelData(bytes, { coordinateToOrigin: false });
    assert.equal(model.stats.elements, 1);
    assert.deepEqual([...model.parts[0].matrix].map(x => x || 0), [0,0,-1,0, -1,0,0,0, 0,1,0,0, 10,30,-20,1]);
  }
});

function buildSampleBinaryRvm({ offsetX = 100, offsetY = 200, offsetZ = 10 } = {}) {
  // FacetGroup: square 2x2 outer contour with a 0.5x0.5 square hole
  const outer = [
    -1, -1, 0, 0, 0, 1,
    1, -1, 0, 0, 0, 1,
    1, 1, 0, 0, 0, 1,
    -1, 1, 0, 0, 0, 1
  ];
  const hole = [
    -0.25, -0.25, 0, 0, 0, 1,
    -0.25, 0.25, 0, 0, 0, 1,
    0.25, 0.25, 0, 0, 0, 1,
    0.25, -0.25, 0, 0, 0, 1
  ];
  const facetBuf = Buffer.concat([
    u32Buf([1, 2, 4]),
    f32Buf(outer),
    u32Buf([4]),
    f32Buf(hole)
  ]);

  const chunks = [
    makeChunk('HEAD', 2, [
      encodeRvmString('AVEVA PDMS 12.1'),
      encodeRvmString('Test plant export'),
      encodeRvmString('2026-12-08'),
      encodeRvmString('engineer'),
      encodeRvmString('UTF-8')
    ]),
    makeChunk('MODL', 1, [
      encodeRvmString('EPC-PROJ'),
      encodeRvmString('UNIT-01')
    ]),
    makeChunk('COLR', 1, [u32Buf([5]), Buffer.from([92, 184, 116, 0])]),
    cntbChunk('/SITE-01'),
    cntbChunk('/ZONE-PIPING'),
    cntbChunk('/PIPE-100-A', [0, 0, 0], 5),
    cntbChunk('/V-101', [0, 0, 0], 3),
    // Cylinder (kind 8) + Sphere (kind 9)
    primChunk(8, identityAt(offsetX, offsetY, offsetZ), [-0.2, -0.2, -0.5, 0.2, 0.2, 0.5], f32Buf([0.2, 1.0])),
    primChunk(9, identityAt(offsetX, offsetY, offsetZ + 0.6), [-0.25, -0.25, -0.25, 0.25, 0.25, 0.25], f32Buf([0.25])),
    cnteChunk(),
    cntbChunk('/ELBOW-101', [0, 0, 0], 6),
    // Circular Torus (kind 4) + Snout (kind 7)
    primChunk(4, identityAt(offsetX + 1, offsetY, offsetZ), [-0.5, -0.5, -0.2, 0.5, 0.5, 0.2], f32Buf([0.4, 0.15, Math.PI / 2])),
    primChunk(7, identityAt(offsetX + 2, offsetY, offsetZ), [-0.2, -0.2, -0.3, 0.2, 0.2, 0.3], f32Buf([0.2, 0.12, 0.6, 0.03, 0, 0.05, 0, -0.05, 0])),
    cnteChunk(),
    cnteChunk(), // /PIPE-100-A
    cntbChunk('/EQUI-P-201', [0, 0, 0], 7),
    // Box (kind 2) + Pyramid (kind 1) + EllipticalDish (kind 5) + SphericalDish (kind 6) + RectTorus (kind 3) + Line (kind 10) + FacetGroup (kind 11)
    primChunk(2, identityAt(offsetX + 4, offsetY, offsetZ), [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5], f32Buf([1.0, 0.8, 0.6])),
    primChunk(1, identityAt(offsetX + 5, offsetY, offsetZ), [-0.5, -0.5, -0.4, 0.5, 0.5, 0.4], f32Buf([1.0, 1.0, 0.4, 0.4, 0.1, 0, 0.8])),
    primChunk(5, identityAt(offsetX + 6, offsetY, offsetZ), [-0.4, -0.4, 0, 0.4, 0.4, 0.25], f32Buf([0.4, 0.25])),
    primChunk(6, identityAt(offsetX + 7, offsetY, offsetZ), [-0.4, -0.4, 0, 0.4, 0.4, 0.2], f32Buf([0.4, 0.2])),
    primChunk(3, identityAt(offsetX + 8, offsetY, offsetZ), [-0.6, -0.6, -0.2, 0.6, 0.6, 0.2], f32Buf([0.3, 0.6, 0.3, Math.PI / 2])),
    primChunk(10, identityAt(offsetX + 9, offsetY, offsetZ), [0, 0, 0, 1, 0, 0], f32Buf([0, 1])),
    primChunk(11, identityAt(offsetX + 10, offsetY, offsetZ), [-1, -1, 0, 1, 1, 0], facetBuf),
    // Duplicate cylinder to test geometry instancing/deduplication
    primChunk(8, identityAt(offsetX + 4, offsetY + 1, offsetZ), [-0.2, -0.2, -0.5, 0.2, 0.2, 0.5], f32Buf([0.2, 1.0])),
    cnteChunk(),
    cnteChunk(), // /ZONE-PIPING
    cnteChunk(), // /SITE-01
    makeChunk('END:', 1, [])
  ];
  return assembleRvm(chunks);
}

const SAMPLE_ATT = `
NEW /SITE-01
  TYPE := SITE
  DESC := 'Технологическая установка 01'
  NEW /ZONE-PIPING
    TYPE := ZONE
    DESC := 'Трубопроводы и арматура'
    NEW /PIPE-100-A
      TYPE := PIPE
      PSPE := '/A150-CS'
      BORE := 100mm
      PURP := 'Линия подачи сырья'
      NEW /V-101
        TYPE := VALV
        TAG := 'V-101'
        DESC := |Задвижка клиновая DN100|
        :PRESSURE := '1.6 МПа'
      END
      NEW /ELBOW-101
        TYPE := ELBO
        DESC := 'Отвод 90 градусов'
      END
    END
    NEW /EQUI-P-201
      TYPE := EQUI
      TAG := 'P-201'
      DESC := 'Насос центробежный основной'
      FUNC := 'Перекачка продукта'
    END
  END
END
`;

function decodeP3dmHeaderAndMeta(buf) {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const view = new DataView(ab);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  assert.equal(magic, 'P3DM');
  const version = view.getUint32(4, true);
  const geometryCount = view.getUint32(8, true);
  const elementCount = view.getUint32(12, true);
  const partCount = view.getUint32(16, true);
  const metaByteLength = view.getUint32(20, true);
  const metaBytes = new Uint8Array(ab, ab.byteLength - metaByteLength, metaByteLength);
  const meta = JSON.parse(new TextDecoder().decode(metaBytes));
  return { version, geometryCount, elementCount, partCount, meta };
}

test('binary RVM + ATT parser tessellates all 11 primitive kinds, deduplicates geometry and preserves deterministic GUIDs', () => {
  const rvmBuf = buildSampleBinaryRvm();
  assert.equal(isBinaryRvm(rvmBuf), true);
  assert.equal(isTextRvm(rvmBuf), false);
  assert.equal(isRvmBytes(rvmBuf), true);
  assert.equal(isAttBytes(Buffer.from(SAMPLE_ATT, 'utf8')), true);

  const withoutAtt = parseRvmToModelData(rvmBuf, { coordinateToOrigin: true, circleSegments: 12 });
  const withAtt = parseRvmToModelData(rvmBuf, { attInput: Buffer.from(SAMPLE_ATT, 'utf8'), coordinateToOrigin: true, circleSegments: 12 });

  // 3 elements with geometry: V-101, ELBOW-101, EQUI-P-201
  assert.equal(withAtt.elements.length, 3);
  assert.equal(withoutAtt.elements.length, 3);

  // GUIDs MUST be identical with or without ATT, and match 22-char IFC GlobalId rule
  const guidsWithout = withoutAtt.elements.map(([g]) => g);
  const guidsWith = withAtt.elements.map(([g]) => g);
  assert.deepEqual(guidsWith, guidsWithout);
  for (const guid of guidsWith) {
    assert.match(guid, /^[0-9A-Za-z_$]{22}$/);
    assert.ok(guid.startsWith('RVM_'));
  }

  // Include the line and share the identical cylinders.
  assert.equal(withAtt.parts.length, 12);
  assert.equal(withAtt.geometries.length, 11);
  assert.equal(withAtt.geometries.filter(g => g.mode === 'lines').length, 1);
  assert.ok(withAtt.totalTriangles > 100);
  // A correct triangle count alone does not catch faces spanning the cut-out.
  const { verts, inds } = withAtt.geometries[withAtt.parts.at(-2).gIdx];
  let area = 0;
  for (let i = 0; i < inds.length; i += 3) {
    const [a,b,c] = [inds[i]*6, inds[i+1]*6, inds[i+2]*6];
    area += Math.abs((verts[b]-verts[a])*(verts[c+1]-verts[a+1]) -
      (verts[b+1]-verts[a+1])*(verts[c]-verts[a])) / 2;
  }
  assert.equal(area, 4 - 0.5 ** 2);

  // Check ATT metadata enrichment & parent inheritance
  const valveGuid = stableRvmGuid('/SITE-01/ZONE-PIPING/PIPE-100-A/V-101');
  const valveMeta = withAtt.extraMeta[valveGuid];
  assert.ok(valveMeta);
  assert.equal(valveMeta.ifcClass, 'VALV');
  assert.equal(valveMeta.name, 'V-101');
  assert.equal(valveMeta.tag, 'V-101');
  assert.equal(valveMeta.description, 'Задвижка клиновая DN100');
  assert.equal(valveMeta.storey, 'ZONE-PIPING');
  assert.equal(valveMeta.system, 'PIPE-100-A');
  assert.equal(valveMeta.psets['ATT.PRESSURE'], '1.6 МПа');
  assert.equal(valveMeta.psets['Parent.PSPE'], '/A150-CS');
  assert.equal(valveMeta.psets['RVM.Path'], '/SITE-01/ZONE-PIPING/PIPE-100-A/V-101');

  const pumpGuid = stableRvmGuid('/SITE-01/ZONE-PIPING/EQUI-P-201');
  const pumpMeta = withAtt.extraMeta[pumpGuid];
  assert.equal(pumpMeta.ifcClass, 'EQUI');
  assert.equal(pumpMeta.tag, 'P-201');
  assert.equal(pumpMeta.description, 'Насос центробежный основной');

  // Coordination matrix centers coordinates around origin
  assert.ok(Array.isArray(withAtt.coordinationMatrix) && withAtt.coordinationMatrix.length === 16);
  assert.ok(Math.abs(withAtt.coordinationMatrix[12] + 105) < 10); // X centered around ~105
  assert.ok(Math.abs(withAtt.coordinationMatrix[13] + 10) < 5);   // Three.js Y = RVM Z (~10)
  assert.ok(Math.abs(withAtt.coordinationMatrix[14] - 200) < 5); // Three.js Z = -RVM Y (~-200)
});

test('ATT keeps the full default name and separates typed names', () => {
  const att = parseAtt(Buffer.from('NEW BOX 1 of STRUCTURE /A\nType:= BOX\nEND\nNEW PIPE /B\nEND'));
  assert.equal(att.nodes[0].rawName, 'BOX 1 of STRUCTURE /A');
  assert.equal(att.nodes[1].rawName, '/B');
});

test('text RVM and indentation-based ATT parsing work identically', () => {
  const textRvm = [
    'HEAD',
    '1 2',
    'PDMS Text Export',
    'Note',
    '2026-12-08',
    'user',
    'MODL',
    '1 1',
    'PROJ',
    'AREA-A',
    'CNTB',
    '1 1',
    '/PUMP-500',
    '0 0 0',
    '4',
    'PRIM',
    '1 1',
    '2',
    '1 0 0 5',
    '0 1 0 10',
    '0 0 1 2',
    '-1 -1 -1',
    '1 1 1',
    '2 1 1',
    'CNTE',
    '1 1',
    'END:',
    '1 1'
  ].join('\n');

  const indentAtt = [
    'NEW EQUIP /PUMP-500',
    '  :DESC := |Насос дренажный|',
    '  :POWER := 15 kW'
  ].join('\n');

  const rvmBytes = Buffer.from(textRvm, 'utf8');
  assert.equal(isTextRvm(rvmBytes), true);
  assert.equal(isRvmBytes(rvmBytes), true);

  const att = parseAtt(indentAtt);
  assert.equal(att.count, 1);
  assert.equal(att.nodes[0].attrs.TYPE, 'EQUIP');
  assert.equal(att.nodes[0].attrs.DESC, 'Насос дренажный');
  assert.equal(att.nodes[0].attrs.POWER, '15 kW');

  const data = parseRvmToModelData(rvmBytes, { attInput: indentAtt });
  assert.equal(data.elements.length, 1);
  const [guid, cls] = data.elements[0];
  assert.equal(cls, 'EQUI');
  assert.equal(data.extraMeta[guid].description, 'Насос дренажный');
  assert.equal(data.extraMeta[guid].psets['ATT.POWER'], '15 kW');
});

test('RVM + ATT integrates seamlessly with tag-linker and revision audit', () => {
  const rvmRevA = buildSampleBinaryRvm({ offsetX: 100 });
  const dataA = parseRvmToModelData(rvmRevA, { attInput: SAMPLE_ATT });
  const elements = dataA.elements.map(([guid]) => ({ guid, ...dataA.extraMeta[guid] }));

  // Candidate keys include both built-in fields and ATT.* attributes
  const candidates = scanIfcCandidateKeys(elements);
  assert.ok(candidates.some((c) => c.key === 'Name'));
  assert.ok(candidates.some((c) => c.key === 'ATT.DESC'));
  assert.ok(candidates.some((c) => c.key === 'RVM.Path'));

  // Tag linker matches registry tags to RVM elements
  const registry = [
    { code: 'V-101', geometryIds: [] },
    { code: 'P-201', geometryIds: [] },
    { code: 'UNMATCHED-99', geometryIds: [] }
  ];
  const linked = computeTagLinks({ tags: registry, elements, ifcKey: 'Tag' });
  assert.equal(linked.matches.length, 2);
  assert.equal(linked.tagsWithout3d.length, 1);

  const auto = autoLinkTagsToElements({ tags: registry, elements });
  assert.equal(auto.links.length, 2);

  // Revision audit between rev A and rev B (same paths retain links)
  const revAItems = extractRvmRevisionElements(rvmRevA, SAMPLE_ATT);
  const revBItems = extractRvmRevisionElements(buildSampleBinaryRvm({ offsetX: 105 }), SAMPLE_ATT);
  const audit = compareRevisionLinks(
    [{ code: 'V-101', geometryIds: [stableRvmGuid('/SITE-01/ZONE-PIPING/PIPE-100-A/V-101')] }],
    revAItems,
    revBItems
  );
  assert.equal(audit.retained, 1);
  assert.equal(audit.differences.length, 0);
});

test('Server API supports uploading RVM, attaching ATT, rebuilding P3DM cache with metadata, and deleting', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-rvm-'));
  const dbPath = join(dir, 'tags.sqlite');
  const portal = await startPortal({ port: 0, dbPath, host: '127.0.0.1' });

  try {
    const rvmBuf = buildSampleBinaryRvm();
    const attBuf = Buffer.from(SAMPLE_ATT, 'utf8');

    // 1. Upload RVM
    const upRes = await fetch(portal.url + '/api/models', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Model-Name': encodeURIComponent('plant-unit-01.rvm')
      },
      body: rvmBuf
    });
    assert.equal(upRes.status, 201);
    const uploaded = await upRes.json();
    assert.equal(uploaded.format, 'rvm');
    assert.equal(uploaded.hasAtt, false);
    assert.equal(uploaded.sizeBytes, rvmBuf.length);

    // 2. Attach ATT immediately (tests force-rerun if initial mesh worker is still running!)
    const attRes = await fetch(portal.url + `/api/models/${uploaded.id}/att`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-File-Name': encodeURIComponent('plant-unit-01.att')
      },
      body: attBuf
    });
    assert.equal(attRes.status, 200);
    const withAtt = await attRes.json();
    assert.equal(withAtt.hasAtt, true);
    assert.equal(withAtt.attSizeBytes, attBuf.length);
    assert.equal(withAtt.attUrl, `/api/models/${uploaded.id}/att`);
    assert.ok(withAtt.meshUrl.includes('?att='));

    // 3. Wait for server-side P3DM preprocessing to finish
    let status = withAtt;
    for (let i = 0; i < 60; i++) {
      const stRes = await fetch(portal.url + `/api/models/${uploaded.id}/status`);
      status = await stRes.json();
      if (status.meshStatus === 'ready' || status.meshStatus === 'error') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(status.meshStatus, 'ready', status.meshError || 'mesh preprocess failed');
    assert.equal(status.elementCount, 3);
    assert.ok(status.triangleCount > 100);

    // 4. Download preprocessed P3DM mesh and verify ATT metadata is embedded inside!
    const meshRes = await fetch(portal.url + withAtt.meshUrl);
    assert.equal(meshRes.status, 200);
    const rawMeshBytes = Buffer.from(await meshRes.arrayBuffer());
    const p3dmBytes = rawMeshBytes[0] === 0x1f && rawMeshBytes[1] === 0x8b
      ? gunzipSync(rawMeshBytes)
      : rawMeshBytes;
    const decoded = decodeP3dmHeaderAndMeta(p3dmBytes);
    assert.equal(decoded.elementCount, 3);
    const valveGuid = stableRvmGuid('/SITE-01/ZONE-PIPING/PIPE-100-A/V-101');
    assert.equal(decoded.meta.meta[valveGuid]?.description, 'Задвижка клиновая DN100');
    assert.equal(decoded.meta.meta[valveGuid]?.psets?.['ATT.PRESSURE'], '1.6 МПа');

    // 5. Verify raw ATT file download
    const getAtt = await fetch(portal.url + withAtt.attUrl);
    assert.equal(getAtt.status, 200);
    assert.equal((await getAtt.text()).includes('Задвижка клиновая'), true);

    // 6. Reject invalid ATT payload
    const badAtt = await fetch(portal.url + `/api/models/${uploaded.id}/att`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from([0, 0, 0, 1, 2, 3, 4, 5, 0, 0, 0, 0])
    });
    assert.equal(badAtt.status, 400);

    // 7. Delete model cleanly
    const delRes = await fetch(portal.url + `/api/models/${uploaded.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const listRes = await (await fetch(portal.url + '/api/models')).json();
    assert.equal(listRes.models.some((m) => m.id === uploaded.id), false);
  } finally {
    await portal.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('RVM overlapping bottom edges leave a slot open in both winding directions', () => {
  // 10 x 5 panel with a 2 x 3 notch reaching the lower edge.
  const loop = [[4,3],[4,0],[0,0],[0,5],[10,5],[10,0],[2,0],[2,3]];
  for (const points of [loop, loop.slice().reverse()]) {
    const data = Buffer.concat([u32Buf([1,1,points.length]),
      f32Buf(points.flatMap(([x,y]) => [x,y,0,0,0,1]))]);
    const bytes = assembleRvm([
      makeChunk('HEAD', 1, ['AVEVA','Slot','Date','User'].map(encodeRvmString)),
      makeChunk('MODL', 1, ['A','B'].map(encodeRvmString)), cntbChunk('/Panel'),
      primChunk(11, identityAt(0,0,0), [0,0,0,10,5,0], data), cnteChunk(), makeChunk('END:', 1, [])
    ]);
    const { verts, inds } = parseRvmToModelData(bytes).geometries[0];
    let area = 0;
    for (let i = 0; i < inds.length; i += 3) {
      const [a,b,c] = [inds[i]*6, inds[i+1]*6, inds[i+2]*6];
      area += Math.abs((verts[b]-verts[a])*(verts[c+1]-verts[a+1]) -
        (verts[b+1]-verts[a+1])*(verts[c]-verts[a])) / 2;
    }
    assert.equal(area, 44);
  }
});
