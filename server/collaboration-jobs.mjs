import { randomUUID } from 'node:crypto';

export const COLLAB_JOBS_KEY = 'ew05.collab.jobs.v1';
export const COLLAB_JOB_STATES = Object.freeze(['queued', 'running', 'succeeded', 'failed', 'cancelled']);

function jobError(status, code, error) { const e = new Error(error); e.status = status; e.code = code; return e; }
function abortError() { const e = new Error('Job cancelled.'); e.name = 'AbortError'; return e; }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function iso(now = Date.now()) { return new Date(now).toISOString(); }
function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(timer); reject(abortError()); }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** One production-maintenance job kind. delayMs is a bounded test-friendly throttle. */
export function projectIntegrityJob(catalog) {
  return async (payload = {}, { signal } = {}) => {
    const delayMs = Number(payload?.delayMs ?? 0);
    if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 60000) throw new Error('delayMs must be between 0 and 60000.');
    if (delayMs > 0) await abortableDelay(delayMs, signal);
    if (signal?.aborted) throw abortError();
    const row = catalog.db.prepare('PRAGMA integrity_check').get();
    const integrity = row && Object.values(row)[0];
    if (integrity !== 'ok') throw new Error('Database integrity check failed: ' + JSON.stringify(integrity));
    return { integrity, tags: catalog.tags().length };
  };
}

