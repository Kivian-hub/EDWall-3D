import '../server/env-compat.mjs';
import {createHash} from 'node:crypto';
import {createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';

const root=resolve(import.meta.dirname,'..');
const scratch=process.env.TECTUM_SCRATCH_DIR?resolve(process.env.TECTUM_SCRATCH_DIR):resolve(root,'.local/scratch/tests');
mkdirSync(scratch,{recursive:true});
const temp=mkdtempSync(resolve(scratch,'run-'));
const base=process.argv.includes('--base');
const read=name=>JSON.parse(readFileSync(resolve(import.meta.dirname,name),'utf8'));
const run=args=>{
  const child=spawnSync(process.execPath,args,{
    cwd:root,stdio:'inherit',windowsHide:true,env:{...process.env,TEMP:temp,TMP:temp,TMPDIR:temp}
  });
  if(child.error)throw child.error;
  if(child.status!==0)process.exit(child.status??1);
};
if(!base){
  for (const [file,expected] of Object.entries(read('local-assets.json'))){
    const path=resolve(root,file);
    if(!existsSync(path))throw new Error('Нет локального компонента '+file+'. Для проверки без модели выполните npm run test:base.');
    const hash=createHash('sha256');
    for await(const chunk of createReadStream(path))hash.update(chunk);
    if(hash.digest('hex')!==expected)throw new Error('Неверная контрольная сумма '+file);
  }
}
// Serve a dedicated test build to avoid overwriting a running Desktop.
const build=resolve(temp,'web');
run(['node_modules/vite/bin/vite.js','build','--outDir',build]);
process.env.TECTUM_WEB_ROOT=build;
const skip=base?['--test-skip-pattern=SQLite returns exact tag codes and the local generator']:[];
run(['--test','--test-concurrency=2',...skip,...read('test-files.json')]);
