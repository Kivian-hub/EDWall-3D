// Run on an extracted Portable page. No service or external traffic.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {createHash} from 'node:crypto';

const [html,out] = process.argv.slice(2);
mkdirSync(out);
const file = n=>join(out,n);
const src = resolve(import.meta.dirname,'..');
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking',
  '--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://127.0.0.1:1']});
const captures=[],pairs=[],warnings=[],issues=[],numbers=new Set();
const source=readFileSync(join(src,'test/fixtures/sample.nwc'));
const hash=createHash('sha256').update(readFileSync(html)).digest('hex');
const cases=[
  ['format','ifc',Buffer.from('Alice PRIVATE D:\\Docs\\credentials.pdf'),/not recognised/,/не распознан/],
  ['attributes','att',Buffer.from('private'),/matching RVM/,/файлы RVM/],
  ['convert','nwc',source,/NwcIO/,/NwcIO/]
];
async function verify(layout,theme,width) {
  const prefix=[layout,theme,width].join('-');
  const ctx=await browser.newContext({offline:true,viewport:{width,height:820},colorScheme:theme,acceptDownloads:true});
  const p=await ctx.newPage();
  p.setDefaultTimeout(9000);
  p.on('request',r=>{if(!/^(file|blob|data):/.test(r.url()))issues.push(r.url())});
  p.on('pageerror',e=>issues.push(e.message));
  p.on('console',m=>{if(['warning','error'].includes(m.type()))warnings.push(m.text())});
  const q=s=>p.locator(s);
  const view=q('#show-model-support'), dialog=q('#model-support'), preview=q('#model-support pre');
  const downloads=[];
  p.on('download',d=>downloads.push(d.suggestedFilename()));
  try {
    await p.addInitScript(({layout,theme})=>{
      localStorage.setItem('edwall.interface.v1',layout);
      localStorage.setItem('3d-portal-theme',theme==='light'?'sand':'ocean');
    },{layout,theme});
    await p.goto(pathToFileURL(resolve(html)).href);
    await p.getByRole('button',{name:/New empty project/i}).click();
    await p.waitForFunction(()=>!document.getElementById('ifc-upload-btn').disabled);
    assert.equal(await q('html').getAttribute('data-interface'),layout);
    assert.equal(await q('html').getAttribute('data-theme'),theme);
    for (const [key,ext,buffer,en,ru] of cases) {
      const input={name:'PRIVATE-Alice@company.example.'+ext,mimeType:'application/octet-stream',buffer};
      await p.setInputFiles('#ifc-upload-input',input);
      await view.waitFor();
      const prior=downloads.length;
      await view.focus();
      await p.keyboard.press('Enter');
      const original=await preview.innerText();
      assert.match(original,en);
      await p.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      await p.waitForFunction(()=>document.activeElement?.id==='show-model-support');
      assert.equal(downloads.length,prior);
      await view.click();
      assert.equal(await preview.innerText(),original);
      const id=original.match(/\d{6}-\d{6}-\d{6}/)[0];
      assert.ok(!numbers.has(id));numbers.add(id);
      const pair=[];
      for (const lang of ['en','ru']){
        if(lang==='ru'){
          await view.click();
          await dialog.getByText('Русский',{exact:true}).click();
        }
        const content=await preview.innerText();
        assert.match(content,lang==='ru'?ru:en);
        assert.ok(content.includes(id));
        assert.doesNotMatch(content,/private|alice|@|\.pdf|\.ifc|\.nwc|Traceback|undefined|\{\{|[A-Z]+_[A-Z]+|[\\\/]/i);
        const body=await dialog.innerText();
        const size=await dialog.evaluate(d=>[d,...d.querySelectorAll('button')].map(b=>[b.offsetHeight,b.scrollWidth,b.clientWidth]));
        assert.ok(size.every(([h,w,c])=>h>=44&&w<=c+1),JSON.stringify(size));
        const label=[prefix,key,lang].join('-');
        captures.push({surface:label,text:body+'\n'+await q('#scene-progress-wrap').innerText()});
        if(key==='convert')await p.screenshot({path:file(label+'.png')});
        const pending=p.waitForEvent('download');
        await q('#save-model-support').click();
        const download=await pending;
        assert.equal(download.suggestedFilename(),(lang==='en'?'Support':'Для поддержки')+' - 3D-'+id+'.txt');
        const path=file(label+'.txt');
        await download.saveAs(path);
        assert.equal(readFileSync(path,'utf8'),content);
        pair.push(path);
      }
      pairs.push(pair);
      await view.click();
      await dialog.getByText('English',{exact:true}).click();
      assert.equal(await preview.innerText(),original);
      await dialog.getByText('Cancel',{exact:true}).click();
      assert.equal(downloads.length,prior+2);
      await q('#dismiss-model-support').click();
      assert.ok(await view.isHidden());
      assert.equal(await preview.textContent(),'');
      if(key==='format'){
        await p.setInputFiles('#ifc-upload-input',input);
        await view.click();
        assert.ok(!(await preview.textContent()).includes(id));
        await p.keyboard.press('Escape');
        await q('#dismiss-model-support').click();
      }
    }
    const bytes=await p.evaluate(async()=>{
      const {store}=window.__TECTUM_RUNTIME__;
      const m=(await store.listModelFiles()).find(x=>x.format==='nwc');
      return [...new Uint8Array(await (await store.readModelFile(m.filename)).arrayBuffer())];
    });
    assert.deepEqual(Buffer.from(bytes),source);
    await p.setInputFiles('#ifc-upload-input',join(src,'data/plant-room.ifc'));
    await p.waitForFunction(()=>document.querySelector('#connection').dataset.state==='ready' &&
      document.querySelector('#viewer canvas')?.width>0 && document.querySelector('#scene-progress-wrap').hidden &&
      document.querySelector('#reset-view').disabled===false,null,{timeout:20000});
    assert.equal(await preview.textContent(),'');
    assert.ok(await view.isHidden());
    await p.screenshot({path:file(prefix+'-restored.png')});
    console.log(prefix,'restored');
  } catch(e) {
    console.error(await q('body').innerText().catch(()=>''),issues);
    await p.screenshot({path:file(prefix+'-failure.png')}).catch(()=>{});
    throw e;
  } finally { await ctx.close() }
}
try {
  for(const layout of ['atlas','eims'])for(const theme of ['light','dark'])for(const width of [800,1024,1440,683]){
    await verify(layout,theme,width);
  }
  assert.deepEqual(issues,[]);
} finally {
  await browser.close();
  for(const [key,value] of Object.entries({pairs,captures,summary:{hash,issues,warnings,attempts:numbers.size}}))
    writeFileSync(file(key+'.json'),JSON.stringify(value,null,2));
}
