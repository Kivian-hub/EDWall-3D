import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import JSZip from 'jszip';
import { chromium } from 'playwright-core';
import { nwdWithProperties } from './nwd-properties-fixture.mjs';
import { openCatalog } from '../core/catalog/catalog.mjs';
import { startPortal } from '../server/server.mjs';
import { somaCsv } from '../src/soma-input.js';
import { LOCALES } from '../src/locale-core.js';

const fixture=await JSZip.loadAsync(readFileSync(new URL('./fixtures/published-standard.zip',import.meta.url)));
const expected=JSON.parse(await fixture.file('expected.json').async('string'));
const packageName=revision=>'EDWall-3D-'+revision+'-1.1.0';
const codes=Object.keys(expected.samples.R2);
const primary=codes[0], alternate=codes[1];
const legacyName='Synapse-R1-1.0.0';
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const languages={
  en:{basic:'Basic format 1.0.0',apply:'Apply',close:'Close',activate:'Activate saved edition',history:'Saved editions',
    className:'Standard class',yes:'Compliant',no:'Non-compliant',rules:/^Designation rules?$/,
    repeat:'This edition is already saved',damage:'publication checksum does not match',open:/Open project\.sqlite/},
  ru:{basic:'Базовый формат 1.0.0',apply:'Применить',close:'Закрыть',activate:'Активировать сохранённую редакцию',history:'Сохранённые редакции',
    className:'Класс стандарта',yes:'Соответствует',no:'Не соответствует',rules:/^Правил(?:о|а) обозначения$/,
    repeat:'Эта редакция уже сохранена',damage:'Контрольная сумма публикации не совпадает',open:/Открыть файл project\.sqlite/},
};

async function stagePackage(root,name){
  const csv=join(root,name);
  const xlsx=join(root,name+'.xlsx');
  mkdirSync(csv);
  const zip=await JSZip.loadAsync(await fixture.file(name+'-CSV.zip').async('nodebuffer'));
  for(const entry of Object.values(zip.files)){
    if(!entry.dir) writeFileSync(join(csv,entry.name.split('/').at(-1)),await entry.async('nodebuffer'));
  }
  writeFileSync(xlsx,await fixture.file(name+'.xlsx').async('nodebuffer'));
  return {csv,xlsx};
}

function seed(root,portable){
  const project=join(root,'projects','exchange');
  mkdirSync(project,{recursive:true});
  writeFileSync(join(project,'project.json'),JSON.stringify({name:'Synthetic exchange'}));
  const database=join(project,portable?'project.sqlite':'tags.sqlite');
  const model=nwdWithProperties({pdmsId:primary,extraProperties:[['Synapse_flow',125]]});
  const catalog=openCatalog(database,{seedDemo:false});
  try{
    catalog.importExcel({name:'Register',source:'register.csv',sheet:'CSV',tagColumn:0,headerRow:1,
      headers:['Tag','Class','Synapse_flow'],mapping:{1:'category',2:'extra'},
      rows:codes.map(code=>[code,expected.pumpMapping,125])});
    assert.deepEqual(catalog.tags().map(tag=>tag.code).sort(),[...codes].sort());
    if(!portable){
      const target=join(project,'custom-models','plant.nwd');
      mkdirSync(dirname(target));
      writeFileSync(target,model);
      catalog.models.add('plant.nwd','plant.nwd',model.length);
    }
    catalog.nwdTagMatches.propose([{code:primary,selected:0,count:1,candidates:[{
      model:portable?'mem/plant.nwd':'plant.nwd',size:model.length,id:2,name:'V-101',path:'TestPlant › V-101',
      property:{group:'PDMS',name:'ID',value:primary},geometry:1,revision:sha256(model),
    }]}]);
  } finally { catalog.close(); }
  return {database,model};
}

