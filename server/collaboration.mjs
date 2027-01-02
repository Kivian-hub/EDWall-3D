// EW-06 training-only collaboration primitives for the local 3D Server.
// Scope: opt-in bearer identities, named login sessions, reader/editor/approver roles with
// project-scoped grants for policy v2, live revoke, and a small persisted proposal workflow.
// This is a training slice, not a production identity provider.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validGrant } from './model-scope.mjs';
import { checkEditPrecondition, editVersion, writeCurrent } from './edit-conflict.mjs';
import { TagSetError } from '../core/catalog/tag-sets.mjs';
import { executeIntent } from './request-intent.mjs';

export const COLLAB_ROLE_POLICY_SCHEMA = 'ew05-3d-role-policy-1';
export const COLLAB_ROLE_POLICY_SCHEMA_V2 = 'ew06-3d-role-policy-2';
export const MODEL_ROLE_POLICY = 'edwall.3d.scope-1';
export const REVIEW_FILES = Object.freeze({
  '/review/three.module.js':'../node_modules/three/build/three.module.js',
  '/review/three.core.js':'../node_modules/three/build/three.core.js',
  '/review/pdf.min.mjs':'../node_modules/pdfjs-dist/build/pdf.min.mjs',
  '/review/pdf.worker.min.mjs':'../node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
  '/review/net-fetch.mjs':'../core/network/net-fetch.mjs',
  '/review/errors.mjs':'../core/network/errors.mjs',
  '/review/policy.mjs':'../core/network/policy.mjs',
  '/review/allowlist.mjs':'../core/network/allowlist.mjs'
});
export const COLLAB_SESSION_COOKIE = 'tectum_actor_session';
export const COLLAB_PROPOSALS_KEY = 'ew05.collab.proposals.v1';
export const COLLAB_ROLES = Object.freeze({ reader: 1, editor: 2, approver: 3 });

const PROJECT_ID = /^[a-z0-9-]{1,40}$/;
function validProjects(projects) {
  return Array.isArray(projects) && projects.length > 0 && new Set(projects).size === projects.length &&
    projects.every(value => typeof value === 'string' && (value === '*' || value === 'primary' || value === '/' || PROJECT_ID.test(value)));
}

/** Validate a parsed role policy (v1 legacy bearer or v2 project-scoped) for backup/restore. */
// The offline directory generates random 192-bit credentials. Older files
// remain readable, without ever treating the stored digest as a credential.
function tokenDigest(token) {
  return createHash('sha256').update(token).digest('hex');
}
function validCredential(actor,schema) {
  if (Object.hasOwn(actor,'tokenSha256')) {
    return schema===MODEL_ROLE_POLICY && !Object.hasOwn(actor,'token') &&
      typeof actor.tokenSha256==='string' && /^[a-f0-9]{64}$/.test(actor.tokenSha256);
  }
  return typeof actor.token==='string' && actor.token.length>0;
}

