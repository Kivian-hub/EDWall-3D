import { textT as t } from './text-i18n.js';
import { workerSource } from '@tectum-3d/nwd-parser';
import {buildSearchIndex,unpackSearchIndex,searchIndex} from '../core/nwd/nwd-search-index.mjs';
import {contentSha256} from './nwd-content-hash.js';
import {readCachedIndex,readUsableIndexMeta,saveSearchIndex} from './nwd-search-storage.js';

let hot;
self.onmessage=async({data})=>{
  const {type,id,q,offset,limit,source}=data;
  let {revision}=data;
  try {
    let result;
    if(type==='fingerprint') {
      result=await contentSha256(source);
    } else if(type==='prepare') {
      const bytes=workerSource(source);
      revision??=await contentSha256(source);
      const meta=await readUsableIndexMeta(revision);
      result=meta?{...meta,cache:'indexeddb'}:await saveSearchIndex(revision,buildSearchIndex(bytes,
        progress=>self.postMessage({id,progress})));
    } else {
      if(hot?.revision!==revision) {
        hot=null;
        const blob=await readCachedIndex(revision,':blob');
        if(!blob) throw new Error(t('nwdSearchWorker.indexUnavailable'));
        hot={revision,index:unpackSearchIndex(new Uint8Array(await blob.arrayBuffer()))};
      }
      result=searchIndex(hot.index,q,offset,limit);
    }
    self.postMessage({id,result});
  } catch(error){self.postMessage({id,error:error.message || String(error)});}
};
