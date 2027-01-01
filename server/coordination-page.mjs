import { reviewLabel } from './office-page.mjs';

// Served only to named sessions, with the existing same-origin gateway.
export function coordinationPage({el,t,ask,clear,active,failure,context}){
  const {document,window}=globalThis;
  const controls=document.createElement('details');
  controls.id='coordination';
  el('views').before(controls);
  const node=(parent,name,value,id)=>{
    const child=document.createElement(name);
    if(value!==undefined)child.textContent=value;
    if(id)child.id=id;
    parent.append(child);
    return child;
  };
  node(controls,'summary','','panelTitle');
  const inputs=node(controls,'div');inputs.className='actions';
  const entry=(id,value,type='text')=>{
    const label=node(inputs,'label');node(label,'span','',id+'Label');
    const x=node(label,'input',undefined,id);x.type=type;x.value=value;
  };
  entry('cutoff',new Date().toISOString().slice(0,10),'date');
  entry('panelName','');entry('zone','M01');entry('capture','module');
  entry('sceneIds','');
  const actions=node(controls,'div');actions.className='actions';
  for(const id of ['calculate','keepPanel','readPanel','exportPanel','showScene','readCapture'])node(actions,'button','',id);
  const privateTools=document.createElement('div');
  privateTools.className='actions';
  el('views').before(privateTools);
  const mine=node(privateTools,'button','','myObjects');
  const labels={panelTitle:['Model coordination','Координация модели'],cutoffLabel:['Due dates as of','Просрочка на дату'],
    sceneIdsLabel:['GlobalId or pair (optional)','GlobalId или пара (необязательно)'],
    myObjects:['My objects and views · M01','Мои объекты и виды · M01'],
    panelNameLabel:['Personal view','Личное представление'],zoneLabel:['Module','Модуль'],captureLabel:['Snapshot ID','Код снимка'],
    calculate:['Model quality','Качество модели'],keepPanel:['Save analysis','Сохранить анализ'],readPanel:['Open analysis','Открыть анализ'],
    exportPanel:['Download analysis','Скачать анализ'],
    showScene:['Explore in 3D','Открыть в 3D'],readCapture:['View issued image','Просмотреть выданный снимок']};
  let dispose,monitor;
  const reset=()=>{dispose?.();dispose=null;monitor=null;};
  const render=()=>{for(const [id,text] of Object.entries(labels))el(id).textContent=t(...text);};
  const number=value=>value.toLocaleString(document.documentElement.lang,{maximumFractionDigits:3});
  const heading=(title,sub)=>{node(el('rows'),'h2',title);node(el('rows'),'p',sub);};
  const analysis=panelPlots({el,t,node,number,heading,document});
  const scene=(data,token)=>drawScene(data,token,{el,node,t,active,heading,release:fn=>{dispose=fn;}});
  const personal=personalViews({el,t,node,context,active,failure,clear,ask,scene,number,heading,window,document,watch:fn=>{monitor=fn;}});
  mine.onclick=()=>personal({action:'camera_targets'});
  for(const [id,action] of Object.entries({calculate:'model_panel',keepPanel:'save_panel',readPanel:'open_panel',exportPanel:'export_panel',showScene:'model_scene',readCapture:'open_snapshot'})){
    el(id).onclick=async()=>{
      clear();const token=active();
      el('status').textContent=t('Checking…','Проверка…');
      try{
        if(action==='open_snapshot'){
          const request={...context(),action,id:el('capture').value};
          const data=await ask(request);
          const png=Uint8Array.from(window.atob(data.bytes),c=>c.charCodeAt(0));
          const bitmap=await window.createImageBitmap(new window.Blob([png],{type:'image/png'}));
          if(!active(token)){bitmap.close();return;}
          heading(data.id+' · '+data.revision,data.sha256);
          const canvas=node(el('rows'),'canvas',undefined,'issuedImage');canvas.width=data.width;canvas.height=data.height;
          canvas.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
          monitor=async()=>{try{await ask({...request,action:'snapshot_access'});}catch{if(active(token))failure();}};
          el('status').textContent=t('Issued image','Выданный снимок');
          node(el('rows'),'button',t('Download approved image','Скачать согласованный снимок'),'downloadCapture').onclick=async()=>{
            try{
              const checked=await ask(request);
              if(!active(token)||checked.sha256!==data.sha256)return;
              const link=document.createElement('a');
              link.href=window.URL.createObjectURL(new window.Blob([png],{type:'image/png'}));
              link.download=data.id+'.png';link.click();setTimeout(()=>window.URL.revokeObjectURL(link.href),1200);
            }catch{if(active(token))failure();}
          };
        }else{
          const options={asOf:el('cutoff').value,name:el('panelName').value};
          const data=await ask({action:action==='model_scene'?'model_panel':action,...options});
          if(!active(token))return;
          if(action==='model_scene'){
            const selected=el('sceneIds').value.split(',').map(s=>s.trim()).filter(Boolean);
            const result=await ask({action,sourceSha256:data.source.sha256,module:el('zone').value,
              guid:selected.length<2?selected[0]:selected});
            if(active(token)){
              el('status').textContent='';
              const view=await scene(result,token);
              if(!view||!active(token)||selected.length)return;
              const scope=context();
              const send=node(view.tools,'button',t('Send image for approval','Передать снимок на согласование'),'sendCapture');
              send.onclick=async()=>{
                send.disabled=true;
                try{
                  const image=document.createElement('canvas'),{canvas}=view;
                  image.width=canvas.width;image.height=canvas.height;
                  const ctx=image.getContext('2d');ctx.drawImage(canvas,0,0);
                  const bytes=ctx.getImageData(0,0,canvas.width,canvas.height).data;
                  let encoded='';
                  for(let i=0;i<bytes.length;i+=16384)encoded+=String.fromCharCode(...bytes.subarray(i,i+16384));
                  const info=await ask({...scope,action:'office_capture',id:el('capture').value,objects:result.objects,
                    module:result.module,sourceSha256:result.source.sha256,pixels:window.btoa(encoded)});
                  if(!active(token))return;
                  await ask({...scope,action:'submit_snapshot',id:info.id,version:0,sha256:info.sha256,sourceSha256:info.sourceSha256});
                  if(active(token))el('status').textContent=[t('Submitted','Передано'),info.id,info.sha256].join(' · ');
                }catch{if(active(token))failure();}
              };
            }
          }else if(action==='export_panel'){
            analysis(data);
            const link=document.createElement('a');
            link.href=window.URL.createObjectURL(new window.Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
            link.download=options.name+'.json';link.click();setTimeout(()=>window.URL.revokeObjectURL(link.href),1500);
          }else if(action==='save_panel')el('status').textContent=t('Saved','Сохранено')+' · '+data.saved;
          else analysis(data);
        }
      }catch{if(active(token))failure();}
    };
  }
  return {reset,render,check:()=>monitor?.()};
}

function panelPlots({el,t,node,number,heading,document}){
  function chart(id,title,unit,items){
    const chart=node(el('rows'),'figure',undefined,id);
    node(chart,'figcaption',title+' · '+unit);
    const max=Math.max(1,...items.map(v=>v.value));
    const plot=node(chart,'div');plot.className='barplot';
    const ticks=node(plot,'div');ticks.className='ticks';
    for(const n of [0,max/2,max])node(ticks,'span',number(n));
    for(const {label,value} of items){
      const row=node(plot,'div');row.className='barrow';
      node(row,'span',label);
      const bar=node(row,'div');
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 100 10');svg.setAttribute('preserveAspectRatio','none');
      const rect=document.createElementNS(svg.namespaceURI,'rect');
      rect.setAttribute('width',String(100*value/max));rect.setAttribute('height','10');rect.setAttribute('fill','currentColor');
      svg.append(rect);bar.append(svg);
      const output=node(row,'output',number(value));output.dataset.value=String(value);
    }
    if(!items.length)node(plot,'p',t('No assignments','Назначений нет'));
  }
  function analysis(data){
    const {quality,source,asOf,overdue,collisions,trend,rows}=data;
    heading(t('Field quality','Качество полей'),source.revision+' · '+source.phase+' · '+asOf+' · '+source.sha256);
    const wrapper=node(el('rows'),'div');wrapper.className='matrix';wrapper.tabIndex=0;
    const table=node(wrapper,'table',undefined,'qualityMap');
    node(table,'caption',t('Valid fields by module and discipline · %','Доля верных полей по модулям и дисциплинам · %'));
    const modules=[...new Set(quality.map(q=>q.module))].sort();
    const disciplines=[...new Set(quality.map(q=>q.discipline))].sort();
    const header=node(table,'tr');
    node(header,'th',t('Module','Модуль'));
    for(const d of disciplines)node(header,'th',d);
    for(const m of modules){
      const line=node(table,'tr');node(line,'th',m);
      for(const d of disciplines){
        const q=quality.find(row=>row.module===m && row.discipline===d);
        const value=q?.validPercent;
        const cell=node(line,'td',value==null?'—':number(value)+'%');
        if(value==null)continue;
        cell.dataset.value=String(value);
        cell.dataset.band=value===100?'good':value>=99?'near':'low';
        node(cell,'small',q.valid+' / '+q.fields);
        cell.title=t('Filled','Заполнено')+' '+q.filled+' / '+q.fields;
      }
    }
    node(el('rows'),'p',t('Green = 100% · amber = 99–<100% · red = below 99% · dash = no fields',
      'Зелёный — 100% · жёлтый — от 99% до менее 100% · красный — ниже 99% · прочерк — нет полей'));
    chart('delayChart',t('Longest open delay by author','Наибольшая открытая просрочка по авторам'),t('calendar days','календарные дни'),
      overdue.map(q=>({label:q.responsible,value:q.days})));
    chart('trendChart',t('Intersections by revision','Пересечения по редакциям'),t('pairs','пар'),
      trend.flatMap(q=>[{label:q.ref.revision+t(' open',' открыто'),value:q.open},
        {label:q.ref.revision+t(' resolved',' устранено'),value:q.resolved}]));
    chart('clashChart',t('Intersections by area','Пересечения по зонам'),t('pairs','пар'),
      collisions.filter(q=>q.count>0).map(q=>({label:q.zone,value:q.count})));
    const list=node(el('rows'),'details');
    node(list,'summary',t('Findings','Замечания')+' · '+rows.length);
    for(const row of rows)node(list,'p',[row.id,reviewLabel(t,row.status),row.author,row.guid||row.pair?.join(' / ')].filter(Boolean).join(' · '));
    el('status').textContent=data.savedAt?t('Saved at ','Сохранено ')+data.savedAt:t('Calculated from IFC','Расчёт по IFC');
  }
  return analysis;
}

async function drawScene(data,token,{el,node,t,active,heading,release}){
  const T=await import('/review/three.module.js');
  if(!active(token))return;
  const forms={one:'объект',few:'объекта',many:'объектов',other:'объекта'};
  const amount=data.objects+' '+t(data.objects===1?'object':'objects',forms[new Intl.PluralRules('ru').select(data.objects)]);
  heading(data.module+' · '+amount,data.source.revision+' · '+data.source.sha256);
  if(data.objects<=2)node(el('rows'),'p',[...new Set(data.instances.map(p=>p.guid))].join(' · '),'sceneSelection');
  const canvas=node(el('rows'),'canvas',undefined,'roleScene');canvas.tabIndex=0;
  canvas.setAttribute('aria-label',t('3D. Rotate with arrow keys. Use + and − to zoom.','3D. Стрелки вращают модель, плюс и минус меняют масштаб.'));
  const renderer=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(1200,660,false);renderer.setClearColor(0xdde7ed);
  const world=new T.Scene(),camera=new T.PerspectiveCamera(39,1200/660,0.01,10000);
  const geometries=data.meshes.map(m=>{
    const geometry=new T.BufferGeometry(),buffer=new T.InterleavedBuffer(new Float32Array(m.vertices),6);
    geometry.setAttribute('position',new T.InterleavedBufferAttribute(buffer,3,0));
    geometry.setAttribute('normal',new T.InterleavedBufferAttribute(buffer,3,3));
    geometry.setIndex(m.indices);return geometry;
  });
  const materials=new Map(),group=new T.Group();
  for(const part of data.instances){
    const paint=data.objects===2?part.guid:part.discipline;
    if(!materials.has(paint)){
      const color=[0x167989,0xe2874a,0x526882,0x966795,0x637f50,0x9d5547,0xc49630][materials.size%7];
      materials.set(paint,new T.MeshStandardMaterial({color,side:T.DoubleSide,roughness:0.76}));
    }
    const obj=new T.Mesh(geometries[part.mesh],materials.get(paint));
    obj.matrixAutoUpdate=false;obj.matrix.fromArray(part.matrix);group.add(obj);
  }
  group.updateMatrixWorld(true);
  const box=new T.Box3().setFromObject(group),center=box.getCenter(new T.Vector3());
  const radius=box.getSize(new T.Vector3()).length()/2;
  // Fit the entire bounding sphere at any orbit angle, with a margin.
  // The coordination overview keeps its original framing.
  const distance=data.pose?1.12*radius/Math.sin(camera.fov*Math.PI/360):2.75*radius;
  world.add(group,new T.HemisphereLight(0xffffff,0xb1c2cd,1.8));
  const sun=new T.DirectionalLight(0xfff5e0,2.2);sun.position.set(5,10,6);world.add(sun);
  let [angle,tilt,zoom]=data.pose||[0.72,0.63,1];
  function draw(){
    const v=new T.Vector3(Math.sin(angle)*Math.cos(tilt),Math.sin(tilt),Math.cos(angle)*Math.cos(tilt));
    camera.position.copy(center).addScaledVector(v,distance/zoom);
    camera.lookAt(center);renderer.render(world,camera);
  }
  const adjust=(dx,dy,factor=1)=>{angle+=dx;tilt=Math.max(-1.45,Math.min(1.45,tilt+dy));zoom=Math.max(.4,Math.min(5,zoom*factor));draw();};
  const keys={ArrowLeft:[-.17,0],ArrowRight:[.17,0],ArrowUp:[0,.12],ArrowDown:[0,-.12],'+':[0,0,1.15],'-':[0,0,1/1.15]};
  canvas.onkeydown=event=>{if(Object.hasOwn(keys,event.key)){event.preventDefault();adjust(...keys[event.key]);}};
  canvas.onpointerdown=event=>canvas.setPointerCapture(event.pointerId);
  canvas.onpointermove=event=>{if(canvas.hasPointerCapture(event.pointerId))adjust(-event.movementX*.009,event.movementY*.009);};
  const tools=node(el('rows'),'div');tools.className='actions';
  for(const [key,label] of [['ArrowLeft','←'],['ArrowRight','→'],['+','+'],['-','−']]){
    node(tools,'button',label).onclick=()=>adjust(...keys[key]);
  }
  node(tools,'button',t('Reset view','Исходный вид')).onclick=()=>{angle=.72;tilt=.63;zoom=1;draw();};
  release(()=>{materials.forEach(m=>m.dispose());geometries.forEach(g=>g.dispose());renderer.dispose();});
  draw();canvas.focus();
  return {canvas,tools,pose:()=>[Math.abs(angle)>Math.PI?Math.atan2(Math.sin(angle),Math.cos(angle)):angle,tilt,zoom]};
}

function personalViews({el,t,node,context,active,failure,clear,ask,scene,number,heading,window,document,watch}){
  // Always request the saved projection again. Do not export a screenshot
  // of the current page, another canvas or an unsaved camera.
  async function personal(request){
    clear();
    const token=active(),scope=context(),rows=el('rows');
    el('status').textContent=t('Checking…','Проверка…');
    try{
      const data=await ask({...scope,...request});
      if(!active(token))return;
      const verify=()=>ask({...scope,action:'camera_access',access:data.access});
      watch(async()=>{try{await verify();}catch{if(active(token))failure();}});
      el('status').textContent=t('Only your assigned objects','Только назначенные вам объекты');
      if(request.action==='camera_targets'){
        heading(t('My objects','Мои объекты')+' · M01',scope.project+' · '+scope.revision);
        const group=node(rows,'fieldset');
        node(group,'legend',t('Select objects','Выберите объекты'));
        const checks=data.choices.map(q=>{
          const label=node(group,'label');label.className='camera-choice';
          const box=node(label,'input');box.type='checkbox';box.value=q.id;
          box.checked=data.choices.length===1;
          node(label,'span',q.tag+' · '+q.guid);
          return box;
        });
        const show=node(rows,'button',t('Show selection in 3D','Показать выбранное в 3D'),'showMine');
        const enable=()=>{show.disabled=!checks.some(c=>c.checked);};
        for(const c of checks)c.onchange=enable;
        enable();
        show.onclick=()=>personal({action:'personal_scene',selection:checks.filter(c=>c.checked).map(c=>c.value)});
        node(rows,'h2',t('My saved views','Мои сохранённые виды'));
        if(!data.views.length)node(rows,'p',t('No saved views yet','Сохранённых видов пока нет'));
        for(const {name,viewId} of data.views){
          const line=node(rows,'article');
          node(line,'strong',name);
          node(line,'button',t('Open','Открыть')).onclick=()=>personal({action:'open_camera',viewId});
          node(line,'button',t('Download PNG','Выгрузить PNG')).onclick=()=>personal({action:'export_camera',viewId});
        }
        checks[0].focus();
        return;
      }
      const drawing=await scene(data,token);
      if(!active(token))return;
      const {canvas,tools,pose}=drawing;
      const label=node(tools,'label',t('New view name','Имя нового вида'));
      const name=node(label,'input',undefined,'cameraName');name.maxLength=64;
      name.placeholder=t('e.g. Pump 1','Например, Насос 1');
      const save=node(tools,'button',t('Save my view','Сохранить мой вид'),'saveMine');
      save.disabled=true;
      name.oninput=()=>{
        const valid=/^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,63}$/u.test(name.value.trim());
        save.disabled=!valid;
        name.setCustomValidity(valid?'':t('Start with a letter or number.','Начните с буквы или цифры.'));
      };
      save.onclick=()=>personal({action:'save_camera',selection:data.selection,pose:pose(),name:name.value.trim()});
      if(data.viewId){
        el('status').textContent=(request.action==='save_camera'?t('Saved','Сохранено'):t('Saved view','Сохранённый вид'))+' · '+data.name;
        node(tools,'button',t('Download saved PNG','Выгрузить сохранённый PNG'),'exportMine')
          .onclick=()=>personal({action:'export_camera',viewId:data.viewId});
      }
      if(request.action==='export_camera'){
        const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        await verify();
        if(!active(token) || !png)return;
        const link=document.createElement('a');
        link.href=window.URL.createObjectURL(png);
        link.download=scope.project+'-'+scope.revision+'-'+data.name+'.png';
        link.click();window.setTimeout(()=>window.URL.revokeObjectURL(link.href),1000);
      }
    }catch{if(active(token))failure();}
  }
  return personal;
}
export const coordinationSupport=[panelPlots,drawScene,personalViews];
