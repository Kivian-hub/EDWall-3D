import {Worker} from 'node:worker_threads';
import {lstat} from 'node:fs/promises';
import {join,basename} from 'node:path';
import {createSearchChannel} from './nwd-search-channel.mjs';
import {createNwdSearchService} from './nwd-search-service.mjs';

export function createServerNwdSearch(catalog,modelsDir,cacheDir) {
  const start=()=>new Worker(new URL('./nwd-search-worker.mjs',import.meta.url),{execArgv:[]});
  const builder=createSearchChannel(start,0);
  const reader=createSearchChannel(start,60000);
  return createNwdSearchService(async()=>{
    const models=catalog.models.list().filter(m=>/\.nw[dc]$/i.test(m.filename) && m.filename===basename(m.filename));
    return Promise.all(models.map(async model=>{
      const path=join(modelsDir,model.filename);
      let stamp='missing';
      try {const s=await lstat(path,{bigint:true}); if(s.isFile()) stamp=[s.ino,s.size,s.ctimeNs,s.mtimeNs].join(':');} catch {}
      return {...model,path,stamp};
    }));
  },(source,progress)=>{
    if(source.stamp==='missing') throw new Error('Файл модели отсутствует в проекте.');
    return builder.call({type:'prepare',source,cacheDir},progress);
  },(entry,q,offset,limit)=>reader.call({type:'lookup',revision:entry.revision,q,offset,limit,cacheDir}),
  ()=>{builder.close();reader.close();});
}
