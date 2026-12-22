import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import JSZip from 'jszip';
import { extractConverter } from '../scripts/fetch-nwcio.mjs';

test('the converter installer extracts files in ordinary nested directories', async t=>{
  const target=await mkdtemp(join(tmpdir(),'nwcio-install-'));
  t.after(()=>rm(target,{recursive:true,force:true}));
  const zip=new JSZip();
  zip.file('NwcIO.Cli.dll','synthetic executable bytes');
  zip.file('resources/en/messages.json','{}');
  const count=await extractConverter(await JSZip.loadAsync(await zip.generateAsync({type:'nodebuffer'})),target);
  assert.equal(count,2);
  assert.equal(await readFile(join(target,'NwcIO.Cli.dll'),'utf8'),'synthetic executable bytes');
  assert.equal(await readFile(join(target,'resources','en','messages.json'),'utf8'),'{}');
});