export function collaborationRolePolicyIssue(policy) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy) ||
      (policy.schema !== COLLAB_ROLE_POLICY_SCHEMA && policy.schema !== COLLAB_ROLE_POLICY_SCHEMA_V2 && policy.schema !== MODEL_ROLE_POLICY)) return 'role-policy-schema';
  if (!Array.isArray(policy.actors)) return 'role-policy-actors';
  const ids = new Set(), tokens = new Set();
  for (const actor of policy.actors) {
    if (!actor || typeof actor !== 'object' || Array.isArray(actor) || typeof actor.id !== 'string' || !actor.id ||
        !validCredential(actor,policy.schema) || !Object.hasOwn(COLLAB_ROLES, actor.role) ||
        (actor.active !== undefined && typeof actor.active !== 'boolean')) return 'role-policy-actor';
    if (policy.schema===MODEL_ROLE_POLICY) {
      const directory=policy.desk?.applied?.directory;
      if (directory || actor.work?.assignment) {
        const source=actor.work?.assignment;
        if (!source || !/^[0-9a-f]{64}$/.test(directory) || directory!==source.directory ||
            source.project!==policy.desk.project || actor.work.role==='R17' ||
            !policy.actors.some(a=>a?.id===policy.desk.applied.reviewer && a.work?.role==='R05'))
          return 'role-policy-scope';
      }
      if (!Array.isArray(actor.grants) || !Number.isSafeInteger(actor.epoch) || actor.epoch<1 ||
          !actor.grants.every(g=>validGrant(g,actor)) || !validProjects(actor.projects) ||
          actor.projects.some(p=>p!=='primary')) return 'role-policy-scope';
    } else if (Object.hasOwn(actor,'grants')) return 'role-policy-scope';
    if (actor.projects !== undefined && !validProjects(actor.projects)) return 'role-policy-actor-projects';
    if (policy.schema === COLLAB_ROLE_POLICY_SCHEMA_V2 && !validProjects(actor.projects)) return 'role-policy-actor-projects';
    const digest=actor.tokenSha256 ?? tokenDigest(actor.token);
    if (ids.has(actor.id) || tokens.has(digest)) return 'role-policy-actor';
    ids.add(actor.id);
    tokens.add(digest);
  }
  return '';
}

function fail(status, code, error) {
  return { allowed: false, status, code, error };
}

function tokenMatches(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || !left) return false;
  const a=Buffer.from(left), b=Buffer.from(right);
  return a.length===b.length && timingSafeEqual(a,b);
}

// A browser shares cookies across ports. Select only this local installation's
// session. The trusted server sets the flag, never a query or a client header.
export function sessionCookieName(request) {
  return request.directoryLogin ? COLLAB_SESSION_COOKIE+'_'+request.socket.localPort : COLLAB_SESSION_COOKIE;
}

export function cookieToken(request) {
  const raw = request.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx >= 0 && part.slice(0, idx).trim() === sessionCookieName(request)) return part.slice(idx + 1).trim();
  }
  return '';
}

function publicActor(actor) {
  const view = { id: actor.id, role: actor.role };
  if (Array.isArray(actor.projects)) view.projects = [...actor.projects];
  return view;
}

// Re-read the directory even after parsing the body. Reuse validation only
// for identical bytes seen by this server, never for a timestamp match.
const directories = new WeakMap();
function loadPolicy(policyFile, sessions) {
  let raw;
  try { raw = readFileSync(policyFile, 'utf8'); }
  catch { return { error: fail(503, 'ROLE_POLICY_UNAVAILABLE', 'Role policy is unavailable.') }; }
  const cached = directories.get(sessions);
  if (cached?.raw === raw) return {policy: cached.policy};
  let policy;
  try { policy = JSON.parse(raw); }
  catch { return { error: fail(503, 'ROLE_POLICY_INVALID', 'Role policy is not valid JSON.') }; }
  if (collaborationRolePolicyIssue(policy)) return { error: fail(503, 'ROLE_POLICY_INVALID', 'Role policy has an unsupported schema.') };
  if (sessions) {
    const pending = [policy];
    while (pending.length) {
      const value = pending.pop();
      Object.freeze(value);
      for (const child of Object.values(value)) if (child && typeof child === 'object') pending.push(child);
    }
    directories.set(sessions, { raw, policy });
  }
  return { policy };
}

/** Return null when no project restriction applies (listing/auth routes); otherwise primary or project id. */
export function collaborationProjectForPathname(pathname) {
  const match = /^\/projects\/([a-z0-9-]{1,40})(?=\/|$)/.exec(pathname);
  if (match) return match[1];
  if (pathname === '/api/projects' || pathname === '/api/auth/login' || pathname === '/api/auth/logout' || pathname === '/api/auth/session') return null;
  return 'primary';
}

export function actorCanAccessProject(actor, projectId) {
  if (!actor || !Array.isArray(actor.projects)) return true; // legacy v1 policy: server-wide
  if (actor.projects.includes('*') || actor.projects.includes(projectId)) return true;
  return projectId === 'primary' && actor.projects.includes('/');
}

