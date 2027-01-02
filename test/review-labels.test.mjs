import test from 'node:test';
import assert from 'node:assert/strict';
import { modelPoints, reviewLabel, issueChange } from '../server/office-page.mjs';
import { coordinationSupport } from '../server/coordination-page.mjs';
import { accessLabels } from '../server/access-page.mjs';
const ru=(_,value)=>value, en=value=>value;

test('A named model review shows the assigned job and current project instead of the sample title',()=>{
  const project={path:'/',name:'Demo · Pump station'};
  const gate={scoped:{work:{role:'R05'}},reviewProject:'Plant-B'};
  assert.deepEqual(accessLabels(ru,gate,'Читатель',project),
    {role:'Менеджер по управлению данными',name:'Проверка модели · Plant-B'});
  assert.deepEqual(accessLabels(en,gate,'Reader',project),
    {role:'Information manager',name:'Model review · Plant-B'});
  assert.deepEqual(accessLabels(en,{scoped:{}},'Reader',project),
    {role:'Reader',name:'Model review'});
  assert.deepEqual(accessLabels(ru,{},'Читатель',project),
    {role:'Читатель',name:'Демо · Насосная станция'});
  assert.equal(accessLabels(en,gate,'Reader',{path:'/projects/other',name:'Other'}).name,'Other');
});
test('Model review labels are separate from field names, access codes and geometry',()=>{
  assert.equal(reviewLabel(ru,'enable'),'Предоставить доступ');
  assert.equal(reviewLabel(en,'approve_camera'),'Personal view approved');
  assert.equal(reviewLabel(ru,'geometry'),'Геометрия');
  assert.equal(reviewLabel(ru,'EDWall_Properties.Ширина · мм'),'Свойство · Ширина · мм');
  assert.equal(reviewLabel(ru,'01-10-CW-P-101A'),'01-10-CW-P-101A');
  assert.equal(reviewLabel(ru,'constructor'),'constructor');
  const points=[[5.2,13,0.85],[4.92,12.9,0]];
  assert.equal(modelPoints(ru,points),'X = 5.2, Y = 13, Z = 0.85 м / X = 4.92, Y = 12.9, Z = 0 м');
  assert.equal(points[1][2],0);
});

test('Review history describes the recheck and distinguishes missing values from literal attributes',()=>{
  assert.equal(reviewLabel(ru,'clear_on_recheck'),'Устранено при повторной проверке');
  assert.equal(reviewLabel(ru,"unresolved"),"Не устранено");
  assert.equal(reviewLabel(en,"matched"),"Value matches");
  assert.equal(reviewLabel(en,'clear_on_recheck'),'Resolved on recheck');
  assert.equal(issueChange(ru,{actual:null,expected:0}),'Не указано → 0');
  assert.equal(issueChange(en,{actual:false,expected:'clear'}),'false → clear');
  assert.equal(issueChange(en,{actual:'null',expected:null}),'null → Not specified');
  assert.equal(issueChange(ru,{kind:'clash',actual:'intersection',expected:'clear'}),'Есть пересечение → Нет пересечения');
});

test('Reported clear pairs explain the finding without translating source attributes',()=>{
  const pair=Object.freeze({kind:'false-positive',field:'geometry',actual:'clear',expected:'clear'});
  assert.equal(issueChange(ru,pair),'Пересечение из ведомости не подтвердилось');
  assert.equal(issueChange(en,pair),'Reported clash not confirmed');
  assert.equal(issueChange(ru,{kind:'position',actual:'clear',expected:'clear'}),'clear → clear');
  assert.equal(issueChange(ru,{...pair,actual:'intersection'}),'Есть пересечение → Нет пересечения');
  assert.equal(issueChange(ru,{...pair,actual:null}),'Не указано → Нет пересечения');
});

test('Audit reference shows the source and checksum without internal exchange codes',async()=>{
  const {officeSupport}=await import('../server/office-page.mjs');
  const source=officeSupport.map(String).join('\n');
  assert.doesNotMatch(source,/\bE10\b/);
  assert.match(source,/Выпуск Audit/);
  assert.match(source,/Пакет модели/);
  assert.match(source,/link.manifestSha256/);
});

test('Coordination findings display the translated status in the quality panel',()=>{
  const plots=coordinationSupport.find(fn=>fn.name==='panelPlots');
  const lines=[];
  const display=plots({
    el:()=>({}), t:ru, heading:()=>{}, number:String,
    node:(_parent,tag,value)=>{
      if(tag==='p')lines.push(value);
      return {};
    }
  });
  display({source:{},quality:[],overdue:[],collisions:[],trend:[],
    rows:[{id:'17',status:'clear_on_recheck',author:'Андрей'}]});
  assert.ok(lines.includes('17 · Устранено при повторной проверке · Андрей'));
});

test('An open issue retains its controls and source text across language changes',async()=>{
  const {officePage}=await import('../server/office-page.mjs');
  // Only the text nodes and controls used by the review renderer.
  class Element {
    children=[];
    dataset={};
    append(child){this.children.push(child);}
    replaceChildren(){this.children=[];}
    before(child){this.append(child);}
    setAttribute(){}
    get firstChild(){return this.children[0];}
    get textContent(){return this.children.map(child=>child.textContent).join('');}
    set textContent(value){this.children=[{textContent:value}];}
    querySelectorAll(){return this.children.flatMap(c=>c instanceof Element?[c,...c.querySelectorAll()]:[]);}
  }
  const root=new Element(),status=new Element();
  const el=id=>id==='views'?root:id==='status'?status:root.querySelectorAll().find(v=>v.id===id);
  const revision='V1';
  const info={role:'R04',actor:'Expert',project:'Plant',enabled:true,models:[{revision}],audit:[],references:[]};
  const issue={id:'pair',record:'New',field:'geometry',kind:'false-positive',actual:'clear',expected:'clear',
    pair:['a','b'],points:[[1,2,3],[4,5,6]]};
  const rows=[{issue,events:[{status:'assigned',reason:'Assigned'}]}];
  const reads=[];
  let language=ru;
  const previous=globalThis.document;
  try{
    globalThis.document={createElement:()=>new Element(),createTextNode:textContent=>({textContent})};
    const desk=officePage({el,context:()=>({revision}),active:()=>1,clear:()=>{},t:(...args)=>language(...args),
      ask:({action})=>{reads.push(action);return action==='office_status'?info:{rows};}});
    desk.render();
    await el('loadDesk').onclick();
    await el('issueList').onclick();
    const line=root.querySelectorAll().find(n=>n.dataset.issue==='pair');
    const choice=line.querySelectorAll().find(n=>n.type==='checkbox');
    const note=el('issueNote'),details=line.children[1];
    assert.match(line.textContent,/Пересечение из ведомости/);
    language=en;
    desk.render();
    assert.match(line.textContent,/New Geometry Reported clash not confirmed/);
    assert.match(line.textContent,/Z = 6 m/);
    assert.equal(el('pickPairs').textContent,'Pairs only');
    language=ru;
    desk.render();
    assert.match(line.textContent,/New Геометрия Пересечение из ведомости/);
    assert.match(line.textContent,/Назначено · Assigned/);
    assert.equal(el('issueNote'),note);
    assert.equal(line.children[1],details);
    assert.ok(line.querySelectorAll().includes(choice));
    assert.deepEqual(reads,['office_status','issue_report']);
    desk.reset();
    desk.render();
    assert.equal(el('issueList'),undefined);
  }finally{
    if(previous===undefined)delete globalThis.document;
    else globalThis.document=previous;
  }
});
