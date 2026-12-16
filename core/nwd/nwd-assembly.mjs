import { exactTagKey } from '../catalog/tag-identity.mjs';

// PDMS equipment grammar. A terminal code must consume the entire field.
const component = /^(?:BOX|CYLINDER|CONE|PYRAMID|SNOUT|NOZZLE|DISH|CTORUS|EXTRUSION) [0-9]+ of (?:(?:TMPLATE|SUBEQUIPMENT) [0-9]+ of )?(?:EQUIPMENT|SUBEQUIPMENT) \/-([^/\s]+)$/u;
export function altCode(name) {
  if (!name.startsWith('/')) return;
  const match = /^(?:\/-([^/()\s]+)\(ALT\)|\/\(ALT\)-([^/()\s]+))$/u.exec(name);
  if (match) return match[1] || match[2];
}

export function assemblyFor(session, raw, id) {
  const code = exactTagKey(raw);
  const node = session.treeNode(id);
  if (!node || node.cls !== 'lcldrvm_container' || !node.totalCount) return;
  if (altCode(node.name) === code && node.tris && !node.hasChildren) {
    const parent = session.treePath(id).at(-2);
    if (!parent || parent.end-parent.id > 50000) return;
    const parts = [];
    for (let i=parent.id+1;i<=parent.end;i++) {
      const n=session.treeNode(i);
      if (n.depth===node.depth && n.name===node.name && n.tris && !n.hasChildren) parts.push(i);
    }
    if (parts[0]===id && parts.length<=10000) return {assembly:'alt',parts,total:parts.length};
    return;
  }
  if (node.name !== '/-'+code || !node.hasChildren || node.end-node.id>50000) return;
  const parts=[], numbered=[];
  for (let i=id+1;i<=node.end;i++) {
    const n=session.treeNode(i);
    if (!n.tris || n.hasChildren) continue;
    if (component.exec(n.name)?.[1]===code) parts.push(i);
    else if (n.name.startsWith('/-'+code+'_') && /^[0-9]+$/.test(n.name.slice(code.length+3))) numbered.push(i);
  }
  if (!parts.length || parts.length+numbered.length>10000) return;
  return {assembly:numbered.length?'numbered':'equipment',parts:parts.concat(numbered).sort((a,b)=>a-b),total:node.totalCount};
}

export function sameAssembly(session,code,ref) {
  const match=assemblyFor(session,code,ref.id);
  return Boolean(match && match.assembly===ref.assembly && match.total===ref.total &&
    match.parts.length===ref.geometry && ref.parts?.length===match.parts.length &&
    match.parts.every((id,i)=>id===ref.parts[i]));
}
