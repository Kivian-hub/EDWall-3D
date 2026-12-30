// This module is imported only by the local server, never the Portable router.
import { isDeepStrictEqual } from 'node:util';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, rename, stat } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { basename, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { request as secureRequest } from 'node:https';
import { modelRows } from '../src/audit-scope.js';
import '../core/documents/document-register.mjs';

const L=globalThis.EDWallLinks;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const max=64*1024*1024;
function requireValue(value){if(!value)throw new Error('Check the Hub project, data and revision.');}

// Stream only the source element records. Skip mesh buffers and unrelated
// groups without materializing geometry or copying any project documents.
export async function sourceElements(path,wanted) {
  const input=createReadStream(path);
  const stream=input.pipe(createGunzip());
  input.on('error',error=>stream.destroy(error));
  const chunks=stream[Symbol.asyncIterator]();
  let block=Buffer.alloc(0);
  async function read(n,keep=true){
    const result=keep?Buffer.allocUnsafe(n):null;
    let offset=0;
    while(offset<n){
      if(!block.length){
        const next=await chunks.next();
        requireValue(!next.done);
        block=next.value;
      }
      const count=Math.min(n-offset,block.length);
      if(keep)block.copy(result,offset,0,count);
      offset+=count;
      block=block.subarray(count);
    }
    return result;
  }
  try{
    const header=await read(24);
    requireValue(header.readUInt32LE(0)===0x4d443350&&header.readUInt32LE(4)===1);
    for(let index=0;index<header.readUInt32LE(8);index++){
      const part=await read(12);
      requireValue([2,4].includes(part[8]));
      await read(4*part.readUInt32LE(0)+4*Math.ceil(part.readUInt32LE(4)*part[8]/4),false);
    }
    await read(72*header.readUInt32LE(16),false);
    let left=header.readUInt32LE(20), size=0, elements;
    const text=[],selected=new Map();
    // The first line indexes GUIDs. Actual values live in subsequent
    // property groups. Decode one group at a time, not the geometry.
    function group(line){
      if(!elements){
        const packet=JSON.parse(line.endsWith(',"meta":{')?line+'}}':line);
        elements=packet.elements;
        requireValue(elements.length===header.readUInt32LE(12));
        if(packet.meta && !line.endsWith(',"meta":{'))collect(packet.meta);
        return;
      }
      if(line&& !line.startsWith('},'))collect(JSON.parse('{'+line.replace(/,$/,'')+'}'));
    }
    function collect(meta){
      for(const [guid,row] of Object.entries(meta)){
        if(!wanted||wanted.has(guid))selected.set(guid,{...row,guid});
      }
    }
    while(left){
      const part=await read(Math.min(65536,left));
      left-=part.length;
      let start=0;
      while(start<part.length){
        const end=part.indexOf(10,start);
        const slice=end<0?part.subarray(start):part.subarray(start,end);
        size+=slice.length;
        requireValue(size<=max*2);
        text.push(slice);
        if(end<0)break;
        group(Buffer.concat(text).toString('utf8'));
        text.length=0;size=0;start=end+1;
      }
    }
    if(size&&!elements)group(Buffer.concat(text).toString('utf8'));
    requireValue(elements);
    return elements.flatMap(([id])=>selected.get(id)||[]);
  } finally {input.destroy();stream.destroy();}
}

// Hub accepts the same project document either in one request or in
// numbered blocks. Do not acknowledge a partially received document.
async function send(config, body) {
  const part = 4 * 1024 * 1024;
  const limit = 512 * 1024 * 1024;
  const raw = Buffer.from(JSON.stringify(body));
  requireValue(raw.length <= limit);
  const {installation, project, scope} = body;
  const requestPart = (transfer, token, index = 0, payload = '') =>
    post(config, {installation, project, scope, transfer, token, part: index, payload});
  let reply;
  if (raw.length <= part) {
    try {
      reply = await post(config, {...body, transfer: 'stream'});
    } catch (error) {
      if (error.status !== 400) throw error;
      reply = await post(config, body);
    }
  } else {
    const token = createHash('sha256').update(raw).digest('hex');
    const {position, token: returned} = await requestPart('position', token);
    const count = Math.ceil(raw.length / part);
    requireValue(returned === token && Number.isInteger(position) && position >= 0 && position <= count);
    for (let i = position; i < count; i++) {
      const chunk = raw.subarray(i * part, (i + 1) * part).toString('base64');
      const ack = await requestPart('write', token, i, chunk);
      requireValue(ack.token === token && ack.position === i + 1);
    }
    reply = await requestPart('finish', token, count);
  }
  if (!Object.hasOwn(reply, 'parts')) return reply;
  const {size, parts, token, projects} = reply;
  requireValue(Number.isSafeInteger(size) && size > 0 && size <= limit && parts === Math.ceil(size / part));
  const chunks = [];
  for (let i = 0; i < parts; i++) {
    const row = await requestPart('read', token, i);
    requireValue(row.token === token && row.part === i);
    const chunk = Buffer.from(row.payload, 'base64');
    requireValue(chunk.length === Math.min(part, size - i * part));
    chunks.push(chunk);
  }
  const result = Buffer.concat(chunks);
  requireValue(createHash('sha256').update(result).digest('hex') === token);
  return {...JSON.parse(result.toString('utf8')), projects};
}

async function post(config,body){
  const bytes=Buffer.from(JSON.stringify(body));
  requireValue(bytes.length<=max);
  return await new Promise((resolve,reject)=>{
    const transport=config.host?secureRequest:request;
    const req=transport({hostname:config.host||'127.0.0.1',ca:config.ca||undefined,port:config.port,path:'/api/project-sync',method:'POST',
      headers:{Authorization:'Bearer '+config.key,'Content-Type':'application/json','Content-Length':bytes.length}},res=>{
      if(res.statusCode!==200){res.resume();reject(Object.assign(new Error('Hub could not confirm this revision.'), {status: res.statusCode}));return;}
      const parts=[];let size=0;
      res.on('error',reject);
      res.on('data',chunk=>{size+=chunk.length;if(size>max*2)res.destroy(new Error('Hub response too large.'));else parts.push(chunk);});
      res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch(e){reject(e);}});
    });
    req.on('error',reject);
    req.setTimeout(5000,()=>req.destroy(new Error('Hub unavailable.')));
    req.end(bytes);
  });
}

