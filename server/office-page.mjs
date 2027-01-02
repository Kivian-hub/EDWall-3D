// Display labels only. Use original values for authorizations, receipts and exports.
export function reviewLabel(t,code) {
  const terms={
    enable:['Grant access','Предоставить доступ'],disable:['Withdraw access','Отозвать доступ'],
    '*':['All assigned staff','Все назначенные сотрудники'],
    approve_camera:['Personal view approved','Личный вид согласован'],
    apply_camera:['Personal view enabled','Личный вид доступен'],
    revoke_camera:['Personal view withdrawn','Доступ к личному виду отозван'],
    clear_on_recheck:['Resolved on recheck','Устранено при повторной проверке'],
    assigned:['Assigned','Назначено'],received:['Received','Получено'],answered:['Answered','Дан ответ'],
    verified:['Verified','Проверено'],reopened:['Reopened','Возвращено в работу'],
    unresolved:["Still open","Не устранено"],matched:["Value matches","Значение совпадает"],
    mismatch:["Value differs","Значение отличается"],restored:["Object restored","Объект восстановлен"],
    extra:["Unexpected object","Лишний объект"],removed:["Object removed","Объект удалён"],
    provisional:['Provisional decision','Предварительное решение'],commented:['Comment added','Добавлен комментарий'],
    approved:['Approved','Согласовано'],submitted:['Submitted','Передано'],reviewed:['Reviewed','Рассмотрено'],
    issued:['Issued','Выдано'],revoked:['Withdrawn','Отозвано'],rejected:['Rejected','Отклонено'],
    pending:['Pending','Ожидает проверки'],confirmed:['Confirmed','Подтверждено'],missing:['Missing','Отсутствует'],
    intersection:['Clash detected','Есть пересечение'],clear:['No clash','Нет пересечения'],
    geometry:['Geometry','Геометрия'],selected:['Selected properties','Выбранные свойства'],
    applicable:['Applicable properties','Применимые свойства'],profile:['Profile properties','Свойства по профилю'],
    Tag:['Tag','Тег'],Module:['Module','Модуль'],Discipline:['Discipline','Дисциплина'],
    RecordId:['Record ID','Номер записи'],Equipment:['Equipment','Изделие'],Area:['Area','Участок'],
    Unit:['Unit','Установка'],ClassId:['Class ID','Код класса'],Code:['Code','Код'],System:['System','Система'],
    EquipmentClassId:['Equipment class ID','Код класса изделия'],EquipmentCode:['Equipment code','Код изделия'],
    R01:["Designer","Проектировщик"],
    R04:["3D specialist","Эксперт по 3D"],
    R05:["Information manager","Менеджер по управлению данными"],
    R06:["Lead engineer","Ведущий инженер"],
    R08:["Project manager","Руководитель проекта"],
    R11:["Design contractor","Проектный подрядчик"],
    R12:["Construction specialist","Специалист строительства"],
    R17:["System administrator","Системный администратор"]
  };
  if (Object.hasOwn(terms,code))return t(...terms[code]);
  if (typeof code!=='string')return code;
  if (/^project-V\d+$/.test(code))return t('Project','Проект')+' · '+code.slice(8);
  return code.replace(/^EDWall_(Properties|Equipment)\./,(_,type)=>
    (type==='Equipment'?t('Equipment','Изделие'):t('Property','Свойство'))+' · ');
}

export function issueChange(t,issue){
  const reportedClear=issue.kind==='false-positive';
  if(reportedClear && issue.actual==='clear' && issue.expected==='clear'){
    return t('Reported clash not confirmed','Пересечение из ведомости не подтвердилось');
  }
  function value(v){
    if(v==null)return t('Not specified','Не указано');
    return reportedClear || issue.kind==='clash'?reviewLabel(t,v):v;
  }
  return value(issue.actual)+' → '+value(issue.expected);
}

export function modelPoints(t,points){
  return points.map(point=>point.map((value,i)=>'XYZ'[i]+' = '+value).join(', ')+' '+t('m','м')).join(' / ');
}


