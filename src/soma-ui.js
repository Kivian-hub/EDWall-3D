import {evaluate} from './soma-mask.js';
import {readSomaFiles} from './soma-input.js';
import {somaModel,checkDesignations} from '../core/soma/soma-model.mjs';
import {renderSomaCard} from './soma-card.js';
import { bindDialogFocusReturn, currentLanguage, setI18nText, setI18nTitle, t } from './i18n.js';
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
  let queuedChoice=Promise.resolve();
  const dialog=node('dialog',null,'set-dialog soma-dialog');
  dialog.setAttribute('aria-label',t('somaUi.standardTitle'));
  bindDialogFocusReturn(dialog);
  document.body.append(dialog);
  function reset(){
    spellings.clear();
    queuedChoice=Promise.resolve();
    version++;generation++;state={};model=null;tags=[];results.clear();selection={};
    dialog.close();launch.disabled=true;
  }
  const edition=()=>state.data?.Manifest[0];
  const current=()=>edition()?edition().project_id+' · '+edition().revision:t('somaUi.noStandard');
  function mark(el,code){
    if(!model)return;
    el.dataset.somaTag=code;
    el.querySelector('.soma-flag')?.remove();
    const result=results.get(code);
    if(result===false||result===null){
      const flag=setI18nText(node('span',null,'soma-flag'), result===false?'somaCard.inProgress':'somaCard.checkIncomplete');
      if(result===false) setI18nTitle(flag,'somaUi.designationMismatch',{current:current()});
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
      notify({ key: 'somaUi.spellingsUnavailable', vars: { message: e.message } });
    }
    const entries=[];
    for(const tag of tags){
      const rules=model.rulesFor(tag);
      if(rules.length) entries.push({rules,codes:[tag.code,...(spellings.get(tag.code)||[])]});
    }
    const checks=await checkDesignations(entries,evaluate);
    if(ticket!==generation)return;
    entries.forEach(({codes:[code]},i)=>results.set(code,checks[i]));
    for(const el of document.querySelectorAll('[data-soma-tag]'))mark(el,el.dataset.somaTag);
  }
  function update(next){
    state=next;
    model=state.active?somaModel(state):null;
    if (model) setI18nText(launch, 'somaUi.standardRevision', { revision: edition().revision });
    else setI18nText(launch, 'somaUi.importStandard');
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
    const next=await write('/api/soma/'+action,'POST',{...body,language:currentLanguage()});
    if(ticket!==version)return;
    update(next);
    await checkTags(tags);
    if(ticket===version)refresh();
  }
  launch.onclick=()=>open();
  function open(incoming){
    const ticket=version;
    let operation=0;
    const title=node('h2',t('somaUi.standardTitle'));
    const close=button(t('somaUi.close'),()=>dialog.close());
    const head=node('div',null,'soma-actions');head.append(title,close);
    const info=node('p',project+' · '+current(),'soma-lead');
    const note=node('p',t('somaUi.note'),'form-note');
    const tools=node('div',null,'soma-actions');
    const preview=node('div',null,'soma-preview');
    const message=node('p',null,'form-note');
    message.setAttribute('role','status');
    const commit=button(t('somaUi.apply'),null,true);commit.disabled=true;
    let busy=false;
    dialog.oncancel=e=>{if(busy)e.preventDefault();};
    dialog.onclose=()=>{operation++;dialog.replaceChildren();};
    function error(e){
      message.className='form-error';
      message.textContent=t('somaUi.errorWithState', { message: e.message, current: current() });
      commit.disabled=true;
    }
    async function inspect(load,label,identity){
      const request=++operation;
      const active=()=>request===operation&&ticket===version&&dialog.open;
      message.className='form-note';message.textContent=t('somaUi.checking', { label });
      commit.disabled=true;preview.replaceChildren();
      try{
        const input=await load();
        if(!active())return;
        const p=await write('/api/soma/preview','POST',{...input,language:currentLanguage()});
        if(!active())return;
        if(identity&&(identity.project!==p.project||identity.revision!==p.revision||p.changes.length!==23)){
          throw new Error(t('exchange.invalid'));
        }
        const count=p.changes.reduce((s,c)=>s+c.actual,0);
        preview.append(node('h3',[p.project,p.revision,p.format].join(' · ')),
          node('p',t('somaUi.schemaSummary', { schema: p.schemaVersion, profile: p.profile, version: p.profileVersion, tables: p.changes.length, rows: count })),
          node('p',t('somaUi.unresolvedSummary', { unresolved: p.unresolved, total: p.total, mappingReview: p.mappingReview })));
        if(p.carried)preview.append(node('p',t('somaUi.carried', { count: p.carried })));
        if(p.details.length){
          const diff=node('details',null,'soma-diff');
          diff.append(node('summary',t('somaUi.fieldChanges', { count: p.details.length })));
          for(const r of p.details)diff.append(node('p',r.name+' '+r.key+' · '+r.fields.join(' / ')));
          preview.append(diff);
        }
        if(p.switching)preview.append(node('strong',t('somaUi.switching')));
        const table=node('table');
        const header=table.createTHead().insertRow();
        for(const h of [t('somaUi.colTable'),t('somaUi.colExpected'),t('somaUi.colRead'),t('somaUi.colNew'),t('somaUi.colChanged'),t('somaUi.colRemoved')])header.append(node('th',h));
        const body=table.createTBody();
        for(const c of p.changes){
          const row=body.insertRow();
          for(const v of [c.name,c.expected,c.actual,c.added,c.changed,c.removed])row.insertCell().textContent=v;
        }
        const scroll=node('div',null,'soma-scroll');scroll.append(table);preview.append(scroll);
        message.textContent=p.skip?t('somaUi.skipEdition'):t('somaUi.checkComplete');
        commit.disabled=p.skip;
        commit.textContent=input.restore?t('somaUi.activateEdition'):p.switching?t('somaUi.switchProject'):t('somaUi.apply');
        commit.onclick=async()=>{
          if(!active()||busy||p.skip)return;
          busy=true;tools.inert=true;close.disabled=true;commit.disabled=true;
          try{
            message.textContent=t('somaUi.saving');
            const fresh=await load();
            if(!active())return;
            await change('apply',{...fresh,token:p.token});
            if(active()){dialog.close();notify({ key: 'somaUi.standardApplied', vars: { current: current() } });}
          }catch(e){if(active()){error(e);message.prepend(t('somaUi.applyPrefix', { id: p.id }));}}
          finally{busy=false;tools.inert=false;close.disabled=false;}
        };
        return true;
      }catch(e){if(active()){error(e);message.prepend(t('somaUi.checkPrefix', { label }));}}
    }
    for(const [name,folder] of [[t('somaUi.chooseXlsx'),false],[t('somaUi.csvFolder'),true]]){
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
      tools.append(choice(t('somaUi.savedEditions'),[['',t('somaUi.editionHistory')],...state.editions.map(r=>[r.id,r.project+' · '+r.revision+' · '+r.format])],'',
        id=>{if(id)void inspect(()=>({restore:id}),t('somaUi.restoreLabel'));}));
    }
    dialog.replaceChildren(head,info,note,tools,preview,message,commit);
    dialog.showModal();
    if(incoming)return inspect(()=>readSomaFiles([incoming.file]),'EDWall-Standard',incoming.standard);
  }
  function identity(){
    const manifest=edition();
    return manifest?{project:manifest.project_id,revision:manifest.revision}:null;
  }
  return {identity,receive:(file,standard)=>open({file,standard}),init,reset,checkTags,mark,standardField:label=>Boolean(model?.mapping('Attributes',label)),get active(){return !!model;},
    card(container,obj,fields){
      if(!model)return;
      const ref=model, ticket=version, activation=state.history[0]?.seq;
      renderSomaCard({container,obj,fields,read,model:ref,state,selection,openRow,spellings,evaluate,
        valid:()=>ticket===version&&ref===model&&container.isConnected,
        choose(field,target){
          queuedChoice=queuedChoice.then(async()=>{
            // An earlier edit in this revision may have replaced the card and its version.
            if(ticket!==version||activation!==state.history[0]?.seq)return;
            try{await change('choose',{code:obj.code,element:obj.element,version:state.version,field,target});}
            catch(e){if(ticket===version){notify(e.message);refresh();}}
          });
        },node,button,choice});
    }};
}
