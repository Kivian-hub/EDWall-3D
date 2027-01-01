import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPortal } from '../server/server.mjs';

const TOKENS = { reader1: 'ew06-s-reader', editor1: 'ew06-s-editor', approver1: 'ew06-s-approver', admin1: 'ew06-s-admin' };
const V2 = 'ew06-3d-role-policy-2';
async function postJson(url, token, body, method = 'POST') {
  const response = await fetch(url, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let json = null; try { json = await response.json(); } catch {}
  return { response, json, status: response.status };
}
async function login(portal, actorId, token = TOKENS[actorId]) {
  const response = await fetch(portal.url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actorId, token }) });
  let json = null; try { json = await response.json(); } catch {}
  const setCookie = response.headers.get('set-cookie') || '';
  return { response, status: response.status, json, setCookie, cookie: setCookie.split(';')[0] };
}
async function cookieGet(portal, cookie, path) { const r = await fetch(portal.url + path, { headers: { Cookie: cookie } }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, json: j }; }

test('A user can keep one refusal for lookup by an authorised project approver after restart', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'access-record-'));
  const rolePolicyFile=join(dir,'policy.json'),dbPath=join(dir,'tags.sqlite');
  const journal=dbPath+'.refusals.sqlite';
  const reader={id:'reader1',role:'reader',token:TOKENS.reader1,projects:['primary']};
  const approver={id:'approver1',role:'approver',token:TOKENS.approver1,projects:['primary']};
  const policy=()=>writeFile(rolePolicyFile,JSON.stringify({schema:V2,trainingOnly:true,actors:[reader,approver]}));
  await policy();
  const start=()=>startPortal({port:0,dbPath,rolePolicyFile});
  let portal=await start();
  t.after(async()=>{await portal.close(); await rm(dir,{recursive:true,force:true});});
  const session=(await login(portal,reader.id)).cookie;
  const deny=async()=>{
    const r=await fetch(portal.url+'/api/export/tags.xlsx',{method:'POST',headers:{Origin: portal.url, Cookie:session},
      body:JSON.stringify({codes:['PRIVATE-700']})});
    assert.equal(r.status,403);return (await r.json()).reference.id;
  };
  const form=async(Cookie,action,reference)=>{
    const r=await fetch(portal.url+'/access?lang=en',{method:'POST',headers:{Cookie,Origin:portal.url},
      body:new URLSearchParams({action,reference})});
    assert.equal(r.headers.get('cache-control'),'no-store');
    return r.text();
  };
  const id=await deny(),other=await deny();
  const stranger=(await login(portal,reader.id)).cookie;
  assert.doesNotMatch(await form(stranger,'keep',id),new RegExp(id));
  reader.projects=['other'];await policy();
  assert.doesNotMatch(await form(session,'keep',id),new RegExp(id));
  await assert.rejects(readFile(journal),{code:'ENOENT'});
  reader.projects=['primary'];await policy();
  for(let i=0;i<2;i++)assert.match(await form(session,'keep',id),/Saved for the project approver/);
  const db=new DatabaseSync(journal,{readOnly:true});
  try{assert.equal(db.prepare('SELECT count(*) AS n FROM refusals').get().n,1);}
  finally{db.close();}
  const bytes=await readFile(journal);
  for(const value of [other,reader.id,reader.token,session.split('=')[1],'PRIVATE-700','primary',dir]){
    assert.ok(!bytes.includes(value));
  }
  await portal.close();portal=await start();
  assert.doesNotMatch(await form(session,'find',id),new RegExp(id));
  assert.doesNotMatch(await form((await login(portal,reader.id)).cookie,'find',id),new RegExp(id));
  const reviewer=(await login(portal,approver.id)).cookie;
  assert.match(await form(reviewer,'find',id),new RegExp('Export to Excel · '+id));
  assert.doesNotMatch(await form(reviewer,'find',other),new RegExp(other));
  approver.projects=['other'];await policy();
  assert.doesNotMatch(await form(reviewer,'find',id),new RegExp(id));
  approver.active=false;await policy();
  assert.doesNotMatch(await form(reviewer,'find',id),new RegExp(id));
});

