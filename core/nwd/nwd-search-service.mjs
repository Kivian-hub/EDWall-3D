import {searchFields} from './nwd-search-fields.mjs';

export function createNwdSearchService(list, prepare, lookup, dispose) {
  const current=new Map();
  let queue=Promise.resolve(),closed=false;
  function enqueue(source) {
    const entry={source,model:source.filename,modelName:source.name || source.filename,
      revision:null,status:'queued',progress:0,nodes:0,properties:0,fields:[]};
    current.set(source.filename,entry);
    queue=queue.then(async()=>{
      if(closed || current.get(source.filename)!==entry) return;
      entry.status='building';
      try {
        const summary=await prepare(source,p=>{entry.progress=p;});
        Object.assign(entry,summary,{status:'ready',progress:100});
      } catch(error) {
        entry.status='error';
        entry.error=error.message || String(error);
      }
    });
    return entry;
  }
  return {
    async search(params) {
      const sources=await list();
      const files=new Set(sources.map(s=>s.filename));
      for(const key of current.keys()) if(!files.has(key)) current.delete(key);
      const requested=params.get('model');
      const entries=sources.filter(s=>!requested || s.filename===requested).map(source=>{
        const existing=current.get(source.filename);
        if(existing && existing.source.stamp===source.stamp && !(params.get('retry')==='1' && existing.status==='error')) {
          existing.modelName=source.name || source.filename;
          return existing;
        }
        return enqueue(source);
      });
      const offset=Math.max(0,Math.trunc(Number(params.get('offset')))||0);
      const limit=Math.max(1,Math.min(200,Math.trunc(Number(params.get('limit') ?? 50))||50));
      const q=(params.get('q') || '').slice(0,512);
      const available=entries.filter(entry=>entry.status==='ready');
      const models=entries.map(({source,...publicState})=>publicState);
      const pages=[];
      async function read(entry,from,count) {
        try {
          return await lookup(entry,q,from,count);
        } catch(error) {
          entry.status='error';entry.error=error.message || String(error);
          Object.assign(models.find(m=>m.model===entry.model),{status:'error',error:entry.error});
          return {items:[],total:0,counts:[0,0,0,0]};
        }
      }
      if(q) for(const entry of available) {
        const page=await read(entry,available.length===1?offset:0,offset && available.length>1?0:limit);
        pages.push({entry,...page});
      }
      if(offset && pages.length>1) {
        // Global order is match quality, model order, then node ID. A page
        // intersects one contiguous slice of the sorted hits in each model.
        let position=0;
        for(let rank=0;rank<4;rank++) for(const page of pages) {
          const count=page.counts[rank];
          const begin=Math.max(position,offset),end=Math.min(position+count,offset+limit);
          if(begin<end) {
            page.from??=page.counts.slice(0,rank).reduce((a,b)=>a+b,0)+begin-position;
            page.take=(page.take || 0)+end-begin;
          }
          position+=count;
        }
        for(const page of pages) if(page.take) page.items=(await read(page.entry,page.from,page.take)).items;
      }
      const total=pages.reduce((sum,p)=>sum+p.total,0);
      const items=pages.flatMap(({entry,items})=>items.map(hit=>({...hit,model:entry.model,modelName:entry.modelName,
        revision:entry.revision}))).sort((a,b)=>a.rank-b.rank).slice(0,limit);
      return {items,total,offset,limit,models,fields:searchFields,complete:models.every(m=>m.status==='ready')};
    },
    close(){closed=true;current.clear();dispose?.();}
  };
}