// Delivered only to the local, named model-review client.
export function officePage({ask,el,context,active,clear,t,drawings}){
  const {document,window}=globalThis;
  // Only refresh the label text. Rebuilding controls loses selection, file
  // handles and unsent replies. Detached rows must not keep project data alive.
  const labels=new WeakMap();
  function add(root,tag,text,id){
    const node=document.createElement(tag);
    if(typeof text==='function'){
      const label=document.createTextNode(text());
      node.append(label);
      labels.set(node,{label,text});
    }else if(text!==undefined)node.textContent=text;
    if(id)node.id=id;
    root.append(node);return node;
  }
  const group=parent=>{const n=add(parent,'div');n.className='actions';return n;};
  const input=(parent,title,id,value='',type='text')=>{
    const box=add(add(parent,'label',title),'input',undefined,id);
    box.type=type;if(value)box.value=value;return box;
  };
  const btn=(root,title,id,work)=>{
    const n=add(root,'button',title,id);n.type='button';
    n.onclick=async()=>{
      const current=active();n.disabled=true;
      try{await work();}
      catch(err){
        if(active()!==current)return;
        const message=err.status===409?t('The record changed or a required step is missing. Refresh before continuing.',
          'Запись изменилась или пропущен обязательный шаг. Обновите данные.'):
          err.status===403?t('Check your project and permissions.','Проверьте проект и права.'):
          err.status===401?t('Sign in again.','Войдите снова.'):
          t('Check the file, revision and selected rows.','Проверьте файл, редакцию и выбор строк.');
        el('status').textContent=message;el('status').scrollIntoView({block:'center'});
      }finally{n.disabled=false;}
    };return n;
  };
  const download=(value,name)=>{
    const url=window.URL.createObjectURL(value instanceof window.Blob?value:new window.Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
    const a=add(document.body,'a');a.download=name;a.href=url;a.click();a.remove();
    setTimeout(()=>window.URL.revokeObjectURL(url),1500);
  };
  const area=document.createElement('details');
  area.id='issueDesk';el('views').before(area);
  const caption=add(area,'summary');
  const work=group(area);
  const body=add(area,'section',undefined,'workbench');
  const clearAll=()=>body.replaceChildren();
  function render(){
    for(const node of body.querySelectorAll('*')){
      const binding=labels.get(node);
      if(binding)binding.label.textContent=binding.text();
    }
    caption.textContent=t('IFC revisions and issues','Редакции IFC и замечания');
    work.replaceChildren();
    btn(work,()=>t('Open workspace','Открыть рабочее место'),'loadDesk',()=>show());
  }
  async function show(notice=''){
    clear();const current=active();
    const scope=context();
    const info=await ask({action:'office_status'});
    if(current!==active())return;
    const {role,actor,version,enabled,models=[],project}=info;
    const title=add(body,'h2',actor+' · '+project);
    title.tabIndex=-1;
    el('status').textContent=notice;
    const workbench={el,document,window,ask,active,current,clear,t,drawings,add,group,input,btn,download,
      info,scope,show,role,actor,version,enabled,project,models,body};
    assignmentControls(workbench);
    if(!enabled){add(body,'p',()=>t('Waiting for assignments.','Ожидаются назначения.'));return;}
    sharedCaptures(workbench);
    registerFiles(workbench);
    if(!models.length)return;
    const row=group(body);
    const asOf=input(row,()=>t('Cutoff date','Дата среза'),'issueDate',new Date().toISOString().slice(0,10));
    const result=add(body,'div',undefined,'issueResults');
    const ref=models.find(r=>r.revision===scope.revision);
    add(body,'p',models.map(r=>r.revision+' · '+r.phase).join(' / '));
    if(!ref){add(row,'p',()=>t('Enter an assigned revision above.','Укажите назначенную редакцию сверху.'));return;}
    const run=(action,values={})=>ask({action,sourceSha256:ref.sha256,...values});
    const valid=()=>current===active();
    if(info.modules && models.length===3 && ref===models.at(-1)){
      const box=add(body,'details');add(box,'summary',()=>t('Changes for installation','Изменения для монтажа'),'noticeCaption');
      const select=group(box);
      const area=input(select,()=>t('Module','Модуль'),'noticeModule',info.modules[0]);
      const output=add(box,'div',undefined,'noticeRows');
      const refresh=async()=>{
        output.replaceChildren();
        const module=area.value.trim();
        const data=await run('notice_list',{module});
        if(!valid()||module!==area.value.trim())return;
        const {sender,recipient,rows,events}=data;
        add(output,'h3',[sender+' → '+recipient,module,rows.length].join(' · '),'noticeCount');
        for(const e of events)add(output,'p',[e.actor,e.at,e.reason].join(' · '));
        for(const line of rows){
          const states=()=>({restored:t('Restored','Восстановлено'),returned:t('Returned','Исходное положение'),
            moved:t('Moved','Перемещено'),body:t('Geometry changed','Изменена геометрия')});
          const entry=add(output,'article');
          add(entry,'strong',line.id+' · '+line.tag);
          add(entry,'p',()=>[line.guid,line.discipline,states()[line.state]].join(' · '));
          for(const [i,position] of [line.before,line.intermediate,line.after].entries())
            add(entry,'span',()=>data.refs[i].revision+' · '+(position?position.join(', ')+t(' m',' м'):'—'));
        }
        const actions=group(output);
        if(rows.length && events.length===(role==='R04'?0:1)){
          const reason=input(actions,()=>t('Inspection note','Примечание к осмотру'),'noticeNote');
          btn(actions,()=>role==='R04'?t('Send for inspection','Передать на осмотр'):t('Confirm receipt','Подтвердить получение'),'noticeSend',async()=>{
            await run(role==='R04'?'issue_notice':'acknowledge_notice',{module,reason:reason.value,version:events.length});
            if(valid())await refresh();
          });
        }
        btn(actions,()=>t('Export notice','Выгрузить извещение'),'noticeFile',async()=>{
          const fresh=await run('export_notice',{module});
          if(valid())download(fresh,project+'-'+module+'-installation.json');
        });
      };
      area.oninput=()=>output.replaceChildren();
      btn(select,()=>t('Compare installation positions','Сверить позиции монтажа'),'noticeLoad',refresh);
      if(role==='R12'){row.remove();return;}
    }
    const review={...workbench,ref,row,result,asOf,run,valid};
    reviewIssues(review);
    inspectModel(review);
    if(role==='R04')exchangeTools(review);
  }
  return {reset:clearAll,render};
}

function assignmentControls({info,scope,active,current,ask,add,group,t,btn,show,role,version,enabled,project,body,input,download}){
  if(info.roster){
    const rows=add(body,'details');
    add(rows,'summary',()=>t('Assigned staff','Состав группы')+' · '+info.roster.length);
    for(const r of info.roster)add(rows,'p',()=>reviewLabel(t,r.role)+' · '+r.id+' · '+(r.active?t('Active','Активен'):t('Disabled','Отключён'))+
      ' '+r.zones.map(z=>z.module+'/'+z.discipline).join(' '));
    const fine=group(rows);
    const access=async change=>{
      await ask({version,...change});
      if(current===active())await show(t('Recorded','Записано'));
    };
    if(!info.pending && role==='R05'){
      const staff=enabled?input(fine,()=>t('Employee ID','Код сотрудника'),'employee'):null;
      for(const mode of enabled?['disable','enable']:['enable']){
        const label=()=>!enabled?t('Approve assignments','Утвердить назначения'):mode==='enable'?t('Restore access','Восстановить доступ'):t('Withdraw access','Отозвать доступ');
        btn(fine,label,'approve-'+mode,()=>access({action:'office_approve',mode,target:staff?staff.value.trim():'*'}));
      }
    }
    if(info.pending){
      add(fine,'p',()=>info.pending.actor+' · '+reviewLabel(t,info.pending.target)+' · '+reviewLabel(t,info.pending.mode));
      if(role==='R17')btn(fine,()=>t('Apply decision','Применить решение'),'applyDesk',()=>access({action:'office_apply'}));
    }
    for(const e of info.log)add(rows,'p',()=>[e.version,e.at,e.actor,reviewLabel(t,e.mode)||e.ref?.revision,reviewLabel(t,e.target)||e.ref?.sha256,e.objects].filter(Boolean).join(' · '));
    btn(rows,()=>t('Download history','Выгрузить журнал'),'accessLog',async()=>{
      const latest=await ask({action:'office_status'});if(current===active())download(latest,project+'-access.json');
    });
  }
  if(info.roster || info.personalViews){
    if(enabled && (info.personalViews===scope.revision || info.log?.some(e=>e.ref?.revision===scope.revision))){
      const permissions=add(body,'div');
      const refresh=async()=>{
        const data=await ask({action:'camera_requests'});
        if(current!==active())return;
        permissions.replaceChildren();
        for(const request of data.requests){
          const {account,key,stamp,version,last}=request;
          const line=group(permissions);line.dataset.person=account;
          add(line,'strong',account+' · '+version);
          for(const e of request.events)add(line,'p',()=>[e.at,e.actor,reviewLabel(t,e.action)].join(' · '));
          const op=role==='R17'?(last==='approve_camera'?'apply_camera':null):
            (!last||last==='revoke_camera'?'approve_camera':'revoke_camera');
          if(op){
            const title=()=>({approve_camera:t('Approve personal view','Разрешить личный вид'),
              apply_camera:t('Apply access','Применить доступ'),revoke_camera:t('Withdraw personal view','Отозвать личный вид')})[op];
            btn(line,title,op+'-'+account,async()=>{
              await ask({action:op,key,stamp,version});if(current===active())await refresh();
            });
          }
        }
        btn(permissions,()=>t('Export permissions','Выгрузить разрешения'),'cameraLog',async()=>{
          const latest=await ask({action:'camera_requests'});
          if(active()===current)download(latest,project+'-view-permissions.json');
        });
      };
      btn(body,()=>t('Personal views','Личные виды'),'cameraGrants',refresh);
    }
  }
}

function sharedCaptures({info,scope,active,current,ask,add,group,t,btn,show,role,body,window,download}){
  for(const snap of info.captures||[]){
    const {id,revision,sha256,sourceSha256}=snap;
    if(revision!==scope.revision)continue;
    const block=add(body,'article');
    const title=add(block,'strong',id+' · '+snap.sender+' → '+snap.recipient+' · '+snap.module);
    const area=add(block,'div');
    const history=()=>ask({action:'snapshot_log',id});
    const send=(action,version)=>ask({action,id,sha256,sourceSha256,version});
    const refresh=async()=>{
      const {events}=await history();if(current!==active())return;
      area.replaceChildren();
      const last=events.at(-1),version=events.length;
      for(const event of events)add(area,'p',()=>[event.version,event.at,event.actor,reviewLabel(t,event.status)].join(' · '));
      const actions=group(area);
      if(role==='R04'&&!version)btn(actions,()=>t('Submit','Передать'),'submit-'+id,async()=>{
        await send('submit_snapshot',0);await refresh();
      });
      if(role==='R05' && ['submitted','reviewed'].includes(last?.status)){
        btn(actions,()=>t('Review image','Рассмотреть снимок'),'preview-'+id,async()=>{
          const result=await send('preview_snapshot',version);
          const bytes=Uint8Array.from(window.atob(result.bytes),c=>c.charCodeAt(0));
          const bitmap=await window.createImageBitmap(new window.Blob([bytes],{type:'image/png'}));
          if(current!==active()){bitmap.close();return;}
          actions.replaceChildren();
          const canvas=add(area,'canvas',undefined,'previewImage');
          canvas.width=bitmap.width;canvas.height=bitmap.height;
          canvas.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
          add(area,'p',result.sha256);
          btn(area,()=>t('Approve and issue','Утвердить и выдать'),'approve-'+id,async()=>{
            await send('issue_snapshot',result.version);await refresh();
          });
        });
      }
      if(last && last.status!=='revoked')btn(actions,()=>t('Withdraw image','Отозвать снимок'),'revoke-'+id,async()=>{
        await send('revoke_snapshot',version);await refresh();
      });
      btn(actions,()=>t('Export history','Выгрузить историю'),'history-'+id,async()=>{
        const data=await history();if(current===active())download(data,id+'-history.json');
      });
    };
    btn(block,()=>t('Show distribution','Показать выдачу'),'show-'+id,refresh);
    title.title=sha256;
  }
}

function registerFiles({info,el,active,current,ask,add,group,t,btn,show,role,version,models,body,input,window,drawings,clear}){
  if(role==='R04'||info.coordinator){
    if(role==='R04' && (!info.sources || models.length===1 && !info.hasReplies)){
      const uploads=group(body),replies=!!info.sources;
      const labels=replies?[()=>t('Discipline replies','Ответы дисциплин')]:
        [()=>t('First clash report','Первичные коллизии'),()=>t('Recheck register','Повторная проверка')];
      const books=labels.map((l,i)=>input(uploads,l,'reportBook'+i,'','file'));
      btn(uploads,()=>t('Match local workbooks','Сопоставить локальные книги'),'loadBooks',async()=>{
        const files=[];
        for(const field of books){
          const file=field.files[0];if(!file || file.size>1500000)throw Error();
          files.push(await new Promise((resolve,reject)=>{
            const reader=new window.FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.onerror=reject;reader.readAsDataURL(file);
          }));
        }
        if(current!==active())return;
        await ask({version,files,action:replies?'office_replies':'office_reports'});
        if(current===active())await show(t('Matched','Сопоставлено'));
      });
    }
    if(info.sources){
      drawings?.({root:body,add,input,group,btn,t,valid:()=>current===active(),references:info.sources});
      const local=add(body,'details');
      add(local,'summary',()=>t('Local references','Местные ссылки')+' · '+info.sources.reports.length,'reportRows');
      for(const r of info.sources.reports)add(local,'p',()=>[r.revision,r.id,...r.ids,...r.tags,r.point.join(', ')+t(' m',' м')].join(' · '));
      for(const r of info.sources.links)add(local,'p',[r.id,r.record,r.product,r.tag,r.document,r.page].join(' · '));
      if(info.hasReplies)add(body,'p',()=>t('Replies linked','Ответы сопоставлены'),'hasReplies');
    }
    const edit=add(body,'details');const expect=info.expected;
    add(edit,'summary',()=>t('Register a model revision','Зарегистрировать редакцию модели'),'uploadCaption');
    const row=group(edit),rev=input(row,()=>t('Revision','Редакция'),'ifcRevision',expect?.revision),
      phase=input(row,()=>t('IFC phase','Фаза IFC'),'ifcPhase',expect?.phase),file=input(row,()=>t('Model file','Файл модели'),'ifcFile','','file');
    file.accept='.ifc';
    btn(row,()=>t('Check and register IFC','Проверить и зарегистрировать IFC'),'sendIfc',async()=>{
      if(file.files.length!==1||file.files[0].size>36*1024*1024)throw Error();
      const content=await new Promise((resolve,reject)=>{
        const reader=new window.FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file.files[0]);
      });
      if(current!==active())return;
      const data=await ask({action:'office_upload',version,revision:rev.value,phase:phase.value,content});
      if(current!==active())return;
      clear();el('status').textContent=[t('Registered','Зарегистрировано'),data.ref.revision,data.objects,data.ref.sha256].join(' · ');
    });
  }
}

