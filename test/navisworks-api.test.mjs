import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { startPortal } from '../server/server.mjs';
import { resolveNwcioConverter } from '../server/nwcio-convert.mjs';

// Синтетический NWC (куб 2×2×2, 12 треугольников, узел V-101 с GUID),
// созданный NwcDocumentBuilder из NwcIO 0.19.0 — не содержит данных Autodesk.
const sampleNwc = fileURLToPath(new URL('./fixtures/sample.nwc', import.meta.url));

const BOX_IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('box.ifc','2026-01-01T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0000000000000000000001',#2,'P',$,$,$,$,(#10),#7);
#2=IFCOWNERHISTORY(#3,#6,$,.NOCHANGE.,$,$,$,0);
#3=IFCPERSONANDORGANIZATION(#4,#5,$);
#4=IFCPERSON($,'U',$,$,$,$,$);
#5=IFCORGANIZATION($,'O',$,$,$);
#6=IFCAPPLICATION(#5,'1','A','A');
#7=IFCUNITASSIGNMENT((#8,#9));
#8=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#9=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#10=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#11,$);
#11=IFCAXIS2PLACEMENT3D(#12,$,$);
#12=IFCCARTESIANPOINT((0.,0.,0.));
#19=IFCCARTESIANPOINT((1.,2.,3.));
#20=IFCAXIS2PLACEMENT3D(#19,$,$);
#21=IFCLOCALPLACEMENT($,#20);
#22=IFCSITE('0000000000000000000002',#2,'S',$,$,#21,$,$,.ELEMENT.,$,$,$,$,$);
#23=IFCRELAGGREGATES('0000000000000000000003',#2,$,$,#1,(#22));
#30=IFCRECTANGLEPROFILEDEF(.AREA.,$,#31,2.,2.);
#31=IFCAXIS2PLACEMENT2D(#32,$);
#32=IFCCARTESIANPOINT((0.,0.));
#33=IFCDIRECTION((0.,0.,1.));
#34=IFCEXTRUDEDAREASOLID(#30,#11,#33,2.);
#35=IFCSHAPEREPRESENTATION(#10,'Body','SweptSolid',(#34));
#36=IFCPRODUCTDEFINITIONSHAPE($,$,(#35));
#37=IFCBUILDINGELEMENTPROXY('0000000000000000000005',#2,'Box-01',$,$,#21,#36,$);
#38=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000004',#2,$,$,(#37),#22);
ENDSEC;
END-ISO-10303-21;`;

const FAKE_CONVERTER = `
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
writeFileSync(args[args.length - 3], ${JSON.stringify(BOX_IFC)});
`;

const NW_BYTES = Buffer.from('#LcUStream-V1.1 binary double release C lichunk-008\n', 'latin1');

test('Server API принимает NWD/NWF, конвертирует в P3DM и удаляет промежуточный IFC', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-nwd-'));
  const dbPath = join(dir, 'tags.sqlite');
  const fakeScript = join(dir, 'fake-nwcio.mjs');
  await writeFile(fakeScript, FAKE_CONVERTER, 'utf8');
  const prevEnv = process.env.NWCIO_PATH;
  process.env.NWCIO_PATH = fakeScript;
  const portal = await startPortal({ port: 0, dbPath, host: '127.0.0.1' });

  try {
    const upRes = await fetch(portal.url + '/api/models', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Model-Name': encodeURIComponent('plant-unit-01.nwd')
      },
      body: NW_BYTES
    });
    assert.equal(upRes.status, 201);
    const uploaded = await upRes.json();
    assert.equal(uploaded.format, 'nwd');

    let status = uploaded;
    for (let i = 0; i < 100; i++) {
      status = await (await fetch(portal.url + `/api/models/${uploaded.id}/status`)).json();
      if (status.meshStatus === 'ready' || status.meshStatus === 'error') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(status.meshStatus, 'ready', status.meshError || 'mesh preprocess failed');
    assert.equal(status.elementCount, 1);
    assert.ok(status.triangleCount > 0);

    const meshRes = await fetch(portal.url + status.meshUrl);
    assert.equal(meshRes.status, 200);
    const raw = Buffer.from(await meshRes.arrayBuffer());
    const p3dm = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
    assert.equal(p3dm.subarray(0, 4).toString('ascii'), 'P3DM');

    const intermediateIfc = join(dir, 'mesh-cache', status.meshFilename + '.ifc');
    assert.equal(existsSync(intermediateIfc), true);

    const nwfRes = await fetch(portal.url + '/api/models', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Model-Name': encodeURIComponent('federation.nwf')
      },
      body: NW_BYTES
    });
    assert.equal(nwfRes.status, 201);
    assert.equal((await nwfRes.json()).format, 'nwf');

    const badRes = await fetch(portal.url + '/api/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Model-Name': 'junk.bin' },
      body: Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])
    });
    assert.equal(badRes.status, 400);
    assert.ok((await badRes.json()).error.includes('Navisworks'));

    const delRes = await fetch(portal.url + `/api/models/${uploaded.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(existsSync(intermediateIfc), false);
  } finally {
    await portal.close();
    if (prevEnv === undefined) delete process.env.NWCIO_PATH;
    else process.env.NWCIO_PATH = prevEnv;
    await rm(dir, { recursive: true, force: true });
  }
});