export function actorCanCreateProject(actor) {
  return !Array.isArray(actor?.projects) || actor.projects.includes('*');
}

const credentialVersion = actor => createHash('sha256').update(actor.grants ?
  JSON.stringify([actor.tokenSha256 ?? tokenDigest(actor.token),actor.epoch,actor.grants,actor.projects,actor.role,actor.work]):actor.token).digest('hex');

/** Strip a project prefix so separate approver rules also apply inside /projects/<id>. */
export function requiredCollaborationRole(method, pathname) {
  const local = pathname.replace(/^\/projects\/[a-z0-9-]{1,40}(?=\/|$)/, '') || '/';
  if (method === 'DELETE' && local === '/api/projects') return 'approver';
  if (local === '/api/backup.zip') return 'approver';
  if (method === 'GET' || method === 'HEAD') return 'reader';
  if (local === '/api/auth/logout') return 'reader';
  if (/^\/api\/collab\/proposals\/[1-9]\d*\/decision$/.test(local)) return 'approver';
  if (method === 'POST' && /^\/api\/datasets\/[1-9]\d*\/publication$/.test(local)) return 'approver';
  return 'editor';
}

/** Ephemeral named-login sessions. Cookies are HttpOnly; tokens are never put in URLs. */
export function createCollaborationSessionStore({ ttlMs = 8 * 60 * 60 * 1000, maxSessions = 1024 } = {}) {
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1) throw new RangeError("Invalid session limit");
  const entries = new Map();
  const effectiveTtl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 8 * 60 * 60 * 1000;
  function cleanup() {
    const now = Date.now(); let removed = 0;
    for (const [key, row] of entries) if (row.expiresAtMs <= now) { entries.delete(key); removed++; }
    return removed;
  }
  return {
    ttlMs: effectiveTtl,
    issue(actor) {
      cleanup();
      if (entries.size >= maxSessions) entries.delete(entries.keys().next().value);
      const token = randomBytes(32).toString('hex');
      const created = Date.now();
      const row = { sessionId: randomBytes(12).toString('hex'), actorId:actor.id, version:credentialVersion(actor),
        denials:[], createdAt: new Date(created).toISOString(),
        expiresAt: new Date(created + effectiveTtl).toISOString(), expiresAtMs: created + effectiveTtl, lastSeenAt: new Date(created).toISOString() };
      entries.set(token, row);
      return { token, sessionId: row.sessionId, expiresAt: row.expiresAt, createdAt: row.createdAt };
    },
    get(token) {
      const row = entries.get(token);
      if (!row) return null;
      if (row.expiresAtMs <= Date.now()) { entries.delete(token); return null; }
      row.lastSeenAt = new Date().toISOString();
      return { token, sessionId: row.sessionId, actorId: row.actorId, createdAt: row.createdAt, expiresAt: row.expiresAt, lastSeenAt: row.lastSeenAt };
    },
    matches(token, actor) {
      return !!actor && actor.active!==false && entries.get(token)?.version===credentialVersion(actor);
    },
    extendModelSession(token,before,after) {
      const row=entries.get(token);
      if(!row || row.expiresAtMs<=Date.now() || !this.matches(token,before) || row.actorId!==before.id ||
        !before.work || !after.active || !Array.isArray(after.grants) || after.grants.length<=before.grants.length ||
        !after.grants.every(g=>validGrant(g,after) && g.role===after.work?.role) ||
        JSON.stringify({...after,grants:after.grants.slice(0,before.grants.length)})!==JSON.stringify(before))return false;
      row.version=credentialVersion(after);
      return true;
    },
    denied(token, project, action) {
      const row=entries.get(token);
      if (!row) return;
      const id=Array.from({length:3},()=>String(randomInt(1000000)).padStart(6,'0')).join('-');
      const event={id,time:new Date().toISOString(),action};
      row.denials.unshift({...event,project});
      row.denials.length=Math.min(50,row.denials.length);
      return event;
    },
    history(token, actor, project) {
      return (entries.get(token)?.denials || []).filter(r=>(!project || r.project===project) && actorCanAccessProject(actor,r.project))
        .map(({id,time,action})=>({id,time,action}));
    },
    refusal(token,actor,id) {
      const row=entries.get(token);
      if(!row || row.actorId!==actor.id || row.expiresAtMs<=Date.now())return null;
      const event=row.denials.find(r=>r.id===id && actorCanAccessProject(actor,r.project));
      return event ? {...event} : null;
    },
    revoke(token) { return entries.delete(token); },
    size() { cleanup(); return entries.size; }
  };
}