test('EW-06 D3-1 named login sessions and per-project ACL', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew06-d31-session-'));
  const rolePolicyFile = join(dir, 'role-policy.json'); const dbPath = join(dir, 'tags.sqlite');
  const legacy = { schema: 'ew05-3d-role-policy-1', trainingOnly: true, actors: [{ id: 'editor1', role: 'editor', token: TOKENS.editor1, active: true }] };
  await writeFile(rolePolicyFile, JSON.stringify(legacy));
  let portal = await startPortal({ port: 0, dbPath, rolePolicyFile });
  t.after(async () => { try { await portal.close(); } catch {} await rm(dir, { recursive: true, force: true }); });
  const created = await postJson(portal.url + '/api/projects', TOKENS.editor1, { name: 'EW06 scoped project B' });
  assert.equal(created.status, 201); const pathB = created.json.path; const idB = pathB.split('/').pop();
  const actors = [
    { id: 'reader1', role: 'reader', token: TOKENS.reader1, active: true, projects: ['primary'] },
    { id: 'editor1', role: 'editor', token: TOKENS.editor1, active: true, projects: ['primary', idB] },
    { id: 'approver1', role: 'approver', token: TOKENS.approver1, active: true, projects: ['primary', idB] },
    { id: 'admin1', role: 'editor', token: TOKENS.admin1, active: true, projects: ['*'] },
  ];
  const writePolicy = async next => writeFile(rolePolicyFile, JSON.stringify({ schema: V2, trainingOnly: true, actors: next }));
  await writePolicy(actors);
  assert.equal((await fetch(portal.url + '/api/health')).status, 200, 'health remains public for container healthcheck');
  assert.equal((await fetch(portal.url + '/api/tags')).status, 401);
  assert.equal((await fetch(portal.url + '/api/tags', { headers: { Authorization: 'Bearer ' + TOKENS.reader1 } })).status, 200, 'v1 bearer remains supported in v2 policy');
  const invalid = await login(portal, 'reader1', 'wrong'); assert.equal(invalid.status, 401); assert.equal(invalid.json.code, 'AUTH_INVALID'); assert.equal(invalid.setCookie, '');
  const rl = await login(portal, 'reader1'); assert.equal(rl.status, 200); assert.equal(rl.json.actor.id, 'reader1'); assert.deepEqual(rl.json.actor.projects, ['primary']);
  assert.match(rl.setCookie, /^tectum_actor_session=[0-9a-f]{64};/); assert.match(rl.setCookie, /HttpOnly/); assert.match(rl.setCookie, /SameSite=Strict/); assert.match(rl.setCookie, /Path=\//);
  assert.equal(JSON.stringify(rl.json).includes(TOKENS.reader1), false, 'credential is never returned');
  const sess = await cookieGet(portal, rl.cookie, '/api/auth/session'); assert.equal(sess.status, 200); assert.equal(sess.json.mode, 'session'); assert.equal(sess.json.actor.id, 'reader1'); assert.match(sess.json.session.id, /^[0-9a-f]{24}$/); assert.ok(Date.parse(sess.json.session.expiresAt) > Date.now());
  assert.equal((await cookieGet(portal, rl.cookie, '/api/tags')).status, 200);
  assert.equal((await cookieGet(portal, rl.cookie, pathB + '/api/tags')).status, 403); assert.equal((await cookieGet(portal, rl.cookie, pathB + '/api/tags')).json.code, 'PROJECT_FORBIDDEN');
  const readerList = await cookieGet(portal, rl.cookie, '/api/projects'); assert.deepEqual(readerList.json.projects.map(p => p.path), ['/']);
  assert.equal((await fetch(portal.url + '/api/tags', { headers: { Cookie: rl.cookie, Authorization: 'Bearer ' + TOKENS.reader1 } })).status, 200);
  const el = await login(portal, 'editor1'); assert.equal(el.status, 200); assert.deepEqual(el.json.actor.projects.sort(), ['primary', idB].sort());
  const editorList = await cookieGet(portal, el.cookie, '/api/projects'); assert.deepEqual(editorList.json.projects.map(p => p.path).sort(), ['/', pathB].sort());
  const deniedCreate = await postJson(portal.url + '/api/projects', null, { name: 'must be denied' }, 'POST');
  const createWithCookie = await fetch(portal.url + '/api/projects', { method: 'POST', headers: { Origin: portal.url, Cookie: el.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'must be denied' }) }); assert.equal(createWithCookie.status, 403); assert.equal((await createWithCookie.json()).code, 'PROJECT_FORBIDDEN');
  const imported = await fetch(portal.url + pathB + '/api/excel-import', { method: 'POST', headers: { Origin: portal.url, Cookie: el.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'EW06 B only source', source: 'ew06-b.xlsx', sheet: 'Tags', tagColumn: 0, headerRow: 1, headers: ['Tag', 'Zone'], rows: [['EW06-B01', 'North']] }) }); assert.equal(imported.status, 201);
  assert.equal((await cookieGet(portal, el.cookie, pathB + '/api/tags')).json.tags[0].code, 'EW06-B01'); assert.equal((await cookieGet(portal, el.cookie, '/api/tags/EW06-B01')).status, 404);
  const prop = await postJson(portal.url + pathB + '/api/collab/proposals', null, { title: 'EW06 project B approval' });
  const propCookie = await fetch(portal.url + pathB + '/api/collab/proposals', { method: 'POST', headers: { Origin: portal.url, Cookie: el.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'EW06 project B approval' }) }); assert.equal(propCookie.status, 201); const proposal = await propCookie.json();
  const ownDecision = await fetch(portal.url + pathB + '/api/collab/proposals/' + proposal.id + '/decision', { method: 'POST', headers: { Origin: portal.url, Cookie: el.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'approve' }) }); assert.equal(ownDecision.status, 403); assert.equal((await ownDecision.json()).code, 'ROLE_FORBIDDEN');
  const al = await login(portal, 'approver1'); assert.equal(al.status, 200);
  const approved = await fetch(portal.url + pathB + '/api/collab/proposals/' + proposal.id + '/decision', { method: 'POST', headers: { Origin: portal.url, Cookie: al.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'approve', reason: 'project ACL + prefix-aware approver' }) }); assert.equal(approved.status, 200); assert.equal((await approved.json()).decidedBy, 'approver1');
  const admin = await login(portal, 'admin1'); assert.equal(admin.status, 200); const wildcardCreate = await fetch(portal.url + '/api/projects', { method: 'POST', headers: { Origin: portal.url, Cookie: admin.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'EW06 wildcard-created project' }) }); assert.equal(wildcardCreate.status, 201);
  const next = actors.map(a => a.id === 'reader1' ? { ...a, active: false } : a); await writePolicy(next);
  const revoked = await cookieGet(portal, rl.cookie, '/api/tags'); assert.equal(revoked.status, 403); assert.equal(revoked.json.code, 'ACTOR_REVOKED');
  await writePolicy(actors);
  const withoutOrigin = await fetch(portal.url + '/api/auth/logout', { method: 'POST', headers: { Cookie: el.cookie } });
  assert.equal(withoutOrigin.status, 403);
  const logout = await fetch(portal.url + '/api/auth/logout', { method: 'POST', headers: { Origin: portal.url, Cookie: el.cookie } }); assert.equal(logout.status, 200); assert.match(logout.headers.get('set-cookie') || '', /Max-Age=0/);
  const afterLogout = await cookieGet(portal, el.cookie, '/api/tags'); assert.equal(afterLogout.status, 401); assert.equal(afterLogout.json.code, 'SESSION_INVALID');
  assert.equal((await fetch(portal.url + '/api/tags', { headers: { Authorization: 'Bearer ' + TOKENS.editor1 } })).status, 200, 'logout only revokes the named session, not the static bearer');
  assert.equal((await cookieGet(portal, al.cookie, '/api/tags')).status, 200, 'another named session is unaffected');
  await portal.close();
  portal = await startPortal({ port: 0, dbPath, rolePolicyFile }); try { assert.equal((await cookieGet(portal, al.cookie, '/api/tags')).status, 401, 'restart invalidates ephemeral sessions'); assert.equal((await login(portal, 'reader1')).status, 200, 'login works again after restart'); } finally { await portal.close(); }
});

