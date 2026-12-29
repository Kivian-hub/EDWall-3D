import {evaluate} from './soma-mask.js';
import {readSomaFiles} from './soma-input.js';
import {somaModel,checkDesignations} from '../core/soma/soma-model.mjs';
import {renderSomaCard} from './soma-card.js';
import {reviewFor} from '../core/soma/evidence.mjs';
import { bindDialogFocusReturn, currentLanguage, setI18nText, setI18nTitle, t } from './i18n.js';
import './soma.css';

// A lost write response cannot establish whether the server committed.
function unavailable(error) {
  return error instanceof TypeError || error instanceof SyntaxError || error?.name==='AbortError' ||
    error?.name==='NetworkError' || error?.status>=500;
}
function failureText(error) {
  if (unavailable(error)) return t('somaUi.unavailable');
  if (error?.status===401 || error?.status===403) return t('somaUi.noAccess');
  return error.message;
}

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

function reviewNotice({evidence:summary,masks,separate}) {
  const block=node('section',null,'soma-evidence');
  if(!separate){block.hidden=true;return block;}
  block.append(node('strong',t('somaUi.checkLimited')));
  if(masks.length){
    block.append(node('p',t('somaUi.unavailableMasks')));
    const list=node('ul');
    for(const mask of masks){
      const reason=t('somaCard.maskLimitation.'+mask.reason);
      list.append(node('li',[mask.object,mask.name,reason].join(' · ')));
    }
    block.append(list);
  }
  if(summary.rows.length || summary.unresolved)block.append(node('p',t('somaUi.evidenceReview')));
  if(summary.unresolved)block.append(node('p',t('somaUi.unknownEvidence',{count:summary.unresolved})));
  if(summary.rows.length){
    const list=node('ul');
    for(const r of summary.rows){
      const label=[r.object,r.property,r.stage,t('somaUi.'+r.evidence),t('somaUi.'+r.criticality)];
      if(r.from)label.push(t('somaUi.inherited',{name:r.from}));
      list.append(node('li',label.join(' · ')));
    }
    block.append(list);
  }
  return block;
}

