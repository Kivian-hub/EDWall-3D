// Offline BCF-XML 2.1. A single topic and viewpoint on one pinned IFC revision.
import { zipSync, unzipSync, strToU8 } from 'fflate';

const guid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const component = /^[0-3][\w$]{21}$/;
const digest = /^[a-f0-9]{64}$/;
const maxSize = 16 * 1024 * 1024;
const xml = '<?xml version="1.0" encoding="UTF-8"?>';
const requireValue = (ok, reason = 'invalid') => {
  if (!ok) throw new Error(reason);
};
const encode = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
function text(value, limit) {
  requireValue(typeof value === 'string' && value.trim() && value.length <= limit &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value));
  return value;
}
function stamp(value) {
  requireValue(/^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value)));
  return value;
}
function vector(v) {
  requireValue(Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(x) && Math.abs(x) < 1e12));
  return v;
}
const normalize = v => {
  const length = Math.hypot(...vector(v));
  requireValue(length > 1e-9);
  return v.map(x => x / length);
};
const dot = (a,b) => a.reduce((n,x,i) => n+x*b[i],0);
const move = (a,b,k) => a.map((x,i)=>x+k*b[i]);
// Web-IFC renders Y up, and moves the first solid to the local origin.
const world = ([x,y,z]) => [x,-z,y];
const local = ([x,y,z]) => [x,z,-y];
function validateImage(bytes) {
  requireValue(bytes instanceof Uint8Array && bytes.length >= 33 && bytes.length < maxSize &&
    [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = dv.getUint32(16), height = dv.getUint32(20);
  requireValue(width > 0 && height > 0 && width * height <= 24000000);
}
function validate(topic) {
  const {id,viewId,revision,author,assignee,title,created,comments,image} = topic;
  requireValue(guid.test(id) && guid.test(viewId) && digest.test(revision));
  text(author,150);
  if (assignee) text(assignee,150);
  text(title,200);
  stamp(created);
  validateImage(image);
  const ids = new Set([id,viewId]);
  requireValue(ids.size===2 && comments.length <= 200);
  for (const row of comments) {
    requireValue(guid.test(row.id) && !ids.has(row.id));
    ids.add(row.id);
    text(row.author,150);
    text(row.body,4000);
    stamp(row.date);
  }
}
function checkComponents(ids) {
  requireValue(ids.length<=10000 && ids.every(x=>component.test(x)) && new Set(ids).size===ids.length,'objects');
}
function point(name,v) {
  return '<'+name+'>'+vector(v).map((x,i)=>'<'+('XYZ'[i])+'>'+x+'</'+('XYZ'[i])+'>').join('')+'</'+name+'>';
}
function components(ids) {
  checkComponents(ids);
  return ids.map(id=>'<Component IfcGuid="'+id+'"/>').join('');
}

export function createView(scene) {
  const position = vector(scene.camera.position);
  const offset = vector(scene.offset);
  const delta = move(scene.camera.target, position, -1);
  const direction = normalize(delta);
  const planes = scene.planes.map(({location,normal})=>({
    location:world(move(location,offset,-1)), direction:world(normalize(normal))
  }));
  return {position:world(move(position,offset,-1)), direction:world(direction), up:world(normalize(scene.up)),
    scale:scene.ortho ? 2*Math.tan(Math.PI*42/360)*Math.hypot(...delta) : null,
    planes, selected:scene.selected, hidden:scene.hidden};
}

export function restoreView(view, scene) {
  const direction = normalize(local(view.direction));
  const up = normalize(local(view.up));
  requireValue(Math.abs(dot(direction,up))<1e-5,'camera');
  const expectedUp = move([0,1,0],direction,-direction[1]);
  if (Math.hypot(...expectedUp)>1e-7) requireValue(dot(normalize(expectedUp),up)>0.99999,'camera');
  const position = move(local(view.position),scene.offset,1);
  const center = scene.min.map((v,i)=>(v+scene.max[i])/2);
  const distance = view.scale===null ? Math.max(0.2, dot(move(center,position,-1),direction))
    : view.scale/(2*Math.tan(Math.PI*42/360));
  requireValue(Number.isFinite(distance) && distance>=0.2,'camera');
  const section = {x:100,y:100,z:100,minX:0,minY:0,minZ:0};
  const found = new Set();
  for (const plane of view.planes) {
    const normal = normalize(local(plane.direction));
    const i = normal.findIndex(x=>Math.abs(x)>1-1e-10);
    requireValue(i>=0,'clipping');
    const key = (normal[i]>0?'min'+('XYZ'[i]):'xyz'[i]);
    const value = 100*(local(plane.location)[i]+scene.offset[i]-scene.min[i])/(scene.max[i]-scene.min[i]);
    requireValue(!found.has(key) && value>=-1e-6 && value<=100+1e-6,'clipping');
    found.add(key);
    section[key] = Math.max(0,Math.min(100,Math.round(value*1e7)/1e7));
  }
  for (const key of 'xyz') requireValue(section[key]>=section['min'+key.toUpperCase()],'clipping');
  checkComponents([...view.selected,...view.hidden]);
  requireValue([...view.selected,...view.hidden].every(id=>scene.ids.has(id)),'objects');
  return {camera:{position,target:move(position,direction,distance),near:scene.camera.near},
    projection:view.scale===null?'perspective':'ortho', section, selected:view.selected, hidden:view.hidden};
}

export function writeTopic(topic) {
  validate(topic);
  const {id,viewId,revision,author,assignee,title,created,comments,image,view} = topic;
  const category = view.scale===null?'PerspectiveCamera':'OrthogonalCamera';
  const lens = view.scale===null?'<FieldOfView>42</FieldOfView>':'<ViewToWorldScale>'+view.scale+'</ViewToWorldScale>';
  const clipping = view.planes.map(p=>'<ClippingPlane>'+point('Location',p.location)+
    point('Direction',p.direction)+'</ClippingPlane>').join('');
  const shape = xml+'<VisualizationInfo Guid="'+viewId+'"><Components>'+
    (view.selected.length ? '<Selection>'+components(view.selected)+'</Selection>' : '')+
    '<Visibility DefaultVisibility="true">'+(view.hidden.length?'<Exceptions>'+components(view.hidden)+'</Exceptions>':'')+
    '</Visibility></Components><'+category+'>'+point('CameraViewPoint',view.position)+
    point('CameraDirection',view.direction)+point('CameraUpVector',view.up)+lens+'</'+category+'>'+
    (clipping?'<ClippingPlanes>'+clipping+'</ClippingPlanes>':'')+'</VisualizationInfo>';
  const thread = comments.map(r=>'<Comment Guid="'+r.id+'"><Date>'+encode(r.date)+'</Date><Author>'+
    encode(r.author)+'</Author><Comment>'+encode(r.body)+'</Comment><Viewpoint Guid="'+viewId+'"/></Comment>').join('');
  const markup = xml+'<Markup><Header><File IsExternal="false"><Filename>Model.ifc</Filename>'+
    '<Reference>urn:sha256:'+revision+'</Reference></File></Header><Topic Guid="'+id+'">'+
    '<Title>'+encode(title)+'</Title><CreationDate>'+encode(created)+'</CreationDate>'+
    '<CreationAuthor>'+encode(author)+'</CreationAuthor>'+(assignee?'<AssignedTo>'+encode(assignee)+'</AssignedTo>':'')+
    '</Topic>'+thread+'<Viewpoints Guid="'+viewId+'"><Viewpoint>viewpoint.bcfv</Viewpoint>'+
    '<Snapshot>snapshot.png</Snapshot></Viewpoints></Markup>';
  const raw = zipSync({'bcf.version':strToU8(xml+'<Version VersionId="2.1"/>'),
    [id+'/markup.bcf']:strToU8(markup),[id+'/viewpoint.bcfv']:strToU8(shape),
    [id+'/snapshot.png']:[image,{level:0}]});
  requireValue(raw.length<=maxSize,'size');
  return raw;
}

function parseXml(bytes, root) {
  requireValue(bytes && bytes.length<=2*1024*1024,'size');
  const source = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  requireValue(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source));
  const doc = new DOMParser().parseFromString(source,'application/xml');
  requireValue(doc.documentElement.nodeName===root && !doc.querySelector('parsererror'));
  return doc.documentElement;
}
function only(node, children=[], attributes=[]) {
  const unsupported = [...node.children].filter(el=>!children.includes(el.nodeName));
  const unknown = [...node.attributes].filter(a=>!attributes.includes(a.name) &&
    !['xmlns:xsi','xsi:noNamespaceSchemaLocation'].includes(a.name));
  if (unsupported.some(el=>['Description','Labels','Priority','DueDate','TopicStatus'].includes(el.nodeName)) ||
      unknown.some(attr=>['TopicStatus','TopicType','Priority'].includes(attr.name))) throw new Error('topicFields');
  if (unsupported.some(el=>['Coloring','Lines','Bitmaps','ViewSetupHints'].includes(el.nodeName)))
    throw new Error('visualFields');
  requireValue(!unsupported.length && !unknown.length,'fields');
  return node;
}
function all(node, key) {
  return [...node.children].filter(n=>n.nodeName===key);
}
function one(node,key,optional=false) {
  const list=all(node,key);
  requireValue(list.length===1 || (optional && !list.length));
  return list[0];
}
function value(node,key,optional=false) {
  const el=one(node,key,optional);
  return el?only(el).textContent:'';
}
function coords(node,key) {
  const child=only(one(node,key),['X','Y','Z']);
  return vector(['X','Y','Z'].map(k=>Number(text(value(child,k),48))));
}
function readComponents(node) {
  if (!node) return [];
  only(node,['Component']);
  const ids = all(node,'Component').map(n=>only(n,[],['IfcGuid']).getAttribute('IfcGuid'));
  checkComponents(ids);
  return ids;
}

export async function readTopic(raw, revision) {
  requireValue(raw.byteLength<=maxSize,'size');
  const names=new Set();
  let size=0;
  unzipSync(raw,{filter:entry=>{
    requireValue(Number.isSafeInteger(entry.originalSize) && entry.originalSize>0 && !names.has(entry.name) && names.size<4 && !/[\\:]|\.\./.test(entry.name),'fields');
    names.add(entry.name);
    size+=entry.originalSize;
    requireValue(size<=maxSize+2*1024*1024,'size');
    return false;
  }});
  requireValue(names.size===4 && names.has('bcf.version'),'fields');
  const { default: JSZip } = await import('jszip');
  const archive=await JSZip.loadAsync(raw,{checkCRC32:true});
  const files=Object.create(null);
  for(const name of names) {
    const member=archive.file(name);
    requireValue(member && member.unsafeOriginalName===name,'fields');
    files[name]=await member.async('uint8array');
  }
  const version=only(parseXml(files['bcf.version'],'Version'),[],['VersionId']);
  requireValue(version.getAttribute('VersionId')==='2.1','version');
  const path = Object.keys(files).find(n=>n.endsWith('/markup.bcf'));
  requireValue(path && guid.test(path.split('/')[0]));
  const markup=only(parseXml(files[path],'Markup'),['Header','Topic','Comment','Viewpoints']);
  const file=only(one(only(one(markup,'Header'),['File']),'File'),['Filename','Reference'],['IsExternal']);
  requireValue(value(file,'Filename')==='Model.ifc' && file.getAttribute('IsExternal')==='false','fields');
  requireValue(value(file,'Reference')==='urn:sha256:'+revision,'revision');
  const data=only(one(markup,'Topic'),['Title','CreationDate','CreationAuthor','AssignedTo'],['Guid']);
  const id=data.getAttribute('Guid');
  requireValue(path===id+'/markup.bcf');
  const vp=only(one(markup,'Viewpoints'),['Viewpoint','Snapshot'],['Guid']);
  const viewId=vp.getAttribute('Guid');
  requireValue(value(vp,'Viewpoint')==='viewpoint.bcfv' && value(vp,'Snapshot')==='snapshot.png','fields');
  const comments=all(markup,'Comment').map(node=>{
    only(node,['Author','Date','Comment','Viewpoint'],['Guid']);
    requireValue(only(one(node,'Viewpoint'),[],['Guid']).getAttribute('Guid')===viewId);
    return {id:node.getAttribute('Guid'),author:value(node,'Author'),date:value(node,'Date'),body:value(node,'Comment')};
  });
  const info=only(parseXml(files[id+'/viewpoint.bcfv'],'VisualizationInfo'),
    ['Components','PerspectiveCamera','OrthogonalCamera','ClippingPlanes'],['Guid']);
  requireValue(info.getAttribute('Guid')===viewId);
  const parts=only(one(info,'Components'),['Selection','Visibility']);
  const visible=only(one(parts,'Visibility'),['Exceptions'],['DefaultVisibility']);
  requireValue(visible.getAttribute('DefaultVisibility')==='true','objects');
  const ortho=one(info,'OrthogonalCamera',true);
  const perspective=one(info,'PerspectiveCamera',true);
  requireValue(Boolean(ortho)!==Boolean(perspective),'camera');
  const lens=only(ortho||perspective,['CameraViewPoint','CameraDirection','CameraUpVector',
    ortho?'ViewToWorldScale':'FieldOfView']);
  if (perspective) requireValue(Number(value(lens,'FieldOfView'))===42,'camera');
  const clip=one(info,'ClippingPlanes',true);
  const planes=clip?all(only(clip,['ClippingPlane']),'ClippingPlane').map(node=>{
    only(node,['Location','Direction']);
    return {location:coords(node,'Location'),direction:coords(node,'Direction')};
  }):[];
  const view={position:coords(lens,'CameraViewPoint'),direction:coords(lens,'CameraDirection'),up:coords(lens,'CameraUpVector'),
    scale:ortho?Number(value(lens,'ViewToWorldScale')):null,planes,
    hidden:readComponents(one(visible,'Exceptions',true)), selected:readComponents(one(parts,'Selection',true))};
  const topic={id,viewId,revision,author:value(data,'CreationAuthor'),created:value(data,'CreationDate'),
    title:value(data,'Title'),assignee:value(data,'AssignedTo',true),comments,image:files[id+'/snapshot.png'],view};
  validate(topic);
  return topic;
}
