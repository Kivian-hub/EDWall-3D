import {chromium} from 'playwright-core';
import {startPortal} from '../server/server.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir,cpus} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=await mkdtemp(join(tmpdir(),'tectum-perf-'));
const portal=await startPortal({port:0,dbPath:join(dir,'tags.sqlite')});
const browser=await chromium.launch({channel:process.env.IFC_BROWSER||'msedge',args:['--disable-background-networking','--proxy-server=http://127.0.0.1:1']});
const samples={desktop:[],portable:[],search:[]};
const unexpected=[];
try {
 for(let i=0;i<5;i++){
  for(const portable of [false,true]){
    const page=await browser.newPage({offline:portable,viewport:{width:1440,height:900}});
    page.on('request',r=>{if(/^https?:/.test(r.url())&&(portable||new URL(r.url()).origin!==portal.url))unexpected.push(r.url())});
    const start=performance.now();
    await page.goto(portable?pathToFileURL(join(process.cwd(),'release/EDWall-3D-Portable/EDWall-3D.html')).href:portal.url);
    if(portable){
      await page.locator('#portable-project-dialog[open] .language-switch').waitFor();
      samples.portable.push(Math.round(performance.now()-start));
    }else{
      await page.getByText('Model loaded',{exact:true}).waitFor();
      await page.locator('#viewer canvas').waitFor();
      samples.desktop.push(Math.round(performance.now()-start));
      await page.locator('#catalog-toggle-search').click();
      const from=performance.now();
      await page.locator('#search').fill('V3_NE_HI');
      await page.locator('.tag-button').filter({hasText:'V3_NE_HI'}).first().click();
      await page.getByText('Highlighted 1 of 1',{exact:true}).waitFor();
      samples.search.push(Math.round(performance.now()-from));
    }
    await page.close();
  }
 }
 if(unexpected.length)throw Error('Unexpected external requests');
 const median=Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,[...v].sort((a,b)=>a-b)[2]]));
 console.log(JSON.stringify({node:process.version,cpu:cpus()[0].model,browser:browser.version(),samples,median},null,2));
} finally {await browser.close(); await portal.close();await rm(dir,{recursive:true,force:true})}
