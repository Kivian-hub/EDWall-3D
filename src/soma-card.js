import {activeRows,checkDesignations} from '../core/soma/soma-model.mjs';
import { currentLanguage, t } from './i18n.js';
import {attributeLabel,evidenceFor} from '../core/soma/evidence.mjs';
import {publicationLabels,generatedKey} from '../core/soma/reading.mjs';

function entries(source,values,scope=source){
  return Object.entries(values||{}).flatMap(([name,v])=>{
    if(v && typeof v==='object'&&!Array.isArray(v)&&!Object.hasOwn(v,'value'))return entries(source+' · '+name,v,scope+'/'+name);
    const item=v&&typeof v==='object'&&Object.hasOwn(v,'value')?v:{value:v};
    return [{name,value:item.value,unit:item.unit,origin:source,key:JSON.stringify([scope,name])}];
  });
}
export function tagFields(tag,metaList,mainRows){
  const fields=entries(t('somaCard.registry'),Object.fromEntries(mainRows.filter(([,value])=>value!==''&&value!=null)));
  const {IFC,...extra}=tag.attributes||{};
  fields.push(...entries(t('somaCard.modelIfc'),IFC),...entries(t('somaCard.registryProps'),extra));
  for(const {id,meta} of metaList){
    if(!meta)continue;
    fields.push(...entries('3D · '+id,meta.psets),
      ...entries('3D · '+id,Object.fromEntries(Object.entries({Name:meta.name,Tag:meta.tag,ObjectType:meta.objectType,
        Storey:meta.storey,System:meta.system,Description:meta.description}).filter(([,v])=>v!=null&&v!==''))));
  }
  return fields;
}
export async function nwdFields(selection,viewer){
  selection.properties??=viewer.nwdProperties(selection.view.session,selection.node.id);
  const {groups,parent}=await selection.properties;
  return groups.flatMap((g,j)=>g.properties.map((p,i)=>({
    name:p.name||t('somaCard.property'),value:p.value,unit:p.unit,
    origin:selection.view.filename+' · '+(parent||selection.node.id)+' · '+g.name,
    key:JSON.stringify([selection.view.filename,selection.view.session.contentHash,parent||selection.node.id,g.name,j,p.name,i])
  })));
}
const display=v=>v==null?t('somaCard.noValue'):v===''?t('somaCard.emptyString'):String(v);
export async function renderSomaCard({container,obj,fields,read,model,state,selection,openRow,spellings,evaluate,valid,choose,node,button,choice}){
  const d=state.data, h=d.Manifest[0];
  const named=(id,label)=>generatedKey(id)?label:id;
  const labels=publicationLabels(d,currentLanguage());
  const evidence=new Map(evidenceFor(d).rows.map(r=>[r.id,r]));
  const heading=node('h4',t('somaCard.standard', { project: named(h.project_id,t('somaTable.StandardSnapshot')), revision: h.revision }));
  const cls=model.resolveClass(obj), rules=model.rulesFor(obj);
  const options=items=>items.map(r=>[r.id,[...new Set([r.name,named(r.id,r.code||attributeLabel(r))])].join(' · ')]);
  const label=(title,select)=>{const line=node('label',title);line.append(select);return line;};
  const selectClass=choice(t('somaCard.somaClass'),[['',t('somaCard.auto')],...options(activeRows(d.Classes).filter(c=>c.role!=='document'))],
    model.target(obj,''),id=>choose('',id));
  const status=node('p',cls?cls.name+' · '+named(cls.id,cls.code):t('somaCard.classUndefined'),'soma-class');
  container.append(heading,status,label(t('somaCard.somaClass'),selectClass));
  if(obj.code!=null){
    const result=node('p',!cls?t('somaCard.classUndefined'):rules.length?t('somaCard.checkingDesignation'):t('somaCard.noRule'));
    if(cls)container.append(result);
    if(rules.length){
      const details=node('details');
      details.append(node('summary',t(rules.length===1?'somaCard.designationRule':'somaCard.designationRules')));
      for(const rule of rules){
        details.append(node('p',t('somaCard.assignedFor',{rule:labels.name('Rules',rule.rule_id),id:labels.name('Classes',rule.assigned_at_id)})),
          rule.limitation?node('p',t('somaCard.maskLimitation.'+rule.limitation)):node('code',rule.expression));
      }
      container.append(details);
      const raw=[...(spellings.get(obj.code)||[])];
      if(raw.length)details.append(node('p',t('somaCard.sourceSpelling', { spellings: raw.map(v=>JSON.stringify(v)).join(', ') })));
      void checkDesignations([{rules,codes:[obj.code,...raw]}],evaluate).then(([ok])=>{
        if(!valid())return;
        result.textContent=ok==null?t('somaCard.checkIncomplete'):ok?t('somaCard.compliant'):t('somaCard.nonCompliant');
        if(ok===false)result.append(node('span',t('somaCard.inProgress'),'soma-flag'));
      });
    }
  }
  const controls=node('div',null,'soma-controls');
  const content=node('div',t('somaCard.readingValues'));
  container.append(controls,content);
  const cells=[];
  try{
    const [modelValues,source]=await Promise.all([fields(),obj.code!=null?read('/api/soma/fields?code='+encodeURIComponent(obj.code)):{fields:[]}]);
    cells.push(...modelValues,...source.fields);
    if(!source.fields.length)for(const {label:name,value} of obj.excelAttributes||[])cells.push({name,value,
      key:JSON.stringify([obj.excelSource,name]),origin:obj.excelSource||t('somaCard.sheet')});
  }catch(e){content.textContent=t('somaCard.readAttributesError', { message: e.message });return;}
  if(!valid())return;
  const pick=(key,title,items)=>{
    if(!items.some(item=>item.id===selection[key]))selection[key]=items[0]?.id;
    controls.append(label(title,choice(title,items.map(item=>[item.id,item.name]),selection[key],id=>{selection[key]=id;draw();})));
  };
  if(cls){
    const preferred=d.Requirements.find(r=>r.class_id===cls.id&&(!selection.stage||r.stage_id===selection.stage));
    if(preferred){
      selection.stage??=preferred.stage_id;
      selection.discipline??=preferred.discipline_id;
    }
    pick('stage',t('somaCard.stage'),d.Stages);
    pick('discipline',t('somaCard.discipline'),d.Disciplines);
  }
  function draw(){
    const {groups,others,documents}=model.classify(obj,cells,selection.stage,selection.discipline,currentLanguage());
    const stateLabel=value=>value==null?t('somaCard.notSet'):['required','optional','notApplicable','undetermined'].includes(value)
      ? t('somaCard.'+value) : value;
    content.replaceChildren();
    const cellLine=field=>{
      const line=node('div',null,'soma-value');
      line.append(node('strong',display(field.value)+(field.unit?' '+field.unit:'')),node('small',field.name));
      if(field.table)line.append(button(field.origin,()=>openRow(field.table,field.row)));
      else line.append(node('small',field.origin));
      if(field.issue||field.reason)line.append(node('small',field.issue||field.reason,'soma-warning'));
      if(cls){
        const tools=node('details');
        tools.append(node('summary',t('somaCard.mapping')),choice(t('somaCard.mapField', { name: field.name }),
          [['',t('somaCard.auto')],...options(activeRows(d.Attributes))],model.target(obj,field.key),id=>choose(field.key,id)));
        line.append(tools);
      }
      return line;
    };
    if(!groups.length)content.append(node('p',t('somaCard.noStandardAttrs'),'form-note'));
    for(const {attr,row,unit,fields,source,overrides,effective,values} of groups){
      const group=node('section',null,'soma-attribute');
      group.append(node('strong',attr.name+(unit?' · '+unit.symbol:'')),node('small',named(attr.id,attributeLabel(attr))+' · '+(row?stateLabel(row.state):t('somaCard.noRequirementRow'))));
      const policy=evidence.get(row?.id);
      if(policy)group.append(node('p',[t('somaUi.'+policy.evidence),t('somaUi.'+policy.criticality),t('somaUi.evidenceReview')].join(' · '),'soma-warning'));
      if(!fields.length)group.append(node('p',t('somaCard.noValue'),row?.state==='required'?'soma-warning':'form-note'));
      if(new Set(fields.map(f=>JSON.stringify(f.value))).size>1)group.append(node('p',t('somaCard.sourcesDiverge'),'soma-warning'));
      for(const field of fields)group.append(cellLine(field));
      const why=node('details');
      why.append(node('summary',t('somaCard.requirementsAndBasis')));
      if(row){
        const basis=[named(row.id,labels.name('Classes',row.class_id)),labels.name('Stages',row.stage_id),
          labels.name('Layers',row.layer_id),[source && labels.name('Sources',source.id),source?.version].filter(Boolean).join(' ')];
        why.append(node('p',basis.filter(Boolean).join(' · ')));
        if(row.data_source)why.append(node('p',t('somaCard.requiredSource', { source: row.data_source })));
      }
      for(const [key,title] of Object.entries({minimum:t('somaCard.minimum'),maximum:t('somaCard.maximum'),fixed_value:t('somaCard.fixedValue'),format:t('somaCard.format'),length:t('somaCard.length')}))
        if(effective[key]!=null)why.append(node('p',title+' — '+(labels.value(key,effective[key])??t('somaRead.source'))));
      for(const v of values)why.append(node('p',v.code+' · '+v.name));
      for(const change of overrides)why.append(node('p',[labels.name('Layers',change.base_layer_id)+' → '+labels.name('Layers',change.layer_id),
        [change.old_value,change.new_value].map(value=>labels.value(change.field,value)??t('somaRead.source')).join(' → '),
        change.author,change.reason].filter(Boolean).join(' · ')));
      group.append(why);content.append(group);
    }
    if(others.length){
      const more=node('details',null,'soma-other');
      more.append(node('summary',t('somaCard.unmatchedAttributes', { count: others.length })));
      const search=node('input');search.type='search';search.placeholder=t('somaCard.findProperty');
      const items=node('div');
      const filter=()=>{
        const query=search.value.toLowerCase();
        items.replaceChildren(...others.filter(f=>[f.name,f.value,f.origin].some(v=>String(v).toLowerCase().includes(query))).map(cellLine));
      };
      search.oninput=filter;filter();more.append(search,items);content.append(more);
    }
    for(const r of documents)content.append(node('p',[r.document.name,named(r.document_id,r.document.code),
      stateLabel(r.state),labels.name('Layers',r.layer_id)].filter(Boolean).join(' · ')));
  }
  draw();
}