function reviewIssues({info,el,add,group,t,btn,role,actor,project,models,input,download,ref,row,result,asOf,run,valid}){
  const readAction=role==='R01'?'issue_inbox':role==='R06'?'decision_inbox':'issue_report';
  const get=()=>run(readAction,role==='R04'?{asOf:asOf.value}:{});
  async function list(){
    const data=await get();if(!valid())return;
    result.replaceChildren();
    const entries=data.rows;
    add(result,'h3',()=>t('Issues','Замечания')+' · '+ref.revision+' · '+entries.length,'issueCount');
    add(result,'p',ref.sha256);
    const tools=group(result);
    btn(tools,()=>t('Download register','Выгрузить реестр'),'exportIssues',async()=>{
      const fresh=await get();if(valid())download(fresh,actor+'-'+ref.revision+'.json');
    });
    const target=input(tools,()=>t('Compare with','Сравнить с'),'issueTarget',models.at(-1).revision);
    const note=input(tools,()=>t('Reason or reply','Основание или ответ'),'issueNote');
    const due=role==='R04'?input(tools,()=>t('Default due date','Общий срок'),'issueDue') : null;
    const owner=role==='R04'?input(tools,()=>t('Reassign selected rows to','Передать выбранные строки сотруднику'),'issueOwner'):null;
    const selection=[],actions=group(result);
    for(const [label,test,id] of [
      [()=>t('Select all','Выбрать все'),()=>true,'pickAll'],[()=>t('Pairs only','Только пары'),r=>!!r.issue.pair,'pickPairs'],
      [()=>t('Clear selection','Снять выделение'),()=>false,'pickNone']]){
      btn(actions,label,id,()=>{for(const item of selection)item.box.checked=test(item.entry);});
    }
    const ops=group(result),inputs=group(result);
    let annotations=new Map(),replies=new Map();
    if(role==='R04'||role==='R01'){
      const importer=input(inputs,()=>role==='R04'?t('Audit receipts','Квитанции Audit'):t('CAD replies','Ответы САПР'),'attachedNotes','','file');
      importer.accept='.json';
      const msg=add(inputs,'output','','linkTotal');
      btn(inputs,()=>t('Match by source and ID','Сопоставить по источнику и коду'),'linkNotes',async()=>{
        annotations.clear();replies.clear();msg.textContent='';
        const notes=new Map(),answers=new Map();
        for(const s of selection)s.link.textContent='';
        const selected=importer.files[0];
        if(!selected || selected.size>16*1024*1024)throw Error();
        const imported=JSON.parse(await selected.text());if(!valid())return;
        if(role==='R04'){
          for(const batch of imported){
            if(!batch.receipt || batch.sent.id!==batch.receipt.parent || batch.issuer!==actor ||
              batch.sent.project!==project || batch.recipient!==batch.receipt.actor)throw Error();
            for(const f of batch.issues){
              const matched=entries.filter(({issue:i})=>!i.pair && f.sha256===ref.sha256 && f.location===i.guid &&
                f.object===i.record && f.expected===i.expected && f.observed===i.actual && !notes.has(i.id));
              if(!matched.length)throw Error();
              const pick=matched.find(x=>x.issue.field===f.field || x.issue.field.endsWith('.'+f.field))||matched[0];
              if(route(pick.issue)!==batch.recipient || !batch.sent.items.includes(f.id) ||
                batch.sent.actor!==actor || batch.sent.batch!==batch.receipt.batch ||
                batch.sent.recipient!==batch.recipient || batch.sent.sourceSha256!==batch.receipt.sha256 ||
                batch.sha256!==batch.receipt.sha256)throw Error();
              if(matched.length>1 && !matched.some(x=>x.issue.field===f.field || x.issue.field.endsWith('.'+f.field)))throw Error();
              notes.set(pick.issue.id,[f.id,batch.sent.id,batch.receipt.id].join(' · '));
            }
          }
        }else{
          if(imported.project!==project||imported.ref.sha256!==models.find(r=>r.revision===target.value)?.sha256)throw Error();
          for(const line of imported.rows){
            if(line.actor!==actor || line.revision!==ref.revision || !entries.some(r=>r.issue.id===line.id) ||
              answers.has(line.id) || typeof line.reason!=='string' || !line.reason.trim())throw Error();
            answers.set(line.id,line.reason);
          }
        }
        annotations=notes;replies=answers;
        for(const s of selection)s.link.textContent=annotations.get(s.entry.issue.id)||replies.get(s.entry.issue.id)||'';
        msg.textContent=String(annotations.size+replies.size);
      });
    }
    const route=i=>info.authors?.find(a=>a.module===i.module && a.discipline===i.discipline)?.id;
    const buttons=[
      ['assign_issues',()=>t('Assign','Назначить')],['receive_issues',()=>t('Acknowledge','Подтвердить получение')],
      ['comment_issues',()=>t('Report progress','Сообщить о выполнении')],['record_decision',()=>t('Record preliminary decision','Зафиксировать предварительное решение')],
      ['review_progress',()=>t('Recheck geometry','Перепроверить геометрию')],['reply_issues',()=>t('Submit revision and reply','Направить редакцию и ответ')],
      ['verify_issues',()=>t('Verify revision','Проверить редакцию')]
    ];
    const available={R04:['assign_issues','review_progress','verify_issues'],R01:['receive_issues','comment_issues','reply_issues'],R06:['record_decision']};
    const other=add(result,'details');add(other,'summary',()=>t('Other duties','Другие обязанности'),'otherDuties');
    const alt=group(other);
    for(const [op,label] of buttons){
      btn(available[role].includes(op)?ops:alt,label,'do-'+op,async()=>{
        const items=selection.filter(s=>s.box.checked).map(({entry})=>{
          const {issue:i,events}=entry,v={id:i.id,version:events.length};
          if(op!=='receive_issues')v.reason=note.value.trim();
          if(op==='assign_issues'){
            v.responsible=owner?.value.trim()||route(i);
            v.due=info.deadlines?.[i.id]||due?.value;
            v.reason=[v.reason,i.record,i.guid||i.pair.join(' / '),reviewLabel(t,i.field),issueChange(t,i),annotations.get(i.id)].filter(Boolean).join(' · ');
          }
          if(op==='reply_issues' && replies.size)v.reason=replies.get(i.id);
          if(op==='comment_issues' && entry.statement){
            const r=entry.statement;
            v.reason=[r.submitted,reviewLabel(t,r.status),r.comment,v.reason].join(' · ');
          }
          return v;
        });
        if(!items.length)throw Error();
        const compare=['reply_issues','review_progress','verify_issues'].includes(op);
        const ref2=models.find(r=>r.revision===target.value);
        if(compare && !ref2)throw Error();
        const done=await run(op,{items,...(compare?{target:ref2}:{})});
        if(valid()){el('status').textContent=label()+' · '+done.rows.length;await list();}
      });
    }
    for(const entry of entries){
      const {issue:i,events}=entry,last=events.at(-1);
      const line=add(result,'article');line.dataset.issue=i.id;
      const initial=()=>[i.id,i.module,i.discipline,reviewLabel(t,last?.status)||t('New','Новое')].join(' · ');
      const box=input(line,initial,undefined,'','checkbox');
      box.setAttribute('aria-label',i.id);
      const text=add(line,'details');add(text,'summary',()=>[i.record,reviewLabel(t,i.field),issueChange(t,i)].join(' '));
      add(text,'p',[i.guid||i.pair.join(' / '),route(i),info.deadlines?.[i.id]].filter(Boolean).join(' · '));
      if(i.points)add(text,'p',()=>modelPoints(t,i.points));
      if(entry.statement)add(text,'p',()=>[entry.statement.submitted,reviewLabel(t,entry.statement.status),entry.statement.comment].join(' · '));
      for(const e of events)add(text,'p',()=>[e.at,e.actor,reviewLabel(t,e.status),e.reason,e.responsible,e.due,e.target?.revision,reviewLabel(t,e.result?.status)].filter(Boolean).join(' · '));
      const link=add(line,'output');selection.push({box,entry,link});
    }
  }
  btn(row,()=>t('Open issues','Открыть замечания'),'issueList',list);
}

