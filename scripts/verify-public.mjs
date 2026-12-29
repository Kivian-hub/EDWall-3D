import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,lstatSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {schemaVersion} from '../core/catalog/schema-version.mjs';
import {notices,root} from './notices.mjs';
import {renderLocales} from './pack-locales.mjs';
import JSZip from 'jszip';
import {verifyDocs} from './verify-docs.mjs';
process.chdir(root);
// Before staging, check new files as well. CI always verifies the tracked tree.
const inventory = process.argv.includes('--worktree') ? ['--cached','--others','--exclude-standard'] : [];
const files=execFileSync('git',['ls-files','-z',...inventory],{encoding:'utf8'}).split('\0').filter(Boolean);
const legacyRulesPath = 'scripts/legacy-allowlist.json';
const legacyRules = JSON.parse(readFileSync(legacyRulesPath, 'utf8'));
const legacyName = /CadLink(?:[a-z0-9_]+|\.[a-z0-9_]+)*|3D Portal|3DPortal|ifc-tag-portal|x-portal-[a-z0-9-]*|reportPortal|synapse\.language|Synapse · (?:selection v1|выборка v1|NWD)|Реестр Synapse/gi;
const legacyProtocol = /\bPORTAL_[A-Z0-9_]+\b|__PORTAL_[A-Z0-9_]+__/g;

function findLegacyMarkers(text) {
  return new Set([...text.matchAll(legacyName), ...text.matchAll(legacyProtocol)]
    .map(([marker]) => marker.toLowerCase()));
}

assert.equal(legacyRules.version, 2, 'Unsupported legacy allowlist schema');
const legacyAllowed = new Map();
for (const { path, reason, markers } of legacyRules.entries) {
  assert.ok(path && reason?.trim() && Array.isArray(markers) && markers.length, 'Invalid legacy allowlist entry');
  assert.ok(files.includes(path) && path !== legacyRulesPath, 'Stale legacy allowlist path: ' + path);
  assert.ok(!legacyAllowed.has(path), 'Duplicate legacy allowlist path: ' + path);
  assert.equal(new Set(markers).size, markers.length, 'Duplicate legacy marker: ' + path);
  legacyAllowed.set(path, new Set(markers));
}
const approved=new Set(['examples/unit-02.rvm','examples/unit-02.att','examples/review.ifc','examples/review.csv','examples/site-update.csv','examples/register-en.xlsx','data/tags.csv','data/plant-room.ifc','data/scan-properties.json','data/home-network.example.json',
 'test/fixtures/native-sample.nwc','test/fixtures/sample.nwc','test/fixtures/registry.xlsx','test/fixtures/soma-demo.zip','test/fixtures/published-standard.zip',...files.filter(name=>name.startsWith('test/fixtures/au8-wire'))]);
