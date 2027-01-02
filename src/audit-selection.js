import {defaultFields,projectFacts,workbookRows} from '../core/exchange/model-facts.mjs';
import {t} from './i18n.js';

// The dialog never supplies model values. The final selection is resolved
// again against newly read geometry and folder permissions before delivery.
export function chooseProjection(rows, selected, fallback) {
  const container=document.createElement('div');
  container.className='audit-options';
  const projects=[...new Set(rows.map(r=>r.modelProject || fallback))];
  const project=document.createElement('select');
  project.id='audit-project';
  project.translate = false;
  for(const key of projects) project.add(new Option(key,key));
  const hasSelection=selected.length>0;
  const target=document.createElement('select');
  target.id='audit-selection';
  if(hasSelection)target.add(new Option(t('exchange.selectedOnly'),'selected'));
  target.add(new Option(t('exchange.full'),'all'));
  const guids=document.createElement('select');
  guids.id='audit-guid';
  const choices=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent=t('exchange.properties');
  choices.append(summary);
  const label=(text,control)=>{
    const node=document.createElement('label');
    node.append(document.createTextNode(text),control);
    return node;
  };
  const byGuid=label('GlobalId',guids);
  container.append(label(t('exchange.destination'),project),label(t('exchange.selection'),target),byGuid,choices);
  const selectedIds = new Set(selected.flatMap(row=>row.geometryIds||[]));
  const codes = new Set(selected.map(row=>row.code));
  const eligible=()=>rows.filter(r=>(r.modelProject || fallback)===project.value);
  function refresh(){
    const current=eligible();
    const source=current.flatMap(row=>row.modelFacts||[]);
    const fields=new Set(source.flatMap(row=>Object.keys(row.attributes)));
    choices.replaceChildren(summary);
    for(const field of [...fields].sort()){
      const box=document.createElement('input');
      box.type='checkbox';box.value=field;box.checked=defaultFields.includes(field);
      const text=document.createElement('label');
      text.translate = false;
      text.append(box,document.createTextNode(field));
      choices.append(text);
    }
    choices.hidden=!source.length;
    guids.replaceChildren(new Option(t('exchange.allSelected'),''));
    for(const item of source) if(selectedIds.has(item.elementId)) guids.add(new Option(item.elementId,item.elementId));
    byGuid.hidden=target.value!=='selected'||guids.length<=2;
  }
  project.onchange=refresh;
  target.onchange=()=>{byGuid.hidden=target.value!=='selected'||guids.length<=2;};
  refresh();
  function projection(){
    const current=eligible();
    const only=target.value==='selected';
    const facts=current.flatMap(row=>row.modelFacts||[]);
    if (!facts.length) {
      const copy=current.filter(r=>!only||codes.has(r.code));
      if(!copy.length)throw Error(t('exchange.changed'));
      return copy;
    }
    const ids=only ? (guids.value?[guids.value]:[...selectedIds]) : 'all';
    const fields=[...choices.querySelectorAll('input:checked')].map(box=>box.value);
    if(!fields.length || (only && selected.some(row=>!row.geometryIds?.length)))throw Error(t('exchange.changed'));
    return workbookRows(projectFacts(facts,project.value,ids,fields));
  }
  return {container,projection,project};
}
