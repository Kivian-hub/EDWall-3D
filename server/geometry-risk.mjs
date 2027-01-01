import {check,hash,safe,guid,sha} from './coordination-ifc.mjs';

// A compact, self-contained engineering sheet. Only checked identifiers and geometry counts leave 3D.
function sheet(report){
  const items=[];
  const text=(x,y,size,s,bold=false)=>{
    const escaped=s.replace(/[\\()]/g,'\\$&');
    items.push('BT /'+(bold?'B':'F')+' '+size+' Tf '+x+' '+y+' Td ('+escaped+') Tj ET');
  };
  const rect=(x,y,w,h,color)=>items.push('q '+color+' rg '+x+' '+y+' '+w+' '+h+' re f Q');
  const teal='0.02 0.36 0.34',faint='0.91 0.95 0.95',orange='0.82 0.28 0.11';
  items.push('0.06 0.17 0.21 rg');
  rect(40,790,30,7,teal);
  text(40,760,22,'EDWall 3D   /   '+report.project,true);
  text(40,733,14,'Clash review    '+report.before.revision+'  -  '+report.after.revision,true);
  text(40,710,10,'IFC geometry    /    '+report.pairs.length+' pairs    /    Training project');
  for(const [i,ref,count] of [[0,report.before,report.initial],[1,report.after,report.remaining]]){
    const y=658-38*i;
    text(40,y+3,12,ref.revision,true);
    rect(103,y,346,15,faint);rect(103,y,346*count/report.pairs.length,15,i?orange:teal);
    text(468,y+3,12,String(count)+' open',true);
  }
  text(40,580,11,'Persistent   '+report.persistent+'             Cleared   '+report.cleared+'             New   '+report.introduced,true);
  const titles=['Pair ID',report.before.revision,report.after.revision,'Change'];
  const line=(y,cols,strong=false)=>cols.forEach((s,k)=>text([48,205,330,448][k],y,10,s,strong));
  line(526,titles,true);
  report.pairs.forEach((r,i)=>{
    const y=500-i*23;
    if(!(i%2))rect(40,y-6,515,22,faint);
    line(y,[r.id,r.before,r.after,r.change]);
  });
  text(40,190,11,'Model files   /   SHA-256',true);
  [report.before,report.after].forEach((ref,i)=>{
    text(40,167-20*i,9,ref.revision+'     '+ref.sha256);
  });
  rect(40,112,515,1,teal);
  text(40,91,9,'Scope    /    Geometry only. No drawings, local workbooks or author comments.');
  text(40,74,9,'Status at the second model revision. This sheet does not authorize installation.');
  const stream=items.join('\n')+'\n';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 4 0 R /B 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream'
  ];
  let file='%PDF-1.4\n';
  const refs=['0000000000 65535 f '];
  objects.forEach((object,i)=>{
    refs.push(String(file.length).padStart(10,'0')+' 00000 n ');
    file+=(i+1)+' 0 obj\n'+object+'\nendobj\n';
  });
  const offset=file.length;
  file+='xref\n0 '+refs.length+'\n'+refs.join('\n')+'\ntrailer\n<< /Size '+refs.length+' /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF\n';
  return Buffer.from(file,'ascii');
}

export function compareRisk(project,first,second){
  const ref=r=>{
    check(safe(r.revision) && r.revision.length<=10 && hash(r.sha256));
    return {revision:r.revision,sha256:r.sha256};
  };
  const before=ref(first.ref),after=ref(second.ref);
  check(safe(project) && project.length<=28 && before.revision!==after.revision && before.sha256!==after.sha256);
  const inspect=rows=>{
    const m=new Map();
    for(const {id,ids,status} of rows){
      check(safe(id) && id.length<=24 && !m.has(id) && Array.isArray(ids) && ids.length===2 &&
        ids.every(guid) && ids[0]!==ids[1] && ['intersection','clear'].includes(status));
      m.set(id,{key:[...ids].sort().join(':'),status});
    }
    return m;
  };
  const a=inspect(first.checks),b=inspect(second.checks);
  check(a.size>0 && a.size===b.size && a.size<=13);
  const pairs=[...a.entries()].map(([id,x])=>{
    const y=b.get(id);
    check(y && x.key===y.key);
    const from=x.status==='intersection',to=y.status==='intersection';
    return {id,before:x.status,after:y.status,change:from?(to?'persistent':'cleared'):(to?'introduced':'clear')};
  });
  const count=name=>pairs.filter(p=>p.change===name).length;
  const persistent=count('persistent'),cleared=count('cleared'),introduced=count('introduced');
  const report={project,before,after,pairs,persistent,cleared,introduced,initial:persistent+cleared,remaining:persistent+introduced};
  const blob=sheet(report);
  return {...report,pdf:blob.toString('base64'),sha256:sha(blob)};
}