// Both the form and JSON endpoint use the same per-server failure window.
const loginFailures = new WeakMap();
export function loginCollaborationActor({ actorId, credential, policyFile, sessions }) {
  if (!sessions) return fail(503, 'SESSIONS_UNAVAILABLE', 'Session store is unavailable.');
  const now = performance.now();
  const id = tokenDigest(typeof actorId === 'string' ? actorId.trim().toLowerCase() : '');
  const recent = (loginFailures.get(sessions) ?? []).filter(entry => entry.until > now);
  if (recent.length >= 64 || recent.filter(entry => entry.id === id).length >= 8) {
    return fail(429, 'LOGIN_PAUSED', 'Too many attempts. Wait one minute before signing in again.');
  }
  const loaded = loadPolicy(policyFile, sessions);
  if (loaded.error) return loaded.error;
  const actor = loaded.policy.actors.find(row => row.id === actorId);
  if (!actor || typeof credential !== 'string' ||
      !tokenMatches(actor.tokenSha256 ?? tokenDigest(actor.token), tokenDigest(credential))) {
    loginFailures.set(sessions, [...recent, {id, until: now + 60_000}]);
    return fail(401, 'AUTH_INVALID', 'Check your account and access key.');
  }
  if (actor.active === false) return fail(403, 'ACTOR_REVOKED', 'Actor access has been revoked.');
  loginFailures.set(sessions, recent.filter(entry => entry.id !== id));
  const session = sessions.issue(actor);
  return { allowed: true, actor: publicActor(actor), session };
}

/** Fresh policy on every request: sessions and bearer tokens both obey live revoke and project ACL. */
export function authorizeCollaborationRequest({ request, method, pathname, policyFile, sessions }) {
  const loaded = loadPolicy(policyFile, sessions);
  if (loaded.error) return loaded.error;
  const policy = loaded.policy;
  const bearer = /^Bearer\s+([^\s]+)$/i.exec(request.headers.authorization || '');
  const cookie = cookieToken(request);
  let actor = null; let sessionToken = ''; let mode = 'bearer';
  if (bearer) {
    const record = sessions?.get(bearer[1]);
    if (record) {
      actor = policy.actors.find(row => row && row.id === record.actorId);
      if (!sessions.matches(bearer[1], actor)) {
        sessions.revoke(bearer[1]);
        return fail(403,'ACTOR_REVOKED','Sign in again.');
      }
      sessionToken = bearer[1]; mode = 'session';
    }
    if (!actor) actor = policy.actors.find(row => row && tokenMatches(row.token, bearer[1]));
  }
  if (!actor && cookie) {
    const record = sessions?.get(cookie);
    if (record) {
      actor = policy.actors.find(row => row && row.id === record.actorId);
      if (!sessions.matches(cookie, actor)) {
        sessions.revoke(cookie);
        return fail(403,'ACTOR_REVOKED','Sign in again.');
      }
      sessionToken = cookie; mode = 'session';
    }
  }
  if (!actor) {
    if (bearer) return fail(401, 'ACTOR_TOKEN_INVALID', 'Actor token is not recognised.');
    if (cookie) return fail(401, 'SESSION_INVALID', 'Named session is invalid or expired.');
    return fail(401, 'ACTOR_AUTH_REQUIRED', 'Bearer actor token or named session is required.');
  }
  if (typeof actor.id !== 'string' || !actor.id || !(actor.role in COLLAB_ROLES)) return fail(401, 'ACTOR_TOKEN_INVALID', 'Actor token is not recognised.');
  if (actor.active === false) return fail(403, 'ACTOR_REVOKED', 'Actor access has been revoked.');
  const required = requiredCollaborationRole(method, pathname);
  const project = collaborationProjectForPathname(pathname);
  if (project && !actorCanAccessProject(actor, project)) return fail(403, 'PROJECT_FORBIDDEN', 'Actor has no access to project ' + project + '.');
  if (policy.schema===MODEL_ROLE_POLICY) {
    if (!sessionToken) return fail(401,'SESSION_REQUIRED','Use a named login.');
    const read=method==='GET' && (['/','/review.css','/review.js','/api/auth/session'].includes(pathname) ||
      Object.hasOwn(REVIEW_FILES,pathname));
    const write=method==='POST' && ['/api/model-review','/api/auth/logout'].includes(pathname);
    if (!read && !write) return fail(403,'SCOPE_REQUIRED','Use the scoped model review.');
    return {allowed:true,actor:publicActor(actor),scoped:actor,auth:{mode,token:sessionToken},
      reviewProject:policy.desk?.project};
  }
  if (COLLAB_ROLES[actor.role] < COLLAB_ROLES[required]) {
    const denied=fail(403, 'ROLE_FORBIDDEN', 'Your account does not have permission to perform this action.');
    const action=pathname.endsWith('/api/models')?'model':pathname.endsWith('/api/backup.zip')?'backup':
      pathname.endsWith('/api/export/tags.xlsx')?'export':null;
    if (sessionToken && project && action) denied.reference=sessions.denied(sessionToken,project,action);
    return denied;
  }
  return { allowed: true, actor: publicActor(actor), auth: { mode, ...(sessionToken ? { token: sessionToken } : {}) } };
}

