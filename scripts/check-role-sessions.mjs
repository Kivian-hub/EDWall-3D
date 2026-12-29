import {startPortal} from '../server/server.mjs';
import {chromium} from 'playwright-core';
import {randomBytes} from 'node:crypto';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const out=process.argv[2];
mkdirSync(out);
const path=n=>join(out,n);
const rolePolicyFile=path('test-policy.json');
const roles=['reader','editor','approver'];
const actors=roles.map(role=>({role,id:'Lab-'+role,token:randomBytes(24).toString('hex'),active:true,projects:['primary']}));
const admin={id:'Admin',role:'editor',token:randomBytes(24).toString('hex'),projects:['*']};
const policy=()=>writeFileSync(rolePolicyFile,JSON.stringify({schema:'ew06-3d-role-policy-2',trainingOnly:true,actors:[admin,...actors]}));
policy();
const portal=await startPortal({port:0,rolePolicyFile,dbPath:path('project/tags.sqlite')});
const {url}=portal;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--disable-sync',
  '--disable-component-update','--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=127.0.0.1',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const results=[],screens=[],issues=[],warnings=[],pairs=[];
const notePattern=/PRIVATE|\.ifc|@|file:|https?:|[A-Za-z]:\\|[A-Z]+_[A-Z]+|[a-f0-9]{32}|Lab-|undefined/;
try {
  const created=await fetch(url+'/api/projects',{method:'POST',headers:{Authorization:'Bearer '+admin.token,'Content-Type':'application/json'},body:JSON.stringify({name:'PRIVATE other project'})});
  assert.equal(created.status,201);
  const other=(await created.json()).path;
  for (const lang of ['en','ru']) for(const actor of actors) {
    const role=actor.role, key=lang+'-'+role;
    const ctx=await browser.newContext({locale:lang,viewport:{width:lang==='ru'?1024:1440,height:920}});
    await ctx.route(/^https?:/,r=>r.request().url().startsWith(url+'/')?r.continue():(issues.push('remote'),r.abort()));
    const p=await ctx.newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror',e=>issues.push(e.message));
    p.on('console',m=>{if(m.type()==='warning'||m.type()==='error')warnings.push(m.text())});
    await p.addInitScript(lang=>localStorage.setItem('tectum.language',lang),lang);
    const q=s=>p.locator(s);
    const snap=async state=>{
      const text=await q('body').innerText();
      assert.ok(!text.includes('PRIVATE') && !text.includes(actor.token));
      const surface=key+'-'+state;
      screens.push({surface,text});
      await p.screenshot({path:path(surface+'.png'),fullPage:true});
    };
    const sign=async token=>{
      await q('[name=account]').fill(actor.id);
      await q('[name=credential]').fill(token);
      await Promise.all([p.waitForEvent('domcontentloaded'),q('form button').click()]);
      assert.ok(!p.url().includes(token));
    };
    const request=async (route,expected,data)=>{
      const r=await ctx.request.fetch(url+route,{method:data?'POST':'GET',data});
      results.push({key,route,status:r.status()});
      assert.equal(r.status(),expected,key+' '+route);
      return r;
    };
    try{
      await p.goto(url+'/');
      if(lang==='ru')await q('header a').click();
      await sign('недействительный');
      await q('[role=alert]').waitFor();
      await snap('denied');
      await sign(actor.token);
      assert.equal(await q('nav a').count(),1);
      assert.equal(await q('nav a').innerText(),lang==='ru'?'Демо · Насосная станция':'Demo · Pump station');
      await snap('access');
      await q('nav a').click();
      await p.waitForFunction(()=>document.querySelector('#connection')?.dataset.state==='ready' && document.querySelector('#viewer canvas')?.width>0);
      await q('#active-project option[value=access]').waitFor({state:'attached'});
      assert.equal(await q('#active-project option[value=new]').count(),0);
      await snap('active');
      await request(other+'/api/tags',403);
      await request(other+'/api/backup.zip',403);
      await request('/api/tags',200);
      for (let n=1;n<=2;n++){
        const result=await request('/api/export/tags.xlsx',role==='reader'?403:200,{codes:['EL201'],lang});
        if(result.ok()){
          const zip=await JSZip.loadAsync(await result.body(),{checkCRC32:true});
          const sheets=await Promise.all(Object.keys(zip.files).filter(n=>n.endsWith('.xml')).map(n=>zip.file(n).async('string')));
          assert.match(sheets.join(''),/EL201/);
          assert.doesNotMatch(sheets.join(''),/PRIVATE/);
          writeFileSync(path(key+'-'+n+'.xlsx'),await result.body());
        }
      }
      const backup=await request('/api/backup.zip',role==='approver'?200:403);
      if(backup.ok()){
        const zip=await JSZip.loadAsync(await backup.body(),{checkCRC32:true});
        assert.ok(Object.keys(zip.files).some(k=>k.endsWith('.sqlite')));
        assert.ok(!Object.keys(zip.files).some(k=>/policy|credential/i.test(k)));
      }
      const load=async ()=>{
        await p.setInputFiles('#ifc-upload-input',{name:'Alice-PRIVATE.ifc',mimeType:'application/octet-stream',buffer:Buffer.from('PRIVATE')});
        await q('#show-model-support').click();
      };
      if(role==='reader'){
        await load();
        const pair=[];
        const preview=q('#model-support pre');
        const first=await preview.innerText();
        const id=first.match(/\d{6}-\d{6}-\d{6}/)[0];
        for (const local of [lang,lang==='en'?'ru':'en']){
          if(local!==lang){
            await q('#show-model-support').click();
            await q('#model-support button').first().click();
          }
          const text=await preview.innerText();
          assert.match(text,/^EDWall 3D Server /);
          assert.ok(text.includes(id)); assert.doesNotMatch(text,notePattern);
          const pending=p.waitForEvent('download');
          await q('#save-model-support').click();
          const file=path(key+'-'+local+'.txt');
          await (await pending).saveAs(file);
          assert.equal(readFileSync(file,'utf8'),text);
          pair[local==='en'?0:1]=file;
        }
        pairs.push(pair);
        const history=(await (await request('/api/collab/support',200)).json()).history;
        assert.equal(history.length,4);
        assert.ok(history.some(e=>e.id===id && e.action==='model'));
        await q('.language-switch:visible').first().click();
        await q('#active-project').selectOption('access');
        await q('ol').waitFor();
        assert.equal(await q('html').getAttribute('lang'),lang);
        assert.ok((await q('ol').innerText()).includes(id));
        assert.match(await q('ol time').first().innerText(),lang==='ru'
          ?/^\d\d\.\d\d\.\d{4} \d\d:\d\d:\d\d UTC$/:/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC$/);
        await snap('history');
        await q('nav a').click();
        await p.waitForFunction(()=>!document.getElementById('ifc-upload-btn').disabled);
        await load();
        p.on('download',()=>issues.push('Download after revoke'));
      }
      actor.active=false;policy();
      if(role==='reader'){
        await q('#save-model-support').click();
        await q('#model-support').waitFor({state:'hidden'});
        assert.equal(await q('#model-support pre').textContent(),'');
      } else await request('/api/tags',403);
      await request('/api/backup.zip',401);
      await request('/api/export/tags.xlsx',401,{codes:['EL201']});
      actor.active=true;policy();
      await request('/api/tags',401);
      await p.goto(url+'/access?lang='+lang);
      await sign(actor.token);
      assert.deepEqual((await (await request('/api/collab/support',200)).json()).history,[]);
      await q('button[value=logout]').click();
      await q('input[type=password]').waitFor();
      await request('/api/tags',401);
      await p.goto(url+'/');
      await q('input[type=password]').waitFor();
      assert.equal(await q('#viewer').count(),0);
      const cached=await p.evaluate(async()=>Boolean((await caches.match('/'))?.headers.get('cache-control')?.includes('no-store')));
      assert.equal(cached,false);
      console.log(key,'OK');
    }catch(e){
      console.error((await q('body').innerText()).slice(-900),issues);
      await p.screenshot({path:path('failed.png')}).catch(()=>{});
      throw e;
    }finally{await ctx.close()}
  }
  assert.deepEqual(issues,[]);
}finally{
  await browser.close();
  await portal.close();
  for(const [name,value] of Object.entries({results,screens,issues,warnings,pairs}))writeFileSync(path(name+'.json'),JSON.stringify(value,null,2));
}
