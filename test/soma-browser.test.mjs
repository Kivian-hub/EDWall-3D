import {createHash} from 'node:crypto';
import {nwdWithProperties} from './nwd-properties-fixture.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium} from 'playwright-core';
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import JSZip from 'jszip';
import {startPortal} from '../server/server.mjs';
import {openCatalog} from '../core/catalog/catalog.mjs';

const kit=await JSZip.loadAsync(readFileSync(new URL('./fixtures/soma-demo.zip',import.meta.url)));
for(const portable of [false,true])test('Soma DEMO-02 in '+(portable?'Portable offline':'Desktop'),{timeout:110000},async t=>{
  const mode=portable?'portable':'desktop';
  const root=mkdtempSync(join(tmpdir(),'soma-'+mode+'-'));
  const project=join(root,'projects','soma');
  mkdirSync(project,{recursive:true});
  writeFileSync(join(project,'project.json'),JSON.stringify({name:'Проверка Soma'}));
  const database=join(project,portable?'project.sqlite':'tags.sqlite');
  const c=openCatalog(database,{seedDemo:false});
  c.importExcel({name:'Замер А',source:'Замер А.xlsx',sheet:'Факт',tagColumn:0,headerRow:1,
    headers:['Тег','Класс','Tectum-FLOW','Зона монтажа'],mapping:{1:'category',2:'extra',3:'extra'},
    rows:[['1140-UP-001','Tectum-T-PUMP',125,'Север'],['1140-UX-001','Tectum-T-PUMP',120,'Юг'],['1140-UP-002','PUMP',110,'Запад']]});
  const sample=nwdWithProperties({pdmsId:'1140-UP-001',extraProperties:[['Tectum-FLOW',128]]});
  if(!portable){
    mkdirSync(join(project,'custom-models'));
    writeFileSync(join(project,'custom-models','plant.nwd'),sample);
    c.models.add('plant.nwd','plant.nwd',sample.length);
  }
  c.nwdTagMatches.propose([{code:'1140-UP-001',selected:0,count:1,candidates:[{
    model:portable?'mem/plant.nwd':'plant.nwd',size:sample.length,id:2,name:'V-101',path:'TestPlant › V-101',
    property:{group:'PDMS',name:'ID',value:'1140-UP-001'},geometry:1,revision:createHash('sha256').update(sample).digest('hex')
  }]}]);
  c.close();
  for(const f of Object.values(kit.files)){
    if(f.dir)continue;
    const dest=join(root,f.name);
    mkdirSync(resolve(dest,'..'),{recursive:true});
    writeFileSync(dest,await f.async('nodebuffer'));
  }
  const portal=portable?null:await startPortal({port:0,host:'127.0.0.1',dbPath:join(root,'tags.sqlite')});
  const browser=await chromium.launch({channel:process.env.IFC_BROWSER||'msedge',args:['--disable-background-networking','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({ locale: 'ru-RU', offline:portable,serviceWorkers:'block',viewport:{width:1440,height:930}});
  await page.addInitScript(() => { try { localStorage.setItem('tectum.language', 'ru'); } catch {} });
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(portal?.url+'/'))errors.push(r.url());});
  page.setDefaultTimeout(7000);
  const shot=async name=>{if(process.env.SOMA_SHOTS)await page.screenshot({path:join(process.env.SOMA_SHOTS,mode+'-'+name+'.png')});};
  t.after(async()=>{await browser.close();await portal?.close();});
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const dialog=page.locator('.soma-dialog');
  const card=page.locator('#tag-card .soma-card');
  const byText=(el,txt)=>el.getByText(txt,{exact:false}).first().waitFor();
  const openSoma=async()=>{
    if(!portable){await page.locator('#soma-open').click();return;}
    await page.locator('#workflow-nav .workflow-advanced > summary').click();
    await page.locator('#workflow-nav .workflow-advanced-menu').getByRole('button',{name:'EDWall-Standard',exact:true}).click();
  };
  const apply=async(edition,format='xlsx')=>{
    await openSoma();
    if(format==='csv')await dialog.locator('input[webkitdirectory]').setInputFiles(join(root,edition,'CSV'));
    else await dialog.locator('input[accept=".xlsx"]').setInputFiles(join(root,edition,edition+'.xlsx'));
    await byText(dialog,'Строк — 237');
    assert.equal(await dialog.locator('tbody tr').count(),22);
    if(edition==='R1')await shot('preview');
    await click('Применить');
    await dialog.waitFor({state:'hidden'});
  };
  try{
    await page.goto(portable?pathToFileURL(process.env.IFC_PORTABLE_HTML||resolve('dist-portable/index.html')).href:portal.url+'/projects/soma/');
    if(portable){
      const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:/Открыть файл project\.sqlite/}).click()]);
      await picker.setFiles(database);
    }
    await page.waitForFunction(()=>!document.getElementById('soma-open').disabled);
    if(portable)await page.setInputFiles('#ifc-upload-input',{name:'plant.nwd',mimeType:'application/octet-stream',buffer:sample});
    await page.getByRole('button',{name:'Включить ветку TestPlant',exact:true}).waitFor({state:'attached'});
    await page.locator('#catalog-toggle-data').click();
    await apply('R1',portable?'xlsx':'csv');
    const language = page.locator('#header-utilities .language-switch');
    const toast = page.locator('#portal-toast');
    const standard = page.locator('#soma-open');
    const revision = await standard.textContent();
    assert.match(revision, /^EDWall-Standard · .+/);
    const help = page.locator('#shortcuts-open');
    const xray = page.locator('#xray-toggle');
    const theme = page.locator('#theme-open');
    const original = await toast.innerText();
    assert.match(original, /^Стандарт применён · .+/);
    await language.click();
    assert.equal(await help.getAttribute('aria-label'), 'Help and keyboard shortcuts');
    assert.equal(await xray.getAttribute('title'), 'X-ray');
    assert.match(await theme.getAttribute('title'), /^Themes · /);
    assert.equal(await standard.textContent(), revision.replace('EDWall-Standard', 'EDWall-Standard'));
    assert.equal(await toast.innerText(), original.replace('Стандарт применён', 'Standard applied'));
    await language.click();
    assert.equal(await toast.innerText(), original);
    assert.equal(await standard.textContent(), revision);
    assert.equal(await help.getAttribute('title'), 'Справка и горячие клавиши (?)');
    assert.equal(await help.getAttribute('aria-label'), 'Справка и горячие клавиши');
    assert.equal(await xray.getAttribute('title'), 'Рентген');
    assert.match(await theme.getAttribute('title'), /^Темы оформления · /);
    assert.ok(await page.locator('canvas[aria-label="Интерактивная 3D-модель"]').count());
    await openSoma();
    await dialog.locator('input[accept=".xlsx"]').setInputFiles(join(root,'negative','R2-without-ClassRules.xlsx'));
    await byText(dialog,'Правила классов');
    assert.doesNotMatch(await dialog.innerText(),/ClassRules|package_id/);
    assert.ok(await dialog.getByText('Применить',{exact:true}).isDisabled());
    await shot('rejected');
    const invalid=await JSZip.loadAsync(await kit.file('R2/R2.xlsx').async('nodebuffer'));
    const sheet='xl/worksheets/sheet1.xml';
    invalid.file(sheet,(await invalid.file(sheet).async('string')).replace(/<c\b[^>]*>/,'$&<f>1+1</f>'));
    await dialog.locator('input[accept=".xlsx"]').setInputFiles({name:'formula.xlsx',
      mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer:await invalid.generateAsync({type:'nodebuffer'})});
    await byText(dialog,'формула запрещена');
    const strings='xl/sharedStrings.xml';
    async function tryBook(part,find,replacement){
      const book=await JSZip.loadAsync(await kit.file('R2/R2.xlsx').async('nodebuffer'));
      const xml=await book.file(part).async('string');
      assert.ok(xml.includes(find));
      book.file(part,xml.replace(find,replacement));
      await dialog.locator('input[accept=".xlsx"]').setInputFiles({name:'Readings.xlsx',
        mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer:await book.generateAsync({type:'nodebuffer'})});
    }
    const plain='<t>package_id</t>',multi='<r><t>package</t></r><r><t>_id</t></r>';
    const valid=multi+'<rPh sb="0" eb="2"><t>hint</t></rPh>';
    const first='<c r="A1" t="s"><v>0</v></c>';
    const inline=value=>'<c r="A1" t="inlineStr"><is>'+value+'</is></c>';
    for(const [part,find,ok,bad] of [
      [strings,plain,valid,'<t>package</t><r><t>_id</t></r>'],
      [sheet,first,inline(valid),inline('<t>package</t><t>_id</t>')],
      [sheet,first,inline(plain),inline(plain+'extra')],
      [sheet,first,inline(plain),'<c r="A1" t="s"><v>0</v><v>1</v></c>'],
      [sheet,first,inline(plain),'<c r="A1" t="s"><v>0</v><is>'+plain+'</is></c>']
    ]){
      await tryBook(part,find,ok);
      await byText(dialog,'Строк — 237');
      await tryBook(part,find,bad);
      await byText(dialog,'ожидается текстовая ячейка');
      assert.ok(await dialog.getByText('Применить',{exact:true}).isDisabled());
      if(portable)assert.equal(await page.evaluate(()=>window.__TECTUM_RUNTIME__.getCatalog().soma.state().active),'DEMO-02-R1-Tectum-1');
    }
    assert.ok(await dialog.getByText('Применить',{exact:true}).isDisabled());
    await dialog.getByText('Закрыть',{exact:true}).click();
    async function findTag(){
      await page.locator('#catalog-toggle-search').click();
      await page.getByRole('searchbox',{name:'Поиск',exact:true}).fill('1140-UP-001');
      await page.locator('button.tag-button').filter({hasText:'1140-UP-001'}).first().click();
      await byText(card,'Номинальный расход');
    }
    await findTag();
    await byText(card,'Необязательно');
    await byText(card,'125');
    await byText(card,'128');
    await byText(card,'Источники расходятся');
    await byText(page,'Подсвечено 1 из 1');
    await card.getByLabel('Стадия').selectOption('RD');
    await byText(card,'Обязательно');
    await card.getByText('Требования и основание',{exact:true}).first().click();
    await byText(card,'Расход нужен');
    assert.doesNotMatch(await card.textContent(), /\b(?:null|undefined)\b/);
    assert.equal(await card.locator('.soma-other').evaluate(el=>el.open),false);
    await shot('rd');
    await card.locator('.soma-other summary').first().click();
    await byText(card,'Север');
    await card.locator('.soma-other input').fill('Север');
    await card.locator('.soma-other').getByText('Сопоставление',{exact:true}).click();
    await card.getByLabel('Сопоставить Зона монтажа').selectOption('DESIGN');
    await card.locator('.soma-attribute > strong').filter({hasText:'Код исполнения'}).waitFor();
    await page.locator('#catalog-toggle-data').click();
    if(portable){
      await openSoma();
      await dialog.locator('input[accept=".xlsx"]').setInputFiles(join(root,'R2','R2.xlsx'));
      await byText(dialog,'Строк — 237');
      await page.evaluate(()=>{
        const store=window.__TECTUM_RUNTIME__.store;
        const flush=store.flushSave;
        store.flushSave=async()=>{store.flushSave=flush;throw Error('Тестовый отказ записи');};
      });
      await click('Применить');
      await byText(dialog,'Тестовый отказ записи');
      const active=await page.evaluate(()=>window.__TECTUM_RUNTIME__.getCatalog().soma.state().active);
      assert.equal(active,'DEMO-02-R1-Tectum-1');
      await dialog.getByText('Закрыть',{exact:true}).click();
    }
    await apply('R2',portable?'csv':'xlsx');
    await byText(page.locator('#tag-card'),'В работе');
    await card.locator('.soma-attribute > strong').filter({hasText:'Код исполнения'}).waitFor();
    await byText(card,'128');
    await shot('r2');
    if(portable){
      const value=await page.evaluate(async()=>{
        const runtime=window.__TECTUM_RUNTIME__;
        const bytes=await runtime.store.loadIdbSnapshot();
        const sql=await runtime.getSqlJs();
        const db=new sql.Database(bytes.dbBytes);
        try{return db.exec('SELECT package_id FROM soma_history ORDER BY seq DESC LIMIT 1')[0].values[0][0];}
        finally{db.close();}
      });
      assert.equal(value,'DEMO-02-R2-Tectum-1');
    }else{
      await page.reload();
      await page.waitForFunction(()=>document.getElementById('soma-open').textContent.includes('R2'));
    }
    await page.locator('#catalog-toggle-data').evaluate(btn=>{if(btn.getAttribute('aria-expanded')!=='true')btn.click();});
    await openSoma();
    await dialog.getByLabel('Сохранённые редакции').selectOption('DEMO-02-R1-Tectum-1');
    await click('Активировать сохранённую редакцию');
    await dialog.waitFor({state:'hidden'});
    assert.match(await page.locator('#soma-open').textContent(),/R1/);
    await openSoma();
    await dialog.locator('input[accept=".xlsx"]').setInputFiles(join(root,'R1','R1.xlsx'));
    await byText(dialog,'Эта редакция уже сохранена');
    await dialog.getByText('Закрыть',{exact:true}).click();
    assert.deepEqual(errors,[]);
  }catch(e){
    console.log(mode,errors,(await page.locator('body').innerText()).slice(-560));
    await shot('error');throw e;
  }
});
