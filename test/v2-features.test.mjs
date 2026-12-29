import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import JSZip from 'jszip';
import { startPortal } from '../server/server.mjs';

test('v2: P3DM mesh cache, gzip, batch edit, attachments, backup, local access & PWA', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-v2-'));
  const dbPath = join(dir, 'tags.sqlite');
  const portal = await startPortal({
    port: 0,
    dbPath,
    lanHost: '127.0.0.2'
  });

  try {
    const req = async (path, opts = {}) => {
      const res = await fetch(portal.url + path, {
        ...opts,
        headers: {
          ...(opts.body && typeof opts.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.headers || {})
        }
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json() : await res.arrayBuffer();
      return { status: res.status, headers: res.headers, data };
    };

    // 1. Network info & multi-listener (local only)
    const net = await req('/api/network-info');
    assert.equal(net.status, 200);
    assert.ok(net.data.lanUrl?.includes('127.0.0.2'));
    assert.equal(net.data.tailscaleUrl, undefined);
    assert.equal(net.data.tailscaleHttpsUrl, undefined);
    assert.equal((await fetch(portal.lanUrl + '/api/health')).status, 200);

    // 2. PWA manifest, SW & icons
    const manifest = await req('/manifest.webmanifest');
    assert.equal(manifest.status, 200);
    assert.equal(JSON.parse(Buffer.from(manifest.data).toString('utf8')).short_name, 'EDWall-3D');
    const sw = await req('/sw.js');
    assert.equal(sw.status, 200);
    const icon = await req('/icon-192.png');
    assert.equal(icon.status, 200);
    assert.ok(icon.data.byteLength > 500);

    // 3. Default P3DM binary mesh cache & gzip verification
    const meshResp = await fetch(portal.url + '/api/models/default/mesh', {
      headers: { 'Accept-Encoding': 'gzip' }
    });
    assert.equal(meshResp.status, 200);
    const meshBuf = Buffer.from(await meshResp.arrayBuffer());
    assert.equal(meshBuf.subarray(0, 4).toString('ascii'), 'P3DM');
    assert.equal(meshBuf.readUInt32LE(4), 1);
    assert.ok(meshBuf.readUInt32LE(12) > 50, 'should contain plant-room elements');

    // 4. Streaming IFC upload + background P3DM preprocessing + deletion
    const ifcBytes = await readFile(new URL('../data/plant-room.ifc', import.meta.url));
    const uploaded = await req('/api/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Model-Name': encodeURIComponent('ТХ-блок-50МБ.ifc') },
      body: ifcBytes
    });
    assert.equal(uploaded.status, 201);
    assert.equal(uploaded.data.sizeBytes, ifcBytes.length);

    // Poll until mesh preprocessing completes
    let meshReady = false;
    for (let i = 0; i < 30; i++) {
      const st = await req('/api/models/' + uploaded.data.id + '/status');
      if (st.data.meshStatus === 'ready') {
        meshReady = true;
        assert.ok(st.data.meshSizeBytes > 24);
        assert.ok(st.data.elementCount > 50);
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(meshReady, true, 'uploaded IFC should preprocess to P3DM mesh cache');

    const customMesh = await fetch(portal.url + uploaded.data.meshUrl);
    assert.equal(customMesh.status, 200);
    const customMeshBuf = Buffer.from(await customMesh.arrayBuffer());
    assert.equal(customMeshBuf.subarray(0, 4).toString('ascii'), 'P3DM');
    const metadata = JSON.parse(customMeshBuf.subarray(-customMeshBuf.readUInt32LE(20)).toString('utf8'));
    assert.equal(Object.keys(metadata.meta || {}).length, metadata.elements.length);
    assert.ok(Object.values(metadata.meta).some(m => m.psets['Pset_ScanToBIM.ElementId'] === 'W03'));

    const delModel = await req('/api/models/' + uploaded.data.id, { method: 'DELETE' });
    assert.equal(delModel.status, 200);

    // 5. Batch tag edit
    const batchRes = await req('/api/tags/batch', {
      method: 'PATCH',
      body: JSON.stringify({
        codes: ['V3_NE_HI', 'EQ4_RISER'],
        patch: { status: 'Готов', module: 'Модуль 05' }
      })
    });
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.data.updated, 2);
    const checkTag = await req('/api/tags/V3_NE_HI');
    assert.equal(checkTag.data.status, 'Готов');
    assert.equal(checkTag.data.module, 'Модуль 05');

    // 6. Local attachments (tag & decision)
    const pdfStub = Buffer.from('%PDF-1.4 demo passport');
    const attCreate = await req('/api/attachments?entityType=tag&entityId=V3_NE_HI', {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent('Паспорт_ЗД301.pdf') },
      body: pdfStub
    });
    assert.equal(attCreate.status, 201);
    const attFile = await req(attCreate.data.url);
    assert.equal(attFile.status, 200);
    assert.equal(Buffer.from(attFile.data).toString('utf8'), '%PDF-1.4 demo passport');
    const tagWithAtt = await req('/api/tags/V3_NE_HI');
    assert.equal(tagWithAtt.data.attachments.length, 1);

    // Ordinary attachments also work across the model header buffer boundary.
    const notes = Buffer.from('Maintenance record\n'.repeat(100));
    const notesCreate = await req('/api/attachments?entityType=tag&entityId=V3_NE_HI', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'notes.txt' },
      body: notes
    });
    assert.equal(notesCreate.status, 201);
    assert.equal(notesCreate.data.sizeBytes, notes.length);
    const notesFile = await req(notesCreate.data.url);
    assert.equal(notesFile.status, 200);
    assert.deepEqual(Buffer.from(notesFile.data), notes);

    // 7. Backup .zip contains SQLite DB and attachment
    const backup = await req('/api/backup.zip');
    assert.equal(backup.status, 200);
    const zip = await JSZip.loadAsync(Buffer.from(backup.data));
    assert.ok(zip.file('tags.sqlite'));
    assert.ok(zip.file('backup-info.json'));
    assert.ok(zip.file('attachments/' + attCreate.data.filename));

    assert.deepEqual(await zip.file('attachments/' + notesCreate.data.filename).async('nodebuffer'), notes);
    const delNotes = await req('/api/attachments/' + notesCreate.data.id, { method: 'DELETE' });
    assert.equal(delNotes.status, 200);

    // Delete attachment
    const delAtt = await req('/api/attachments/' + attCreate.data.id, { method: 'DELETE' });
    assert.equal(delAtt.status, 200);

    // 8. Extended saved view (2-sided section, projection, dimOpacity, activeModels)
    const viewCreate = await req('/api/views', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Сечение v2',
        state: {
          codes: ['V3_NE_HI'],
          camera: { position: [5, 5, 5], target: [0, 0, 0], near: 0.02 },
          isolate: true,
          showShell: false,
          projection: 'ortho',
          dimOpacity: 0.25,
          activeModels: ['/model.ifc'],
          section: { minX: 10, x: 90, minY: 5, y: 85, minZ: 0, z: 100 }
        }
      })
    });
    assert.equal(viewCreate.status, 201);
    assert.equal(viewCreate.data.state.projection, 'ortho');
    assert.equal(viewCreate.data.state.section.minX, 10);

    const selection = await req('/api/tag-query', {
      method: 'POST',
      body: JSON.stringify({ rules: [{field: 'category', value: 'Клапаны'}] })
    });
    assert.equal(selection.status, 200);
    assert.ok(selection.data.codes.includes('V3_NE_HI'));
  } finally {
    await portal.close();
    await rm(dir, { recursive: true, force: true });
  }
});