/** Create a durable, lease-based single-worker job runtime over the catalog's SQLite settings. */
export function createDurableJobRuntime({ catalog, workerId = 'worker-' + randomUUID(), leaseMs = 30000, pollMs = 100, defaultMaxAttempts = 3, handlers = {}, autoStart = true } = {}) {
  if (!catalog?.settings?.get || !catalog?.settings?.set) throw new Error('Durable jobs require catalog settings.');
  const allHandlers = { 'project.integrity': projectIntegrityJob(catalog), ...handlers };
  const lease = Math.max(25, Math.trunc(Number(leaseMs) || 30000));
  const poll = Math.max(10, Math.trunc(Number(pollMs) || 100));
  const maxDefault = Math.min(20, Math.max(1, Math.trunc(Number(defaultMaxAttempts) || 3)));
  let timer = null;
  let stopped = false;
  let active = null;

  function load() { const list = catalog.settings.get(COLLAB_JOBS_KEY, []); return Array.isArray(list) ? list : []; }
  function persist(list) { catalog.settings.set(COLLAB_JOBS_KEY, list); }
  function nowIso(now = Date.now()) { return iso(now); }

  function createJob({ kind, payload = {}, idempotencyKey, actor, maxAttempts } = {}) {
    if (!actor?.id) throw jobError(401, 'ACTOR_AUTH_REQUIRED', 'Actor is required.');
    if (typeof kind !== 'string' || !kind || !Object.hasOwn(allHandlers, kind)) throw jobError(400, 'UNKNOWN_JOB_KIND', 'Unknown job kind: ' + String(kind).slice(0, 80));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw jobError(400, 'JOB_PAYLOAD_INVALID', 'Job payload must be a JSON object.');
    const payloadText = JSON.stringify(payload);
    if (Buffer.byteLength(payloadText) > 65536) throw jobError(413, 'JOB_PAYLOAD_TOO_LARGE', 'Job payload exceeds 64 KiB.');
    const key = typeof idempotencyKey === 'string' && idempotencyKey.trim() ? idempotencyKey.trim().slice(0, 200) : null;
    const list = load();
    if (key) {
      const existing = list.find(j => j.requestedBy === actor.id && j.idempotencyKey === key);
      if (existing) {
        if (existing.kind !== kind || JSON.stringify(existing.payload) !== payloadText) throw jobError(409, 'IDEMPOTENCY_CONFLICT', 'The idempotencyKey was already used for another request.');
        return { job: clone(existing), replayed: true };
      }
    }
    const attemptsMax = maxAttempts === undefined ? maxDefault : Number(maxAttempts);
    if (!Number.isInteger(attemptsMax) || attemptsMax < 1 || attemptsMax > 20) throw jobError(400, 'JOB_MAX_ATTEMPTS_INVALID', 'maxAttempts must be an integer from 1 to 20.');
    const job = {
      id: list.reduce((max, j) => Math.max(max, Number(j.id) || 0), 0) + 1,
      kind, payload: clone(payload), requestedBy: actor.id, requestedByRole: actor.role || null,
      state: 'queued', createdAt: nowIso(), startedAt: null, finishedAt: null,
      attempts: 0, maxAttempts: attemptsMax, leaseOwner: null, leaseUntil: null,
      result: null, error: null, cancelRequestedAt: null, idempotencyKey: key, availableAt: Date.now()
    };
    list.push(job); persist(list); kick();
    return { job: clone(job), replayed: false };
  }

  function listJobs() { return clone(load()); }
  function getJob(id) { return clone(load().find(j => Number(j.id) === Number(id)) || null); }

  function claimNext({ workerId: claimOwner = workerId, now = Date.now() } = {}) {
    const list = load(); let changed = false;
    for (const job of list) {
      if (job.state === 'running' && job.leaseUntil != null && job.leaseUntil <= now) {
        changed = true;
        job.leaseOwner = null; job.leaseUntil = null;
        if (job.cancelRequestedAt) { job.state = 'cancelled'; job.finishedAt = iso(now); }
        else if (job.attempts >= job.maxAttempts) { job.state = 'failed'; job.finishedAt = iso(now); job.error = job.error || 'LEASE_EXPIRED'; }
        else { job.state = 'queued'; job.availableAt = now; }
      }
      if (job.state === 'queued' && job.cancelRequestedAt) { job.state = 'cancelled'; job.finishedAt = iso(now); changed = true; }
    }
    const next = list.slice().sort((a, b) => a.id - b.id).find(j => j.state === 'queued' && (j.availableAt ?? 0) <= now && j.attempts < j.maxAttempts);
    if (!next) { if (changed) persist(list); return null; }
    next.state = 'running'; next.attempts += 1; next.leaseOwner = claimOwner; next.leaseUntil = now + lease;
    next.startedAt ||= iso(now); next.finishedAt = null; next.error = null; changed = true;
    persist(list); return clone(next);
  }

  function heartbeat(id, owner = workerId) {
    const list = load(); const job = list.find(j => Number(j.id) === Number(id));
    if (!job || job.state !== 'running' || job.leaseOwner !== owner) return false;
    job.leaseUntil = Date.now() + lease; persist(list); return true;
  }

  function cancelJob(id) {
    const list = load(); const job = list.find(j => Number(j.id) === Number(id));
    if (!job) throw jobError(404, 'JOB_NOT_FOUND', 'Job not found.');
    if (['succeeded', 'failed', 'cancelled'].includes(job.state)) throw jobError(409, 'JOB_ALREADY_FINISHED', 'The job is already finished.');
    if (job.cancelRequestedAt) return clone(job);
    job.cancelRequestedAt = nowIso();
    if (job.state === 'queued') { job.state = 'cancelled'; job.finishedAt = nowIso(); }
    persist(list);
    if (active && active.jobId === job.id) active.controller.abort();
    return clone(job);
  }

  function retryJob(id) {
    const list = load(); const job = list.find(j => Number(j.id) === Number(id));
    if (!job) throw jobError(404, 'JOB_NOT_FOUND', 'Job not found.');
    if (job.state !== 'failed' && job.state !== 'cancelled') throw jobError(409, 'JOB_NOT_RETRYABLE', 'Only failed or cancelled jobs can be retried.');
    job.state = 'queued'; job.attempts = 0; job.error = null; job.result = null; job.finishedAt = null; job.cancelRequestedAt = null;
    job.leaseOwner = null; job.leaseUntil = null; job.availableAt = Date.now(); persist(list); kick(); return clone(job);
  }

  function settle(claimed, controller, outcome) {
    const list = load(); const job = list.find(j => Number(j.id) === Number(claimed.id));
    if (!job || job.state !== 'running' || job.leaseOwner !== claimed.leaseOwner) return;
    job.leaseOwner = null; job.leaseUntil = null;
    if (job.cancelRequestedAt) {
      job.state = 'cancelled'; job.finishedAt = nowIso(); job.result = null; job.error = null;
    } else if (stopped && controller.signal.aborted) {
      job.state = 'queued'; job.attempts = Math.max(0, job.attempts - 1); job.availableAt = Date.now();
    } else if (controller.signal.aborted) {
      job.state = 'cancelled'; job.finishedAt = nowIso(); job.result = null; job.error = null;
    } else if (outcome.ok) {
      job.state = 'succeeded'; job.result = outcome.result ?? null; job.error = null; job.finishedAt = nowIso();
    } else {
      job.error = String(outcome.error?.message || outcome.error || 'Job failed').slice(0, 2000);
      if (job.attempts >= job.maxAttempts) { job.state = 'failed'; job.finishedAt = nowIso(); }
      else { job.state = 'queued'; job.availableAt = Date.now() + 50; }
    }
    persist(list);
  }

  function kick() { if (stopped || !autoStart || active) return; queueMicrotask(() => { void tick().catch(error => console.error('Durable job tick failed', error)); }); }

  function tick() {
    if (stopped || active) return Promise.resolve(null);
    const claimed = claimNext(); if (!claimed) return Promise.resolve(null);
    const controller = new AbortController();
    const task = (async () => {
      let outcome;
      try {
        const handler = allHandlers[claimed.kind];
        if (typeof handler !== 'function') throw new Error('Unknown job kind: ' + claimed.kind);
        outcome = { ok: true, result: await handler(claimed.payload, { signal: controller.signal, job: clone(claimed), runtime: api }) };
      } catch (error) { outcome = { ok: false, error }; }
      settle(claimed, controller, outcome);
      return getJob(claimed.id);
    })();
    const hb = setInterval(() => { try { heartbeat(claimed.id, claimed.leaseOwner); } catch {} }, Math.max(10, Math.floor(lease / 3))); hb.unref?.();
    active = { jobId: claimed.id, controller, promise: task, heartbeat: hb };
    return task.finally(() => {
      if (active?.promise === task) { clearInterval(hb); active = null; }
      if (!stopped) kick();
    });
  }

  function start() {
    if (timer || stopped) return;
    if (autoStart) { timer = setInterval(() => { if (!active) void tick().catch(error => console.error('Durable job tick failed', error)); }, poll); timer.unref?.(); void tick().catch(error => console.error('Durable job tick failed', error)); }
  }

  async function close() {
    stopped = true; if (timer) clearInterval(timer); timer = null;
    const running = active;
    if (running) { running.controller.abort(); try { await running.promise; } catch {} }
    if (active?.heartbeat) clearInterval(active.heartbeat); active = null;
  }

  const api = {
    workerId, leaseMs: lease, pollMs: poll,
    createJob, listJobs, getJob, claimNext, heartbeat, cancelJob, retryJob, start, tick, close,
    getJobKindNames: () => Object.keys(allHandlers),
    get activeJobId() { return active?.jobId ?? null; }
  };
  start();
  return api;
}
