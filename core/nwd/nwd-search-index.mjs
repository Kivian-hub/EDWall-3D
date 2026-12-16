import {visitSearchableNwdMetadata} from './nwd-session.mjs';
import {nwdIdentityProperty} from './nwd-tag-matcher.mjs';
import {searchToken} from '../dataset/project-query.mjs';
import {indexVersion} from './nwd-search-fields.mjs';

const vectorNames=['parents','names','guids','owners','fieldIds','values'];
const magic=0x3249574e;
const encoder=new TextEncoder(),decoder=new TextDecoder();
const blockSize=4096;

class Numbers {
  data=new Uint32Array(4096);
  size=0;
  push(value) {
    if(this.size===this.data.length) {
      const larger=new Uint32Array(this.size*2);
      larger.set(this.data);
      this.data=larger;
    }
    this.data[this.size++]=value;
  }
  view() {return this.data.subarray(0,this.size);}
}

// Each sealed block owns at most 4096 interned strings. Keeping every distinct
// name in a Map would retain millions of heap objects on an industrial project.
function stringPool() {
  const blocks=[],foldedBlocks=[];
  let entries=[''],ids=new Map([['',0]]),base=0;
  function seal() {
    const packed=[];
    let previous='';
    for(const value of entries) {
      let head=0,tail=0;
      const shared=Math.min(value.length,previous.length);
      while(head<shared && value[head]===previous[head]) head++;
      while(head+tail<shared && value[value.length-tail-1]===previous[previous.length-tail-1]) tail++;
      packed.push(head+tail>12?[head,tail,value.slice(head,value.length-tail)]:value);
      previous=value;
    }
    blocks.push(encoder.encode(JSON.stringify(packed)));
    foldedBlocks.push(encoder.encode(searchToken('\0'+entries.map(s=>s.trim().replaceAll('\0',' ')).join('\0')+'\0')));
    base+=entries.length;
    entries=[];
    ids.clear();
  }
  function add(value) {
    if(!value) return 0;
    let id=ids.get(value);
    if(id!==undefined) return id;
    if(entries.length===blockSize) seal();
    id=base+entries.length;
    entries.push(value);
    ids.set(value,id);
    return id;
  }
  return {add,finish(){if(entries.length) seal();return {blocks,foldedBlocks,terms:base};}};
}

export function buildSearchIndex(bytes,progress=()=>{}) {
  return indexMetadata(visitor=>visitSearchableNwdMetadata(bytes,visitor),progress);
}

export function indexMetadata(visit,progress=()=>{}) {
  const pool=stringPool(),fields=[],fieldKeys=new Map();
  const columns=Object.fromEntries(vectorNames.map(k=>[k,new Numbers()]));
  function field(group,name) {
    const key=group+' / '+name;
    if(!fieldKeys.has(key)) {
      const accepted=nwdIdentityProperty({group,name}) ||
        (group.trim().toLowerCase()==='pdms' && name.trim().toLowerCase()==='имя в иерархии модели');
      fieldKeys.set(key,accepted?fields.push(key)-1:-1);
    }
    return fieldKeys.get(key);
  }
  visit({progress,node(id,parent,name,guid){
    columns.parents.push(Math.max(0,parent));
    columns.names.push(pool.add(name));
    columns.guids.push(pool.add(guid));
  },property(owner,group){
    for(const {name,value} of group.properties) {
      const id=field(group.name || '',name || '');
      if(id<0 || value==null || value==='') continue;
      columns.owners.push(owner);
      columns.fieldIds.push(id);
      columns.values.push(pool.add(String(value)));
    }
  }});
  progress(85);
  return {...pool.finish(),fields,...Object.fromEntries(vectorNames.map(k=>[k,columns[k].view()]))};
}

export function packSearchIndex(index) {
  const meta=encoder.encode(JSON.stringify({terms:index.terms,fields:index.fields,
    blocks:[...index.blocks,...index.foldedBlocks].map(b=>b.byteLength),sizes:vectorNames.map(k=>index[k].length)}));
  const header=new Uint32Array([magic,indexVersion,meta.length,0]);
  return [header,meta,new Uint8Array((4-meta.length%4)%4),...vectorNames.map(k=>index[k]),...index.blocks,...index.foldedBlocks];
}

function metadataSize(bytes,fileSize) {
  if(bytes.byteLength<16) throw new Error('Индекс NWD повреждён.');
  const view=new DataView(bytes.buffer,bytes.byteOffset,16);
  const size=view.getUint32(8,true);
  if(view.getUint32(0,true)!==magic || view.getUint32(4,true)!==indexVersion ||
    size>fileSize-16 || size>32*1024*1024) throw new Error('Версия индекса NWD устарела.');
  return size;
}
function directory(bytes,fileSize) {
  const meta=JSON.parse(decoder.decode(bytes));
  const {terms,sizes,blocks}=meta;
  if(!Number.isSafeInteger(terms) || terms<1 || !Array.isArray(blocks) || blocks.length!==2*Math.ceil(terms/blockSize) ||
     !Array.isArray(sizes) || sizes.length!==vectorNames.length || sizes[0]!==sizes[1] || sizes[1]!==sizes[2] ||
     sizes[3]!==sizes[4] || sizes[4]!==sizes[5] || [...sizes,...blocks].some(n=>!Number.isSafeInteger(n)||n<0) ||
     16+Math.ceil(bytes.byteLength/4)*4+4*sizes.reduce((a,b)=>a+b,0)+blocks.reduce((a,b)=>a+b,0)!==fileSize)
    throw new Error('Индекс NWD неполон или имеет устаревший формат.');
  return meta;
}
export async function checkSearchIndexFile(readRange,fileSize) {
  const size=metadataSize(await readRange(0,16),fileSize);
  directory(await readRange(16,size),fileSize);
}

