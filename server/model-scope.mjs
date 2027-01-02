export const directoryActions = {
  R01:['issue_inbox','receive_issues','reply_issues','comment_issues'],
  R04:['scan_model','assign_issues','verify_issues','issue_report','model_scene','model_panel','save_panel','open_panel','review_progress','review_book',
    'notice_list','issue_notice','export_notice','export_panel','export_risk'],
  R12:['notice_list','acknowledge_notice','export_notice'],
  R06:['decision_inbox','record_decision']
};

// One current server-side assignment must cover the entire request.
const keys = ['project','organization','contract','discipline','module','package','revision','status','object_type','object_id'];
const identifier = value => typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value);
const list = values => Array.isArray(values) && values.length > 0 && new Set(values).size === values.length && values.every(identifier);
const scope = value => value && Object.keys(value).length === keys.length && keys.every(k => identifier(value[k]));
// Fixed scopes are issued only by the installed directory, never by a user
// request. An assignment cannot be used as an individual approval.
function assigned(g,actor){
  const work=actor.work,a=work?.assignment,s=g.scope;
  if(!a)return !Object.hasOwn(g,'directory') && list([g.approved_by,g.applied_by,g.account]);
  if(!/^[0-9a-f]{64}$/.test(a.directory) || g.directory!==a.directory ||
      Object.hasOwn(g,'approved_by') || Object.hasOwn(g,'applied_by') || g.role!==work.role ||
      a.project!==s.project || a.organization!==s.organization || a.contract!==s.contract)return false;
  if(g.role==='R11')return s.object_type==='analytics' && s.status==='issued' && work.view?.contractor==='A' &&
    s.module===work.view.module && s.object_id==='R11-'+work.view.record &&
    g.actions.length===1 && g.actions[0]==='use_camera' && g.fields.every(f=>['id','tag','source','evidence'].includes(f));
  if(s.status!=='review' || !Array.isArray(work.zones) ||
      !work.zones.some(z=>z.module===s.module && z.discipline===s.discipline))return false;
  if(s.object_type==='coordination')return ['R01','R04','R06'].includes(g.role) &&
    g.actions.every(action=>directoryActions[g.role].includes(action)) &&
    g.fields.every(field=>['id','guid','properties','geometry','history'].includes(field));
  if(g.role!=='R04' || g.actions.length!==1)return false;
  if(s.object_type==='audit')return g.actions[0]==='export_audit' && g.fields.every(f=>['guid','tag','properties'].includes(f));
  return s.object_type==='reference' && g.actions[0]==='audit_links' && g.fields.every(f=>['guid','tag','links'].includes(f));
}
export function validGrant(g,actor) {
  return g?.account===actor.id && identifier(g.account) && /^R(0[1-9]|1[0-7])$/.test(g.role) &&
    scope(g.scope) && list(g.actions) && list(g.fields) && Number.isSafeInteger(g.epoch) && g.epoch>0 &&
    g.epoch===actor.epoch && assigned(g,actor) &&
    (g.role!=='R17' || (g.scope.object_type==='service' && g.fields.every(f=>f==='event') &&
      g.actions.every(a=>['diagnose','maintain','restore'].includes(a))));
}
export function permits(actor, current, action, fields) {
  if (!actor || actor.active===false || !scope(current) || !identifier(action) || !list(fields)) return false;
  return actor.grants?.some(g=> validGrant(g,actor) && keys.every(k=>g.scope[k]===current[k]) &&
    g.actions.includes(action) && fields.every(f=>g.fields.includes(f))) === true;
}
