// Raw element keys and tags remain unchanged. A record number helps diagnose
// a changed identifier but never silently reattaches a decision to it.
function index(rows,key){
  const groups=new Map();
  for(const row of rows){
    const value=row[key];
    if(!groups.has(value))groups.set(value,[]);
    groups.get(value).push(row);
  }
  return groups;
}
const mixed=value=>/\p{Script=Cyrillic}/u.test(value)&&/\p{Script=Latin}/u.test(value);
export function changes(before,after){
  const events=[];
  const left=index(before,'guid'),right=index(after,'guid');
  for(const [revision,rows] of [['before',before],['after',after]]){
    for(const field of ['guid','tag','record']){
      for(const [value,items] of index(rows,field)){
        if(!value||items.length!==1)events.push({revision,field,value,type:value?'duplicate':'missing',items});
      }
    }
  }
  for(const [guid,rows] of left){
    const current=right.get(guid);
    if(!current){events.push({type:'removed',guid,rows});continue;}
    if(rows.length!==1||current.length!==1)continue;
    const a=rows[0],b=current[0];
    for(const field of ['record','tag','module','discipline','position']){
      if(JSON.stringify(a[field])===JSON.stringify(b[field]))continue;
      const type=field==='tag' && mixed(b.tag)?'mixed-script':'changed';
      events.push({type,guid,field,before:a[field],after:b[field]});
    }
  }
  for(const [guid,rows] of right)if(!left.has(guid))events.push({type:'added',guid,rows});
  return events;
}