for(const portable of [false,true]) for(const kind of ['xlsx','csv']){
  const edition=portable?'Portable':'Desktop';
  const language=kind==='xlsx'?'en':'ru';
  const tr=languages[language];
  test(`Published standard 1.1.0 in ${edition} via ${kind.toUpperCase()} (${language})`,{timeout:120000},async t=>{
    const root=mkdtempSync(join(tmpdir(),'published-standard-'));
    const packages=new Map();
    for(const name of [packageName('R1'),packageName('R2'),legacyName]) packages.set(name,await stagePackage(root,name));
    const broken=join(root,'damaged');
    mkdirSync(broken);
    const r2Csv=packages.get(packageName('R2')).csv;
    for(const table of Object.keys(expected.packages[packageName('R2')].rows)){
      const filename=table+'.csv';
      const bytes=readFileSync(join(r2Csv,filename));
      if(table==='StandardSnapshot'){
        const rows=somaCsv(bytes.toString('utf8').replace(/^\uFEFF/,''),filename);
        rows.at(-1)[rows[0].indexOf('payload')]+=' ';
        const corrupted=rows.map(row=>row.map(cell=>'"'+cell.replaceAll('"','""')+'"').join(',')).join('\r\n');
        writeFileSync(join(broken,filename),corrupted);
      }else writeFileSync(join(broken,filename),bytes);
    }

    const {database,model}=seed(root,portable);
    const portal=portable?null:await startPortal({port:0,host:'127.0.0.1',dbPath:join(root,'tags.sqlite')});
    t.after(()=>portal?.close());
    const context=await chromium.launchPersistentContext(join(root,'profile'),{
      channel:process.env.IFC_BROWSER||'msedge',offline:portable,serviceWorkers:'block',
      viewport:{width:1470,height:990},args:['--disable-background-networking','--disable-component-update',
        '--disable-sync','--disable-quic','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--enable-unsafe-swiftshader'],
    });
    t.after(()=>context.close());
    const page=context.pages()[0];
    const origin=portal?.url;
    const external=[],errors=[];
    await context.route(/^https?:/,route=>{
      if(!portable&&new URL(route.request().url()).origin===origin) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(12000);
    const launch=page.locator('#soma-open');
    const dialog=page.locator('.soma-dialog');
    const card=page.locator('#tag-card .soma-card');
    const action=name=>dialog.getByRole('button',{name,exact:true});
    const waitText=(area,query)=>area.getByText(query,{exact:false}).first().waitFor();
    const state=()=>portable?page.evaluate(()=>window.__TECTUM_RUNTIME__.getCatalog().soma.state())
      :page.evaluate(async()=>await (await fetch('api/soma')).json());
    const open=async()=>{
      if(portable){
        await page.locator('#workflow-nav .workflow-advanced > summary').click();
        await page.locator('#workflow-nav .workflow-advanced-menu').getByRole('button',{name:'EDWall-Standard',exact:true}).click();
      }else{
        if(!await launch.isVisible()) await page.locator('#catalog-toggle-data').click();
        await launch.click();
      }
      await dialog.waitFor();
    };
    const choose=name=>dialog.locator(kind==='csv'?'input[webkitdirectory]':'input[accept=".xlsx"]').setInputFiles(packages.get(name)[kind]);
    const apply=async name=>{
      await open();
      await choose(name);
      const spec=expected.packages[name];
      const preview=dialog.locator('.soma-preview');
      await waitText(preview,name===legacyName?'1.0.0':'1.1.0');
      const summary=await preview.locator('h3 + p').innerText();
      assert.ok(summary.includes(name===legacyName?tr.basic:'EDWall-3D 1'),summary);
      assert.doesNotMatch(summary,/Synapse/i);
      const entries=await dialog.locator('tbody tr').evaluateAll(rows=>rows.map(row=>
        [row.dataset.table,row.cells[0].textContent,Number(row.cells[2].textContent)]));
      assert.equal(entries.length,Object.keys(spec.rows).length);
      assert.deepEqual(Object.fromEntries(entries.map(([key,,count])=>[key,count])),spec.rows);
      const changes=dialog.locator('.soma-diff');
      if(await changes.count())await changes.locator('summary').click();
      assert.doesNotMatch(await dialog.innerText(),/[a-f0-9]{32}|StandardSnapshot|ClassRules|package_id|somaField\.|undefined/);
      for(const [key,label] of entries){
        assert.ok(label?.trim());
        assert.equal(label,LOCALES[language]['somaTable.'+key]);
      }
      await action(tr.apply).click();
      await dialog.waitFor({state:'hidden'});
      assert.equal((await state()).active,spec.packageId);
    };
    const openPortable=async(file,button)=>{
      const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:button}).click()]);
      await picker.setFiles(file);
      await page.locator('#portable-project-dialog').waitFor({state:'hidden'});
      await page.waitForFunction(()=>window.__TECTUM_RUNTIME__?.isReady);
    };
    const selectTag=async code=>{
      if(!await page.locator('#search').isVisible()) await page.locator('#catalog-toggle-search').click();
      await page.locator('#search').fill(code.trim());
      const value=code.replaceAll('\n','\\a ');
      await page.locator('button.tag-button[data-soma-tag="'+value+'"]:visible').first().click();
      await page.waitForFunction(tag=>window.__TECTUM_SCENE_DIAGNOSTICS__?.activeTag===tag,code);
      await card.waitFor();
    };
    const maskStatus=text=>page.waitForFunction(wanted=>
      document.querySelector('#tag-card .soma-class + label + p')?.firstChild?.textContent===wanted,text);
    const chooseChild=async()=>{
      await card.getByLabel(tr.className,{exact:true}).selectOption(expected.child);
      await card.locator('.soma-class').filter({hasText:'Насос 2 · CHILD'}).waitFor();
      assert.equal(await card.getByLabel(tr.className,{exact:true}).inputValue(),expected.child);
    };
    const rules=async count=>{
      const details=card.locator('details').filter({has:page.getByText(tr.rules)});
      await details.locator('summary').click();
      assert.equal(await details.locator('code').count(),count);
      const origins=(await details.locator('p').allTextContents()).filter(text=>text.includes('Насос'));
      assert.equal(origins.length,count);
      if(count===2) assert.ok(origins[1].startsWith('Alternate designation'));
      assert.doesNotMatch(await details.innerText(),/[a-f0-9]{32}/);
    };
    async function assertSnapshot(revision){
      const current=await state();
      const name=packageName(revision);
      const bytes=Buffer.from(current.data.StandardSnapshot.map(chunk=>chunk.payload).join(''));
      assert.equal(current.active,expected.packages[name].packageId);
      assert.deepEqual(bytes,await fixture.file(name+'-snapshot.json').async('nodebuffer'));
      return current;
    }

    await page.goto(portable?pathToFileURL(process.env.IFC_PORTABLE_HTML||resolve('dist-portable/index.html')).href:origin+'/projects/exchange/');
    if(portable){
      await openPortable(database,languages.en.open);
      await page.setInputFiles('#ifc-upload-input',{name:'plant.nwd',mimeType:'application/octet-stream',buffer:model});
    }
    await page.waitForFunction(()=>!document.getElementById('soma-open').disabled);
    if(language==='ru') await page.locator('#header-utilities .language-switch').click();
    assert.equal(await page.locator('html').getAttribute('lang'),language);

    // A close event is queued. Opening the next dialog in the same frame
    // must not let that old event empty the new controls.
    await open();
    await dialog.evaluate(d=>new Promise(resolve=>{
      d.addEventListener('close',()=>requestAnimationFrame(()=>resolve()),{once:true});
      d.close();
      document.getElementById('soma-open').click();
    }));
    assert.equal(await dialog.locator('.soma-lead').count(),1);
    await action(tr.close).click();
    await dialog.waitFor({state:'hidden'});
    await apply(packageName('R1'));
    await selectTag(primary);
    await maskStatus(tr.yes);
    await rules(1);
    await page.waitForFunction(()=>window.__TECTUM_SCENE_DIAGNOSTICS__?.picked===1);
    if(!portable&&kind==='xlsx'){
      // Hold the first saved response while the operator switches tags and assigns the next class.
      const savedFirst=Promise.withResolvers();
      const releaseFirst=Promise.withResolvers();
      const routeChoice='**/api/soma/choose';
      const holdFirst=async route=>{
        const first=await route.fetch();
        savedFirst.resolve(first.status());
        await releaseFirst.promise;
        await route.fulfill({response:first});
      };
      await context.route(routeChoice,holdFirst,{times:1});
      try {
        await card.getByLabel(tr.className,{exact:true}).selectOption(expected.child);
        assert.equal(await savedFirst.promise,200);
        await selectTag(alternate);
        await maskStatus(tr.no);
        await card.getByLabel(tr.className,{exact:true}).selectOption(expected.child);
      } finally { releaseFirst.resolve(); }
      await card.locator('.soma-class').filter({hasText:'Насос 2 · CHILD'}).waitFor();
      assert.deepEqual((await state()).choices.map(choice=>choice.code).sort(),[primary,alternate].sort());
    }else{
      await chooseChild();
      await maskStatus(tr.yes);
      await rules(1);
      await selectTag(alternate);
      await maskStatus(tr.no);
      if(portable&&kind==='xlsx'){
        // Keep a legitimate project save in progress while the user assigns the next class.
        await page.evaluate(()=>{
          const runtime=window.__TECTUM_RUNTIME__;
          const original=runtime.store.flushSave;
          const entered=Promise.withResolvers();
          const resume=Promise.withResolvers();
          runtime.store.flushSave=(...args)=>{
            runtime.store.flushSave=original;
            entered.resolve();
            return resume.promise.then(()=>original(...args));
          };
          const save=runtime.saveNow();
          window.finishFixtureSave=()=>{resume.resolve();return save;};
          return entered.promise;
        });
        try { await card.getByLabel(tr.className,{exact:true}).selectOption(expected.child); }
        finally { await page.evaluate(()=>window.finishFixtureSave()); }
        await card.locator('.soma-class').filter({hasText:'Насос 2 · CHILD'}).waitFor();
      }else await chooseChild();
      await maskStatus(tr.no);
    }

    // A reset after commit must reconcile the current package once. It must
    // never be described as a rollback or silently send a second write.
    const dropReply=async action=>{
      const statuses=[];
      const path='**/api/soma/'+action;
      const lose=async route=>{
        const response=await route.fetch();
        statuses.push(response.status());
        await route.abort('connectionreset');
      };
      await context.route(path,lose);
      return async message=>{
        await page.locator('#portal-toast').filter({hasText:message}).waitFor();
        await context.unroute(path,lose);
        assert.deepEqual(statuses,[200]);
        assert.doesNotMatch(await page.locator('body').innerText(),/Failed to fetch|Previous state kept|Сохранено прежнее состояние/);
      };
    };
    const applied=!portable&&await dropReply('apply');
    await apply(packageName('R2'));
    if(applied)await applied(language==='ru'?/Сервер подтвердил.*R2/:/server confirms.*R2/);
    if(portable){
      const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#portable-backup-quick').click()]);
      const backup=join(root,'R2.edwall.zip');
      await download.saveAs(backup);
      await page.reload();
      await openPortable(backup,tr.open);
    }else await page.reload();
    await page.waitForFunction(()=>document.getElementById('soma-open').textContent.includes('R2'));
    assert.equal(await page.locator('html').getAttribute('lang'),language);
    const saved=await assertSnapshot('R2');

    await selectTag(primary);
    await maskStatus(tr.yes);
    await rules(2);
    await selectTag(alternate);
    await maskStatus(tr.yes);
    await rules(2);
    const cleared=!portable&&await dropReply('choose');
    await card.getByLabel(tr.className,{exact:true}).selectOption('');
    await card.locator('.soma-class').filter({hasText:'Насос · PUMP'}).waitFor();
    if(cleared){
      await cleared(language==='ru'?/сохранён ваш выбор/:/saved selection matches your choice/);
      assert(!(await state()).choices.some(c=>c.code===alternate && c.field===''));
    }
    await maskStatus(tr.yes);
    await rules(2);
    for(const code of codes.slice(2)){
      await selectTag(code);
      await maskStatus(tr.no);
    }

    const beforeRepeat=await state();
    await open();
    await choose(packageName('R2'));
    await waitText(dialog.locator('[role=status]'),tr.repeat);
    assert.equal(await action(tr.apply).isDisabled(),true);
    await action(tr.close).click();
    assert.deepEqual(await state(),beforeRepeat);

    await open();
    await dialog.locator('input[webkitdirectory]').setInputFiles(broken);
    await waitText(dialog.locator('[role=status]'),tr.damage);
    assert.doesNotMatch(await dialog.innerText(),/StandardSnapshot|[0-9a-f]{32}/);
    assert.equal(await action(tr.apply).isDisabled(),true);
    await action(tr.close).click();
    assert.deepEqual(await state(),beforeRepeat);

    await open();
    await dialog.getByLabel(tr.history,{exact:true}).selectOption(expected.packages[packageName('R1')].packageId);
    await action(tr.activate).click();
    await dialog.waitFor({state:'hidden'});
    const restored=await assertSnapshot('R1');
    assert.deepEqual(restored.editions,saved.editions);
    assert.equal(restored.history.length,3);
    await selectTag(alternate);
    await maskStatus(tr.no);
    await selectTag(primary);
    await maskStatus(tr.yes);
    await page.waitForFunction(()=>window.__TECTUM_SCENE_DIAGNOSTICS__?.picked===1);
    await apply(legacyName);
    const legacy=(await state()).data;
    assert.equal(legacy.StandardSnapshot,undefined);
    assert.equal(legacy.Manifest[0].profile,'Synapse');
    assert.equal(legacy.Manifest[0].profile_version,'1');
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
  });
}