function inspectModel({info,el,ask,add,group,t,btn,role,actor,project,models,body,input,window,document,download,ref,row,result,run,valid}){
  if(role==='R04'){
    if(info.sources && info.hasReplies && ref.revision===models[1]?.revision){
      btn(row,()=>t('Save recheck workbook','Сохранить книгу перепроверки'),'recheckBook',async()=>{
        const book=await run('review_book',{lang:document.documentElement.lang});
        if(!valid())return;
        const bytes=Uint8Array.from(window.atob(book.bytes),v=>v.charCodeAt(0));
        const xl=new window.Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        download(xl,project+'-'+ref.revision+'-review.xlsx');
        const receipt=book.receipt;
        el('status').textContent=[receipt.actor,receipt.at,receipt.decisions,receipt.controls,receipt.sha256].join(' · ');
      });
    }
    btn(row,()=>t('Inspect IFC','Проверить IFC'),'scanIfc',async()=>{
      const data=await run('scan_model');if(!valid())return;
      result.replaceChildren();
      add(result,'h3',ref.revision+' · '+data.totals.objects+' · '+data.issues.length,'scanCount');
      for(const c of data.checks){
        const pair=group(result);
        add(pair,'p',()=>[c.id,reviewLabel(t,c.status),...c.ids,modelPoints(t,c.points)].join(' · '));
        btn(pair,()=>t('Inspect pair','Осмотреть пару'),'inspect-'+c.id,()=>{
          el('zone').value=c.module;el('sceneIds').value=c.ids.join(', ');
          el('coordination').open=true;el('showScene').focus();
        });
      }
      btn(result,()=>t('Download inspection','Выгрузить проверку'),'scanFile',async()=>{
        const latest=await run('scan_model');if(valid())download(latest,ref.revision+'-scan.json');
      });
    });
    for(const item of info.audit.filter(a=>a.revision===ref.revision)){
      const entry=group(body);add(entry,'p',()=>reviewLabel(t,item.id)+' · '+item.guid+' · '+item.fields.map(f=>reviewLabel(t,f)).join(' · '));
      const supplement=input(entry,()=>t('Additional model property','Дополнительное свойство модели'),'additional-'+item.id);
      const links=group(body);
      btn(entry,()=>t('Export to Audit','Выгрузить в Audit'),'audit-'+item.id,async()=>{
        links.replaceChildren();
        const fields=[...item.fields];
        if(supplement.value.trim())fields.push(supplement.value.trim());
        const pack=await run('export_audit',{id:item.id,guid:item.guid,fields,lang:document.documentElement.lang});
        if(!valid())return;
        const prefix=project+'-'+ref.revision+'-'+item.id;
        download(pack.packet,prefix+'-Audit.json');
        add(links,'p',pack.receipt.packageId+' · '+pack.receipt.manifest);
        const check=async()=>{
          const session=await ask({action:'office_status'});
          if(!valid() || session.actor!==actor || !session.audit.some(a=>a.id===item.id && a.guid===item.guid))throw Error();
        };
        btn(links,()=>t('Download receipt and copy','Скачать квитанцию и копию'),'receipt-'+item.id,async()=>{
          await check();download(pack,prefix+'-receipt.json');
        });
        btn(links,()=>t('Download workbook','Скачать таблицу'),'workbook-'+item.id,async()=>{
          await check();
          const bytes=Uint8Array.from(window.atob(pack.workbook),v=>v.charCodeAt(0));
          download(new window.Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),prefix+'.xlsx');
        });
      });
    }
  }
}

