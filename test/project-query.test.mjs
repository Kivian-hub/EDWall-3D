import test from 'node:test';
import assert from 'node:assert/strict';
import { searchToken } from '../core/dataset/project-query.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startPortal } from '../server/server.mjs';

test('project identity normalizes typography and case but preserves script and digits', () => {
  assert.equal(searchToken(' 1220‑PV‑001 '), '1220-pv-001');
  assert.notEqual(searchToken('1220-РV-001'), searchToken('1220-PV-001'));
  assert.notEqual(searchToken('1120-UP-001'), searchToken('1220-UP-001'));
});

test('project search separates near codes and locates a literal in an untagged source cell', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'project-query-'));
  const portal = await startPortal({ port: 0, dbPath: join(directory, 'tags.sqlite') });
  t.after(async () => { await portal.close(); await rm(directory, { recursive: true, force: true }); });
  const save = async values => {
    const res = await fetch(portal.url + '/api/excel-import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values)
    });
    assert.equal(res.status, 201, await res.text());
  };
  const find = async q => (await fetch(portal.url + '/api/search?scope=project&q=' + encodeURIComponent(q))).json();
  await save({ source: 'register.xlsx', name: 'Реестр', sheet: 'Теги', tagColumn: 0, headerRow: 1,
    headers: ['Тег'], rows: [['1220-PV-001'], ['1220-UP-001']], otherSheets: [
      { sheet: 'Чертежи', headerRow: 1, headers: ['Название', 'Примечание'], rows: [['Чертёж 7', 'узел 1220-PV-001'], ['Проверено', true]] }
    ] });
  const hit = await find('1220‑PV‑001');
  assert.deepEqual(hit.codes, ['1220-PV-001']);
  assert.equal(hit.reasons[hit.codes[0]].kind, 'exactCode');
  const row = hit.excel.rows.find(r => r.source === 'register.xlsx' && r.sheet === 'Чертежи');
  assert.deepEqual([row.sheet, row.rowNumber, row.letter, row.column, row.value, row.code],
    ['Чертежи', 2, 'B', 'Примечание', 'узел 1220-PV-001', null]);
  for (const typo of ['1120-UP-001','1220-РV-001']) {
    const near = await find(typo);
    assert.deepEqual(near.codes, []);
    assert.ok(near.similar.length);
  }
  const flag = await find('true');
  assert.equal(flag.excel.rows[0].value, true);
  const digit = await find('1');
  assert.ok(digit.excel.rows.every(r => r.value !== true));
});
