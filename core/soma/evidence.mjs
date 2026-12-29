// Read the already checked publication. These rules are for separate human review.
function object(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return {}; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function attributeLabel(attr) {
  const {code} = object(attr?.format);
  return typeof code==='string' && code ? code : attr?.name;
}

export function evidenceFor(data) {
  if (!data?.StandardSnapshot?.length) return {rows:[],unresolved:0};
  const published = object(data.StandardSnapshot.map(chunk=>chunk.payload).join(''));
  const decisions = object(object(published.standard).requirements);
  const keys = new Set(Object.keys(decisions).filter(k=>Object.hasOwn(object(decisions[k]),'evidencePolicy')));
  if (!keys.size) return {rows:[],unresolved:0};
  const index = table=>new Map(table.map(row=>[row.id,row]));
  const classes = index(data.Classes), attrs = index(data.Attributes), stages = index(data.Stages);
  const matched = new Set(), rows = [];
  for (const row of data.Requirements) {
    const {inherited} = object(row.format);
    const owner = inherited || row.class_id;
    const key = [owner,row.attribute_id,row.stage_id].join('/');
    if (!keys.has(key)) continue;
    const {evidence,criticality} = object(decisions[key].evidencePolicy);
    if (!['dataSheet','register','certificate'].includes(evidence) ||
        !['blocking','advisory'].includes(criticality) || !['required','optional'].includes(row.state) ||
        (row.state==='required' && criticality!=='blocking') || decisions[key].state!==row.state ||
        !classes.has(owner) || !classes.has(row.class_id) || !stages.has(row.stage_id) || !attrs.has(row.attribute_id)) continue;
    matched.add(key);
    rows.push({id:row.id,object:classes.get(row.class_id).code,property:attributeLabel(attrs.get(row.attribute_id)),
      stage:stages.get(row.stage_id).name,from:inherited?classes.get(owner).code:null,evidence,criticality});
  }
  return {rows,unresolved:keys.size-matched.size};
}

// Use the same review for a preview, the active edition and a restored edition.
export function reviewFor(data) {
  const evidence = evidenceFor(data);
  const unavailable = data?.ClassRules?.filter(row=>row.limitation) ?? [];
  const masks = [];
  if (unavailable.length) {
    const classes = new Map(data.Classes.map(row=>[row.id,row.code]));
    const rules = new Map(data.Rules.map(row=>[row.id,row.name]));
    for (const row of unavailable) {
      masks.push({object:classes.get(row.class_id),name:rules.get(row.rule_id),reason:row.limitation});
    }
  }
  return {evidence,masks,separate:Boolean(masks.length || evidence.rows.length || evidence.unresolved)};
}