function exchangeTools({info,models,ref,body,add,t,input,group,btn,run,valid,download,project,window}){
  const previous=models[models.indexOf(ref)-1];
  if(previous){
    const block=group(body);
    const title=()=>t('IFC clash review','Сверка пересечений IFC')+' · '+previous.revision+' → '+ref.revision;
    btn(block,()=>title()+' · PDF','geometryRisk',async()=>{
      const reply=await run('export_risk');
      if(!valid())return;
      const bytes=Uint8Array.from(window.atob(reply.pdf),c=>c.charCodeAt(0));
      download(new window.Blob([bytes],{type:'application/pdf'}),project+'-'+ref.revision+'-risk.pdf');
      status.textContent=t('Open','Открыто')+' '+reply.initial+' → '+reply.remaining+' · '+
        t('Cleared','Устранено')+' '+reply.cleared+' · '+t('New','Новых')+' '+reply.introduced+' · '+reply.sha256;
    });
    const status=add(block,'output','','riskResult');
  }
  for(const entry of info.references.filter(r=>r.revision===ref.revision)){
    const box=add(body,'details');
    add(box,'summary',()=>t('Documents in Audit','Документы в Audit')+' · '+entry.guid,'references-'+entry.id);
    const controls=group(box);
    const tag=input(controls,()=>t('Exact model tag','Точное обозначение в модели'),'exactTag-'+entry.id);
    const source=input(controls,()=>t('Audit index','Перечень из Audit'),'index-'+entry.id,'','file');
    source.accept='.json';
    const output=add(box,'div',undefined,'auditRows-'+entry.id);
    let serial=0;
    const reset=()=>{serial++;output.replaceChildren();};
    tag.oninput=source.onchange=reset;
    const query=async()=>{
      const file=source.files[0],value=tag.value;
      if(!file||file.size>200000||!value)throw Error();
      const index=await file.text();
      if(file!==source.files[0]||tag.value!==value||!valid())return;
      return run('audit_links',{id:entry.id,guid:entry.guid,tag:value,index});
    };
    btn(controls,()=>t('Verify references','Сверить связи'),'lookup-'+entry.id,async()=>{
      reset();
      const step=serial,data=await query();
      if(step!==serial||!valid()||!data)return;
      add(output,'p',[data.record,data.tag,data.equipment,data.guid].join(' · '));
      for(const link of data.links){
        const item=add(output,'details');
        add(item,'summary',()=>[link.document,link.documentRevision,t('Page','Лист')+' '+link.page].join(' · '));
        add(item,'p',()=>t('Document','Документ')+' · SHA-256 · '+link.documentSha256);
        add(item,'p',()=>t('Audit release','Выпуск Audit')+' · '+link.release);
        add(item,'p',()=>t('Model package','Пакет модели')+' · SHA-256 · '+link.manifestSha256);
      }
      btn(output,()=>t('Download references','Скачать связи'),'downloadLinks-'+entry.id,async()=>{
        const fresh=await query();
        if(step===serial&&valid()&&fresh)download(fresh,project+'-'+ref.revision+'-references.json');
      });
    });
  }
}

export const officeSupport=[reviewLabel,issueChange,modelPoints,assignmentControls,sharedCaptures,registerFiles,reviewIssues,inspectModel,exchangeTools];
