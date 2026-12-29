// Browser checks on the exact staged HTML. Run after the CPU benchmark to keep timings separate.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { ifcGrid, nwdGrid, sceneSizes } from '../test/scene-load-fixture.mjs';

const [dir, mode = 'full'] = process.argv.slice(2);
const html = process.env.IFC_PORTABLE_HTML;
const url = pathToFileURL(html).href;
const hash = data => createHash('sha256').update(data).digest('hex');
const evidence = (name, item) => {
  console.log(name, JSON.stringify(item));
  appendFileSync(join(dir,'evidence.jsonl'), JSON.stringify({ name, ...item })+'\n');
};
mkdirSync(dir);
const browser = await chromium.launch({ channel:'msedge', args:[
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-quic',
  '--proxy-server=http://127.0.0.1:1', '--host-resolver-rules=MAP * ~NOTFOUND',
  '--enable-precise-memory-info'
] });
const errors = [];
const browserCdp = await browser.newBrowserCDPSession();
const controllers = (await browserCdp.send('SystemInfo.getInfo')).gpu.devices;
evidence('environment',{browser:browser.version(), sha256:hash(readFileSync(html)),controllers});
// Sample the isolated browser's GPU process after the timed interaction.
// Includes all of its GPU allocations, not just the model's geometry.
async function gpuMemory() {
  if(process.platform!=='win32')return null;
  const {processInfo}=await browserCdp.send('SystemInfo.getProcessInfo');
  const pids=processInfo.filter(p=>p.type.toLowerCase()==='gpu').map(p=>p.id);
  if(!pids.length)return null;
  const match='^pid_('+pids.join('|')+')_';
  const output=execFileSync('powershell.exe',['-NoLogo','-NonInteractive','-NoProfile','-Command',
    "$ErrorActionPreference='Stop'; Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory "+
    "| Where-Object Name -match '"+match+"' | Select-Object Name,DedicatedUsage,SharedUsage | ConvertTo-Json -Compress"
  ], {encoding:'utf8', windowsHide:true,timeout:15000}).trim();
  return {pids,counters:output?[JSON.parse(output)].flat():[]};
}
const snapshots = async (page,name) => {
  writeFileSync(join(dir,name+'.txt'),await page.locator('body').innerText());
  await page.screenshot({path:join(dir,name+'.png')});
};
async function open(ctx,lang='en') {
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('request', r => {if (/^https?:/.test(r.url())) errors.push(r.url());});
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(() => {
    const send=Worker.prototype.postMessage;
    window.calls=[];
    Worker.prototype.postMessage=function(message,...rest) {
      if (message?.type) window.calls.push(message.type);
      return send.call(this,message,...rest);
    };
    // Count requested buffer bytes in live WebGL2 objects, not physical VRAM.
    const proto=WebGL2RenderingContext.prototype;
    const sizes=new WeakMap();
    const bindings=new WeakMap();
    window.buffers={ peak:0, live:0, draws:0 };
    const bind=proto.bindBuffer, upload=proto.bufferData, del=proto.deleteBuffer;
    proto.bindBuffer=function(target,buffer) {
      if(!bindings.has(this))bindings.set(this,new Map());
      bindings.get(this).set(target,buffer);
      return bind.call(this,target,buffer);
    };
    proto.bufferData=function(target,source,...rest) {
      const buffer=bindings.get(this)?.get(target);
      const result=upload.call(this,target,source,...rest);
      if(buffer){
        const bytes=typeof source==='number'?source:source.byteLength;
        window.buffers.live+=bytes-(sizes.get(buffer)||0);
        window.buffers.peak=Math.max(window.buffers.peak,window.buffers.live);
        sizes.set(buffer,bytes);
      }
      return result;
    };
    proto.deleteBuffer=function(buffer) {
      window.buffers.live-=sizes.get(buffer)||0;
      sizes.delete(buffer);
      return del.call(this,buffer);
    };
    for(const name of ['drawElements','drawArrays','drawElementsInstanced']) {
      const draw=proto[name];
      proto[name]=function(...args){window.buffers.draws++;return draw.apply(this,args)};
    }
  });
  const ru=lang==='ru';
  await page.goto(url+'?lang='+lang+'&ui='+(ru?'eims':'atlas')+'&theme='+(ru?'dark':'light'));
  await page.getByRole('button',{name:ru?/Новый пустой проект/:/New empty project/}).click();
  await page.waitForFunction(()=>!document.querySelector('#ifc-upload-btn').disabled);
  return page;
}
const file = (type,count,revision=0) => ({name:'equipment.'+type,mimeType:'application/octet-stream',
  buffer:(type==='ifc'?ifcGrid:nwdGrid)(count,revision)});