test('реальный конвертер NwcIO открывает NWC через API портала', { skip: process.env.EDWALL_REQUIRE_NWCIO !== '1' && (!resolveNwcioConverter() || !existsSync(sampleNwc)) }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-nwc-real-'));
  const dbPath = join(dir, 'tags.sqlite');
  const prevEnv = process.env.NWCIO_PATH;
  delete process.env.NWCIO_PATH;
  assert.ok(resolveNwcioConverter(), 'Required NwcIO runtime not present');
  const portal = await startPortal({ port: 0, dbPath, host: '127.0.0.1' });

  try {
    const upRes = await fetch(portal.url + '/api/models', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Model-Name': encodeURIComponent('sample.nwc')
      },
      body: await readFile(sampleNwc)
    });
    assert.equal(upRes.status, 201);
    const uploaded = await upRes.json();
    assert.equal(uploaded.format, 'nwc');

    let status = uploaded;
    for (let i = 0; i < 150; i++) {
      status = await (await fetch(portal.url + `/api/models/${uploaded.id}/status`)).json();
      if (status.meshStatus === 'ready' || status.meshStatus === 'error') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(status.meshStatus, 'ready', status.meshError || 'mesh preprocess failed');
    assert.equal(status.elementCount, 1);
    assert.equal(status.triangleCount, 12);
    const ifc = await readFile(join(dir, 'mesh-cache', status.meshFilename + '.ifc'), 'utf8');
    assert.match(ifc, /FILE_SCHEMA.*IFC4/);
    assert.match(ifc, /IFCBUILDINGELEMENTPROXY\(.*'BoxMesh'/);
    assert.match(ifc, /'TriangleCount'.*IFCINTEGER\(12\)/);
    assert.match(ifc, /'VertexCount'.*IFCINTEGER\(8\)/);
    assert.deepEqual(Buffer.from(await (await fetch(portal.url + uploaded.url)).arrayBuffer()), await readFile(sampleNwc));
  } finally {
    await portal.close();
    if (prevEnv !== undefined) process.env.NWCIO_PATH = prevEnv;
    await rm(dir, { recursive: true, force: true });
  }
});
test('Disabled NwcIO retains the original and explains manual conversion in EN and RU', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'portal-no-nwcio-'));
  const previous = process.env.NWCIO_ENABLED;
  process.env.NWCIO_ENABLED = '0';
  t.after(async () => {
    if (previous === undefined) delete process.env.NWCIO_ENABLED;
    else process.env.NWCIO_ENABLED = previous;
    await rm(dir, { recursive: true, force: true });
  });
  assert.equal(resolveNwcioConverter(), null);
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite'), host: '127.0.0.1' });
  try {
    const source = await readFile(sampleNwc);
    const upload = await fetch(portal.url + '/api/models', {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Model-Name': 'sample.nwc' },
      body: source
    });
    assert.equal(upload.status, 201);
    const model = await upload.json();
    const statusPath = '/api/models/' + model.id + '/status';
    let status = model;
    for (let i = 0; i < 150 && !['ready', 'error'].includes(status.meshStatus); i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      status = await (await fetch(portal.url + statusPath)).json();
    }
    assert.equal(status.meshStatus, 'error');
    for (const [locale, retained] of [['en-US', 'The original file is unchanged'], ['ru-RU', 'Исходный файл не изменён']]) {
      const read = async path => (await fetch(portal.url + path, { headers: { 'Accept-Language': locale } })).json();
      const { models } = await read('/api/models');
      const messages = [(await read(statusPath)).meshError, models.find(item => item.id === model.id).meshError, (await read(status.meshUrl)).error];
      assert.ok(messages.every(message => message === messages[0] && message.includes('NwcIO') && message.includes('IFC') && message.includes(retained)));
      assert.doesNotMatch(messages[0], /NWCIO_PATH|runtime[\\/]|\.mjs|[A-Z]:\\|\b(?:Error|undefined)\b/);
    }
    assert.deepEqual(Buffer.from(await (await fetch(portal.url + model.url)).arrayBuffer()), source);
    assert.equal(existsSync(join(dir, 'mesh-cache', status.meshFilename + '.ifc')), false);
  } finally {
    await portal.close();
  }
});

