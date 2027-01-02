import {actorCanAccessProject, authorizeCollaborationRequest, cookieToken,
  sessionCookieName, loginCollaborationActor} from './collaboration.mjs';
import {findRefusal,keepRefusal} from './refusal-journal.mjs';
import {reviewLabel} from './office-page.mjs';

// The primary URL serves the review workspace for scoped sessions. Its ordinary
// project name and base permission describe the standalone viewer, not this job.
export function accessLabels(t,gate,role,project){
  if(gate.scoped && project.path==='/'){
    const code=gate.scoped.work?.role;
    const title=t('Model review','Проверка модели');
    const label=typeof code==='string' ? reviewLabel(t,code) : code;
    return {role:label && label!==code ? label : role,
      name:gate.reviewProject ? title+' · '+gate.reviewProject : title};
  }
  return {role,name:project.name==='Demo · Pump station'?t(project.name,'Демо · Насосная станция'):project.name};
}

const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');

// A host-only form for the existing opt-in training policy. No script or client storage.
export async function accessPage({request,response,searchParams,policyFile,sessions,projects,readBody,requireOrigin,journal}) {
  const ru=searchParams.get('lang')==='ru';
  const t=(en,local)=>ru?local:en;
  const settings=new URLSearchParams();
  const choices={
    lang:{en:'English',ru:'Русский'},
    density:{normal:t('Normal spacing','Обычная плотность'),compact:t('Compact spacing','Компактно')},
    theme:{auto:t('System theme','Как в системе'),light:t('Light theme','Светлая тема'),dark:t('Dark theme','Тёмная тема')}
  };
  for(const [key,labels] of Object.entries(choices)){
    const value=searchParams.get(key);
    if(Object.hasOwn(labels,value))settings.set(key,value);
  }
  const option=key=>settings.get(key)||Object.keys(choices[key])[0];
  const projectLink=path=>escape(settings.size?path+'?'+settings:path);
  const link=(key,value,label)=>{
    const next=new URLSearchParams(settings);
    next.set(key,value);
    return '<a href="/access?'+escape(next.toString())+'"'+(option(key)===value?' aria-current="true"':'')+'>'+label+'</a>';
  };
  const options=['theme','density'].map(key=>'<div>'+
    Object.entries(choices[key]).map(([value,label])=>link(key,value,label)).join('')+'</div>').join('');
  const here=settings.size?'/access?'+settings:'/access';
  const cookie=cookieToken(request);
  const redirect=token=>{
    response.writeHead(303,{'Cache-Control':'no-store',Location:here,
      'Set-Cookie':sessionCookieName(request)+'='+token+'; Path=/; HttpOnly; SameSite=Strict'+(request.socket.encrypted?'; Secure':'')+(token?'':'; Max-Age=0')});
    response.end();
  };
  let body,status=200;
  if (request.method==='POST') {
    requireOrigin(request);
    if (request.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded') {
      response.writeHead(415);return response.end();
    }
    body=new URLSearchParams((await readBody(request,4096,'Form too large.')).toString('utf8'));
    if (body.get('action')==='logout') {
      sessions.revoke(cookie);
      return redirect('');
    }
  }
  // Check the current policy after reading the complete request.
  const gate=authorizeCollaborationRequest({request,method:'GET',pathname:'/api/auth/session',policyFile,sessions});
  const actor=gate.allowed && gate.auth.mode==='session' && gate.auth.token===cookie ? gate.actor : null;
  if(body && !actor){
    const login=loginCollaborationActor({actorId:body.get('account'),credential:body.get('credential'),policyFile,sessions});
    if (login.allowed) {
      sessions.revoke(cookie);
      return redirect(login.session.token);
    }
    status=login.status;
  }
  const labels={
    reader:t('Reader','Читатель'),editor:t('Editor','Редактор'),approver:t('Approver','Согласующий'),
    export:t('Export to Excel','Выгрузка в Excel'),backup:t('Download backup','Скачивание резервной копии'),
    model:t('Open a model','Открытие модели')
  };
  const heading=t('Project access','Доступ к проектам');
  const timestamp=time=>t(time.slice(0,10),time.slice(0,10).split('-').reverse().join('.'))+
    ' '+time.slice(11,19)+' UTC';
  const form='<form method="post" action="'+escape(here)+'" autocomplete="off">';
  let content='';
  if (actor) {
    const projectId=p=>p.path==='/'?'primary':p.path.split('/').at(-1);
    const rows=projects.filter(p=>actorCanAccessProject(actor,projectId(p)));
    const links=rows.map(p=>({path:p.path,...accessLabels(t,gate,labels[actor.role],p)}));
    const granted=rows.map(projectId);
    const history=sessions.history(cookie,actor);
    const describe=r=>labels[r.action]+' · '+escape(r.id)+'<br><time datetime="'+
      escape(r.time)+'">'+escape(timestamp(r.time))+'</time>';
    let notice='';
    if(body){
      const reference=body.get('reference');
      try {
        if(body.get('action')==='keep'){
          const event=sessions.refusal(cookie,actor,reference);
          notice=keepRefusal(journal,event,granted)?
            t('Saved for the project approver','Сохранено для согласующего проекта')+' · '+escape(event.id):
            t('Not saved. Check the session and your access.','Не сохранено. Проверьте сеанс и права доступа.');
        }else if(body.get('action')==='find' && actor.role==='approver'){
          const event=findRefusal(journal,reference,granted);
          notice=event?describe(event)+'<br>'+t('Denied by role.','Отказ по правам роли.'):
            t('No matching record is available. Check the number and your project access.',
              'Запись недоступна. Проверьте номер и права на проект.');
        }else return redirect(cookie);
      }catch{
        notice=t('The local log is unavailable. Contact the project administrator.',
          'Локальный журнал недоступен. Обратитесь к администратору проекта.');
      }
    }
    content='<p><strong>'+escape(actor.id)+'</strong> · '+escape(links.find(p=>p.path==='/')?.role || labels[actor.role])+'</p><p>'+
      t('Open a project. Access is checked again on each request.','Откройте проект. Сервер проверит права при каждом запросе.')+'</p>'+
      (links.length?'<nav>'+links.map(p=>'<a href="'+projectLink(p.path)+'">'+escape(p.name)+'</a>').join('')+'</nav>':
        '<p>'+t('No projects are available.','Нет доступных проектов.')+'</p>')+
      (notice?'<p role="status">'+notice+'</p>':'')+
      (actor.role==='approver'?'<h2>'+t('Saved refusals','Сохранённые отказы')+'</h2>'+
        form+'<label>'+t('Reference number','Номер обращения')+
        '<input name="reference" required placeholder="000000-000000-000000" maxlength="20"></label>'+
        '<button name="action" value="find">'+t('Find refusal','Найти отказ')+'</button></form>':'')+
      '<h2>'+t('Denied actions in this session','Отказы в этом сеансе')+'</h2>'+
      (history.length?'<p>'+t('You can save a refusal for the project approver. The local server keeps the number, time, action and a project link for the last 500 saved refusals. No names or documents are included.',
        'Вы можете сохранить отказ для согласующего проекта. Локальный сервер хранит номер, время, действие и связь с проектом для последних 500 сохранённых отказов. Имена и документы не сохраняются.')+'</p>'+
        '<ol>'+history.map(r=>'<li>'+describe(r)+
        '<br>'+t('Your role does not allow this action.','Ваша роль не разрешает это действие.')+
        form+'<input type="hidden" name="reference" value="'+escape(r.id)+'">'+
        '<button name="action" value="keep">'+t('Save refusal','Сохранить отказ')+' '+escape(r.id)+'</button></form></li>').join('')+'</ol>':
        '<p>'+t('No recorded refusals.','Отказов не зарегистрировано.')+'</p>')+
      form+'<button name="action" value="logout">'+t('Sign out','Выйти')+'</button></form>';
  } else {
    if(status===429) content+='<p role="alert">'+t('Too many attempts. Try again in one minute.',
      'Слишком много попыток входа. Повторите через минуту.')+'</p>';
    else if(status!==200 || cookie) content+='<p role="alert">'+t('Access was not confirmed. Check your details and permission, then sign in again.',
      'Доступ не подтверждён. Проверьте данные и права, затем войдите снова.')+'</p>';
    content+=form+'<label>'+t('Account','Учётная запись')+'<input name="account" required maxlength="256" autocomplete="off"></label>'+
      '<label>'+t('Access key','Ключ доступа')+'<input type="password" name="credential" required maxlength="512" autocomplete="off"></label>'+
      '<button>'+t('Sign in','Войти')+'</button></form>';
  }
  response.writeHead(status,{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; form-action 'self'"
  });
  response.end('<!doctype html><html lang="'+t('en','ru')+'" data-family="studio" data-theme="'+option('theme')+'" data-density="'+option('density')+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+heading+' · EDWall 3D</title><style>'+accessStyles+'</style>'+
    '<header><strong>EDWall 3D</strong>'+link('lang',t('ru','en'),t('Русский','English'))+'</header>'+
    '<details><summary>'+t('Appearance','Оформление')+'</summary>'+options+'</details><main><h1>'+heading+'</h1>'+
    '<p>'+t('Local training server. Use training accounts only.','Локальный учебный сервер. Используйте только учебные учётные записи.')+'</p>'+content+'</main></html>');
}