const forbidden=/^(?:\.agents|\.codex|\.local|\.planning|artifacts|runtime|node_modules|dist[^/]*|scratch|backups|release|data|test\/fixtures|output|graphify-out)\/|^(?:AGENTS\.md|action-plan\.md)$/i;
const sensitive=/(?:^|\/)\.env(?:\.|$)|\.(?:env|log|zip|sqlite.*|db|pfx|key|pem|jks|apk|exe|dll|xlsx|ifc|att|rvm|nwd|nwc|bak|onnx)$/i;
const secret=/-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----|gh[pousr]_[0-9A-Za-z]{30,}|github_pat_[\w]{40,}|sk-[A-Za-z0-9_-]{28,}|AKIA[A-Z0-9]{16}|AIza[\w-]{35}|[A-Z]:[\\/]+Users[\\/]+|[A-Z]:[\\/]+Synapse[\\/]+|(?:postgres(?:ql)?|https?):\/\/[^\s/:]+:[^\s@]+@/i;
const emailRe=/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const credentialAssignment=/(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*['"`][^'"`\s]{12,}['"`]/i;
function checkSensitiveText(name,text){
  assert.ok(!secret.test(text) && !credentialAssignment.test(text),'Review sensitive pattern in '+name);
  for(const match of text.matchAll(emailRe)){
    assert.ok(/@(?:[^@\s]+\.)?(?:invalid|example|test|local)$/i.test(match[0]),'Review personal email in '+name);
  }
}
async function scan(name,bytes,depth=0){
  if(bytes.subarray(0,2).toString()==='PK'){
    assert.ok(depth<3,name);
    const archive=await JSZip.loadAsync(bytes);
    for(const item of Object.values(archive.files)){
      if(!item.dir)await scan(name+'/'+item.name,await item.async('nodebuffer'),depth+1);
    }
  }else{
    checkSensitiveText(name,bytes.toString('utf8'));
    checkSensitiveText(name,bytes.toString('utf16le'));
  }
}
assert.ok(files.length>100);
for(const name of files){
  assert.ok(approved.has(name)||(!forbidden.test(name)&&!sensitive.test(name)),name);
  assert.ok(lstatSync(name).isFile(),name);
  if(name==='src/locales/packed.js'){
    // Compressed bytes are not text. Prove the entire file is generated from
    // the three source dictionaries scanned here, including the JS wrapper.
    const {code,locales,legacyWords}=renderLocales();
    assert.equal(readFileSync(name,'utf8').replaceAll('\r\n','\n')===code,true,'Regenerate '+name);
    await scan(name,Buffer.from(code.replace(locales,'').replace(legacyWords,'')));
  }else if(name==='core/documents/offline-ocr.mjs'){
    // Verify the complete compressed stream and scan the decoded bytes. Base64
    // substrings can resemble credential prefixes even for public language data.
    const pins=new Map([
      ['worker','87a975230a6af3df79bb0af1b404ccb29760ac15841a77c46d1e145309386f49'],
      ['wasm','34e8d50cac216427d86bf397d610fdd9f49492539bbcdfbfccc4eda20c810bea'],
      ['english','89ab69e95db43c35c2b816e276451473551a3e19a39bdce1a71983bd730e2cac'],
      ['russian','5fd76d12c886690162d5057ad6d58622ad40a79c9daf55f517b8e4f6b1eb272e']
    ]);
    const source=readFileSync(name,'utf8').replaceAll('\\r\\n','\\n');
    assert.equal(createHash('sha256').update(source).digest('hex'),'9492f1b0fe91d2ac452e998984f38cc0695c0414b8a87bca3ea5d736ff83fc3a');
    let adapter=source;
    for(const [,part,encoded] of source.matchAll(/(worker|wasm|english|russian):"([A-Za-z0-9+/=]+)"/g)){
      const bytes=gunzipSync(Buffer.from(encoded,'base64'));
      assert.equal(createHash('sha256').update(bytes).digest('hex'),pins.get(part),part);
      pins.delete(part);
      await scan(name+'/'+part,bytes);
      adapter=adapter.replace(encoded,'');
    }
    assert.equal(pins.size,0);
    await scan(name,Buffer.from(adapter));
  }else await scan(name,readFileSync(name));
}
for(const name of approved)assert.ok(files.includes(name),'Missing '+name);
for(const name of ['README.md','README.ru.md','SECURITY.md','CONTRIBUTING.md','CODE_OF_CONDUCT.md','LICENSE','docs/CONCEPT.md','docs/CONCEPT.ru.md','docs/QUICKSTART.md','docs/BENCHMARK.md','docs/COMPONENTS.md','docs/COMPONENTS.ru.md','docs/METABASE.md','docs/METABASE.ru.md','docs/LOCAL_NETWORK.md','docs/LOCAL_NETWORK.ru.md','docs/SOMA.md','docs/SOMA.ru.md','docs/images/overview-en.png','docs/images/demo-walkthrough.gif','docs/images/social-preview.png','.github/workflows/check.yml','.github/dependabot.yml']){
  assert.ok(files.includes(name),name);
}
verifyDocs(files);
const pkg=JSON.parse(readFileSync('package.json'));
const lock=JSON.parse(readFileSync('package-lock.json'));
assert.equal(pkg.version,lock.version);
for(const [loc,entry] of Object.entries(lock.packages||{})){
  if(entry?.resolved){
    const isWorkspaceLink=entry.link===true&&/^packages\/[^/]+$/.test(entry.resolved);
    assert.ok(isWorkspaceLink||entry.resolved.startsWith('https://registry.npmjs.org/'),'Non-npm resolved URL in '+loc+': '+entry.resolved);
  }
}
const binaryArtifact = /\.(png|gif|jpg|ico|wasm|zip|xlsx|sqlite|db|pdf|ifc|nwd|nwc|rvm)$/i;
for (const name of files) {
  if (name === legacyRulesPath || binaryArtifact.test(name)) {
    assert.ok(!legacyAllowed.has(name), 'Unexpected legacy allowlist path: ' + name);
    continue;
  }
  const actual = findLegacyMarkers(readFileSync(name, 'utf8'));
  const allowed = legacyAllowed.get(name) ?? new Set();
  for (const marker of actual) {
    assert.ok(allowed.has(marker), 'Legacy marker outside allowlist: ' + name + ' (' + marker + ')');
  }
  for (const marker of allowed) {
    assert.ok(actual.has(marker), 'Stale legacy marker: ' + name + ' (' + marker + ')');
  }
}
assert.equal(schemaVersion,26);
assert.ok(readFileSync('server/api-routes.mjs','utf8').includes('version: PUBLIC_VERSION'));
execFileSync(process.execPath,['scripts/verify-identity.mjs'],{stdio:'inherit'});
assert.ok(notices().includes('Mozilla Public License'));
const tests=JSON.parse(readFileSync('scripts/test-files.json'));
for(const name of files.filter(x=>x.endsWith('.test.mjs'))){
  const isWorkspaceTest=/^packages\/[^/]+\/test\/[^/]+\.test\.mjs$/.test(name)&&pkg.scripts['test:packages'];
  assert.ok(isWorkspaceTest||tests.includes(name)||Object.values(pkg.scripts).some(s=>s.includes(name)),name);
}
console.log(files.length+' files checked. Manual review of redistribution rights is still required.');