test('NWD coverage is resolved on the server before opening the viewer and invalidated on revision', async () => {
  const { mkdir, copyFile } = await import('node:fs/promises');
  const { openNodeDatabase } = await import('../core/db/node-db.mjs');
  const { createCatalog } = await import('../core/catalog/catalog-core.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'portal-nwd-coverage-'));
  const project = join(dir, 'projects', 'plant');
  const models = join(project, 'custom-models');
  await mkdir(models, { recursive: true });
  await writeFile(join(project, 'project.json'), JSON.stringify({ name: 'Plant' }));
  const model = join(models, 'source.nwd');
  const fixture = new URL('./fixtures/native-sample.nwc', import.meta.url);
  await copyFile(fixture, model);
  const db = openNodeDatabase(join(project, 'tags.sqlite'));
  const catalog = createCatalog(db);
  const insert = db.prepare("INSERT INTO tags(code,ifc_name,ifc_class,category,storey,module,pbs,discipline,attributes_json) VALUES (?,'','','Точное','','','','',?)");
  insert.run('PUMP-01', JSON.stringify({'Ветка NWD':'TestPlant','Имя объекта в NWD':'V-101'}));
  insert.run('V-101', '{}');
  for (let i = 0; i < 505; i++) insert.run('MISSING-' + i, '{}');
  catalog.models.add('Plant.nwd', 'source.nwd', (await readFile(model)).length);
  catalog.close();
  const portal = await startPortal({ port: 0, dbPath: join(dir,'tags.sqlite'), host: '127.0.0.1' });
  try {
    const get = () => fetch(portal.url + '/projects/plant/api/quality').then(r => r.json());
    const first = await get();
    assert.equal(first.with3d, 2);
    assert.equal(first.without3dCount, 505);
    assert.equal(first.without3d.length, 505);
    assert.equal(first.unverifiedCount, 0);
    const { default: readXlsxFile } = await import('read-excel-file/node');
    const exportRows = async codes => {
      const response = await fetch(portal.url + '/projects/plant/api/export/tags.xlsx', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codes })
      });
      assert.equal(response.status, 200);
      const [{ data }] = await readXlsxFile(Buffer.from(await response.arrayBuffer()));
      const [headers, ...rows] = data;
      return rows.map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
    };
    const missing = await exportRows(first.without3d.map(t => t.code));
    assert.equal(missing.length, 505);
    assert.deepEqual(new Set(missing.map(r => r.Тег)), new Set(first.without3d.map(t => t.code)));
    assert.ok(missing.every(r => r['3D'] === 'Нет'));
    assert.equal((await exportRows(['PUMP-01']))[0]['3D'], 'Да');
    await writeFile(model, Buffer.from('unreadable revision'));
    const next = await get();
    assert.equal(next.with3d, 0);
    assert.equal(next.unverifiedCount, 507);
    assert.equal(next.without3dCount, 0);
    assert.equal((await exportRows(['PUMP-01']))[0]['3D'], 'Не проверено');
  } finally {
    await portal.close();
    await rm(dir, {recursive:true,force:true});
  }
});