test('Portable receives a validated edition once and keeps activation explicit', {timeout:60000}, async t=>{
  const dir=mkdtempSync(join(tmpdir(),'portable-channel-'));
  const file=process.env.IFC_PORTABLE_HTML || resolve('release','EDWall-3D-Portable','EDWall-3D.html');
  const book=await fixture.file(packageName('R2')+'.xlsx').async('nodebuffer');
  const sha256=createHash('sha256').update(book).digest('hex');
  const sender=join(dir,'Standard.html');
  writeFileSync(sender,'<!doctype html><button>Send</button>');
  const browser=await chromium.launch({channel:process.env.IFC_BROWSER||'msedge',
    args:['--disable-background-networking','--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']});
  t.after(()=>browser.close());
  const context=await browser.newContext({offline:true,serviceWorkers:'block'});
  const page=await context.newPage();
  await page.goto(pathToFileURL(sender).href);
  for(const revision of ['R1','R2']){
    await page.evaluate(({url,encoded,sha256,project,revision})=>{
      window.receipt=null;
      document.querySelector('button').onclick=()=>{
        const nonce=crypto.randomUUID().replaceAll('-','');
        const child=window.open(url+'?lang=en#edwall-standard='+nonce);
        window.onmessage=e=>{
          if(e.source!==child||e.data?.nonce!==nonce||e.data.receiver!=='3D')return;
          const [port]=e.ports;
          port.onmessage=({data})=>{window.receipt=data;port.close();};
          const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer;
          port.postMessage({type:'edwall.portable.send.v1',sender:'Standard',receiver:'3D',
            nonce,bytes,sha256,standard:{project,revision},count:23},[bytes]);
        };
      };
    },{url:pathToFileURL(file).href,encoded:book.toString('base64'),sha256,project:expected.project,revision});
    const [child]=await Promise.all([context.waitForEvent('page'),page.click('button')]);
    await page.waitForFunction(()=>window.receipt);
    const receipt=await page.evaluate(()=>window.receipt);
    assert.equal(receipt.status,revision==='R2'?'received':'rejected');
    assert.equal(receipt.count,revision==='R2'?23:0);
    assert.equal(receipt.sha256,sha256);
    assert.equal(await child.evaluate(()=>window.opener),null);
    assert.equal(new URL(child.url()).hash,'');
    assert.ok(!await child.evaluate(()=>window.__TECTUM_RUNTIME__.getCatalog().soma.state().active));
    assert.equal(await child.locator('.soma-dialog > button').isEnabled(),revision==='R2');
    await child.keyboard.press('Escape');
    await child.locator('.soma-dialog').waitFor({state:'hidden'});
    await child.click('#portable-project-btn');
    await child.click('#portable-history-open');
    const history=child.locator('#portable-history');
    assert.equal(await history.locator('section').count(),revision==='R2'?1:0);
    if(revision==='R2'){
      await history.getByText('View receipt').click();
      assert.ok((await history.innerText()).includes(sha256));
    }
    await child.close();
  }
});
