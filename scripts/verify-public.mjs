import {execFileSync} from 'node:child_process';
import {readFileSync,lstatSync,existsSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {schemaVersion} from '../core/catalog/schema-version.mjs';
import {notices,root} from './notices.mjs';
import JSZip from 'jszip';
import {dirname,resolve} from 'node:path';
process.chdir(root);
const files=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const approved=new Set(['examples/review.ifc','examples/review.csv','examples/site-update.csv','examples/register-en.xlsx','data/tags.csv','data/plant-room.ifc','data/scan-properties.json','data/home-network.example.json',
 'test/fixtures/native-sample.nwc','test/fixtures/sample.nwc','test/fixtures/registry.xlsx','test/fixtures/soma-demo.zip']);
const forbidden=/^(?:\.agents|\.codex|\.local|\.planning|artifacts|runtime|node_modules|dist[^/]*|scratch|backups|release|data|test\/fixtures|output|graphify-out)\/|^(?:AGENTS\.md|action-plan\.md)$/i;
const sensitive=/(?:^|\/)\.env(?:\.|$)|\.(?:env|log|zip|sqlite.*|db|pfx|key|pem|jks|apk|exe|dll|xlsx|ifc|rvm|nwd|nwc|bak|onnx)$/i;
const secret=/-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----|gh[pousr]_[0-9A-Za-z]{30,}|github_pat_[\w]{40,}|sk-[A-Za-z0-9_-]{28,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|[A-Z]:[\\/]+Users[\\/]+|[A-Z]:[\\/]+Synapse[\\/]+|(?:postgres(?:ql)?|https?):\/\/[^\s/:]+:[^\s@]+@/i;
async function scan(name,bytes,depth=0){
  if(bytes.subarray(0,2).toString()==='PK'){
    assert.ok(depth<3,name);
    const archive=await JSZip.loadAsync(bytes);
    for(const item of Object.values(archive.files)){
      if(!item.dir)await scan(name+'/'+item.name,await item.async('nodebuffer'),depth+1);
    }
  }else assert.ok(!secret.test(bytes.toString('utf8')) && !secret.test(bytes.toString('utf16le')), 'Review sensitive pattern in '+name);
}
assert.ok(files.length>100);
for(const name of files){
  assert.ok(approved.has(name)||(!forbidden.test(name)&&!sensitive.test(name)),name);
  assert.ok(lstatSync(name).isFile(),name);
  await scan(name,readFileSync(name));
}
for(const name of approved)assert.ok(files.includes(name),'Missing '+name);
for(const name of ['README.md','README.ru.md','SECURITY.md','CONTRIBUTING.md','CODE_OF_CONDUCT.md','LICENSE','docs/CONCEPT.md','docs/CONCEPT.ru.md','docs/QUICKSTART.md','docs/BENCHMARK.md','docs/COMPONENTS.md','docs/COMPONENTS.ru.md','docs/METABASE.md','docs/METABASE.ru.md','docs/LOCAL_NETWORK.md','docs/LOCAL_NETWORK.ru.md','docs/SOMA.md','docs/SOMA.ru.md','docs/images/overview-en.png','docs/images/demo-walkthrough.gif','docs/images/social-preview.png','.github/workflows/check.yml','.github/dependabot.yml']){
  assert.ok(files.includes(name),name);
}
// Markdown links must resolve to real files in the public tree.
for(const name of files.filter(name=>name.endsWith('.md'))){
  const text=readFileSync(name,'utf8').replace(/```[\s\S]*?```/g,'');
  for(const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)){
    let target=match[1].trim().replace(/^<|>$/g,'');
    if(!target || /^(?:[a-z][a-z0-9+.-]*:|#)/i.test(target)) continue;
    target=target.split('#')[0];
    if(!target) continue;
    try{ target=decodeURIComponent(target); }catch{}
    assert.ok(existsSync(resolve(dirname(name),target)),'Broken Markdown link in '+name+': '+match[1]);
  }
}
const pkg=JSON.parse(readFileSync('package.json'));
const lock=JSON.parse(readFileSync('package-lock.json'));
assert.equal(pkg.version,lock.version);
for(const [loc,entry] of Object.entries(lock.packages||{})){
  if(entry?.resolved){
    const isWorkspaceLink=entry.link===true&&/^packages\/[^/]+$/.test(entry.resolved);
    assert.ok(isWorkspaceLink||entry.resolved.startsWith('https://registry.npmjs.org/'),'Non-npm resolved URL in '+loc+': '+entry.resolved);
  }
}
for(const name of files){
  if(/\.(png|gif|jpg|ico|wasm|zip|xlsx|sqlite|db|pdf|ifc|nwd|rvm)$/i.test(name))continue;
  const text=readFileSync(name,'utf8');
  assert.ok(!/\bPORTAL_[A-Z0-9_]+\b/.test(text),'Legacy PORTAL_* env var in '+name);
  assert.ok(!/__PORTAL_[A-Z0-9_]+__/.test(text),'Legacy __PORTAL_* identifier in '+name);
}
assert.equal(schemaVersion,24);
assert.ok(readFileSync('server/api-routes.mjs','utf8').includes(pkg.version));
assert.ok(notices().includes('Mozilla Public License'));
const tests=JSON.parse(readFileSync('scripts/test-files.json'));
for(const name of files.filter(x=>x.endsWith('.test.mjs'))){
  const isWorkspaceTest=/^packages\/[^/]+\/test\/[^/]+\.test\.mjs$/.test(name)&&pkg.scripts['test:packages'];
  assert.ok(isWorkspaceTest||tests.includes(name)||Object.values(pkg.scripts).some(s=>s.includes(name)),name);
}
console.log(files.length+' files checked. Manual review of redistribution rights is still required.');