export function setupSoma({read,write,refresh,report,openRow,notify,onPublication}){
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
  const projectLabel=id=>/^[a-f0-9]{32}$/i.test(id)?t('somaTable.StandardSnapshot'):id;
  const current=()=>edition()?projectLabel(edition().project_id)+' · '+edition().revision:t('somaUi.noStandard');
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
      notify({ key: 'somaUi.spellingsUnavailable', vars: { message: failureText(e) } });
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
  let shared=false;
  async function init(){
    reset();
    if(report)return;
    const ticket=version;
    const initial=await read('/api/soma');
    if(version!==ticket)return;
    shared=!!initial.hub;
    project=initial.project;update(initial);
  }
  async function change(action,body,preview){
    const ticket=version, previous=state;
    let next, recovered=false;
    try {
      next=await write('/api/soma/'+action,'POST',{...body,language:currentLanguage()});
    } catch (error) {
      if(!unavailable(error))throw error;
      if(ticket!==version || state!==previous)return;
      // Re-read under the current project and permissions. Never replay a write here.
      try { next=await read('/api/soma',{cache:'no-store'}); }
      catch {
        throw new Error(t(action==='apply'?'somaUi.applyUnknown':'somaUi.choiceUnknown'));
      }
      recovered=true;
    }
    if(ticket!==version || state!==previous)return;
    update(next);
    await checkTags(tags);
    if(ticket!==version || state!==next)return;
    refresh();
    if(action==='apply' && next.data)onPublication?.(next.data);
    if(!recovered)return 'saved';
    // A revision label can refer to another project. A choice also belongs
    // to one activation, object and field, including a cleared override.
    if(action==='apply'){
      if(next.active!==preview.id || next.history[0]?.id!==preview.id ||
          !next.editions.some(e=>e.id===preview.id && e.digest===preview.hash && e.project===preview.project)){
        throw new Error(t('somaUi.applyDifferent'));
      }
    }else if(!model || next.active!==previous.active || next.history[0]?.seq!==previous.history[0]?.seq ||
        (model.target(body,body.field)??'')!==body.target){
      throw new Error(t('somaUi.choiceDifferent'));
    }
    return 'verified';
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
    const currentPolicy=reviewNotice(reviewFor(state.data));
    const message=node('p',null,'form-note');
    message.setAttribute('role','status');
    const commit=button(t('somaUi.apply'),null,true);commit.disabled=true;
    let busy=false;
    dialog.oncancel=e=>{if(busy)e.preventDefault();};
    dialog.onclose=()=>{
      if(dialog.open)return; // A previous close event can arrive after reopening.
      operation++;dialog.replaceChildren();
    };
    function error(e){
      message.className='form-error';
      message.textContent=t('somaUi.errorWithState', { message: failureText(e), current: current() });
      commit.disabled=true;
    }
    async function inspect(load,label,identity){
      const request=++operation;
      const active=()=>request===operation&&ticket===version&&dialog.open&&head.isConnected;
      message.className='form-note';message.textContent=t('somaUi.checking', { label });
      commit.disabled=true;preview.replaceChildren();currentPolicy.hidden=true;
      try{
        const input=await load();
        if(!active())return;
        const p=await write('/api/soma/preview','POST',{...input,language:currentLanguage(),reading:true});
        if(!active())return;
        if(identity&&(identity.project!==p.project||identity.revision!==p.revision||p.changes.length!==23)){
          throw new Error(t('exchange.invalid'));
        }
        const count=p.changes.reduce((s,c)=>s+c.actual,0);
        preview.append(node('h3',[projectLabel(p.project),p.revision,p.format].join(' · ')),
          node('p',t(p.schemaVersion==='1.0.0'?'somaUi.basicSummary':'somaUi.schemaSummary', {
            schema: p.schemaVersion, profile: p.profile, version: p.profileVersion, tables: p.changes.length, rows: count,
          })),
          node('p',t('somaUi.unresolvedSummary', { unresolved: p.unresolved, total: p.total, mappingReview: p.mappingReview })));
        preview.append(reviewNotice(p));
        if(p.carried)preview.append(node('p',t('somaUi.carried', { count: p.carried })));
        if(p.details.length){
          const diff=node('details',null,'soma-diff');
          diff.append(node('summary',t('somaUi.fieldChanges', { count: p.details.length })));
          for(const r of p.details)diff.append(node('p',[t('somaTable.'+r.name),r.reading?.label,
            r.reading?.lines.join(' / ')||t('somaRead.source')].filter(Boolean).join(' · ')));
          preview.append(diff);
        }
        if(p.switching)preview.append(node('strong',t('somaUi.switching')));
        const table=node('table');
        const header=table.createTHead().insertRow();
        for(const h of [t('somaUi.colTable'),t('somaUi.colExpected'),t('somaUi.colRead'),t('somaUi.colNew'),t('somaUi.colChanged'),t('somaUi.colRemoved')])header.append(node('th',h));
        const body=table.createTBody();
        for(const c of p.changes){
          const row=body.insertRow();
          row.dataset.table=c.name;
          for(const v of [t('somaTable.'+c.name),c.expected,c.actual,c.added,c.changed,c.removed])row.insertCell().textContent=v;
        }
        const scroll=node('div',null,'soma-scroll');scroll.append(table);preview.append(scroll);
        message.textContent=p.skip?t('somaUi.skipEdition'):t(p.separate?'somaUi.applyLimited':'somaUi.checkComplete');
        commit.disabled=p.skip;
        commit.textContent=input.restore?t('somaUi.activateEdition'):p.switching?t('somaUi.switchProject'):t('somaUi.apply');
        commit.onclick=async()=>{
          if(!active()||busy||p.skip)return;
          busy=true;tools.inert=true;close.disabled=true;commit.disabled=true;
          try{
            message.textContent=t('somaUi.saving');
            const fresh=await load();
            if(!active())return;
            const result=await change('apply',{...fresh,token:p.token,reading:true},p);
            if(active() && result){
              dialog.close();
              const key=result==='verified'?'somaUi.applyVerified':p.separate?'somaUi.appliedLimited':'somaUi.standardApplied';
              notify({key,vars:{current:current()}});
            }
          }catch(e){if(active()){
            info.textContent=project+' · '+current();
            error(e);message.prepend(t('somaUi.applyPrefix', { id: p.revision }));
          }}
          finally{busy=false;tools.inert=false;close.disabled=false;}
        };
        return true;
      }catch(e){if(active()){error(e);message.prepend(t('somaUi.checkPrefix', { label }));}}
    }
    if(shared){
      const fromHub=button(currentLanguage()==='ru'?'Публикация из Hub':'Publication from Hub',async()=>{
        if(busy)return;
        try{
          const {standard}=await read('/api/soma/shared');
          if(ticket!==version||!head.isConnected)return;
          if(!standard){
            message.textContent=currentLanguage()==='ru'?'В Hub пока нет публикации Standard.':'No Standard publication in Hub yet.';
            return;
          }
          const bytes=Uint8Array.from(atob(standard.workbook),c=>c.charCodeAt(0));
          const file=new File([bytes],'Standard.xlsx');
          await inspect(()=>readSomaFiles([file]),'Hub · '+standard.revision);
        }catch(e){if(head.isConnected)error(e);}
      });
      tools.append(fromHub);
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
      tools.append(choice(t('somaUi.savedEditions'),[['',t('somaUi.editionHistory')],...state.editions.map(r=>[r.id,projectLabel(r.project)+' · '+r.revision+' · '+r.format])],'',
        id=>{if(id)void inspect(()=>({restore:id}),t('somaUi.restoreLabel'));}));
    }
    dialog.replaceChildren(head,info,note,tools,currentPolicy,preview,message,commit);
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
            try{
              const result=await change('choose',{code:obj.code,element:obj.element,version:state.version,field,target});
              if(result==='verified')notify({key:'somaUi.choiceVerified'});
            }catch(e){if(ticket===version){notify(failureText(e));refresh();}}
          });
        },node,button,choice});
    }};
}