test('EW-06 D3-1 named sessions expire and logout is cookie-only', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ew06-d31-expire-')); const rolePolicyFile = join(dir, 'role-policy.json');
  await writeFile(rolePolicyFile, JSON.stringify({ schema: V2, trainingOnly: true, actors: [{ id: 'reader1', role: 'reader', token: TOKENS.reader1, projects: ['primary'] }] }));
  const portal = await startPortal({ port: 0, dbPath: join(dir, 'tags.sqlite'), rolePolicyFile, collaborationSessionTtlMs: 40 });
  t.after(async () => { await portal.close(); await rm(dir, { recursive: true, force: true }); });
  const session = await login(portal, 'reader1'); assert.equal(session.status, 200); assert.equal((await cookieGet(portal, session.cookie, '/api/tags')).status, 200);
  await new Promise(r => setTimeout(r, 80)); const expired = await cookieGet(portal, session.cookie, '/api/tags'); assert.equal(expired.status, 401); assert.equal(expired.json.code, 'SESSION_INVALID');
  const staticLogout = await fetch(portal.url + '/api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + TOKENS.reader1 } }); assert.equal(staticLogout.status, 400); assert.equal((await staticLogout.json()).code, 'SESSION_REQUIRED');
});

test('Project access carries only display choices through sign-in without scripts', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'access-display-'));
  const rolePolicyFile=join(dir,'policy.json'),dbPath=join(dir,'tags.sqlite');
  const reader={id:'reader1',role:'reader',token:TOKENS.reader1,projects:['primary']};
  await writeFile(rolePolicyFile,JSON.stringify({schema:V2,trainingOnly:true,actors:[reader]}));
  const portal=await startPortal({port:0,dbPath,rolePolicyFile});
  t.after(async()=>{await portal.close();await rm(dir,{recursive:true,force:true});});
  const path='/access?lang=ru&family=studio&density=compact&theme=dark';
  const page=await fetch(portal.url+path+'&comment=private');
  assert.match(page.headers.get('content-security-policy'),/default-src 'none'/);
  const html=await page.text();
  assert.doesNotMatch(html,/<script|private/);
  assert.match(html,/lang="ru" data-family="studio" data-theme="dark" data-density="compact"/);
  assert.match(html,/Оформление/);
  const result=await fetch(portal.url+path+'&comment=private',{method:'POST',redirect:'manual',
    headers:{Origin:portal.url},body:new URLSearchParams({account:reader.id,credential:reader.token})});
  assert.equal(result.status,303);
  assert.equal(result.headers.get('location'),path);
  const Cookie=result.headers.get('set-cookie').split(';')[0];
  const projects=await fetch(portal.url+path,{headers:{Cookie}});
  assert.match(await projects.text(),/href="\/\?lang=ru&amp;family=studio&amp;density=compact&amp;theme=dark"/);
  const fallback=await fetch(portal.url+'/access?theme=private&density=private&family=private');
  assert.doesNotMatch(await fallback.text(),/private/);
});
