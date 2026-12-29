import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog } from '../core/catalog/catalog.mjs';
import { readRegister, writeRegister } from '../core/documents/registry-store.mjs';
import { createApiRouter } from '../server/api-routes.mjs';

const L = globalThis.EDWallLinks;
const project = 'Unit A';
const name = 'Общая схема.pdf';
const file = text => ({ name, bytes:Buffer.from('%PDF-' + text), locations:[{label:'Page 3',page:3,text}] });
async function fixture(t) {
  const folder = await mkdtemp(join(tmpdir(),'3d-register-'));
  const dbPath = join(folder,'project.sqlite');
  const catalog = openCatalog(dbPath,{seedDemo:false});
  t.after(async () => { catalog.close(); await rm(folder,{recursive:true,force:true}); });
  catalog.importExcel({ name:'Equipment',source:'Input.xlsx',sheet:'Pumps',headerRow:1,tagColumn:0,
    headers:['Tag'],rows:[['P-01'],['P-001'],['M-102']] });
  return {catalog,dbPath};
}

test('Register retains all revisions, page and fragment, with separate evidence for each exact tag', async t => {
  const {catalog} = await fixture(t);
  const first = catalog.documents.addBytes(file('P-01 and P-001 then P-01'));
  const blockId = catalog.documents.blocks(first.id)[0].id;
  catalog.documents.addLink({documentId:first.id,blockId,code:'M-102',author:'Engineer',note:'Motor drawing'});
  catalog.documents.addBytes(file('P-001 only'));
  const read = () => readRegister(catalog.db,project);
  const original = read();
  const rows = L.rows(original.registry);
  assert.equal(rows.length,5);
  assert.equal(new Set(rows.map(row => row.id)).size,5);
  assert.equal(rows.filter(row => row.tag === 'P-01').length,2);
  assert.equal(rows.filter(row => row.tag === 'P-001').length,2);
  assert.deepEqual(new Set(rows.map(row => row.revision)),new Set(['1','2']));
  assert.ok(rows.every(row => row.document === name && row.page === 3 && row.sha256.length === 64));
  assert.ok(rows.some(row => row.fragment.includes('and') && row.action === 'found'));
  const manual = rows.find(row => row.action === 'linked');
  assert.equal(manual.tag,'M-102');
  assert.equal(manual.note,'Motor drawing');
  catalog.documents.reindex();
  assert.deepEqual(read(),original);
  assert.ok(catalog.documents.links('M-102')[0].blockId);
  assert.equal(catalog.documents.addBytes(file('P-01 and P-001 then P-01')).duplicate,true);
  assert.deepEqual(read(),original);
});

test('Register import and approval are additive, revision checked and survive reopening SQLite', async t => {
  const {catalog,dbPath} = await fixture(t);
  catalog.documents.addBytes(file('P-01 only'));
  const current = readRegister(catalog.db,project);
  let updated = L.add(current.registry,{module:'Audit',origin:'manual',tag:'P-01',document:'P-01.docx',revision:'B'});
  updated = L.decide(updated,updated.events[1].id,'confirm',{module:'Audit',author:'Verifier',note:'Checked'});
  const saved = writeRegister(catalog.db,project,{version:current.version,registry:updated});
  assert.throws(() => writeRegister(catalog.db,project,current),e => e.status === 409);
  assert.throws(() => writeRegister(catalog.db,project,{...saved,registry:L.empty('Unit B')}),e => e.status === 400);
  assert.throws(() => writeRegister(catalog.db,project,{...saved,registry:{...updated,events:[updated.events.at(-1)]}}),e => e.status === 400);
  assert.deepEqual(writeRegister(catalog.db,project,saved),saved);
  assert.deepEqual(writeRegister(catalog.db,project,{...saved,registry:L.empty(project)}),saved);
  const opened = openCatalog(dbPath,{seedDemo:false});
  try {
    const {registry} = readRegister(opened.db,'Renamed folder');
    assert.deepEqual(registry,updated);
    assert.equal(L.rows(registry).filter(row => row.action === 'confirm').length,1);
    assert.equal(L.history(registry,registry.events.at(-1).id).length,2);
    const scoped = await L.seal(L.select(registry,['P-01']));
    assert.deepEqual(await L.open(scoped),registry);
    assert.deepEqual(L.select(registry,['P-001']).events,[]);
    scoped.registry.events[0].page = 4;
    await assert.rejects(L.open(scoped));
  } finally { opened.close(); }
});

test('Shared API rejects changes from a reader, even without a browser',async t => {
  const {catalog} = await fixture(t);
  const api = createApiRouter({catalog,getProject:()=>({name:project})});
  const pathname = '/api/documents/register';
  const {json:view} = await api({method:'GET',pathname,readOnly:true});
  assert.equal(view.readOnly,true);
  await assert.rejects(api({method:'POST',pathname,body:view,readOnly:true}),e => e.status === 403);
  const body = {version:view.version,registry:L.add(view.registry,{module:'Hub',origin:'manual',tag:'P-01',document:'Pump.docx'})};
  await assert.rejects(api({method:'POST',pathname,body}), e => e.status === 400);
  body.registry = L.add(view.registry,{module:'Audit',origin:'manual',tag:'P-01',document:'Pump.docx'});
  const result = await api({method:'POST',pathname,body});
  assert.deepEqual(result.json.registry,body.registry);
});


test('Document mentions stay local and cannot be approved through the import endpoint',async t => {
  const {catalog} = await fixture(t);
  catalog.documents.addBytes(file('P-01'));
  const view = readRegister(catalog.db,project);
  const row = view.registry.events[0];
  for (const module of ['3D','Audit']) {
    const registry = L.decide(view.registry,row.id,'confirm',{module,author:'Engineer'});
    assert.throws(() => writeRegister(catalog.db,project,{...view,registry}),e => e.status === 400);
  }
  assert.deepEqual(readRegister(catalog.db,project),view);
  assert.equal(globalThis.EDWallPDF,undefined);
});

test('OCR reads both alphabets without changing existing model keys', async () => {
  const {latinTag,ocrIndex} = await import('../core/documents/ocr-language.mjs');
  const latin = {code:'1234-P-104'}, cyrillic = {code:'1234-Р-104'};
  assert.equal(latinTag('1234-Р-10В'),'1234-P-10B');
  assert.equal(latinTag('ЖТ-20'),'ZHT-20');
  assert.equal(ocrIndex([latin])('Схема 1234-Р-104'),'Схема 1234-P-104');
  assert.equal(ocrIndex([latin,cyrillic])(cyrillic.code),latin.code);
  assert.equal(ocrIndex([cyrillic])(latin.code),cyrillic.code);
  assert.equal(ocrIndex([])(cyrillic.code),latin.code);
  assert.notEqual(latin.code,cyrillic.code);
});