async function load(page,type,count,revision=0) {
  const source=file(type,count,revision);
  const start=performance.now();
  await page.setInputFiles('#ifc-upload-input',source);
  if(type==='nwd'){
    const button=page.locator('#tag-tree .nwd-row').filter({has:page.getByRole('button',{name:'TestPlant',exact:true})}).locator('.nwd-geometry');
    await button.click();
  }
  await page.waitForFunction(n=>window.__TECTUM_RUNTIME__.getViewer().getLoadedModels()[0]?.elements===n,count);
  const ready=performance.now();
  if(type==='ifc')await page.getByRole('button',{name:'Later',exact:true}).click();
  const state=await page.evaluate(async()=>{
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const v=window.__TECTUM_RUNTIME__.getViewer();
    const guids=v.getLoadedGuids();
    const points=[guids[0],guids.at(-1)].map(g=>v.getElementCenter(g).toArray());
    const gl=document.querySelector('#viewer canvas').getContext('webgl2');
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null,
      loaded:v.getLoadedModels(), points, revision:v.issueScene()?.revision || v.getNwdSessions()[0]?.contentHash,
      visible:guids.filter(g=>v.isGeometryVisible(g)).length, calls:window.calls,
      heap:performance.memory.usedJSHeapSize,buffers:window.buffers };
  });
  assert.equal(state.loaded.length,1);
  assert.equal(state.visible,count);
  assert.equal(state.loaded[0].triangles,12*count);
  assert.equal(state.revision,hash(source.buffer));
  assert.ok(state.buffers.draws>0 && state.buffers.live>0);
  assert.ok(Math.abs(state.points[1][0]-state.points[0][0]-4*((count-1)%Math.ceil(Math.sqrt(count)))-revision)<0.001);
  await page.getByRole('combobox',{name:'Camera orientation'}).selectOption('top');
  await page.waitForTimeout(420);
  const target=await page.evaluate(()=>{
    const v=window.__TECTUM_RUNTIME__.getViewer();
    const box=document.querySelector('#viewer').getBoundingClientRect();
    for(const id of v.getLoadedGuids()) {
      const point=v.projectPoint(v.getElementCenter(id));
      const x=box.left+point.x, y=box.top+point.y;
      if (point.visible && document.elementFromPoint(x,y)?.matches('#viewer canvas') &&
          Math.abs(x-box.left-box.width/2)<box.width/4 && Math.abs(y-box.top-box.height/2)<box.height/4)
        return {x,y,id};
    }
    return null;
  });
  assert.ok(target);
  const pickStart=performance.now();
  await page.mouse.click(target.x,target.y);
  await page.waitForFunction(()=>window.__TECTUM_SCENE_DIAGNOSTICS__.picked===1);
  return {...state,readyMs:ready-start,pickMs:performance.now()-pickStart,target};
}
async function reloadInPlace(page,count) {
  const replacement=ifcGrid(count,2);
  const result=await page.evaluate(async bytes=>{
    const viewer=window.__TECTUM_RUNTIME__.getViewer();
    const key=viewer.getLoadedModels()[0].key;
    const first=viewer.getLoadedGuids();
    await viewer.loadModel(key,{url:key, format:'ifc'},new Map(),{
      fetchModel:async()=>new Response(Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)))
    });
    return {sameIDs:first.every(id=>viewer.isGeometryVisible(id)), visible:viewer.getLoadedGuids().length,
      revision:viewer.issueScene()?.revision, last:viewer.getElementCenter(first.at(-1))?.toArray() };
  },replacement.toString('base64'));
  evidence('same-layer',result);
  assert.equal(result.visible,count);
  assert.ok(result.sameIDs);
  assert.equal(result.revision,hash(replacement));
  assert.equal(result.last[0],38.5);
}
async function verifyProfile(type,count) {
  const ctx=await browser.newContext({offline:true,viewport:{width:1440,height:900}});
  try {
    for (const run of ['cold','warm',...(count===100?['replaced']:[])]) {
      const page=await open(ctx);
      const name=[type,count,run].join('-');
      try {
        const state=await load(page,type,count,+(run==='replaced'));
        if(mode!=='smoke')state.gpu=await gpuMemory();
        evidence(name,state);
        assert.equal(state.calls.includes(type==='ifc'?'mesh':'nwLoad'),run!=='warm',name);
        if(type==='nwd' && run==='warm')assert.ok(state.calls.includes('nwAdopt'));
        if(count===100)await snapshots(page,name);
        if(type==='ifc' && count===100 && run==='replaced')await reloadInPlace(page,count);
        await page.close();
      } catch(error) {
        await snapshots(page,'error-'+name);
        throw error;
      }
    }
  } finally {await ctx.close();}
}
async function cancelLayer(lang) {
  const ctx=await browser.newContext({offline:true,viewport:{width:lang==='en'?1440:390,height:900}});
  const page=await open(ctx,lang);
  try {
    const name='cancel-'+lang;
    const button=page.locator('#scene-stop-layer');
    await page.setInputFiles('#ifc-upload-input',file('ifc',10000));
    await button.waitFor();
    assert.equal(await button.innerText(),lang==='en'?'Stop opening layer':'Прервать открытие слоя');
    const start=performance.now();
    await button.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#scene-stop-layer').hidden &&
      !document.querySelector('#ifc-upload-btn').disabled);
    const elapsed=performance.now()-start;
    const status=await page.evaluate(()=>({layers:window.__TECTUM_RUNTIME__.getViewer().getLoadedModels(),
      list:document.querySelectorAll('#model-fed-list input:checked').length, progress:document.querySelector('#scene-progress-wrap').hidden}));
    assert.deepEqual(status,{layers:[],list:0,progress:true});
    await snapshots(page,name);
    await page.setInputFiles('#ifc-upload-input',file('ifc',100));
    await page.waitForFunction(()=>window.__TECTUM_RUNTIME__.getViewer().getLoadedModels()[0]?.elements===100);
    evidence(name,{elapsed,status,reopened:100});
  } catch(error) {await snapshots(page,'error-'+lang);throw error;}
  finally {await ctx.close();}
}
try {
  for(const lang of ['en','ru'])await cancelLayer(lang);
  for(const count of mode==='smoke'?[100]:sceneSizes)for(const format of ['ifc','nwd'])await verifyProfile(format,count);
  assert.deepEqual(errors,[]);
} finally {console.log('Browser errors or unexpected URLs:',errors);await browser.close();}
