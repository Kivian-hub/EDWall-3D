import { IFCELEMENT, REF } from 'web-ifc';
import { duplicateIfcKeys, extractRelations } from './ifc-model.mjs';

// One dictionary per pair of files. Intern the contents of referred nodes,
// never the STEP line numbers. Sharing an index also bounds repeated subtrees.
export function revisionReader() {
  const index = new Map();
  function intern(value) {
    const key = JSON.stringify(value);
    if (!index.has(key)) index.set(key, index.size + 1);
    return index.get(key);
  }
  return (api, model) => {
    const nodes = new Map();
    const visiting = new Set();
    function canonical(value) {
      if (Array.isArray(value)) return value.map(canonical);
      if (value?.type === REF) return ['node', node(value.value)];
      return value;
    }
    function node(id) {
      if (nodes.has(id)) return nodes.get(id);
      if (visiting.has(id) || visiting.size > 128) throw Error('IFC');
      visiting.add(id);
      try {
        const line = api.GetRawLineData(model, id);
        if (!line?.type || !Array.isArray(line.arguments)) throw Error('IFC');
        const key = intern([line.type, canonical(line.arguments)]);
        nodes.set(id, key);
        return key;
      } finally {
        visiting.delete(id);
      }
    }
    function fact(ref) {
      if (!ref?.value) return null;
      try { return node(ref.value); } catch { return null; }
    }
    const duplicates = duplicateIfcKeys(api, model);
    const { psetsByExpress, containerByExpress, parentByExpress } = extractRelations(api, model);
    // Follow storey, building and site without comparing transient STEP line numbers.
    const places = new Map();
    function location(id, depth = 0) {
      if (!id) return null;
      if (places.has(id)) return places.get(id);
      if (depth >= 128) return undefined;
      const item = api.GetLine(model, id);
      if (!item) return undefined;
      const parent = location(containerByExpress.get(id) ?? parentByExpress.get(id), depth + 1);
      if (parent === undefined) return undefined;
      const result = intern([item.type, item.GlobalId?.value, item.Name?.value, item.LongName?.value, parent]);
      places.set(id, result);
      return result;
    }
    const ids = api.GetLineIDsWithType(model, IFCELEMENT, true);
    const values = [];
    for (let i = 0; i < ids.size(); i++) {
      const number = ids.get(i);
      const line = api.GetLine(model, number);
      const id = duplicates.get(number) || line?.GlobalId?.value;
      if (!id) continue;
      const tag = line.Tag?.value, name = line.Name?.value;
      const props = Object.entries(psetsByExpress.get(number) || {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      const classes = props.filter(([key]) => key.startsWith('IFC.Classification.'));
      const attributes = props.filter(([key]) => !key.startsWith('IFC.Classification.'));
      const place = location(containerByExpress.get(number) ?? parentByExpress.get(number));
      values.push({
        id, duplicate: duplicates.has(number), sourceId: line.GlobalId?.value, tag, name,
        facts: {
          shape: fact(line.Representation), position: fact(line.ObjectPlacement),
          attributes: place === undefined ? null : intern([tag, name, line.Description?.value, line.ObjectType?.value, attributes, place]),
          classification: intern([line.type, line.PredefinedType?.value, classes])
        }
      });
    }
    return values;
  };
}