export function readCollaborationProposals(catalog) {
  const value = catalog.settings.get(COLLAB_PROPOSALS_KEY, []);
  return Array.isArray(value) ? value : [];
}

function writeCollaborationProposals(catalog, list) {
  catalog.settings.set(COLLAB_PROPOSALS_KEY, list);
}

/** Handles the additive training-only /api/collab/* routes after authentication and body parsing. */
export function handleCollaborationApi(input) {
  const { catalog, request, method, pathname } = input;
  if (method === 'POST' && /^\/api\/collab\/proposals(?:\/[1-9]\d*\/decision)?$/.test(pathname)) {
    return writeCurrent(catalog.db, () => {
      const proposals = readCollaborationProposals(catalog);
      const conflict = checkEditPrecondition({ifMatch:request.headers['if-match'],version:editVersion(proposals)});
      return collaborationAction(input, proposals, conflict);
    });
  }
  return collaborationAction(input);
}

function collaborationAction({ catalog, request, method, pathname, body, actor, jobs }, list, conflict) {
  if (!pathname.startsWith('/api/collab/')) return null;
  if (pathname === '/api/collab/whoami' && method === 'GET') {
    return { status: 200, json: { actor } };
  }
  if (pathname === '/api/collab/proposals' && method === 'GET') {
    const proposals = readCollaborationProposals(catalog);
    return { status: 200, json: { proposals, version: editVersion(proposals) } };
  }
  if (pathname === '/api/collab/proposals' && method === 'POST') {
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const detail = typeof body?.detail === 'string' ? body.detail.trim().slice(0, 2000) : '';
    if (!title || title.length > 200) return { status: 400, json: { code: 'PROPOSAL_TITLE_REQUIRED', error: 'Proposal title must contain 1–200 characters.' } };
    if (!actor?.id) return { status: 401, json: { code: 'ACTOR_AUTH_REQUIRED', error: 'Actor is required.' } };
    const proposal = {
      id: (list.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) || 0) + 1,
      title, detail, createdBy: actor.id, createdAt: new Date().toISOString(),
      status: 'pending', decidedBy: null, decidedAt: null, decisionReason: ''
    };
    const result = executeIntent(catalog.db, request, [title,body.detail ?? ''], () => {
      // A retry of a completed request must still return its original receipt.
      if (conflict) throw new TagSetError(conflict.status, conflict.json.error, conflict.json.code);
      list.push(proposal);
      writeCollaborationProposals(catalog, list);
      return {reference:proposal.id, value:proposal};
    }, id => list.find(item => item.id === id && item.createdBy === actor.id), body.idempotencyKey);
    return { status: result.replay ? 200 : 201, json: result.value };
  }
  const decision = /^\/api\/collab\/proposals\/([1-9]\d*)\/decision$/.exec(pathname);
  if (decision && method === 'POST') {
    if (conflict) return conflict;
    const proposal = list.find(row => Number(row.id) === Number(decision[1]));
    if (!proposal) return { status: 404, json: { code: 'PROPOSAL_NOT_FOUND', error: 'Proposal not found.' } };
    if (proposal.status !== 'pending') return { status: 409, json: { code: 'PROPOSAL_ALREADY_DECIDED', error: 'Proposal has already been decided.' } };
    if (!actor?.id) return { status: 401, json: { code: 'ACTOR_AUTH_REQUIRED', error: 'Actor is required.' } };
    if (proposal.createdBy === actor.id) return { status: 403, json: { code: 'SELF_APPROVAL_FORBIDDEN', error: 'The proposer cannot approve or reject their own proposal.' } };
    const action = body?.decision;
    if (action !== 'approve' && action !== 'reject') return { status: 400, json: { code: 'DECISION_REQUIRED', error: 'decision must be approve or reject.' } };
    proposal.status = action === 'approve' ? 'approved' : 'rejected';
    proposal.decidedBy = actor.id;
    proposal.decidedAt = new Date().toISOString();
    proposal.decisionReason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
    writeCollaborationProposals(catalog, list);
    return { status: 200, json: proposal };
  }
  if (pathname === '/api/collab/jobs') {
    if (!jobs) return { status: 503, json: { code: 'JOBS_UNAVAILABLE', error: 'Durable job runtime is unavailable.' } };
    try {
      if (method === 'GET') {
        const all = jobs.listJobs();
        return { status: 200, json: { jobs: actor.role === 'approver' ? all : all.filter(job => job.requestedBy === actor.id) } };
      }
      if (method === 'POST') {
        const { job, replayed } = jobs.createJob({ kind: body?.kind, payload: body?.payload ?? {}, idempotencyKey: body?.idempotencyKey, maxAttempts: body?.maxAttempts, actor });
        return { status: replayed ? 200 : 201, json: job };
      }
    } catch (error) {
      if (error?.status && error?.code) return { status: error.status, json: { code: error.code, error: error.message } };
      throw error;
    }
  }
  const jobMatch = /^\/api\/collab\/jobs\/([1-9]\d*)(?:\/(cancel|retry))?$/.exec(pathname);
  if (jobMatch) {
    if (!jobs) return { status: 503, json: { code: 'JOBS_UNAVAILABLE', error: 'Durable job runtime is unavailable.' } };
    const job = jobs.getJob(Number(jobMatch[1]));
    if (!job || (actor.role !== 'approver' && job.requestedBy !== actor.id)) return { status: 404, json: { code: 'JOB_NOT_FOUND', error: 'Job not found.' } };
    const action = jobMatch[2];
    if (!action && method === 'GET') return { status: 200, json: job };
    if (action && method === 'POST') {
      if (actor.role !== 'approver' && job.requestedBy !== actor.id) return { status: 403, json: { code: 'JOB_FORBIDDEN', error: 'Only the requester or an approver can change this job.' } };
      try { return { status: 200, json: action === 'cancel' ? jobs.cancelJob(job.id) : jobs.retryJob(job.id) }; }
      catch (error) { if (error?.status && error?.code) return { status: error.status, json: { code: error.code, error: error.message } }; throw error; }
    }
    return { status: 405, json: { code: 'COLLAB_METHOD_NOT_ALLOWED', error: 'Method not allowed.' } };
  }
  return { status: 405, json: { code: 'COLLAB_METHOD_NOT_ALLOWED', error: 'Method not allowed.' } };
}
