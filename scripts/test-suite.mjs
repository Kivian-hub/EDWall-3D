import '../server/env-compat.mjs';
import {mkdirSync, mkdtempSync, readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';

const root=resolve(import.meta.dirname,'..');
const scratch=process.env.TECTUM_SCRATCH_DIR?resolve(process.env.TECTUM_SCRATCH_DIR):resolve(root,'.local/scratch/tests');
mkdirSync(scratch,{recursive:true});
const temp=mkdtempSync(resolve(scratch,'run-'));
const extended=!process.argv.includes('--base');
const read=name=>JSON.parse(readFileSync(resolve(import.meta.dirname,name),'utf8'));
const run=args=>{
  const child=spawnSync(process.execPath,args,{
    cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,TEMP:temp,TMP:temp,TMPDIR:temp}
  });
  if(child.error)throw child.error;
  if(child.status!==0)process.exit(child.status??1);
};
// Serve a dedicated test build to avoid overwriting a running Desktop.
const build=resolve(temp,'web');
run(['node_modules/vite/bin/vite.js','build','--outDir',build]);
process.env.TECTUM_WEB_ROOT=build;
const files = read('test-files.json');
// Local network coverage is already in the base list.
if (extended) files.push('test/local-browser.test.mjs');
run(['--test','--test-concurrency=2',...files]);