export function unpackSearchIndex(bytes) {
  const start=bytes.byteOffset;
  const size=metadataSize(bytes,bytes.byteLength);
  const {terms,fields,sizes,blocks}=directory(bytes.subarray(16,16+size),bytes.byteLength);
  let offset=16+Math.ceil(size/4)*4;
  const index={terms,fields,blocks:[]};
  for(const [i,key] of vectorNames.entries()) {
    index[key]=new Uint32Array(bytes.buffer,start+offset,sizes[i]);
    offset+=sizes[i]*4;
  }
  for(const length of blocks) {
    index.blocks.push(bytes.subarray(offset,offset+length));
    offset+=length;
  }
  index.foldedBlocks=index.blocks.splice(blocks.length/2);
  return index;
}

function dictionaryMatches(index,q) {
  const matches=new Uint8Array(index.terms);
  for(let block=0;block<index.foldedBlocks.length;block++) {
    const text=decoder.decode(index.foldedBlocks[block]);
    let at=text.indexOf(q);
    let low=0,start=1;
    while(at>=0) {
      let end=text.indexOf('\0',start);
      while(end<at) {
        if(end<0) throw new Error('Повреждены разделители словаря NWD.');
        low++;
        start=end+1;
        end=text.indexOf('\0',start);
      }
      const prefix=at===start || (at===start+1 && (text[start]==='/' || text[start]==='='));
      matches[block*blockSize+low]=prefix?(at+q.length===end?1:2):3;
      at=text.indexOf(q,end+1);
    }
  }
  return matches;
}

export function searchIndex(index,raw,offset=0,limit=50) {
  const q=searchToken(raw);
  const {parents,names,guids,owners,fieldIds,values}=index;
  const pages=new Map();
  const word=id=>{
    const block=Math.floor(id/blockSize);
    if(!pages.has(block)) {
      const entries=JSON.parse(decoder.decode(index.blocks[block]));
      let previous='';
      for(let i=0;i<entries.length;i++){
        const value=entries[i];
        if(Array.isArray(value)){
          const [head,tail,middle]=value;
          entries[i]=previous.slice(0,head)+middle+(tail?previous.slice(-tail):'');
        }
        previous=entries[i];
      }
      if(pages.size===32) pages.delete(pages.keys().next().value);
      pages.set(block,entries);
    }
    return pages.get(block)[id%blockSize];
  };
  const row=(id,kind,field,value,rank)=>{
    const path=[];
    for(let node=id;node>0;node=parents[node]) path.push(word(names[node]));
    return {id,name:word(names[id]),path:path.reverse().join(' › '),kind,field,value,rank};
  };
  if(!q || q.includes('\0')) return {items:[],total:0,counts:[0,0,0,0]};
  if(/^#\d+$/.test(q)) {
    const id=Number(q.slice(1)),exists=id>0&&id<names.length;
    return {items:exists&&!offset&&limit?[row(id,'id','ID узла',String(id),0)]:[],total:Number(exists),counts:[Number(exists),0,0,0]};
  }
  const matches=dictionaryMatches(index,q);
  const ranks=new Uint8Array(names.length);
  const numeric=/^[1-9]\d*$/.test(q)?Number(q):0;
  let total=0;
  const counts=[0,0,0,0];
  for(let i=1;i<names.length;i++) {
    const nameRank=matches[names[i]],guidRank=matches[guids[i]];
    const rank=i===numeric?1:Math.min(nameRank||4,guidRank||4);
    if(rank<4) {ranks[i]=rank;total++;counts[rank]++;}
  }
  let properties;
  for(let i=0;i<owners.length;i++) {
    const rank=matches[values[i]];
    if(!rank) continue;
    const owner=owners[i],old=ranks[owner];
    if(old && old<=rank) continue;
    properties??=new Uint32Array(names.length);
    if(!old) total++;
    else counts[old]--;
    counts[rank]++;
    ranks[owner]=rank;
    properties[owner]=i+1;
  }
  const items=[];
  let skipped=0;
  for(let rank=1;rank<=3 && items.length<limit && total>offset;rank++) {
    for(let id=1;id<names.length && items.length<limit;id++) {
      if(ranks[id]!==rank || skipped++<offset) continue;
      const p=properties?.[id];
      if(p) items.push(row(id,'property',index.fields[fieldIds[p-1]],word(values[p-1]),rank));
      else if(id===numeric) items.push(row(id,'id','ID узла',String(id),rank));
      else if(matches[names[id]]===rank) items.push(row(id,'name','Имя узла',word(names[id]),rank));
      else items.push(row(id,'guid','GUID NWD',word(guids[id]),rank));
    }
  }
  return {items,total,counts};
}
