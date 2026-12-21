import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import JSZip from 'jszip';
import { IfcAPI } from 'web-ifc';
import { readIfcModel } from '../core/ifc/ifc-model.mjs';
import { autoLinkTagsToElements } from '../core/catalog/tag-linker.mjs';
import { tryFastInterpret } from '../core/dataset/query-rules.mjs';
import { exportTagsWorkbookBytes, exportNwdWorkbookBytes, exportAuditWorkbookBytes } from '../core/excel/excel-export.mjs';
import { nwdSheetKind, nwdObjectHeadersEn, nwdPropertyHeadersEn } from '../core/excel/excel-nwd-workbook.mjs';

test('Public exercise yields one exact match, one ambiguity and one different code', async () => {
  const api = new IfcAPI();
  await api.Init();
  const id = api.OpenModel(readFileSync(new URL('../examples/review.ifc', import.meta.url)));
  try {
    const { extraMeta } = readIfcModel(api, id);
    const elements = Object.entries(extraMeta).map(([guid, data]) => ({ guid, ...data }));
    const rows = parse(readFileSync(new URL('../examples/review.csv', import.meta.url)), { columns: true });
    const tags = rows.map(({ Tag: code }) => ({ code }));
    assert.equal(elements.length, 130);
    assert.equal(elements.filter(e => e.name === 'REVIEW-01').length, 2);
    assert.equal(tags[2].code, 'match-01');
    const result = autoLinkTagsToElements({ elements, tags });
    assert.deepEqual(result.links.map(l => l.code), ['MATCH-01']);
    assert.deepEqual(result.review, ['REVIEW-01']);
  } finally {
    api.CloseModel(id);
  }
});

test('Public site-update.csv provides multi-source conflict and verifiable work-order totals', () => {
  const rows = parse(readFileSync(new URL('../examples/site-update.csv', import.meta.url)), { columns: true });
  const v3 = rows.filter(r => r.Tag === 'V3_NE_HI');
  assert.equal(v3.length, 2);
  assert.equal(v3.reduce((s, r) => s + Number(r.Cost), 0), 300);
  assert.equal(v3[0].Status, 'In progress');
  assert.ok(rows.some(r => r.Tag === 'NEW-007'));
});

test('Rule-based search understands English natural queries without LLM weights', () => {
  assert.deepEqual(JSON.parse(tryFastInterpret('show all valves')), { kind: 'valve' });
  assert.deepEqual(JSON.parse(tryFastInterpret('find ready valves')), { kind: 'valve', status: 'готов' });
  assert.deepEqual(JSON.parse(tryFastInterpret('pumps in module 03 not ready')), { kind: 'pump', module: '03', status: 'не готов' });
});

test('English Excel exports use English sheet names/headers and round-trip NWD workbooks', async () => {
  const tagsBytes = await exportTagsWorkbookBytes([{ code: 'V3_NE_HI', displayName: 'Valve', geometryIds: ['g1'] }], 'en');
  const tagsZip = await JSZip.loadAsync(tagsBytes);
  const wbXml = await tagsZip.file('xl/workbook.xml').async('string');
  const sheetXml = await tagsZip.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(wbXml, /name="Tag Register"/);
  assert.match(sheetXml, />Tag<.*>Yes</);

  const nwdBytes = await exportNwdWorkbookBytes([['plant.nwd', 1, 'V-1', 'Valve', 'Root/V-1', 'g', '']], [], [], 'en');
  const nwdZip = await JSZip.loadAsync(nwdBytes);
  const nwdWb = await nwdZip.file('xl/workbook.xml').async('string');
  assert.match(nwdWb, /name="NWD Objects"/);
  assert.match(nwdWb, /name="NWD Properties"/);
  assert.equal(nwdSheetKind('NWD Objects', nwdObjectHeadersEn), 'objects');
  assert.equal(nwdSheetKind('NWD Properties', nwdPropertyHeadersEn), 'properties');

  const auditBytes = await exportAuditWorkbookBytes([{ code: 'V-1', status: 'Changed', before: ['a'], after: ['b'] }], 'en');
  const auditZip = await JSZip.loadAsync(auditBytes);
  assert.match(await auditZip.file('xl/workbook.xml').async('string'), /name="IFC Audit"/);
});

test('Metabase selectionRoutes emits English SQL columns when lang=en and reads EN/RU markers', async () => {
  const { selectionRoutes } = await import('../metabase/model-selections.mjs');
  const created = [];
  const savedCards = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/api/user/current')) return Response.json({ personal_collection_id: 7 });
    if (u.includes('/api/collection/7/items')) return Response.json({ data: savedCards, total: savedCards.length });
    if (u.endsWith('/api/database')) return Response.json({ data: [{ id: 1, name: 'Tectum 3D', engine: 'sqlite' }] });
    if (u.endsWith('/api/card') && opts.method === 'POST') {
      const payload = JSON.parse(opts.body);
      created.push(payload);
      const card = { id: 99, name: payload.name, description: payload.description };
      savedCards.push(card);
      return Response.json(card);
    }
    throw new Error('Unexpected fetch ' + u);
  };
  try {
    const handler = selectionRoutes({
      revision: async () => 'ifc:default',
      metabase: 'http://127.0.0.1:3000',
      viewerOrigin: 'http://127.0.0.1:8776',
      request: (url, opts) => globalThis.fetch(url, opts)
    });
    const run = (method, bodyObj) => new Promise((resolve) => {
      const chunks = [];
      const req = {
        method,
        url: '/model-selections?model=ifc&version=ifc:default',
        headers: {
          origin: 'http://127.0.0.1:8776',
          'content-type': 'application/json',
          cookie: 'metabase.SESSION=test-session'
        },
        async *[Symbol.asyncIterator]() {
          if (bodyObj) yield Buffer.from(JSON.stringify(bodyObj));
        }
      };
      const res = {
        statusCode: 200,
        setHeader() {},
        writeHead(s) { this.statusCode = s; return this; },
        end(data) { resolve({ status: this.statusCode, body: data ? JSON.parse(data) : null }); }
      };
      void handler(req, res, 'ifc');
    });
    const postRes = await run('POST', { name: 'Valves', lang: 'en', codes: ['V3_NE_HI'], nwdNodes: [] });
    assert.equal(postRes.status, 201);
    assert.match(created[0].dataset_query.native.query, /WITH selection\("Type","Tag or element","Node ID","Model"\)/);
    assert.ok(created[0].description.startsWith('Tectum 3D · selection v1\n'));

    const getRes = await run('GET');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.items.length, 1);
    assert.deepEqual(getRes.body.items[0].codes, ['V3_NE_HI']);
  } finally {
    globalThis.fetch = origFetch;
  }
});
