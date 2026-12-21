import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import initSqlJs from 'sql.js';
import { openSqlJsDatabase } from '../core/db/sqljs-db.mjs';
import { installSqlClock } from '../core/db/sql-clock.mjs';
import { createProjectSaves } from '../src/project-saves.js';

test('SQL clock freezes datetime(now) for a replayable shadow connection', async () => {
  const SQL = await initSqlJs();
  const db = openSqlJsDatabase(SQL);
  const clock = installSqlClock(db);
  clock.set(Date.UTC(2026, 11, 16, 10, 0, 0));
  const row = db.prepare("SELECT datetime('now') AS dt, strftime('%Y-%m-%dT%H:%M:%SZ','now') AS iso").get();
  assert.deepEqual(row, { dt: '2026-12-16 10:00:00', iso: '2026-12-16T10:00:00Z' });
  const ticked = clock.tick();
  assert.equal(typeof ticked, 'number');
  assert.match(db.prepare("SELECT datetime('now') AS dt").get().dt, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  db.close();
});

test('Portable save queue awaits asynchronous snapshot getters in strict order', async () => {
  const writes = [];
  const saves = createProjectSaves({
    write: async (_destination, bytes) => { await wait(bytes[0] === 1 ? 25 : 1); writes.push(bytes[0]); },
    changed: () => {}
  });
  saves.reset({ name: 'folder' }, 'Project', 'folder');
  const first = saves.flushSave(async () => { await wait(15); return new Uint8Array([1]); });
  const second = saves.flushSave(async () => { return new Uint8Array([2]); });
  await Promise.all([first, second]);
  assert.deepEqual(writes, [1, 2]);
  assert.equal(saves.state().dirty, false);
  assert.equal(typeof saves.state().lastSavedAt, 'number');
  saves.scheduleSave(async () => new Uint8Array([3]));
  await saves.drain();
  assert.deepEqual(writes, [1, 2, 3]);
});
