import {activeRows,states} from '../core/soma/soma-model.mjs';

function entries(source,values,scope=source){
  return Object.entries(values||{}).flatMap(([name,v])=>{
    if(v && typeof v==='object'&&!Array.isArray(v)&&!Object.hasOwn(v,'value'))return entries(source+' · '+name,v,scope+'/'+name);
    const item=v&&typeof v==='object'&&Object.hasOwn(v,'value')?v:{value:v};
    return [{name,value:item.value,unit:item.unit,origin:source,key:JSON.stringify([scope,name])}];
  });
}
export function tagFields(tag,metaList,mainRows){
  const fields=entries('Реестр',Object.fromEntries(mainRows.filter(([,value])=>value!==''&&value!=null)));
  const {IFC,...extra}=tag.attributes||{};
  fields.push(...entries('Модель · IFC',IFC),...entries('Реестр · свойства',extra));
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
    name:p.name||'Свойство',value:p.value,unit:p.unit,
    origin:selection.view.filename+' · '+(parent||selection.node.id)+' · '+g.name,
    key:JSON.stringify([selection.view.filename,selection.view.session.contentHash,parent||selection.node.id,g.name,j,p.name,i])
  })));
}
const display=v=>v==null?'Нет значения':v===''?'Пустая строка':String(v);
export async function renderSomaCard({container,obj,fields,read,model,state,selection,openRow,spellings,evaluate,valid,choose,node,button,choice}){
  const d=state.data, h=d.Manifest[0];
  const heading=node('h4','Стандарт · '+h.project_id+' / '+h.revision);
  const cls=model.resolveClass(obj), rule=model.ruleFor(obj);
  const options=items=>items.map(r=>[r.id,r.name+' · '+r.id+(r.role?' / '+r.role:'')]);
  const label=(title,select)=>{const line=node('label',title);line.append(select);return line;};
  const selectClass=choice('Класс Soma',[['','Автоматически'],...options(activeRows(d.Classes).filter(c=>c.role!=='document'))],
    model.target(obj,''),id=>choose('',id));
  const status=node('p',cls?cls.name+' · '+cls.id+' / '+cls.role:'Класс не определён','soma-class');
  container.append(heading,status,label('Класс Soma',selectClass));
  if(obj.code!=null){
    const result=node('p',!cls?'Класс не определён':rule?'Проверяем обозначение…':'Правило не назначено');
    if(cls)container.append(result);
    if(rule){
      const details=node('details');
      details.append(node('summary','Правило обозначения'),node('p',rule.rule_id+' · Назначено для '+rule.assigned_at_id),
        node('code',rule.expression));
      container.append(details);
      const raw=[...(spellings.get(obj.code)||[])];
      if(raw.length)details.append(node('p','Написание в источнике · '+raw.map(v=>JSON.stringify(v)).join(', ')));
      void evaluate(rule.expression,[obj.code,...raw]).then(values=>{
        const ok=values.includes(false)?false:values.length!==raw.length+1||values.includes(null)?null:true;
        if(!valid())return;
        result.textContent=ok==null?'Проверка недоступна':ok?'Соответствует':'Не соответствует';
        if(ok===false)result.append(node('span','В работе','soma-flag'));
      }).catch(()=>{result.textContent='Проверка недоступна';});
    }
  }
  const controls=node('div',null,'soma-controls');
  const content=node('div','Читаем значения…');
  container.append(controls,content);
  const cells=[];
  try{
    const [modelValues,source]=await Promise.all([fields(),obj.code!=null?read('/api/soma/fields?code='+encodeURIComponent(obj.code)):{fields:[]}]);
    cells.push(...modelValues,...source.fields);
    if(!source.fields.length)for(const {label:name,value} of obj.excelAttributes||[])cells.push({name,value,
      key:JSON.stringify([obj.excelSource,name]),origin:obj.excelSource||'Ведомость'});
  }catch(e){content.textContent='Не удалось прочитать атрибуты. '+e.message;return;}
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
    pick('stage','Стадия',d.Stages);
    pick('discipline','Дисциплина',d.Disciplines);
  }
  function draw(){
    const {groups,others,documents}=model.classify(obj,cells,selection.stage,selection.discipline);
    content.replaceChildren();
    const cellLine=field=>{
      const line=node('div',null,'soma-value');
      line.append(node('strong',display(field.value)+(field.unit?' '+field.unit:'')),node('small',field.name));
      if(field.table)line.append(button(field.origin,()=>openRow(field.table,field.row)));
      else line.append(node('small',field.origin));
      if(field.issue||field.reason)line.append(node('small',field.issue||field.reason,'soma-warning'));
      if(cls){
        const tools=node('details');
        tools.append(node('summary','Сопоставление'),choice('Сопоставить '+field.name,
          [['','Автоматически'],...options(activeRows(d.Attributes))],model.target(obj,field.key),id=>choose(field.key,id)));
        line.append(tools);
      }
      return line;
    };
    if(!groups.length)content.append(node('p','Нет атрибутов стандарта для выбранных условий.','form-note'));
    for(const {attr,row,unit,fields,source,overrides,effective,values} of groups){
      const group=node('section',null,'soma-attribute');
      group.append(node('strong',attr.name+(unit?' · '+unit.symbol:'')),node('small',attr.id+' · '+(row?states[row.state]:'Нет строки требования')));
      if(!fields.length)group.append(node('p','Нет значения',row?.state==='required'?'soma-warning':'form-note'));
      if(new Set(fields.map(f=>JSON.stringify(f.value))).size>1)group.append(node('p','Источники расходятся','soma-warning'));
      for(const field of fields)group.append(cellLine(field));
      const why=node('details');
      why.append(node('summary','Требования и основание'));
      if(row){
        why.append(node('p',row.id+' · '+row.layer_id+' · '+(source?.name||'')+' '+(source?.version||'')));
        if(row.data_source)why.append(node('p','Требуемый источник — '+row.data_source));
      }
      for(const [key,title] of Object.entries({minimum:'Минимум',maximum:'Максимум',fixed_value:'Задано',format:'Формат',length:'Длина'}))
        if(effective[key]!=null)why.append(node('p',title+' — '+effective[key]));
      for(const v of values)why.append(node('p',v.code+' · '+v.name));
      for(const change of overrides)why.append(node('p',[change.base_layer_id+' → '+change.layer_id,
        (states[change.old_value]||change.old_value)+' → '+(states[change.new_value]||change.new_value),change.author,change.reason].join(' · ')));
      group.append(why);content.append(group);
    }
    if(others.length){
      const more=node('details',null,'soma-other');
      more.append(node('summary','Несопоставленные атрибуты ('+others.length+')'));
      const search=node('input');search.type='search';search.placeholder='Найти свойство или значение';
      const items=node('div');
      const filter=()=>{
        const query=search.value.toLowerCase();
        items.replaceChildren(...others.filter(f=>[f.name,f.value,f.origin].some(v=>String(v).toLowerCase().includes(query))).map(cellLine));
      };
      search.oninput=filter;filter();more.append(search,items);content.append(more);
    }
    for(const r of documents)content.append(node('p',r.document.name+' · '+r.document_id+' · '+states[r.state]+' · '+r.layer_id));
  }
  draw();
}
