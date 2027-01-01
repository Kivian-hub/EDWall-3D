// EPC exchange is mediated by the two named, scoped staff members. The
// receiving parties do not get accounts, the IFC file or local attachments.
// Proof is built from host-verified page observations, in integer millimetres.
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const digest=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const key=s=>typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(s);
function requireSite(test){if(!test)throw Object.assign(Error('SITE_CHECK_REFUSED'),{reviewStatus:403})}

export function siteSummary(proof,scope){
  requireSite(proof && scope && ['model','decision','issue','contractor','witness','asBuilt','pages']
    .every(k=>proof[k] && typeof proof[k]==='object'));
  const {project,module,discipline,revision,object_id,object_type,status}=scope;
  const {line,original,observed,decision,issue,contractor,witness,asBuilt,model,pages}=proof;
  requireSite(object_type==='site' && status==='issued' && key(project) && key(object_id) &&
    project===proof.project && key(line) && module===model.module && discipline===model.discipline &&
    scope.package===hash(proof) && model.line===line && /^[0-3][0-9a-zA-Z_$]{21}$/.test(model.guid) &&
    model.candidate==='V2' && model.control==='V1' && model.controlHash!==model.candidateHash &&
    [model.controlHash,model.candidateHash].every(digest));
  const approved=decision.outcome==='approved';
  const x=approved?observed:original;
  requireSite([original,observed].every(Number.isSafeInteger) && observed!==original &&
    ['approved','rejected'].includes(decision.outcome) && key(decision.change) && key(decision.request) &&
    decision.request===issue.request && decision.change===issue.change && decision.x===x &&
    revision===(approved?issue.newRevision:issue.originalRevision) &&
    issue.newRevision!==issue.originalRevision && issue.revision===revision && issue.x===x &&
    issue.recipient===project+'-R19' && issue.sender===project+'-R23' &&
    contractor.actor===issue.recipient && contractor.revision===revision && contractor.x===x &&
    witness.actor===project+'-R21' && witness.revision===revision && witness.x===x &&
    witness.checked===true && contractor.inspection===witness.inspection &&
    (key(witness.inspection) || (typeof witness.inspection==='string' && /^АН-[0-9]{1,12}$/.test(witness.inspection))) &&
    asBuilt.line===line && asBuilt.x===x && asBuilt.change===decision.change && asBuilt.original===original);
  const required=['08.10','09.02','09.03','09.04','09.05','09.06','09.07','09.08','09.09','09.10','09.11','09.12'];
  requireSite(required.every(id=>digest(pages[id])) && new Set(required.map(id=>pages[id])).size===required.length);
  return {line,guid:model.guid,request:decision.request,change:decision.change,inspection:witness.inspection,approved,
    revision,original,observed,x,contractor:contractor.actor,witness:witness.actor,
    reference:model.control,candidate:model.candidate,releaseAllowed:false};
}
