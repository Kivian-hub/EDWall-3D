import { textT as t } from './text-i18n.js';
import {indexVersion} from '../core/nwd/nwd-search-fields.mjs';
import {packSearchIndex,checkSearchIndexFile} from '../core/nwd/nwd-search-index.mjs';

let database;
function openDatabase() {
  database??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('portal-nwd-project-search',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('indexes');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return database;
}
const key=revision=>'v'+indexVersion+':'+revision;
export async function readCachedIndex(revision,part) {
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
    const request=db.transaction('indexes').objectStore('indexes').get(key(revision)+part);
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
export async function readUsableIndexMeta(revision) {
  const meta=await readCachedIndex(revision,':meta');
  if(!meta || meta.revision!==revision) return null;
  const blob=await readCachedIndex(revision,':blob');
  if(!blob || blob.size!==meta.byteLength) return null;
  try {
    await checkSearchIndexFile(async(offset,size)=>new Uint8Array(await blob.slice(offset,offset+size).arrayBuffer()),blob.size);
    return meta;
  } catch {return null;}
}
export async function saveSearchIndex(revision,index) {
  const blob=new Blob(packSearchIndex(index));
  const meta={revision,fields:index.fields,nodes:index.names.length-1,properties:index.owners.length,byteLength:blob.size};
  const db=await openDatabase();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction('indexes','readwrite');
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error || new Error(t('nwdSearch.storageFailed')));
    const records=tx.objectStore('indexes');
    records.put(blob,key(revision)+':blob');
    records.put(meta,key(revision)+':meta');
  });
  return {...meta,cache:'built'};
}
