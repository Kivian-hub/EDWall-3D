import { check,digest,safe,guid } from './coordination-ifc.mjs';
import { validGrant } from './model-scope.mjs';

export function manages(desk,plan,person,role,request){
  if(!desk?.applied || !person?.active || desk.project!==plan?.project || !person.projects?.includes('primary') ||
    person.work?.role!==role || !['R05','R17'].includes(role))return false;
  const {directory,reviewer,approved,actor}=desk.applied;
  if(directory && (role!=='R05' || request.directory!==directory || person.work.assignment?.directory!==directory))return false;
  if((directory?reviewer:approved)!==request.approver || actor!==request.operator ||
    person.id!==(role==='R05'?request.approver:request.operator))return false;
  return desk.views?.includes(digest([request,plan.project,plan.models[0]]))===true;
}
export function registerCameras(policy,source,model){
  const plan=source.coordination,ref=model.ref,{desk}=policy;
  if(plan.models.length!==1)return;
  check(ref.sha256===plan.models[0].sha256 && desk.applied && desk.project===plan.project);
  const {approved,actor:operator,directory,reviewer}=desk.applied;
  const approver=directory?reviewer:approved;
  const views=[],cameras=[];
  for(const person of policy.actors){
    const {view,role}=person.work||{};
    if(!view || !person.active)continue;
    check(['R11','R12'].includes(role) && guid(view.guid) && view.module==='M01' && safe(view.record));
    const row=model.records.get(view.guid),attrs=row?.attributes;
    check(row?.tag && attrs?.Module===view.module && attrs.RecordId===view.record && safe(attrs.Discipline));
    const id=role+'-'+view.record,account=person.id;
    const evidence={record:view.record,guid:view.guid,module:attrs.Module,tag:row.tag,eq:attrs.Equipment,position:row.placement};
    if(role==='R11'){
      check(view.contractor==='A' && safe(view.package));
      Object.assign(evidence,{contractor:view.contractor,package:view.package});
    }
    const scope={project:plan.project,organization:plan.organization,contract:plan.contract,discipline:attrs.Discipline,
      module:view.module,package:ref.sha256,revision:ref.revision,status:'issued',object_type:'analytics',object_id:id};
    check(!source.records.some(r=>r.scope.object_id===id));
    const data={id,tag:row.tag,source:ref.sha256,evidence};
    const request={role,id,account,approver,...(directory?{directory}:{operator}),key:'view-'+id};
    const basis=directory?{directory}:{approved_by:approver,applied_by:operator};
    const grant={account,role,epoch:person.epoch,...basis,scope,
      fields:['id','tag','source','evidence'],actions:['use_camera']};
    check(validGrant(grant,person));
    source.records.push({scope,data});person.grants.push(grant);
    cameras.push(request);views.push(digest([request,plan.project,ref]));
  }
  desk.views=views;plan.cameras=cameras;
}
