import SearchWorker from './nwd-search-worker.js?worker&inline';
import {createNwdSearchService} from '../core/nwd/nwd-search-service.mjs';
import {createSearchChannel} from '../core/nwd/nwd-search-channel.mjs';

export function createBrowserNwdSearch(list,readSource,sessionFor) {
  const builder=createSearchChannel(()=>new SearchWorker(),0);
  const reader=createSearchChannel(()=>new SearchWorker(),60000);
  return createNwdSearchService(async()=>(await list()).filter(m=>['nwd','nwc'].includes(m.format))
    .map(m=>({...m,stamp:m.revision || sessionFor(m.url)?.contentHash || m.url})),async (model,progress)=>{
      const active=sessionFor(model.url);
      let source,revision;
      if(active?.contentHash && (!model.revision || active.sourceRevision===model.revision)) {
        // Folder files can share a name, size and last-modified timestamp.
        // A report's immutable current viewer already owns the source. For
        // catalog files, check the full bytes before trusting that session.
        if(model.revision) {
          source=await readSource(model);
          revision=await builder.call({type:'fingerprint',source});
        }
        if(!revision || revision===active.contentHash)
          return active.worker.call('nwBuildSearchIndex',{revision:active.contentHash},[],p=>progress(p.percent));
      }
      return builder.call({type:'prepare',source:source || await readSource(model),revision},progress);
    },(entry,q,offset,limit)=>reader.call({type:'lookup',revision:entry.revision,q,offset,limit}),
    ()=>{reader.close();builder.close();});
}