async function allowed(folder){
  try{
    const file=join(folder,'audit-access.json');
    requireValue((await stat(file)).size<=8*1024*1024);
    const policy=JSON.parse(await readFile(file,'utf8'));
    requireValue(policy.schema==='edwall.3d.audit-access.v1'&&Object.keys(policy).length===2&&
      Array.isArray(policy.allow)&&policy.allow.length<=100000&&policy.allow.every(v=>typeof v==='string'&&v.trim()));
    const tags=new Set(policy.allow);
    requireValue(tags.size===policy.allow.length);
    return tags;
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
}

export function modelSource({catalog,baseDataDir,meshCacheDir}){
  let lastInput='',snapshot;
  async function publishable(){
    const list=catalog.models.list();
    if(list.some(m=>['pending','processing'].includes(m.meshStatus)))return null;
    const tags=catalog.tags().filter(t=>t.geometryIds?.length).map(t=>({code:t.code,geometryIds:t.geometryIds}));
    const policy=await allowed(baseDataDir);
    const permitted=tags.filter(t=>!policy||policy.has(t.code));
    const stamp=hash([list.map(m=>[m.id,m.meshFilename,m.meshStatus,m.meshSizeBytes,m.updatedAt]),permitted]);
    if(stamp!==lastInput){
      const layers=[];
      const wanted=new Set(permitted.flatMap(t=>t.geometryIds));

      for(const model of list){
        if(!wanted.size)break;
        if(model.meshStatus!=='ready'||!model.meshFilename)continue;
        requireValue(basename(model.meshFilename)===model.meshFilename);
        layers.push({elements:await sourceElements(join(meshCacheDir,model.meshFilename),wanted)});
      }
      const verified=await modelRows(permitted,layers,new Map(),async()=>[]);
      const records=verified.map(r=>({tag:r.code,name:r.ifcName||'',class:r.ifcClass||'',storey:r.storey||'',ids:r.geometryIds}));
      const elements=new Map();
      for(const layer of layers)for(const el of layer.elements)elements.set(el.guid,el);
      for(const r of records){
        const properties=[];
        for(const id of r.ids){
          const element=elements.get(id);
          if(element?.system)r.system=String(element.system);
          for(const [attributeId,value] of Object.entries(element?.psets||{})){
            if(['string','number','boolean'].includes(typeof value)&&String(value).trim())
              properties.push({attributeId,value:String(value),unit:''});
          }
        }
        if(properties.length)r.properties=properties;
      }
      snapshot={records};
      lastInput=stamp;
    }
    const check=await allowed(baseDataDir);
    requireValue(snapshot.records.every(r=>!check||check.has(r.tag)));
    return snapshot;
  }
  return publishable;
}

// A delta may contain a decision whose parent was received in a previous
// publication. Only the combined history is a standalone document register.
async function auditUpdate(state, row, config, fetchSnapshot) {
  let {data} = row;
  let version = row.version;
  const previous = state.registry;
  const project = config.project;
  if (Object.hasOwn(data, 'append')) {
    requireValue(Number.isSafeInteger(data.append) && data.append > 0 &&
      data.append < version && Array.isArray(data.events) &&
      Array.isArray(data.editions) && Object.keys(data).length === 3);
    if (!previous || data.append !== state.seen.Audit) {
      // Never repeat the model publication just to rehydrate a missing base.
      const snapshot = await fetchSnapshot();
      requireValue(snapshot && Number.isSafeInteger(snapshot.version) &&
        snapshot.version >= version && !Object.hasOwn(snapshot.data, 'append'));
      version = snapshot.version;
      data = snapshot.data;
    } else {
      const editions = [...(previous.editions || []), ...data.editions];
      data = {
        ...previous,
        events: [...previous.events, ...data.events],
        ...(editions.length ? {editions} : {})
      };
    }
  }
  const registry = L.validate(data);
  requireValue(registry.project === project && registry.events.every(e => e.module === 'Audit'));
  // A full refresh must not discard or rewrite a decision already recorded.
  if (previous) {
    for (const key of ['events', 'editions']) {
      const prior = previous[key] || [];
      const current = registry[key] || [];
      requireValue(current.length >= prior.length &&
        prior.every((item, index) => item === current[index] || isDeepStrictEqual(item, current[index])));
    }
  }
  return {registry, version};
}

export async function connectHub({publishable,project,prefix,configPath=process.env.EDWALL_HUB_CONFIG}){
  if(!configPath)return null;
  const config=JSON.parse(await readFile(configPath,'utf8'));
  const {installation,scope,module,port}=config;
  requireValue(module==='3D'&&Number.isInteger(port)&&port>0&&port<65536);
  if((prefix?prefix.split('/').at(-1):null)!==config.workspace)return null;
  requireValue(project.name===config.project);
  const binding=hash([installation,scope,config.project,config.workspace]);
  const cache=join(dirname(configPath),'received.json');
  let projects=[];
  let state={binding,version:0,seen:{}},online=false,stopped=false,timer,pending;
  try{
    const previous=JSON.parse(await readFile(cache,'utf8'));
    requireValue(previous.data.binding===binding&&previous.digest===hash(previous.data));
    state=previous.data;
    if(state.registry){
      L.validate(state.registry);
      requireValue(state.registry.project===config.project &&
        state.registry.events.every(e=>e.module==='Audit'));
    }
  }catch(error){if(error.code!=='ENOENT')throw error;}
  async function sync(){
    const message={incremental:true,installation,scope,project:config.project,base:state.version,seen:state.seen,publish:null};
    let item;
    let failed=false;
    try{item=await publishable();}catch{failed=true;}
    if(stopped)return;
    if(item&&hash(item)!==state.sent)message.publish=item;
    const reply=await send(config,message);
    if(stopped)return;
    requireValue(reply.installation===installation&&reply.version>=state.version);
    projects=reply.projects||[];
    const next={...state,seen:{...state.seen}};
    if(message.publish){next.model=item;next.sent=hash(item);next.version=reply.version;}
    for(const [source,row] of Object.entries(reply.incoming)){
      requireValue(Number.isSafeInteger(row.version)&&row.version>(state.seen[source]||0));
      if(source==='Audit'){
        const update = await auditUpdate(state, row, config, async () => {
          const seen = {...state.seen};
          delete seen.Audit;
          const full = await send(config, {
            ...message, seen, base:reply.version, publish:null, incremental:false
          });
          requireValue(full.installation === installation && full.version === reply.version);
          return full.incoming.Audit;
        });
        if(stopped)return;
        next.registry=update.registry;
        next.seen.Audit=update.version;
        continue;
      }else if(source==='Handover'){
        next.delivery=row.data;
      }else{
        requireValue(source==='Standard');
        const bytes=Buffer.from(row.data.workbook,'base64');
        requireValue(createHash('sha256').update(bytes).digest('hex')===row.data.sha256);
        next.standard=row.data;
      }
      next.seen[source]=row.version;
    }
    if(message.publish||Object.keys(reply.incoming).length){
      await writeFile(cache+'.part',JSON.stringify({data:next,digest:hash(next)}),{mode:0o600});
      await rename(cache+'.part',cache);
      state=next;
    }
    online=!failed;
  }
  function run(){
    pending=sync().catch(()=>{online=false;}).finally(()=>{if(!stopped){timer=setTimeout(run,online?3000:6000);timer.unref();}});
  }
  run();
  return {
    project:config.project,
    ready:pending,
    apply(view){
      requireValue(view.registry.project===config.project);
      const local=L.empty(config.project);
      const ids=new Set();
      const events=view.registry.events.filter(row=>{
        if(row.module!=='3D'||(row.parent&&!ids.has(row.parent)))return false;
        ids.add(row.id);return true;
      });
      const registry=L.merge(L.addMany(local,events),state.registry||local);
      return {...view,registry,readOnly:true,version:hash([view.version,state.seen]),
        hub:{online,projects,id:installation,scope,sources:{
          '3D':{data:state.model},Handover:{data:state.delivery},
          Standard:{data:state.standard?{revision:state.standard.revision,rules:state.standard.rules}:null}
        },version:state.seen.Audit||0,standard:state.standard?.revision||''}};
    },
    standard:()=>state.standard,
    async close(){stopped=true;clearTimeout(timer);await pending;}
  };
}
