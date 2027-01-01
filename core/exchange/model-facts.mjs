// A projection of physical elements. Never use a register, document, display
// label or joined table to fill a missing model attribute.
export const defaultFields = ['Module','Discipline','RecordId','Equipment','ClassId','Area','Unit','System'];
const direct = new Set([...defaultFields,'EquipmentClassId','EquipmentCode','Code']);
const scalar = value => ['string','number','boolean'].includes(typeof value) ? String(value) : '';
export function modelIdentity(el) {
  const project = scalar(el.psets?.['EDWall.Project']);
  const root = el.hierarchy?.find(node => node[2] === 'IfcProject')?.[1];
  if (project && root && project !== root) throw Error('PROJECT_MISMATCH');
  return project;
}

export function modelProperties(el) {
  const result = {};
  for (const [key,val] of Object.entries(el.psets || {})) {
    const name = key.startsWith('EDWall.') ? key.slice(7) : '';
    if (direct.has(name)) result[name] = scalar(val);
    else if (/^EDWall_(Properties|Equipment)\.[^\u0000-\u001f]{1,240}$/u.test(key)) result[key] = scalar(val);
  }
  return result;
}

export function physicalFacts(elements, project) {
  const ids = new Set();
  return elements.map(el => {
    if (!project || modelIdentity(el) !== project) throw Error('PROJECT_MISMATCH');
    if (!el.guid || ids.has(el.guid) || el.psets?.['IFC.GlobalId'] || !scalar(el.tag).trim()) throw Error('INVALID_MODEL_ID');
    ids.add(el.guid);
    return {project, elementId: el.guid, tag: el.tag, attributes:modelProperties(el)};
  });
}

export function projectFacts(facts, project, selection, fields) {
  if (!project || !Array.isArray(fields) || !fields.length || new Set(fields).size !== fields.length ||
      !fields.every(f => typeof f === 'string' && facts.some(row => Object.hasOwn(row.attributes, f)))) throw Error('INVALID_FIELDS');
  const all = selection === 'all';
  const ids = new Set(all ? [] : selection);
  if (!all && (!Array.isArray(selection) || !ids.size || ids.size !== selection.length)) throw Error('INVALID_SELECTION');
  const result = [], seen = new Set();
  for (const row of facts) {
    if (row.project !== project) throw Error('PROJECT_MISMATCH');
    if (!all && !ids.has(row.elementId)) continue;
    if (seen.has(row.elementId)) throw Error('AMBIGUOUS_ID');
    seen.add(row.elementId);
    const attributes = Object.fromEntries(fields.map(k => [k, scalar(row.attributes[k])]));
    result.push({elementId: row.elementId, tag: row.tag, attributes});
  }
  if (!result.length || (!all && result.length !== ids.size)) throw Error('INVALID_SELECTION');
  return result;
}

export function workbookRows(objects) {
  return objects.map(({tag,elementId,attributes}) => ({
    code:tag, geometryIds:[elementId], modelFields:attributes
  }));
}
