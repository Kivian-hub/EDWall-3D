import {withModelFile,modelHash} from '../ifc/model-file.mjs';
import {parentPort} from 'node:worker_threads';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {stat,readFile,writeFile,rename,rm,open,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {indexVersion} from './nwd-search-fields.mjs';
import {buildSearchIndex,packSearchIndex,unpackSearchIndex,searchIndex,checkSearchIndexFile} from './nwd-search-index.mjs';

let hot;
async function run({type,cacheDir,source,revision,q,offset,limit},progress) {
  if(type==='prepare') {
    const hash=createHash('sha256');
    for await (const block of createReadStream(source.path)) hash.update(block);
    revision=hash.digest('hex');
  }
  const file=join(cacheDir,'nwd-search-v'+indexVersion+'-'+revision+'.bin');
  if(type==='lookup') {
    if(hot?.file!==file) {
      hot=null;
      hot={file,index:unpackSearchIndex(await readFile(file))};
    }
    return searchIndex(hot.index,q,offset,limit);
  }
  try {
    const meta=JSON.parse(await readFile(file+'.json','utf8'));
    if(meta.revision===revision && (await stat(file)).size===meta.byteLength) {
      const handle=await open(file,'r');
      try {
        await checkSearchIndexFile(async(offset,size)=>{
          const bytes=Buffer.alloc(size);
          const {bytesRead}=await handle.read(bytes,0,size,offset);
          return bytes.subarray(0,bytesRead);
        },meta.byteLength);
      } finally {await handle.close();}
      return {...meta,cache:'disk'};
    }
  } catch {}
  hot=null;
  const index=withModelFile(source.path,bytes=>{
    if(modelHash(bytes)!==revision) throw new Error('Файл NWD изменился во время чтения.');
    return buildSearchIndex(bytes,progress);
  });
  await mkdir(cacheDir,{recursive:true});
  const tmp=file+'.'+randomUUID()+'.tmp';
  try {
    const handle=await open(tmp,'wx');
    let byteLength=0;
    try {
      for(const part of packSearchIndex(index)) {await handle.writeFile(part);byteLength+=part.byteLength;}
    } finally {await handle.close();}
    const meta={revision,nodes:index.names.length-1,properties:index.owners.length,fields:index.fields,byteLength};
    await writeFile(tmp+'.json',JSON.stringify(meta));
    await rename(tmp,file);
    await rename(tmp+'.json',file+'.json');
    return {...meta,cache:'built'};
  } finally {await Promise.all([rm(tmp,{force:true}),rm(tmp+'.json',{force:true})]);}
}
let queue=Promise.resolve();
parentPort.on('message',request=>{
  const {id}=request;
  queue=queue.then(async()=>{
    try {
      const result=await run(request,progress=>parentPort.postMessage({id,progress}));
      parentPort.postMessage({id,result});
    } catch(error){parentPort.postMessage({id,error:error.message});}
  });
});
