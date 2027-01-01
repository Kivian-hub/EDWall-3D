// One current server-side assignment must cover the entire request.
const keys = ['project','organization','contract','discipline','module','package','revision','status','object_type','object_id'];
const identifier = value => typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value);
const list = values => Array.isArray(values) && values.length > 0 && new Set(values).size === values.length && values.every(identifier);
const scope = value => value && Object.keys(value).length === keys.length && keys.every(k => identifier(value[k]));
export function validGrant(g,actor) {
  return g?.account===actor.id && identifier(g.account) && /^R(0[1-9]|1[0-7])$/.test(g.role) &&
    scope(g.scope) && list(g.actions) && list(g.fields) && Number.isSafeInteger(g.epoch) && g.epoch>0 &&
    g.epoch===actor.epoch && list([g.approved_by,g.applied_by,g.account]) &&
    (g.role!=='R17' || (g.scope.object_type==='service' && g.fields.every(f=>f==='event') &&
      g.actions.every(a=>['diagnose','maintain','restore'].includes(a))));
}
export function permits(actor, current, action, fields) {
  if (!actor || actor.active===false || !scope(current) || !identifier(action) || !list(fields)) return false;
  return actor.grants?.some(g=> validGrant(g,actor) && keys.every(k=>g.scope[k]===current[k]) &&
    g.actions.includes(action) && fields.every(f=>g.fields.includes(f))) === true;
}
