import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startPortal } from '../server/server.mjs';

test('tag editing, geometry relink, view update, extended rules, XLSX export and IFC upload work end to end', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-upgrades-api-'));
  let portal;
  t.after(async () => {
    await portal?.close();
    await rm(dir, { recursive: true, force: true });
  });
  portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite') });
  const req = async (path, opts = {}) => {
    const res = await fetch(portal.url + path, {
      ...opts,
      headers: {
        ...(opts.body && typeof opts.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers ?? {})
      }
    });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data };
  };

  // 1. Tag inline edit + links
  const edited = await req('/api/tags/V3_NE_HI', {
    method: 'PATCH',
    body: JSON.stringify({
      displayName: 'Задвижка ЗД-301 (обновлена)',
      status: 'Готов',
      links: [{ label: 'Паспорт арматуры', url: '/docs/passport.pdf' }]
    })
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.displayName, 'Задвижка ЗД-301 (обновлена)');
  assert.equal(edited.data.status, 'Готов');
  assert.deepEqual(edited.data.links, [{ label: 'Паспорт арматуры', url: '/docs/passport.pdf' }]);

  // 2. Extended rules: neq, contains, geometry, match=any
  const geomQuery = await req('/api/tag-query', {
    method: 'POST',
    body: JSON.stringify({ rules: [{ field: 'geometry', value: 'С 3D' }] })
  });
  assert.equal(geomQuery.status, 200);
  assert.ok(geomQuery.data.codes.length > 0);

  const anyQuery = await req('/api/tag-query', {
    method: 'POST',
    body: JSON.stringify({
      match: 'any',
      rules: [
        { field: 'category', value: 'Клапаны' },
        { field: 'category', value: 'Электрощиты' }
      ]
    })
  });
  assert.equal(anyQuery.status, 200);
  assert.equal(anyQuery.data.codes.length, 10);

  const neqQuery = await req('/api/tag-query', {
    method: 'POST',
    body: JSON.stringify({ rules: [{ field: 'category', op: 'neq', value: 'Клапаны' }] })
  });
  assert.equal(neqQuery.status, 200);
  assert.ok(!neqQuery.data.codes.includes('V3_NE_HI'));

  // 3. Saved view with sections & hiddenCodes + PUT update
  const createdView = await req('/api/views', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Сечение коллектора',
      state: {
        codes: ['V3_NE_HI'],
        camera: { position: [3, 3, 3], target: [0, 0, 0], near: 0.05 },
        isolate: false,
        showShell: true,
        section: { x: 80, y: 65, z: 100 },
        hiddenCodes: ['EL201']
      }
    })
  });
  assert.equal(createdView.status, 201);
  assert.deepEqual(createdView.data.state.section, { x: 80, y: 65, z: 100 });
  assert.deepEqual(createdView.data.state.hiddenCodes, ['EL201']);

  const updatedView = await req('/api/views/' + createdView.data.id, {
    method: 'PUT',
    body: JSON.stringify({ name: 'Сечение коллектора v2' })
  });
  assert.equal(updatedView.status, 200);
  assert.equal(updatedView.data.name, 'Сечение коллектора v2');
  assert.deepEqual(updatedView.data.state.section, { x: 80, y: 65, z: 100 });

  // 4. XLSX Exports
  const tagsExport = await req('/api/export/tags.xlsx', {
    method: 'POST',
    body: JSON.stringify({ codes: ['V3_NE_HI', 'EL201'] })
  });
  assert.equal(tagsExport.status, 200);
  assert.equal(tagsExport.data.subarray(0, 2).toString(), 'PK');

  const auditExport = await req('/api/export/audit.xlsx', {
    method: 'POST',
    body: JSON.stringify({ differences: [{ code: 'V3_NW_LO', status: 'Изменился GlobalId', before: ['A'], after: ['B'] }] })
  });
  assert.equal(auditExport.status, 200);
  assert.equal(auditExport.data.subarray(0, 2).toString(), 'PK');

  // 5. Audit bulk relink
  const relink = await req('/api/audit/relink', {
    method: 'POST',
    body: JSON.stringify({
      items: [{ code: 'V3_NW_LO', before: ['2Demo00000000000000001'], after: ['2Demo00000000000000002'] }]
    })
  });
  assert.equal(relink.status, 200);
  assert.equal(relink.data.updated, 1);
  const relinkedTag = await req('/api/tags/V3_NW_LO');
  assert.deepEqual(relinkedTag.data.geometryIds, ['2Demo00000000000000002']);

  const prior = ['2Demo00000000000000001'], latest = ['2Demo00000000000000002'];
  const retry = items => req('/api/audit/relink', {method:'POST',body:JSON.stringify({items})});
  const item = {code:'V3_NW_LO',before:prior,after:latest};
  assert.equal((await retry([item])).data.updated,0);
  const history = (await req('/api/tags/V3_NW_LO')).data.history.filter(h=>h.field==='GlobalId');
  assert.equal(history.length,1);
  assert.deepEqual([history[0].oldValue,history[0].newValue],[...prior,...latest]);
  const otherTag = await req('/api/tags/V3_NE_HI');
  assert(otherTag.data.geometryIds.length);
  const clash = {code:'V3_NW_LO',before:latest,after:otherTag.data.geometryIds};
  assert.equal((await retry([clash])).status,409);
  assert.equal((await retry([{...item,after:['2Demo00000000000000003']}])).status,409);
  assert.equal((await retry([{...item,before:latest,after:prior},clash])).status,409);
  assert.deepEqual((await req('/api/tags/V3_NW_LO')).data.geometryIds,latest);
  assert.deepEqual((await req('/api/tags/V3_NE_HI')).data.geometryIds,otherTag.data.geometryIds);
  assert.equal((await req('/api/tags/V3_NW_LO')).data.history.filter(h=>h.field==='GlobalId').length,1);

  // 6. Custom IFC upload + list + fetch + delete
  const ifcBytes = await readFile(new URL('../data/plant-room.ifc', import.meta.url));
  const upload = await req('/api/models', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Model-Name': encodeURIComponent('Ревизия R03.ifc') },
    body: ifcBytes
  });
  assert.equal(upload.status, 201);
  assert.equal(upload.data.name, 'Ревизия R03.ifc');
  const fetchedIfc = await req(upload.data.url);
  assert.equal(fetchedIfc.status, 200);
  assert.equal(fetchedIfc.data.length, ifcBytes.length);
  const deletedIfc = await req('/api/models/' + upload.data.id, { method: 'DELETE' });
  assert.equal(deletedIfc.status, 200);

  for (const path of ['/epc', '/epc.html', '/api/epc/workspace', '/api/epc/tag-context/V3_NE_HI']) {
    assert.equal((await req(path)).status, 404, path);
  }
});
