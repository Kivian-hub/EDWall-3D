// M-7/M-2 reference measurement: 8800 IFCVALVE copies (<=500k triangles) loaded through Portable.
// Run after `npm run build:all`: npm run benchmark:m7
/* global localStorage, document, window */
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const demoIfc='data/plant-room.ifc';
const portableHtml='release/EDWall-3D-Portable/EDWall-3D.html';
const input=readFileSync(demoIfc,'utf8');
const valve=input.match(/^#4102=IFCVALVE\('([^']+)'[^\r\n]+/m);
const copies=Array.from({length:8800},(_,i)=>valve[0].replace('#4102=',`#${20000+i}=`).replace(valve[1],`1${String(i).padStart(21,'0')}`));
const buffer=Buffer.from(input.replace(/ENDSEC;\s*END-ISO-10303-21;/,`${copies.join('\n')}\n$&`));
const t0=Date.now(); const browser=await chromium.launch({channel:process.env.IFC_BROWSER||'msedge'});
try { const page=await browser.newPage({locale:'ru-RU'}); await page.addInitScript(()=>{ try { localStorage.setItem('tectum.language','ru'); } catch {} }); await page.goto(pathToFileURL(portableHtml).href);
 await page.getByRole('button',{name:/Новый пустой проект/i}).click();
 await page.waitForFunction(()=>!document.getElementById('ifc-upload-btn').disabled);
 await page.setInputFiles('#ifc-upload-input',{name:'many-parts-8800.ifc',mimeType:'application/octet-stream',buffer});
 await page.waitForFunction(()=>document.getElementById('connection').textContent.includes('Модель загружена'),null,{timeout:120000});
 const postpone=page.getByRole('dialog',{name:'Импорт элементов IFC'}).getByRole('button',{name:'Позже'}); if(await postpone.isVisible()) await postpone.click();
 const elapsed=Date.now()-t0; const info=await page.evaluate(()=>({shown:document.getElementById('shown-count')?.textContent,models:window.__TECTUM_RUNTIME__.getViewer().getLoadedModels()}));
  const cube=await page.evaluate((id)=>{
  const v=window.__TECTUM_RUNTIME__.getViewer();
  const out={};
  for(const side of [20,40]){
   const t0=performance.now();
   const box=v.selectionCube([id],side);
   const display=box?v.present([id],{region:box,showShell:true,dimOpacity:0.45}):null;
   const ms=performance.now()-t0;
   out[side]={ms,picked:display?.picked??null,visible:display?.visible??null,neighbors:display?display.visible-display.picked:null,boxSide:box?box.max.x-box.min.x:null,triangles:v.getLoadedModels().reduce((n,m)=>n+(Number(m.triangles)||0),0),heap:performance.memory?performance.memory.usedJSHeapSize:null};
  }
  out.afterHeap=performance.memory?performance.memory.usedJSHeapSize:null;
  return out;
 },'2Demo00000000000000003');
 console.log('CUBE_BOUND',JSON.stringify(cube));
 console.log(JSON.stringify({elapsedMs:elapsed,...info},null,2));
} catch(e){ console.error('FAIL',e.message); process.exitCode=1; } finally { await browser.close(); }