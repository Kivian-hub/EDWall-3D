import {evaluate} from './soma-mask.js';
import {readSomaFiles} from './soma-input.js';
import {somaModel} from '../core/soma/soma-model.mjs';
import {renderSomaCard} from './soma-card.js';
import './soma.css';

function node(tag,text,css){
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(css)el.className=css;
  return el;
}
function button(text,act,primary=false){
  const btn=node('button',text,primary?'detail-action':'secondary-action');
  btn.type='button';
  btn.onclick=act;
  return btn;
}
function choice(name,options,selected,onChange){
  const menu=node('select');
  menu.setAttribute('aria-label',name);
  for(const [id,text] of options)menu.add(new Option(text,id));
  menu.value=selected||'';
  menu.onchange=()=>onChange(menu.value);
  return menu;
}

export function setupSoma({read,write,refresh,report,openRow,notify}){
  const launch=document.getElementById('soma-open');
  launch.hidden=!!report;
  let state={},model,version=0,generation=0,tags=[],project='',selection={};
  const results=new Map(), spellings=new Map();
  const dialog=node('dialog',null,'set-dialog soma-dialog');
  dialog.setAttribute('aria-label','Стандарт Soma');
  document.body.append(dialog);
  function reset(){
    spellings.clear();
    version++;generation++;state={};model=null;tags=[];results.clear();selection={};
    dialog.close();launch.disabled=true;
  }
  const edition=()=>state.data?.Manifest[0];
  const current=()=>edition()?edition().project_id+' · '+edition().revision:'Без стандарта';
  function mark(el,code){
    if(!model)return;
    el.dataset.somaTag=code;
    el.querySelector('.soma-flag')?.remove();
    if(results.get(code)===false){
      const flag=node('span','В работе','soma-flag');
      flag.title='Обозначение не соответствует маске · '+current();
      el.append(flag);
    }
  }
  async function checkTags(latest){
    tags=latest;
    const ticket=++generation;
    results.clear();
    if(!model)return;
    spellings.clear();
    try{
      const {variants}=await read('/api/soma/spellings');
      if(ticket!==generation)return;
      for(const {code,raw} of variants){
        if(!spellings.has(code))spellings.set(code,new Set());
        spellings.get(code).add(raw);
      }
    }catch(e){
      if(ticket!==generation)return;
      notify('Недоступны исходные написания тегов. '+e.message);
    }
    const grouped=new Map();
    for(const tag of tags){
      const rule=model.ruleFor(tag);
      if(!rule) continue;
      if(!grouped.has(rule.expression))grouped.set(rule.expression,[]);
      grouped.get(rule.expression).push([tag.code,tag.code]);
      for(const raw of spellings.get(tag.code)||[])grouped.get(rule.expression).push([tag.code,raw]);
    }
    for(const [expression,codes] of grouped){
      const values=await evaluate(expression,codes.map(([,raw])=>raw)).catch(()=>[]);
      if(ticket!==generation)return;
      codes.forEach(([code],i)=>{
        if(!results.has(code)||values[i]===false)results.set(code,values[i]??null);
      });
    }
    if(ticket!==generation)return;
    for(const el of document.querySelectorAll('[data-soma-tag]'))mark(el,el.dataset.somaTag);
  }
  function update(next){
    state=next;
    model=state.active?somaModel(state):null;
    launch.textContent=model?'Стандарт Soma · '+edition().revision:'Импортировать стандарт Soma';
    launch.disabled=false;
  }
  async function init(){
    reset();
    if(report)return;
    const ticket=version;
    const initial=await read('/api/soma');
    if(version!==ticket)return;
    project=initial.project;update(initial);
  }
  async function change(action,body){
    const ticket=version;
    const next=await write('/api/soma/'+action,'POST',body);
    if(ticket!==version)return;
    update(next);
    await checkTags(tags);
    if(ticket===version)refresh();
  }
  launch.onclick=()=>{
    const ticket=version;
    let operation=0;
    const title=node('h2','Стандарт Soma');
    const close=button('Закрыть',()=>dialog.close());
    const head=node('div',null,'soma-actions');head.append(title,close);
    const info=node('p',project+' · '+current(),'soma-lead');
    const note=node('p','Выберите папку с 22 файлами CSV или одну книгу XLSX. До 32 МиБ и 100 000 строк.','form-note');
    const tools=node('div',null,'soma-actions');
    const preview=node('div',null,'soma-preview');
    const message=node('p',null,'form-note');
    message.setAttribute('role','status');
    const commit=button('Применить',null,true);commit.disabled=true;
    let busy=false;
    dialog.oncancel=e=>{if(busy)e.preventDefault();};
    dialog.onclose=()=>{operation++;dialog.replaceChildren();};
    function error(e){
      message.className='form-error';
      message.textContent=e.message+' · Сохранено прежнее состояние. '+current();
      commit.disabled=true;
    }
    async function inspect(load,label){
      const request=++operation;
      const active=()=>request===operation&&ticket===version&&dialog.open;
      message.className='form-note';message.textContent='Проверяем '+label+'…';
      commit.disabled=true;preview.replaceChildren();
      try{
        const input=await load();
        if(!active())return;
        const p=await write('/api/soma/preview','POST',input);
        if(!active())return;
        const count=p.changes.reduce((s,c)=>s+c.actual,0);
        preview.append(node('h3',[p.project,p.revision,p.format].join(' · ')),
          node('p','Схема 1.0.0 · Synapse 1 · Таблиц — '+p.changes.length+' · Строк — '+count),
          node('p','Без однозначного класса — '+p.unresolved+' из '+p.total+'. Назначений предыдущей редакции для сверки — '+p.mappingReview+'.'));
        if(p.carried)preview.append(node('p','Сохранятся совместимые назначения — '+p.carried+'.'));
        if(p.details.length){
          const diff=node('details',null,'soma-diff');
          diff.append(node('summary','Изменения полей · первые '+p.details.length));
          for(const r of p.details)diff.append(node('p',r.name+' '+r.key+' · '+r.fields.join(' / ')));
          preview.append(diff);
        }
        if(p.switching)preview.append(node('strong','Выбран другой проект Soma. Назначения предыдущего проекта не переносятся.'));
        const table=node('table');
        const header=table.createTHead().insertRow();
        for(const h of ['Таблица','Ожидалось','Прочитано','Новые','Изменены','Убраны'])header.append(node('th',h));
        const body=table.createTBody();
        for(const c of p.changes){
          const row=body.insertRow();
          for(const v of [c.name,c.expected,c.actual,c.added,c.changed,c.removed])row.insertCell().textContent=v;
        }
        const scroll=node('div',null,'soma-scroll');scroll.append(table);preview.append(scroll);
        message.textContent=p.skip?'Эта редакция уже сохранена. Для возврата выберите её в истории.':'Проверка завершена. Факты и связи с 3D сохранятся.';
        commit.disabled=p.skip;
        commit.textContent=input.restore?'Активировать сохранённую редакцию':p.switching?'Сменить проект Soma':'Применить';
        commit.onclick=async()=>{
          if(!active()||busy||p.skip)return;
          busy=true;tools.inert=true;close.disabled=true;commit.disabled=true;
          try{
            message.textContent='Проверяем исходные файлы и сохраняем…';
            const fresh=await load();
            if(!active())return;
            await change('apply',{...fresh,token:p.token});
            if(active()){dialog.close();notify('Стандарт применён · '+current());}
          }catch(e){if(active()){error(e);message.prepend('Применение · '+p.id+' · ');}}
          finally{busy=false;tools.inert=false;close.disabled=false;}
        };
      }catch(e){if(active()){error(e);message.prepend('Проверка · '+label+' · ');}}
    }
    for(const [name,folder] of [['Выбрать XLSX',false],['Папка CSV',true]]){
      const input=node('input');input.type='file';input.hidden=true;
      if(folder){input.webkitdirectory=true;input.multiple=true;}
      else input.accept='.xlsx';
      input.onchange=()=>{
        const files=[...input.files];input.value='';
        if(files.length)void inspect(()=>readSomaFiles(files),folder?'CSV':'XLSX');
      };
      tools.append(button(name,()=>input.click()),input);
    }
    if(state.editions.length){
      tools.append(choice('Сохранённые редакции',[['','История редакций'],...state.editions.map(r=>[r.id,r.project+' · '+r.revision+' · '+r.format])],'',
        id=>{if(id)void inspect(()=>({restore:id}),'Возврат');}));
    }
    dialog.replaceChildren(head,info,note,tools,preview,message,commit);
    dialog.showModal();
  };
  return {init,reset,checkTags,mark,standardField:label=>Boolean(model?.mapping('Attributes',label)),get active(){return !!model;},
    card(container,obj,fields){
      if(!model)return;
      const ref=model, ticket=version;
      renderSomaCard({container,obj,fields,read,model:ref,state,selection,openRow,spellings,evaluate,
        valid:()=>ticket===version&&ref===model&&container.isConnected,
        choose:async(field,target)=>{
          if(ticket!==version||ref!==model)return;
          try{await change('choose',{code:obj.code,element:obj.element,version:state.version,field,target});}
          catch(e){notify(e.message);refresh();}
        },node,button,choice});
    }};
}
