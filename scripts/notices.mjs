import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DISPLAY_NAME, SEMVER } from './release-identity.mjs';

export const root = resolve(import.meta.dirname,'..');
const read = path => readFileSync(join(root,path),'utf8').replaceAll('\r\n','\n').trim();
const lock = JSON.parse(read('package-lock.json')).packages;
export const desktop = ['csv-parse','fflate','jszip','pg','read-excel-file','sql.js','three','web-ifc'];
export const pdfAssets = ['LICENSE','build/pdf.min.mjs','build/pdf.worker.min.mjs'];
export function dependencies(names) {
  const result = new Set();
  function visit(name, parent='', optional=false) {
    let path;
    for (;;) {
      path = (parent ? parent+'/' : '')+'node_modules/'+name;
      if (lock[path] && existsSync(join(root,path,'package.json'))) break;
      if (!parent) {
        if(optional) return;
        throw Error('Missing dependency '+name);
      }
      parent=parent.split('/node_modules/').slice(0,-1).join('/node_modules/');
    }
    if (result.has(path)) return;
    result.add(path);
    const entry=lock[path];
    for (const dep of Object.keys(entry.dependencies||{})) visit(dep,path);
    // pdfjs-dist runs in a browser worker. It uses no Node canvas bindings.
    if (name !== 'pdfjs-dist') for (const dep of Object.keys(entry.optionalDependencies||{})) visit(dep,path,true);
  }
  names.forEach(n=>visit(n));
  return [...result].sort();
}

export function notices(){
  const texts=[DISPLAY_NAME+' · '+SEMVER,read('LICENSE'),
    'Third-party components · Desktop and Portable (includes transitive dependencies).',
    'web-ifc 0.0.81 · unmodified · MPL 2.0 · corresponding source code:',
    'https://github.com/ThatOpen/engine_web-ifc/tree/43189a7d65cd6e471d3fb674939dd1844ee46ac6',
    'NwcIO · parser reference and test vectors · https://github.com/IOExtend/NwcIO',read('licenses/NwcIO.txt'),
    'core-js 3.51.0 · bundled with PDF.js (legacy browser build)',read('licenses/core-js.txt'),
    'meshoptimizer · bundled with Three.js',read('licenses/meshoptimizer.txt'),
    'Earcut · bundled with Three.js',read('licenses/earcut.txt')];
  for(const folder of dependencies([...desktop,'pdfjs-dist'])){
    const entry=lock[folder], name=folder.split('node_modules/').at(-1);
    const files=readdirSync(join(root,folder)).filter(f=>/^(licen[cs]e|notice|copying)(\..+)?$/i.test(f));
    const docs=files.map(f=>read(folder+'/'+f));
    if(!docs.length && existsSync(join(root,folder,'README.md'))){
      const note=read(folder+'/README.md').split(/^## license\s*$/im)[1];
      if(note) docs.push(note.trim());
    }
    if(!docs.length) throw Error('Check license of '+name);
    texts.push('------- '+name+' '+entry.version+' · '+entry.license+' -------',...docs);
  }
  return texts.join('\n\n')+'\n';
}