test('revision comparison hashes the actual files and applies only the chosen editions', async t => {
  const { mkdir, copyFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const { openNodeDatabase } = await import('../core/db/node-db.mjs');
  const { createCatalog } = await import('../core/catalog/catalog-core.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'portal-revisions-'));
  const project = join(dir, 'projects', 'example');
  const models = join(project, 'custom-models');
  await mkdir(models, {recursive:true});
  await writeFile(join(project, 'project.json'), JSON.stringify({name:'Example'}));
  const fixture = new URL('./fixtures/native-sample.nwc', import.meta.url);
  const sample = await readFile(fixture);
  const digest = createHash('sha256').update(sample).digest('hex');
  const db = openNodeDatabase(join(project, 'tags.sqlite'));
  const cat = createCatalog(db);
  db.prepare("INSERT INTO tags(code,ifc_name,ifc_class,category,storey,module,pbs,discipline,attributes_json) VALUES ('V-101','','','','','','','','{}')").run();
  for (const filename of ['a.nwd','b.nwd','unrelated.nwd']) {
    await copyFile(fixture, join(models,filename));
    cat.models.add(filename, filename, sample.length);
  }
  cat.close();
  const portal = await startPortal({port:0,host:'127.0.0.1',dbPath:join(dir,'tags.sqlite')});
  t.after(async () => { await portal.close(); await rm(dir,{recursive:true,force:true}); });
  const call = (path, body, method='POST') => fetch(portal.url+'/projects/example/api/'+path, body ? {
    method, headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  } : {});
  const pair = {beforeModel:'a.nwd',afterModel:'b.nwd'};
  const cmp = await call('nwd-revisions/compare', pair);
  assert.equal(cmp.status,200);
  const report = await cmp.json();
  assert.equal(report.before.sha256,digest);
  assert.equal(report.after.sha256,digest);
  assert.equal(report.rows[0].status,'unchanged');
  assert.equal((await (await call('nwd-revisions')).json()).report,null);
  const apply = {...pair,beforeHash:digest,afterHash:digest,comparisonId:report.comparisonId};
  assert.equal((await call('nwd-revisions/apply',{...apply,afterHash:'0'.repeat(64)})).status,409);
  const applied = await (await call('nwd-revisions/apply',apply)).json();
  assert.ok(applied.reportId);
  const binding = (await (await call('tags')).json()).tags[0].nwdBindings[0];
  assert.equal(binding.revision,digest);
  assert.deepEqual(binding.models,['a.nwd','b.nwd']);
  assert.equal((await (await call('quality')).json()).with3d,1);
  const decision = {code:'V-101',reportId:applied.reportId,version:applied.version,afterHash:digest,ids:[],action:'revoke',reason:'Проверка изменения узла'};
  assert.equal((await call('nwd-revisions/decision',decision,'PUT')).status,200);
  assert.equal((await (await call('nwd-revisions')).json()).report.rows[0].status,'review');
  const candidate={model:'a.nwd',size:sample.length,revision:digest,id:2,name:'V-101',path:'TestPlant › V-101',geometry:1};
  const wrong={...candidate,path:'Wrong › V-101'};
  assert.equal((await call('nwd-tag-matches',{matches:[{code:'V-101',count:1,selected:null,candidates:[wrong]}]})).status,200);
  assert.equal((await call('nwd-tag-matches',{code:'V-101',candidate:wrong},'PUT')).status,409);
  assert.equal((await call('nwd-tag-matches',{matches:[{code:'V-101',count:1,selected:null,candidates:[candidate]}]})).status,200);
  const bulk = ref => call('nwd-tag-matches',{action:'confirmMany',items:[{code:'V-101',candidate:ref}]},'PUT');
  assert.equal((await bulk(wrong)).status,409);
  assert.equal((await bulk({...candidate,revision:'0'.repeat(64)})).status,409);
  assert.equal((await bulk(candidate)).status,200);
  assert.equal((await bulk(candidate)).status,409);
  assert.equal((await call('nwd-tag-matches',{code:'V-101',candidate,action:'revoke',reason:'Ветка изменена'},'PUT')).status,200);
  assert.equal((await call('nwd-tag-matches',{code:'V-101',candidate,action:'reject',reason:'Другой объект'},'PUT')).status,200);
  const history=(await (await call('nwd-tag-matches')).json()).matches[0].history;
  assert.deepEqual(history.map(h=>h.action),['confirm','revoke','reject']);
  assert.equal((await call('nwd-tag-matches',{code:'V-101',candidate},'PUT')).status,409);
  assert.equal((await call('nwd-revisions/compare',{...pair,beforeModel:'../a.nwd'})).status,404);
  const independent = (await (await call('models')).json()).models.find(m => m.filename==='unrelated.nwd');
  assert.equal((await (await call('quality')).json()).with3d,1, 'unrelated current model remains selectable');
  assert.equal((await fetch(portal.url+'/projects/example/api/models/'+independent.id,{method:'DELETE'})).status,200);
  assert.equal((await (await call('quality')).json()).unverifiedCount,1,'revoked target does not fall back to A');
  assert.equal((await call('nwd-revisions/apply',apply)).status,200);
  assert.equal((await (await call('nwd-revisions')).json()).report.rows[0].status,'review');
});

test('persistent project search finds NWD properties and names with every layer closed', async t => {
  const { mkdir } = await import('node:fs/promises');
  const { openNodeDatabase } = await import('../core/db/node-db.mjs');
  const { createCatalog } = await import('../core/catalog/catalog-core.mjs');
  const { nwdWithProperties } = await import('./nwd-properties-fixture.mjs');
  const dir = await mkdtemp(join(tmpdir(),'portal-search-index-'));
  const project = join(dir,'projects','index');
  const models = join(project,'custom-models');
  await mkdir(models,{recursive:true});
  await writeFile(join(project,'project.json'),JSON.stringify({name:'Index'}));
  const file=join(models,'alpha.nwd');
  const bytes=nwdWithProperties({pdmsId:'=67130538/3014',linkedBranchDepth:1});
  await writeFile(file,bytes);
  const db=openNodeDatabase(join(project,'tags.sqlite'));
  const catalog=createCatalog(db);
  catalog.models.add('Сборка А','alpha.nwd',bytes.length);
  catalog.close();
  const options={port:0,host:'127.0.0.1',dbPath:join(dir,'tags.sqlite')};
  let portal=await startPortal(options);
  t.after(async()=>{await portal.close(); await rm(dir,{recursive:true,force:true});});
  const search=async (q,extra={})=>{
    for(let i=0;i<300;i++){
      const response=await fetch(portal.url+'/projects/index/api/nwd-search?'+new URLSearchParams({q,...extra}));
      assert.equal(response.status,200);
      const result=await response.json();
      assert.ok(!result.models.some(m=>m.status==='error'), JSON.stringify(result.models));
      if(result.complete) return result;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    throw new Error('Index not ready');
  };
  const prop=await search('67130538/3014');
  assert.equal(prop.total,2);
  assert.equal(prop.items[0].field,'PDMS / ID');
  assert.equal(prop.items[0].value,'=67130538/3014');
  assert.match(prop.items[0].revision,/^[a-f0-9]{64}$/);
  assert.deepEqual(prop.items.map(r=>r.id),[2,5]);
  assert.equal((await search('V‑101')).total,2);
  assert.equal((await search('lant')).total,2);
  assert.equal((await search('#2')).items[0].name,'V-101');
  assert.equal((await search('does-not-exist')).total,0);
  assert.equal((await search('сталь')).total,0);
  assert.equal((await search('67130538/3014',{offset:'1',limit:'1'})).items[0].id,5);
  await portal.close(); portal=await startPortal(options);
  const reopened=await search('67130538/3014');
  assert.equal(reopened.models[0].cache,'disk');
  const oldHash=reopened.items[0].revision;
  await writeFile(file,nwdWithProperties({pdmsId:'=67130538/3015',linkedBranchDepth:1}));
  assert.equal((await search('67130538/3014')).total,0);
  const changed=await search('67130538/3015');
  assert.equal(changed.total,2);
  assert.notEqual(changed.items[0].revision,oldHash);
});

test('search serves a finished layer during a slow build and ranks exact hits across files and pages', async () => {
  const {createNwdSearchService}=await import('../core/nwd/nwd-search-service.mjs');
  let release;
  const slow=new Promise(resolve=>{release=resolve;});
  let entered;
  const building=new Promise(resolve=>{entered=resolve;});
  const models=['a.nwd','b.nwd'].map(filename=>({filename,stamp:1}));
  const rows=[
    Array.from({length:60},(_,i)=>({id:i+1,rank:3})),
    [{id:1,rank:1},{id:2,rank:3}]
  ];
  const service=createNwdSearchService(async()=>models,async(source)=>{
    if(source.filename==='b.nwd'){entered();await slow;}
    return {revision:source.filename,nodes:60,properties:0};
  },async(source,q,offset,limit)=>{
    const hits=rows[source.model==='a.nwd'?0:1];
    return {total:hits.length,items:hits.slice(offset,offset+limit),
      counts:[0,1,2,3].map(rank=>hits.filter(h=>h.rank===rank).length)};
  });
  const query=(offset=0,limit=50)=>service.search(new URLSearchParams({q:'V-101',offset,limit}));
  try {
    await query();
    await building;
    const partial=await query();
    assert.equal(partial.complete,false);
    assert.equal(partial.total,60);
    assert.equal(partial.models[1].status,'building');
    release();
    await new Promise(resolve=>setImmediate(resolve));
    const first=await query();
    assert.equal(first.complete,true);
    assert.equal(first.total,62);
    assert.equal(first.items[0].model,'b.nwd');
    assert.equal(first.items[49].id,49);
    assert.deepEqual((await query(59,3)).items.map(h=>[h.model,h.id]),[['a.nwd',59],['a.nwd',60],['b.nwd',2]]);
  } finally {release();service.close();}
});

test('an obsolete single-dictionary cache is rebuilt even when source SHA and file size match',async t=>{
  const {createHash}=await import('node:crypto');
  const {mkdir,readFile}=await import('node:fs/promises');
  const {createServerNwdSearch}=await import('../core/nwd/nwd-search-server.mjs');
  const {nwdWithProperties}=await import('./nwd-properties-fixture.mjs');
  const root=await mkdtemp(join(tmpdir(),'nwd-old-index-'));
  const models=join(root,'models'),cache=join(root,'cache');
  await mkdir(models);
  const bytes=nwdWithProperties({pdmsId:'=67130538/3014'});
  await writeFile(join(models,'plant.nwd'),bytes);
  const revision=createHash('sha256').update(bytes).digest('hex');
  const catalog={models:{list:()=>[{filename:'plant.nwd',name:'Plant'}]}};
  let service=createServerNwdSearch(catalog,models,cache);
  t.after(async()=>{service.close();await rm(root,{recursive:true,force:true});});
  const find=async()=>{
    for(let i=0;i<100;i++){
      const result=await service.search(new URLSearchParams({q:'67130538/3014'}));
      if(result.complete || result.models.some(m=>m.error)) return result;
      await new Promise(r=>setTimeout(r,20));
    }
    throw new Error('Индекс не готов');
  };
  assert.equal((await find()).total,1);
  service.close();
  const file=join(cache,'nwd-search-v1-'+revision+'.bin');
  const previous=await readFile(file),size=previous.readUInt32LE(8);
  const meta=JSON.parse(previous.toString('utf8',16,16+size));
  meta.blocks=[meta.blocks.reduce((sum,n)=>sum+n,0)];
  const shorter=Buffer.from(JSON.stringify(meta));
  previous.fill(0x20,16,16+size);
  shorter.copy(previous,16);
  await writeFile(file,previous);
  service=createServerNwdSearch(catalog,models,cache);
  const restored=await find();
  assert.equal(restored.total,1);
  assert.equal(restored.models[0].cache,'built');
});
