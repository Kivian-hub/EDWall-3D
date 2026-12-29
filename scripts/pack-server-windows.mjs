// Reproduce the archived Test server with the revised dependency recipe.
// Never load or execute code from the source ZIP during assembly.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import JSZip from 'jszip';
import { runtimeDependency } from './windows-dependencies.mjs';

const pin = 'b25b9d6ffd3e778a634a4d43416f519891bc2ba1ecfc07721223029e98de9904';
const sha = data => createHash('sha256').update(data).digest('hex');
const [input, output] = process.argv.slice(2);
if (!input || !output) throw Error('Supply the archived Windows Test server and a new ZIP path');
const original = readFileSync(input);
if (sha(original) !== pin) throw Error('Unexpected Windows Test server');
const source = await JSZip.loadAsync(original, {checkCRC32:true});
const hashes = new Map((await source.file('FILES.sha256').async('string')).trimEnd().split('\n')
  .map(line => [line.slice(66), line.slice(0,64)]));
const result = new JSZip();
const inventory = [], skipped = [], edits = [], libraries = [];
const add = (name,data) => result.file(name,data,{date:new Date('2026-12-27T00:00:00Z'),createFolders:false});
const root = join(import.meta.dirname,'..');
const notice = await source.file('THIRD-PARTY-NOTICES.txt').async('string');
for (const name of Object.keys(source.files).sort()) {
  if (name === 'FILES.sha256') continue;
  let data = await source.file(name).async('nodebuffer');
  if (sha(data) !== hashes.get(name)) throw Error('File mismatch: ' + name);
  hashes.delete(name);
  if (name.startsWith('node_modules/')) {
    const installed = readFileSync(join(root,name));
    if (!data.equals(installed)) throw Error('Installed dependency differs: ' + name);
    if (name.endsWith('/package.json')) {
      const pkg = JSON.parse(data);
      if (!notice.includes('------- ' + pkg.name + ' ' + pkg.version + ' · ')) throw Error('Missing notice: ' + name);
      libraries.push({name:pkg.name,version:pkg.version,license:pkg.license});
    }
    data = runtimeDependency(name,installed);
    if (!data) { skipped.push(name); continue; }
    if (!data.equals(installed)) edits.push({name,before:sha(installed),after:sha(data)});
  } else if (name === 'START.html' || name === 'START.txt') {
    data = Buffer.from(data.toString().replaceAll('test-2026.12.27.3', 'EDWall-3D'));
  } else if (name === 'NOTICE') {
    data = Buffer.concat([data, Buffer.from('\nThe pg-protocol and pg-cloudflare runtime copies omit debugging references. Development files are excluded.\n')]);
  }
  if (/\.(?:[cm]?js|css|html)$/i.test(name) && data.includes('sourceMappingURL=')) throw Error(name);
  inventory.push(sha(data) + '  ' + name);
  add(name,data);
}
if (hashes.size || edits.length !== 8 || libraries.length !== 31) throw Error('Unexpected server inventory');
add('FILES.sha256', inventory.join('\n') + '\n');
const bytes = await result.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}});
writeFileSync(output,bytes,{flag:'wx'});
console.log(JSON.stringify({source:pin,sha256:sha(bytes),files:inventory.length+1,edits,skipped,libraries},null,2));
