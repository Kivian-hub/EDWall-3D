import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadServerNetworkPolicy, saveServerNetworkPolicy } from '../server/network-policy-file.mjs';

test('server policy file starts in Local only, validates stored values, and round-trips an allowlist', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'server-network-policy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'network-policy.json');
  assert.deepEqual(await loadServerNetworkPolicy(path), { mode: 'local', allowlist: [] });
  await writeFile(path, JSON.stringify({ mode: 'internet', allowlist: [{ nope: true }, {
    url: 'https://api.example.test', scope: 'internet', label: 'Example', consumer: 'metabase', reason: 'test'
  }] }), 'utf8');
  const loaded = await loadServerNetworkPolicy(path);
  assert.equal(loaded.mode, 'internet');
  assert.equal(loaded.allowlist.length, 1);
  assert.equal(loaded.allowlist[0].origin, 'https://api.example.test');
  await saveServerNetworkPolicy(path, { mode: 'lan', allowlist: [] });
  assert.equal(JSON.parse(await readFile(path, 'utf8')).mode, 'lan');
  await assert.rejects(saveServerNetworkPolicy(path, { mode: 'everything', allowlist: [] }), /mode/i);
});
