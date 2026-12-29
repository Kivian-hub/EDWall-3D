import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCatalog } from '../core/catalog/catalog.mjs';
import { readRegister, writeRegister } from '../core/documents/registry-store.mjs';
import JSZip from 'jszip';
import { readFileSync } from 'node:fs';
import { tables } from '../core/soma/soma-contract.mjs';
import { somaCsv } from '../src/soma-input.js';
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
  updated = L.decide(updated,updated.events[0].id,'confirm',{module:'Audit',author:'Verifier',note:'Checked'});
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
  const result = await api({method:'POST',pathname,body});
  assert.deepEqual(result.json.registry,body.registry);
});

test('PDF report uses the applied Standard masks, separates approximate hits and persists in the project', async t => {
  const {catalog,dbPath} = await fixture(t);
  const kit = await JSZip.loadAsync(readFileSync(new URL('./fixtures/soma-demo.zip', import.meta.url)));
  const input = {format:'CSV',raw:Object.fromEntries(await Promise.all(tables.map(async key => {
    const csv = await kit.file('R1/CSV/' + key + '.csv').async('string');
    return [key,somaCsv(csv,key)];
  })))};
  catalog.soma.apply({...input,token:catalog.soma.preview(input).token});
  const pathname = '/api/documents/register/review';
  const api = createApiRouter({catalog,getProject:()=>({name:project})});
  const {json:before} = await api({method:'GET',pathname});
  const pdf = globalThis.EDWallPDF;
  const report = pdf.scan({name,project,origin:'3D',revision:'D2',sha256:'a'.repeat(64),standard:catalog.soma.state().data,
    locations:[{page:1,text:'Pump 1140-UP-001 and 1140-UP-01'},{page:2,text:''}]});
  const doc = report.documents[0];
  assert.deepEqual(doc.items.map(item => [item.tag,item.kind]),[['1140-UP-001','exact'],['1140-UP-01','near']]);
  assert.equal(doc.items[0].classes[0].code,'PUMP');
  assert.deepEqual(doc.unreadable,[2]);
  assert.equal(doc.standard.revision,'R1');
  const body = {report,version:before.version};
  await assert.rejects(api({pathname,method:'POST',body,readOnly:true}),e => e.status === 403);
  await assert.rejects(api({pathname,method:'POST',body:{...body,report:{...report,project:'other'}}}),e => e.status === 400);
  const {json:result} = await api({pathname,method:'POST',body});
  assert.deepEqual(result.report,report);
  await assert.rejects(api({pathname,method:'POST',body}),e => e.status === 409);
  const opened = openCatalog(dbPath,{seedDemo:false});
  try {
    const second = createApiRouter({catalog:opened,getProject:()=>({name:project})});
    assert.deepEqual((await second({pathname,method:'GET'})).json.report,report);
    assert.deepEqual(opened.tags().map(tag => tag.code).sort(),['M-102','P-001','P-01']);
    assert.equal(pdf.toLinks(report,'3D').events.length,2);
  } finally { opened.close(); }
});

test('PDF review retains selection geometry and excludes draft and proposed corrections from Handover', async () => {
  const pdf = globalThis.EDWallPDF;
  const standard = {Manifest:{project_id:project, revision:2, package_id:'Issue-2'},
    Classes:[{id:'pump',name:'Pump'}],ClassRules:[{class_id:'pump',expression:'^P-[0-9]{3}$'}]};
  const box = [0.02,0.1,0.1,0.05];
  const source = pdf.scan({name,project,standard,sha256:'0'.repeat(64),origin:'3D',
    locations:[{page:1,text:'P-101 P-1O2',boxes:[{at:0,length:5,box}]}]});
  assert.deepEqual(source.documents[0].items[0].box,box);
  const added = pdf.manual(source,0,1,[0.2,0.2,0.4,0.1],'P-109','^P-[0-9]{3}$');
  const reviewer='Engineer', at='2026-12-20T12:00:00.000Z';
  const reviewed = pdf.accept(added,0,reviewer,'Drawing checked');
  assert.equal(L.forHandover(pdf.toLinks(reviewed,'Audit')).events.length,0);
  const decision={author:reviewer,at,action:'correct',suggestion:'P-102',note:'Letter in number'};
  assert.throws(()=>pdf.review(reviewed,0,1,{...decision,action:'confirm'}));
  const resolved = pdf.review(reviewed,0,1,decision);
  assert.throws(()=>pdf.update(resolved,0,{at,reviewer}));
  const done = pdf.update(resolved,0,{seen:[1],at,reviewer});
  assert.throws(()=>pdf.review(done,0,1,decision));
  const clean = pdf.checkedRegistry(done);
  assert.deepEqual(L.rows(clean).map(r=>r.tag),['P-101','P-109']);
  assert.deepEqual(L.forHandover(pdf.toLinks(done,'Audit')),clean);
  assert.ok(!JSON.stringify(clean).includes('P-1O2'));
  const data=await new JSZip().loadAsync(await pdf.workbook(done.documents[0],project,true).arrayBuffer(),{checkCRC32:true});
  assert.match(await data.file('xl/worksheets/sheet3.xml').async('string'),/P-102/);
});
