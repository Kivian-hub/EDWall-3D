// Isolated host UI for scoped users. Never bootstrap a full model client here.
export const reviewPage = `<!doctype html><html lang="en"><meta charset="utf-8">
<title>EDWall 3D · Model review</title>
<link rel="stylesheet" href="/review.css">
<main><a class="skip" href="#project"></a><header><strong>EDWall · 3D</strong><button id="theme">◐</button><button id="auto"></button><button id="density"></button><button id="family"></button><button id="lang">RU</button><a href="/access" id="account">Account</a></header>
<h1 id="title"></h1>
<form><label><span id="projectLabel"></span><input id="project" required></label><label><span id="revisionLabel"></span><input id="revision" required></label>
<label><span id="queryLabel"></span><input type="search" id="query"></label><button id="submit"></button></form>
<details id="views"><summary id="viewTitle"></summary>
<div class="actions">
<label><span id="labelName"></span><input id="name" pattern="[A-Za-z0-9._-]+"></label>
<label><span id="labelKind"></span><select id="kind"><option id="report" value="report"></option><option id="chart" value="chart"></option><option id="dashboard" value="dashboard"></option></select></label>
<label><span id="labelGroup"></span><input id="group"></label>
<button id="save"></button></div><div class="actions">
<label><span id="labelOwner"></span><input id="owner"></label>
<button id="open"></button><button id="export"></button><button id="journal"></button></div>
</details>
<p role="status" id="status"></p><section id="rows"></section>
</main><script type="module" src="/review.js"></script></html>`;
export const reviewStyles = `
:root{color-scheme:light;--paper:#fff;--text:#17332e;--accent:#006445;--line:#9bafa4;--radius:2px}
:root[data-family=eims]{--accent:#185bb8;--radius:9px}
:root[data-dark=yes]{color-scheme:dark;--text:#ebf5f1;--paper:#182122;--line:#506765;--accent:#80e2be}
:root[data-family=eims][data-dark=yes]{--paper:#20242d;--accent:#93c3ff}
@media screen{
:root[data-family=studio]{--paper:#f6f7f9;--text:#09090b;--accent:#174fb7;--line:#818b99;--radius:8px}
:root[data-family=studio][data-dark=yes]{--paper:#0d0e12;--text:#f3f4f6;--accent:#93bcff;--line:#737e93}
[data-family=studio] main{max-width:none;padding:1rem;font-size:14px}
[data-family=studio] :is(button,input[type=search]){border-radius:999px}
[data-family] :focus-visible{outline:3px solid var(--accent);outline-offset:3px}
[data-density=compact] :is(header,form,article,.actions,#workbench .actions){gap:.55rem;padding:.6rem 0}
[data-density=compact] :is(button,select,input:not([type=checkbox])){padding:.25rem .65rem}
[data-family] header{align-items:center}
#auto[aria-pressed=true]{background:var(--accent);color:var(--paper)}
.skip:not(:focus){position:absolute;clip-path:inset(100%);width:1px;height:1px;overflow:hidden}
.skip:focus{display:inline-block}
}
@media print{@page{size:A4;margin:15mm} :root[data-family][data-dark]{--paper:white;--text:black;--accent:black;color-scheme:light} .skip,header,button{display:none!important} .matrix{overflow:visible} .matrix table{font-size:9pt} .matrix :is(td,th){white-space:normal;overflow-wrap:anywhere}}
body{margin:0;background:var(--paper);color:var(--text);font:16px/1.5 system-ui}
main{max-width:72rem;margin:auto;padding:2rem}header,form,article,.actions{display:flex;gap:1rem;flex-wrap:wrap;align-items:end;border-bottom:1px solid var(--line);padding:1rem 0}
strong{margin-right:auto;font-size:1.35rem}h1,button,a{color:var(--accent)}input,button,select{font:inherit;padding:.5rem .85rem;background:var(--paper);border:1px solid var(--line);border-radius:var(--radius);display:block;max-width:100%}button{cursor:pointer;font-weight:600}button:focus-visible,input:focus-visible{outline:3px solid var(--accent);outline-offset:3px}article{overflow-wrap:anywhere}details{margin-top:1rem}summary{cursor:pointer;font-weight:600}
a{color:var(--accent)}meter{min-width:7rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}
input,select{box-sizing:border-box}label{min-width:0}button[disabled]{opacity:.55}output{white-space:pre-wrap}
#rows{overflow-wrap:anywhere}#rows canvas{width:100%;display:block;outline-offset:3px}
#workbench{overflow-wrap:anywhere}#workbench article>div{max-width:100%}#workbench canvas{width:100%;height:auto}
#workbench input[type=checkbox]{display:inline-block;margin-inline-start:1em;width:1.15rem;height:1.15rem}
#workbench article details{margin-top:0}#workbench .actions{align-items:end;row-gap:.65rem}
#rows fieldset{min-width:0;border:1px solid var(--line);margin:0 0 .75rem}
.camera-choice{display:flex;align-items:center;gap:.6rem;padding:.5rem 0;cursor:pointer}
.camera-choice input{width:1.15rem;height:1.15rem;flex-shrink:0;accent-color:var(--accent)}
#rows canvas:focus-visible,.matrix:focus-visible{outline:3px solid var(--accent)}
.matrix{overflow:auto;padding-block:.6rem}.matrix table{border-spacing:.2rem;min-width:100%;font-variant-numeric:tabular-nums}
caption,figcaption{text-align:left;font-weight:650;margin:.5rem 0}
.matrix td,.matrix th{padding:.3rem .5rem;text-align:center;white-space:nowrap}.matrix small{display:block}
.matrix th:first-child{position:sticky;left:0;background:var(--paper)}
td[data-band=good]{background:#c6eadc;color:#063d2e}td[data-band=near]{background:#ffe3a2;color:#583404}td[data-band=low]{background:#f6c6c5;color:#711820}
figure{margin:2rem 0;max-width:100%}.barplot{--labels:min(12rem,36%);font-variant-numeric:tabular-nums}
.barplot .ticks{display:flex;justify-content:space-between;margin:0 4rem 0 var(--labels);border-bottom:1px solid var(--line)}
.barrow{display:grid;grid-template-columns:var(--labels) 1fr 4rem;align-items:center}
.barrow>div{border-left:1px solid var(--line);padding:.25rem 0}
.barrow svg{display:block;width:100%;height:1.2rem;color:var(--accent)}
.barrow output{text-align:right}
@media(max-width:55rem){main{padding:1rem}.matrix td{font-size:.9rem}header{gap:.6rem}}`;
export function reviewClient(netFetch,initCoordination,initOffice,drawings) {
  const {document,window}=globalThis;
  const el=id=>document.getElementById(id);
  const html=document.documentElement;
  const preferences=new Map();
  function pref(key){
    if(preferences.has(key))return preferences.get(key);
    try{return window.localStorage.getItem('edwall.review.'+key);}catch{return null;}
  }
  function set(key,value){
    preferences.set(key,value);
    try{
      const name='edwall.review.'+key;
      if(value===null)window.localStorage.removeItem(name);
      else window.localStorage.setItem(name,value);
    }catch{/* The selection still applies to this window. */}
  }
  const url=new URL(window.location.href);
  const requested=url.searchParams;
  const choices={family:['atlas','eims','studio'],density:['normal','compact'],theme:['auto','light','dark'],lang:['ru','en']};
  let changed=false;
  for(const [key,values] of Object.entries(choices)){
    const value=requested.get(key);
    if(!values.includes(value))continue;
    if(key==='theme')set('dark',({auto:null,dark:'yes',light:'no'})[value]);
    else set(key,value);
    requested.delete(key);
    changed=true;
  }
  if(changed)window.history.replaceState(window.history.state,'',url);
  const t=(en,ru)=>pref('lang')==='ru'?ru:en;
  let generation=0,selected=[],account='',panel,office;
  const media=window.matchMedia('(prefers-color-scheme: dark)');
  const nextFamily=()=>({atlas:'eims',eims:'studio',studio:'atlas'})[html.dataset.family];
  function render(){
    panel?.render();
    office?.render();
    html.lang=t('en','ru');
    html.dataset.family=['atlas','eims','studio'].includes(pref('family'))?pref('family'):'atlas';
    const automatic=!['yes','no'].includes(pref('dark'));
    html.dataset.dark=automatic?(media.matches?'yes':'no'):pref('dark');
    html.dataset.density=pref('density')==='compact'?'compact':'normal';
    const theme=automatic?'auto':html.dataset.dark==='yes'?'dark':'light';
    el('account').href='/access?'+new URLSearchParams({lang:html.lang,family:html.dataset.family,density:html.dataset.density,theme});
    document.querySelector('.skip').textContent=t('Go to project','Перейти к проекту');
    el('auto').textContent=t('System theme','Как в системе');
    el('auto').setAttribute('aria-pressed',String(automatic));
    el('density').textContent=html.dataset.density==='compact'?t('Normal spacing','Обычная плотность'):t('Compact spacing','Компактно');
    el('family').textContent={atlas:'Atlas',eims:'EIMS',studio:'Spatial Studio'}[html.dataset.family];
    el('family').title=t('Switch interface','Сменить интерфейс');
    el('lang').textContent=t('RU','EN');
    el('theme').textContent=html.dataset.dark==='yes'?t('Light theme','Светлая тема'):t('Dark theme','Тёмная тема');
    el('account').textContent=t('Account','Учётная запись');
    el('projectLabel').textContent=t('Project','Проект');
    el('revisionLabel').textContent=t('Revision','Редакция');
    el('queryLabel').textContent=t('Tag or ID','Тег или ID');
    el('submit').textContent=t('Find','Найти');
    const labels={viewTitle:['Saved views','Сохранённые представления'],labelName:['View name','Имя представления'],
      labelKind:['Format','Вид'],labelGroup:['Recipients (IDs separated by commas)','Получатели (ID через запятую)'],
      labelOwner:['Owner ID (blank for mine)','ID автора (пусто для своих)'],save:['Save results','Сохранить результаты'],
      open:['Open','Открыть'],export:['Export JSON','Выгрузить JSON'],journal:['Sharing history','Журнал доступа'],
      report:['Report','Отчёт'],chart:['Chart','Диаграмма'],dashboard:['Dashboard','Сводка']};
    for(const [id,values] of Object.entries(labels))el(id).textContent=t(...values);
    el('title').textContent=t('Model review','Проверка модели');
    document.title='EDWall 3D · '+el('title').textContent;
  }
  render();
  media.addEventListener('change',()=>{if(el('auto').getAttribute('aria-pressed')==='true')render();});
  document.addEventListener('keydown',e=>{
    if(!e.isComposing&&!e.altKey&&!e.shiftKey&&(e.ctrlKey||e.metaKey)&&e.code==='KeyK'&&!document.querySelector('dialog[open]')){
      e.preventDefault();el('query').focus();el('query').select();
    }
  });
  el('auto').onclick=()=>{set('dark',null);render();};
  el('density').onclick=()=>{set('density',html.dataset.density==='compact'?'normal':'compact');render();};
  el('family').onclick=()=>{set('family',nextFamily());render();};
  el('theme').onclick=()=>{set('dark',html.dataset.dark==='yes'?'no':'yes');render();};
  el('lang').onclick=()=>{set('lang',t('ru','en'));render();};
  function clear(){
    panel?.reset();
    office?.reset();
    selected=[];el('save').disabled=true;
    generation++;el('rows').replaceChildren();el('status').textContent='';
  }
  let storage;
  try{storage=window.sessionStorage;}catch{/* No persistence in this profile. */}
  const filters=reviewFilters({el,storage});
  function revoke(){
    filters.reset();
    clear();account='';
    for(const key of ['name','group','owner'])el(key).value='';
    document.querySelector('form').reset();
    el('status').textContent=t('Sign in again.','Войдите снова.');
  }
  const session=async()=>{try{
    const answer=await netFetch('/api/auth/session',{cache:'no-store'});
    if(!answer.ok)return revoke();
    const {actor,session:info}=await answer.json();
    const current=actor.id;
    if(account && account!==current)revoke();
    if(filters.changed(current,info?.id))revoke();
    filters.bind(current,info?.id);
    account=current;
    await panel?.check();
  }catch{revoke();}};
  clear();
  setInterval(session,3000);
  window.addEventListener('pagehide',()=>{filters.save();clear();});
  window.addEventListener('pageshow',session);
  function context(){
    return {project:el('project').value,revision:el('revision').value};
  }
  async function ask(request){
    const headers={'Content-Type':'application/json'};
    if(request.action==='office_upload')headers['X-EDWall-File']='ifc';
    if(request.action==='office_capture')headers['X-EDWall-File']='capture';
    const response=await netFetch('/api/model-review',{method:'POST',headers,body:JSON.stringify({...context(),...request})});
    if(!response.ok)throw Object.assign(Error(),{status:response.status});
    return response.json();
  }
  const renderRows=(rows,kind)=>renderRecords(rows,kind,{document,t,el,ask,revoke,current:()=>generation});
  const failure=()=>{clear();el('status').textContent=t('Check your project and permissions.','Проверьте проект и права.');};
  for(const [key,action] of Object.entries({save:'save_view',open:'open_view',export:'export_view',journal:'distribution'})){
    el(key).onclick=async()=>{
      const name=el('name').value,owner=el('owner').value||account;
      const request={action,name,owner};
      if(key==='save')Object.assign(request,{ids:selected,kind:el('kind').value,fields:['id','tag'],
        recipients:el('group').value.split(',').map(s=>s.trim()).filter(Boolean)});
      clear();const id=generation;
      try{
        const data=await ask(request);
        if(generation!==id)return;
        if(key==='open'){
          renderRows(data.rows,data.kind);
          if(data.reportHash){
            const download=document.createElement('button');
            const scope=context();
            download.textContent=t('Download checked PDF','Скачать проверенный PDF');
            download.onclick=async()=>{
              try{
                const pdf=await ask({...scope,action:'open_risk',owner,name,sha256:data.reportHash});
                if(generation!==id || pdf.sha256!==data.reportHash)return;
                const link=document.createElement('a');
                const bytes=Uint8Array.from(window.atob(pdf.bytes),ch=>ch.charCodeAt(0));
                link.href=window.URL.createObjectURL(new window.Blob([bytes],{type:'application/pdf'}));
                link.download=name+'.pdf';link.click();setTimeout(()=>window.URL.revokeObjectURL(link.href),1000);
              }catch{if(generation===id)failure()}
            };
            el('rows').append(download);
          }
        }
        if(key==='save')el('status').textContent=t('Saved','Сохранено')+' · '+data.saved;
        if(key==='journal'){
          const log=document.createElement('pre');
          log.textContent=data.events.map(r=>[r.at,r.actor,r.event,r.recipients.join(', ')].join(' · ')).join('\n');
          el('rows').append(log);
        }
        if(key==='export'){
          const link=document.createElement('a');
          link.href=window.URL.createObjectURL(new window.Blob([JSON.stringify({...context(),owner,name,...data},null,2)],{type:'application/json'}));
          link.download=name+'.json';link.click();setTimeout(()=>window.URL.revokeObjectURL(link.href),1000);
        }
      }catch{if(generation===id)failure();}
    };
  }
  panel=initCoordination({el,t,ask,clear,active:id=>id===undefined?generation:id===generation,failure,context});
  panel.render();
  office=initOffice?.({el,t,ask,context,clear,active:()=>generation,drawings});
  office?.render();
  const form=document.querySelector('form');
  form.oninput=clear;
  form.onsubmit=async event=>{
    event.preventDefault();clear();const id=generation;
    const request={action:'search',project:el('project').value,revision:el('revision').value,fields:['id','tag'],query:el('query').value};
    try{
      const response=await netFetch('/api/model-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
      const data=await response.json();
      if(generation!==id)return;
      if(!response.ok)throw Error();
      selected=data.rows.map(row=>row.id);
      el('save').disabled=!selected.length;
      renderRows(data.rows,'report');
      el('status').textContent=data.rows.length?'':t('No matches','Совпадений нет');
    }catch{if(generation===id)el('status').textContent=t('Check your project and permissions.','Проверьте проект и права.');}
  };
}

function renderRecords(rows,kind,{document,t,el,ask,revoke,current}){
  const all=document.createDocumentFragment();
  if(kind==='dashboard'){
    const title=document.createElement('h2');title.textContent=t('Records','Записей')+' · '+rows.length;all.append(title);
  }
  const counts=new Map();
  for(const row of rows){
    const line=document.createElement('article'),source=document.createElement('button');
    source.textContent=row.id;
    source.onclick=async()=>{
      const id=current();
      try{
        const data=await ask({action:'card',ids:[row.id],fields:['id','tag']});
        if(current()!==id)return;
        const info=document.createElement('output');info.textContent=data.rows[0].tag;
        if(data.site){
          const s=data.site,unit=t('mm','мм');
          info.textContent=[
            s.line+' · '+s.guid,
            s.inspection+' → '+s.request+' → '+s.change+' · '+(s.approved?t('Approved','Одобрено'):t('Rejected','Отклонено')),
            t('Original / first inspection','Исходно / первый осмотр')+'   '+s.original+' / '+s.observed+' '+unit,
            t('Applicable sheet revision','Редакция применимого листа')+' · '+s.revision+'    X = '+s.x+' '+unit,
            s.contractor+' · '+t('As built','Исполнено')+'    '+s.witness+' · '+t('Checked','Проверено'),
            s.reference+' · '+t('Line reference','Привязка линии')+'    '+s.candidate+' · '+t('Candidate only','Только кандидат')
          ].join('\n');
        }
        line.replaceChildren(source,info);source.focus();
      }catch{if(current()===id)revoke();}
    };
    line.append(source,document.createTextNode(row.tag));all.append(line);
    counts.set(row.tag,(counts.get(row.tag)||0)+1);
  }
  if(kind==='chart'||kind==='dashboard'){
    for(const [tag,count] of counts){
      const node=document.createElement('p'),bar=document.createElement('meter');
      bar.min=0;bar.max=rows.length;bar.value=count;bar.setAttribute('aria-label',tag);
      node.append(bar,document.createTextNode(' '+tag+' · '+count));el('rows').append(node);
    }
  }
  el('rows').append(all);
}
// Keep only search fields, never results, permissions, credentials or file selections.
// The server returns a public session identifier distinct from the HttpOnly token.
export function reviewFilters({el,storage}){
  const key='edwall.review.filters';
  const defaults={project:'',revision:'',query:'',zone:'M01',sceneIds:'',panelName:'',capture:'module',cutoff:new Date().toISOString().slice(0,10)};
  const sections=['coordination','issueDesk','views'];
  let identity;
  const identify=(actor,id)=>actor && id?JSON.stringify([actor,id]):null;
  const changed=(actor,id)=>!!identity && identity!==identify(actor,id);
  const apply=values=>{
    for(const [field,fallback] of Object.entries(defaults)){
      const node=el(field),value=values[field];
      if(node)node.value=typeof value==='string'?value:fallback;
    }
    for(const name of sections)if(el(name))el(name).open=values[name]===true;
  };
  const forget=()=>{try{storage.removeItem(key);}catch{/* Storage disabled. */}};
  function bind(actor,id){
    if(identity)return;
    identity=identify(actor,id);
    try{
      const data=JSON.parse(storage.getItem(key)||'null');
      if(!identity||data?.identity!==identity)return forget();
      apply(data.values);
    }catch{forget();}
  }
  function save(){
    if(!identity)return;
    const values={};
    for(const field of Object.keys(defaults))values[field]=el(field)?.value;
    for(const name of sections)values[name]=el(name)?.open;
    try{storage.setItem(key,JSON.stringify({identity,values}));}catch{forget();}
  }
  return {bind,save,changed,reset(){identity=null;forget();apply({});}};
}
export const reviewSupport=[renderRecords,reviewFilters];
