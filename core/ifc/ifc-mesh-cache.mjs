import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const workerPath = fileURLToPath(new URL('./ifc-preprocess-worker.mjs', import.meta.url));

// A timestamp alone cannot distinguish a replacement that kept its name and date.
// A missing or incomplete stamp makes the disposable geometry cache a miss.
function fileIdentity(path) {
  const { dev, ino, size, mtimeNs, ctimeNs } = statSync(path, { bigint:true });
  return [dev, ino, size, mtimeNs, ctimeNs].join('/');
}

function ifcRevision(inputPath, outputPath) {
  try {
    const stamp = JSON.parse(readFileSync(outputPath + '.revision', 'utf8'));
    if (typeof stamp.digest !== 'string' || !/^[0-9a-f]{64}$/.test(stamp.digest)) return null;
    if (stamp.source !== fileIdentity(inputPath) || stamp.mesh !== fileIdentity(outputPath)) return null;
    return stamp.digest;
  } catch { return null; }
}

export function createMeshCacheManager() {
  const queue = [];
  const latest = new Map();
  let active = null;
  let activeChildDone = Promise.resolve();
  let closed = false;

  function cancel(entry) {
    entry.reject(new DOMException('Обработка заменена или отменена.', 'AbortError'));
  }

  async function runNext() {
    if (closed || active || !queue.length) return;
    const entry = active = queue.shift();
    const { key, inputPath, attPath, outputPath, coordinateToOrigin } = entry.job;
    try {
      await mkdir(dirname(outputPath), { recursive: true });
      if (latest.get(key) !== entry) return;
      const source = /\.ifc$/i.test(inputPath) ? fileIdentity(inputPath) : null;
      const stats = await new Promise((resolve, reject) => {
        const child = entry.child = fork(workerPath, [], {
          execArgv: [],
          stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
          windowsHide: true
        });
        let settled = false;
        let stderr = '';
        child.stderr?.on('data', chunk => {
          if (stderr.length < 2048) stderr += String(chunk);
        });
        activeChildDone = new Promise(done => {
          child.once('exit', code => {
            done();
            if (!settled) {
              settled = true;
              reject(new Error('Воркер завершился без результата, код ' + code + (stderr ? ': ' + stderr.trim() : '')));
            }
          });
        });
        child.once('message', msg => {
          if (settled) return;
          settled = true;
          if (msg?.ok) resolve(msg.stats);
          else reject(new Error(msg?.error || 'Ошибка препроцессинга модели'));
        });
        child.once('error', err => {
          if (settled) return;
          settled = true;
          reject(err);
        });
        child.send({ inputPath, attPath: attPath || '', outputPath, coordinateToOrigin: coordinateToOrigin !== false });
      });
      if (latest.get(key) === entry) {
        if (source) {
          if (source !== fileIdentity(inputPath) || !stats.ifcRevision) {
            throw new Error('The IFC file changed while opening. Reopen the model.');
          }
          writeFileSync(outputPath + '.revision', JSON.stringify({
            source, mesh:fileIdentity(outputPath), digest:stats.ifcRevision
          }));
        }
        entry.job.onComplete?.(stats);
        entry.resolve(stats);
      }
    } catch (error) {
      if (latest.get(key) === entry) {
        entry.reject(error);
        try { entry.job.onError?.(error); } catch (err) { console.error(err); }
      }
    } finally {
      if (latest.get(key) === entry) latest.delete(key);
      active = null;
      void runNext();
    }
  }

  return {
    enqueue(job) {
      const previous = latest.get(job.key);
      if (previous && !job.force) return previous.promise;
      const entry = { job, ...Promise.withResolvers() };
      // HTTP upload routes enqueue without waiting. Explicit callers still see rejection.
      entry.promise.catch(() => {});
      if (closed) {
        cancel(entry);
        return entry.promise;
      }
      const index = previous ? queue.indexOf(previous) : -1;
      if (previous) cancel(previous);
      if (index >= 0) queue[index] = entry;
      else queue.push(entry);
      latest.set(job.key, entry);
      void runNext();
      return entry.promise;
    },
    isProcessing(key) { return latest.has(key); },
    async waitForCurrent(key, timeout = 1000) {
      const job = latest.get(key);
      if (!job) return;
      // Finishing, failure or supersession all require a fresh DB lookup.
      let timer;
      try {
        await Promise.race([
          job.promise.catch(() => {}),
          new Promise(resolve => { timer = setTimeout(resolve, timeout); })
        ]);
      } finally { clearTimeout(timer); }
    },
    ifcRevision,
    isFresh(inputPath, outputPath, attPath = '') {
      if (/\.ifc$/i.test(inputPath)) return Boolean(ifcRevision(inputPath, outputPath));
      if (!existsSync(inputPath) || !existsSync(outputPath)) return false;
      try {
        const inStat = statSync(inputPath);
        const outStat = statSync(outputPath);
        if (outStat.size <= 24 || outStat.mtimeMs < inStat.mtimeMs) return false;
        if (attPath && existsSync(attPath)) {
          const attStat = statSync(attPath);
          if (outStat.mtimeMs < attStat.mtimeMs) return false;
        }
        return true;
      } catch {
        return false;
      }
    },
    async close() {
      closed = true;
      for (const job of latest.values()) cancel(job);
      latest.clear();
      queue.length = 0;
      const child = active?.child;
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const done = activeChildDone;
      try { child.kill(); } catch {}
      let timer;
      await Promise.race([
        done,
        new Promise(resolve => {
          timer = setTimeout(resolve, 2000);
          timer.unref?.();
        })
      ]);
      clearTimeout(timer);
    }
  };
}