const dark='color-scheme:dark;--paper:#0d0e12;--surface:#171920;--ink:#f3f4f6;--accent:#93bcff;--line:#737e93';
const accessStyles=`
:root{--paper:#f6f7f9;--surface:white;--ink:#09090b;--accent:#174fb7;--line:#818b99;--gap:1rem;--control:44px;--radius:8px}
[data-theme=dark]{${dark}}
@media(prefers-color-scheme:dark){[data-theme=auto]{${dark}}}
[data-density=compact]{--gap:.55rem;--control:34px}
body{font:1rem/1.5 system-ui;max-width:39rem;padding:1rem;margin:3vh auto;color:var(--ink);background:var(--paper);overflow-wrap:anywhere}
main,details{background:var(--surface);padding:var(--gap);border-radius:var(--radius);margin-block:var(--gap)}
header,details div{display:flex;align-items:center;flex-wrap:wrap;gap:.4rem}
header{justify-content:space-between;border-bottom:2px solid var(--accent)}
h1{line-height:1.15;margin-top:0}h2{font-size:1.2rem}li{margin:var(--gap) 0}
form,nav{display:grid;gap:var(--gap)}
button,input,a{font:inherit;min-height:var(--control);box-sizing:border-box;border-radius:var(--radius)}
input{display:block;padding:.3rem .6rem;width:100%;margin-top:.4rem;border:1px solid var(--line)}
a{color:var(--accent);padding:.25rem .6rem;display:inline-flex;align-items:center}
nav a{border:1px solid}
button,[aria-current]{background:var(--accent);color:var(--paper);border:0;padding:.25rem .6rem}
summary,button{cursor:pointer}
details div{margin-top:var(--gap)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
@media print{body{display:none}}`;
