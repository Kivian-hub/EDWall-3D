import { readSheet } from 'read-excel-file/node';
import { check,digest,guid,safe,sha } from './coordination-ifc.mjs';
const date=x=>x instanceof Date?x.toISOString().slice(0,10):String(x);
export function pairRegister(groups,decisions){
  const index=new Map();
  for(const rows of groups)for(const [id,module,who,,,a,b,,rev] of rows){
    const discipline=String(who).split('/').at(-1).trim();
    check(safe(id) && safe(module) && safe(discipline) && safe(rev) && guid(a) && guid(b) && a!==b,422);
    const ids=[a,b],found=index.get(id);
    if(found){
      check(found.module===module && found.discipline===discipline && digest(found.ids)===digest(ids) && !found.revisions.includes(rev),422);
      found.revisions.push(rev);
    }else{
      const matches=decisions.filter(row=>row[0]===id);
      check(matches.length===1 && matches[0][1]===rev && matches[0][2]==='R01-'+discipline,422);
      const due=date(matches[0][3]);
      check(/^\d{4}-\d\d-\d\d$/.test(due) && Number.isFinite(Date.parse(due)) && new Date(due).toISOString().slice(0,10)===due,422);
      index.set(id,{id,ids,module,discipline,due,revisions:[rev]});
    }
  }
  check(index.size>0 && decisions.length===index.size,422);
  return [...index.values()];
}
export async function readReports(files,expected,replies){
  check(files?.length===(replies?1:2),422);
  const bytes=files.map((file,i)=>{
    check(typeof file==='string' && file.length<=2*1024*1024,422);
    const contents=Buffer.from(file,'base64');
    check(sha(contents)===expected[i]);
    return contents;
  });
  async function rows(index,sheet){
    const values=await readSheet(bytes[index],sheet);
    check(values.length>1,422);
    return values.slice(1);
  }
  if(replies){
    const list=await rows(0,'Ответы дисциплин');
    return list.map(([id,revision,author,submitted,status,comment,due])=>({
      id,revision,author,submitted:date(submitted),status,comment,due:date(due)
    }));
  }
  const groups=[await rows(0,'Вход V1'),await rows(1,'Вход V2')];
  const pairs=pairRegister(groups,await rows(1,'Решения R04'));
  const assigned=await rows(0,'Назначения');
  check(assigned.length===groups[0].length,422);
  for(const [id] of groups[0]){
    const a=assigned.find(r=>r[0]===id),pair=pairs.find(p=>p.id===id);
    check(a && a[1]==='R04' && a[2]==='R01-'+pair.discipline && date(a[3])===pair.due,422);
  }
  const records=await rows(0,'Объекты');
  const links=records.map(([record,module,tag,id,product,document,page])=>({record,module,tag,id,product,document,page}));
  const controls=(await rows(1,'Контрольная выборка')).map(([record,module,product,id,document,page])=>({record,module,product,id,document,page}));
  return {pairs,links,controls,reports:groups.flat().map(([id,module,,first,second,a,b,time,revision,...point])=>({
    id,module,tags:[first,second],ids:[a,b],date:date(time),revision,point:point.slice(0,3)
  }))};
}
