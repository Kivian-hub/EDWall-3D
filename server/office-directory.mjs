import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { check, safe, sha, hash, digest } from './coordination-ifc.mjs';
import { collaborationRolePolicyIssue, MODEL_ROLE_POLICY } from './collaboration.mjs';

// Provision one empty, offline review project from a trusted local staff directory.
// Optional fixed assignments come from installation. Project content requires named sessions.
export function provisionDirectory(file,options){
  const {project,organization,contract,staff,originals,books,audit=[],references=[]}=options;
  check([project,organization,contract].every(safe) && Array.isArray(staff) && staff.length);
  check(originals?.length && originals.every(r=>safe(r.revision)&&safe(r.phase)&&hash(r.sha256)) &&
    [books?.first,books?.recheck,books?.replies].every(hash));
  const credentials=[];
  const actors=staff.map(({id,role,zones=[],coordinator=false,view})=>{
    check(safe(id) && /^R(0[1-9]|1[0-7])$/.test(role) && zones.every(z=>safe(z.module)&&safe(z.discipline)));
    const token=randomBytes(24).toString('base64url');
    credentials.push({id,token});
    return {id,role:'reader',work:{role,zones,coordinator,view},epoch:1,projects:['primary'],active:true,
      tokenSha256:sha(token),grants:[]};
  });
  const fixed=options.assignments==='directory';
  check(fixed || options.assignments===undefined);
  for(const key of fixed?['R05']:['R05','R17'])check(actors.filter(a=>a.work.role===key).length===1);
  const policy={schema:MODEL_ROLE_POLICY,actors,desk:{project,originals,books,version:0,log:[]}};
  // Only a trusted initial deployment can select fixed directory assignments.
  // There is no request endpoint for this mode and no synthetic approval event.
  if(fixed){
    check(actors.every(a=>['R01','R04','R05','R06','R08','R11'].includes(a.work.role)));
    const reviewer=actors.find(a=>a.work.role==='R05').id;
    const directory=digest([project,organization,contract,staff,originals,books,audit,references]);
    for(const actor of actors)actor.work.assignment={directory,project,organization,contract};
    policy.desk.applied={directory,reviewer};
  }
  check(!collaborationRolePolicyIssue(policy));
  const input=file+'.inputs';
  mkdirSync(input,{mode:0o700});
  const store=name=>{
    const data=readFileSync(name),pin=sha(data);
    writeFileSync(input+'/'+pin+'.json',data,{mode:0o600,flag:'wx'});
    return pin;
  };
  // Only bind the digests and recipient scope here. The named expert supplies the index in the UI.
  check(Array.isArray(references) && new Set(references.map(v=>v.id)).size===references.length);
  for(const r of references){
    check(r.upload===true && [r.id,r.module,r.discipline,r.revision,r.release].every(safe) &&
      [r.index,r.manifestSha256,r.sourceSha256].every(hash) && /^[0-3][A-Za-z0-9_$]{21}$/.test(r.guid) &&
      audit.some(a=>a.guid===r.guid && a.revision===r.revision && a.discipline===r.discipline && a.module===r.module));
  }
  const coordination={project,organization,contract,design:store(options.design),map:store(options.map),audit,references,pairs:[],models:[]};
  const write=(name,data)=>writeFileSync(name,JSON.stringify(data),{mode:0o600,flag:'wx'});
  write(file+'.models.json',{schema:'edwall.3d.review/1',records:[],coordination});
  write(file,policy);
  return credentials;
}
