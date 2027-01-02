import { unzipSync,zipSync,strFromU8,strToU8 } from 'fflate';
import { readSheet } from 'read-excel-file/node';
import { check,readRevision,pinned,measureModel,digest,sha } from './coordination-ifc.mjs';

const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function fillReviewCells(xml,columns,values){
  const pending=new Map();
  values.forEach((row,i)=>{
    check(row.length===columns.length,422);
    row.forEach((cell,j)=>pending.set(columns[j]+(i+2),escape(cell)));
  });
  const out=xml.replace(/<x:c r="([A-Z]+\d+)" s="(\d+)"\s*\/>/g,(all,ref,style)=>{
    if(!pending.has(ref))return all;
    const text=pending.get(ref);
    pending.delete(ref);
    return '<x:c r="'+ref+'" s="'+style+'" t="inlineStr"><x:is><x:t xml:space="preserve">'+text+'</x:t></x:is></x:c>';
  });
  check(!pending.size,422);
  return out;
}
export function collisionStatus(first,now,reported){
  return now?(first?'repeated':'new'):first?'resolved':reported?'false-positive':'clear';
}
// Both review paths recalculate the pinned geometry on the server. Delivery,
// an author's answer or a review of another revision cannot unlock the book.
export function hasPairReview(history,observation,second){
  return history.some(event=>['review_progress','verify_issues'].includes(event.action) &&
    event.observation===observation && event.target?.sha256===second.sha256 &&
    event.target.revision===second.revision && typeof event.result?.pass==='boolean');
}

export async function comparison(ctx){
  const {actor,input,plan,dir,ref,strict}=ctx;
  strict(input,['project','revision','sourceSha256','action','lang']);
  const [first,second]=plan.models;
  check(['en','ru'].includes(input.lang) && second?.revision===ref.revision && plan.localReports?.template);
  const t=(en,ru)=>input.lang==='ru'?ru:en;
  const can=(m,d,source)=>actor.grants.some(g=>g.role==='R04' && g.scope.module===m && g.scope.discipline===d &&
    g.scope.revision===source.revision && g.scope.package===source.sha256 && g.actions.includes('review_book') &&
    ctx.scoped(actor,'R04','review_book',ctx.zoneScope(plan,source,m,d),['id','guid','properties','geometry','history']));
  const before=await readRevision(dir,plan,first),now=await readRevision(dir,plan,second);
  for(const model of [before,now]){
    const zones=new Set();
    for(const r of model.records.values()){
      const {Module:m,Discipline:d}=r.attributes;
      const label=JSON.stringify([m,d]);if(zones.has(label))continue;
      check(can(m,d,model.ref));zones.add(label);
    }
    for(const item of model.expected.values())if(!zones.has(JSON.stringify([item.module,item.disc])))check(can(item.module,item.disc,model.ref));
  }
  const original=pinned(dir,plan.localReports.template,'xlsx');
  const scans=[before,now].map(model=>measureModel(plan,model,()=>true));
  const decisions=(await readSheet(original,'Решения R04')).slice(1);
  const controls=(await readSheet(original,'Контрольная выборка')).slice(1);
  const match=plan.localReports.reports.filter(r=>r.revision===second.revision);
  const dates=new Set(match.map(r=>r.date));check(dates.size===1,422);
  const date=match[0].date;
  const categories={repeated:t('Repeated','Повторная'),resolved:t('Resolved','Устранена'),new:t('New','Новая'),
    'false-positive':t('False positive','Ложное срабатывание'),clear:t('Clear','Нет пересечения')};
  const decisionRows=decisions.map(([id])=>{
    const [a,b]=scans.map(scan=>scan.checks.find(c=>c.id===id));
    check(a && b && digest(a.ids)===digest(b.ids) && [a,b].every(c=>['clear','intersection'].includes(c.status)));
    const reported=plan.localReports.reports.some(r=>r.id===id);
    const status=collisionStatus(a.status==='intersection',b.status==='intersection',reported);
    const reply=plan.replies?.find(r=>r.id===id);
    return [categories[status],date,[reply?.submitted,first.revision+' '+a.status,second.revision+' '+b.status,...b.ids].filter(Boolean).join(' · ')];
  });
  const controlRows=controls.map(([record,module,equipment,id,doc])=>{
    const row=now.records.get(id),source=now.expected.get(id);
    check(row || source);
    if(row)check(row.attributes.RecordId===record && row.attributes.Module===module && row.attributes.Equipment===equipment);
    if(source)check(source.id===record && source.module===module && source.eq===equipment);
    const defects=scans[1].issues.filter(r=>r.guid===id);
    const empty=defects.filter(x=>['position','product'].includes(x.kind) && !x.actual?.trim()).map(f=>f.field);
    const result=defects.map(x=>{
      if(x.kind==='extra')return t('New GUID outside source. Verify.','Новый GUID вне источника. Требуется проверка.');
      if(x.kind==='missing')return t('Missing from the second revision','Нет во второй редакции');
      const label=x.kind==='duplicate'?t('Duplicate','Дубль'):x.kind==='cyrillic'?t('Cyrillic','Кириллица'):x.field;
      return label+' '+(x.actual||'—')+' → '+x.expected;
    });
    if(!result.length)result.push(scans[0].issues.some(x=>x.guid===id)?t('Corrected','Исправлено'):t('Matches','Соответствует'));
    if(doc==='—')result.push(t('No PDF reference','Нет ссылки на PDF'));
    return [row?.tag||'—',empty.join(' · ')||'—',result.join(' · ')];
  });
  const parts=unzipSync(original);
  for(const [index,columns,rows] of [[2,'EFG',decisionRows],[3,'GHI',controlRows]]){
    const file='xl/worksheets/sheet'+index+'.xml';
    check(parts[file],422);
    parts[file]=strToU8(fillReviewCells(strFromU8(parts[file]),columns,rows));
  }
  const result=Buffer.from(zipSync(parts));
  return ({log,append})=>{
    for(const issue of scans[0].issues.filter(i=>i.pair)){
      const history=log(['issue',plan.project,first.revision,first.sha256,ctx.basis,issue.id]);
      check(hasPairReview(history,digest(issue),second),409);
    }
    const key=['model-check',plan.project,first.sha256,second.sha256,plan.localReports.template];
    const receipt={actor:actor.id,at:new Date().toISOString(),action:input.action,inputs:[first,second],
      template:plan.localReports.template,sha256:sha(result),version:log(key).length+1,decisions:decisionRows.length,controls:controlRows.length};
    append(key,receipt);
    return {receipt,bytes:result.toString('base64')};
  };
}
