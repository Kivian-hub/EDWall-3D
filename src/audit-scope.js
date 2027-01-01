import { modelIdentity, physicalFacts } from '../core/exchange/model-facts.mjs';
// Local folder policy for this outbound route only. Never normalize identifiers.
const filename = 'audit-access.json';
const limit = 8 * 1024 * 1024;

export async function auditScope(tags, folder) {
  if (!folder) return { rows: tags, policy: false };
  if (folder.queryPermission && await folder.queryPermission({ mode: 'read' }) !== 'granted') {
    throw new Error('Folder access denied');
  }
  let handle;
  try {
    handle = await folder.getFileHandle(filename);
  } catch (error) {
    // Only an absent policy is compatible with pre-policy project folders.
    if (error.name === 'NotFoundError') return { rows: tags, policy: false };
    throw error;
  }
  const file = await handle.getFile();
  if (!file.size || file.size > limit) throw new Error('Invalid policy size');
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
  if (data?.schema !== 'edwall.3d.audit-access.v1' ||
      Object.keys(data).length !== 2 || !Array.isArray(data.allow) || data.allow.length > 100000 ||
      data.allow.some(code => typeof code !== 'string' || !code.trim())) throw new Error('Invalid policy');
  const allowed = new Set(data.allow);
  if (allowed.size !== data.allow.length) throw new Error('Duplicate code');
  return { rows: tags.filter(tag => allowed.has(tag.code)), policy: true };
}

// The register supplies identity and access scope only. Read values from the
// active model again: a spreadsheet can override every label on a tag card.
export async function modelRows(tags, layers, locations, readNodes) {
  const requested = new Map();
  for (const tag of tags) for (const id of tag.geometryIds || []) requested.set(id,tag.code);
  const verified = new Map(), ambiguous = new Set();
  for (const {elements} of layers) for (const element of elements) {
    const id = element.guid;
    if (!requested.has(id)) continue;
    if (verified.has(id)) ambiguous.add(id);
    verified.set(id,element);
  }
  const objects = new Map(), batches = new Map();
  for (const {code,geometryIds} of tags) {
    for (const id of geometryIds || []) {
      const el = verified.get(id);
      if (!el || ambiguous.has(id)) continue;
      const matches = value => value != null && String(value).normalize('NFC') === code;
      if (![el.tag,el.name,el.guid,el.objectType,el.description,el.storey,el.system,el.ifcClass].some(matches)
          && !Object.values(el.psets || {}).some(matches)) continue;
      if (!objects.has(code)) objects.set(code,{code,ifcName:el.name,ifcClass:el.ifcClass,
        category:el.ifcClass,storey:el.storey,geometryIds:[]});
      const row=objects.get(code);
      const project=modelIdentity(el);
      if (project) {
        if (el.tag!==code || (row.geometryIds.length && row.modelProject!==project)) throw Error('PROJECT_MISMATCH');
        row.modelProject=project;
        row.modelFacts??=[];
        row.modelFacts.push(...physicalFacts([el],project));
        row.module=el.psets['EDWall.Module'];
        row.discipline=el.psets['EDWall.Discipline'];
      } else if (row.modelProject) throw Error('PROJECT_MISMATCH');
      row.geometryIds.push(id);
    }
    const loc = locations.get(code);
    if (objects.has(code) || !loc) continue;
    if (!batches.has(loc.view)) batches.set(loc.view,[]);
    batches.get(loc.view).push({code,id:loc.nodeId});
  }
  for (const [view,batch] of batches) {
    for (let i=0;i<batch.length;i+=1000) {
      const group = batch.slice(i,i+1000);
      const nodes = await readNodes(view,group.map(row => row.id));
      const byId = new Map(nodes.map(node => [node.id,node]));
      for (const {id,code} of group) {
        const node = byId.get(id);
        if (node?.name?.normalize('NFC') === code)
          objects.set(code,{code,ifcName:node.name,category:node.cls,nwdLinked:true});
      }
    }
  }
  return tags.flatMap(tag => objects.get(tag.code) || []);
}
