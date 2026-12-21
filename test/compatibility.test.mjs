import test from 'node:test';
import assert from 'node:assert/strict';
import { installLegacyEnvAliases } from '../server/env-compat.mjs';

test('legacy CADLINK_* env names alias to TECTUM_* without logging values', () => {
  const env = { CADLINK_PORT: '8799', CADLINK_ALLOWED_LAN_HOSTS: 'secret-host.example' };
  const warnings = [];
  const result = installLegacyEnvAliases(env, (message) => warnings.push(message));
  assert.equal(env.TECTUM_PORT, '8799');
  assert.equal(env.TECTUM_ALLOWED_LAN_HOSTS, 'secret-host.example');
  assert.deepEqual(result.adopted, ['TECTUM_ALLOWED_LAN_HOSTS', 'TECTUM_PORT']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /CADLINK_|TECTUM_/);
  assert.doesNotMatch(warnings[0], /secret-host|8799/);
});

test('TECTUM_* wins when both new and legacy env names are present', () => {
  const env = { TECTUM_PORT: '9000', CADLINK_PORT: '9001' };
  const warnings = [];
  const result = installLegacyEnvAliases(env, (message) => warnings.push(message));
  assert.equal(env.TECTUM_PORT, '9000');
  assert.deepEqual(result.adopted, []);
  assert.deepEqual(result.ignored, ['TECTUM_PORT']);
  assert.match(warnings[0], /takes precedence/);
});

test('language preference falls back through legacy storage keys', async () => {
  const { LANGUAGE_STORAGE_KEY, LEGACY_LANGUAGE_STORAGE_KEY, OLDER_LANGUAGE_STORAGE_KEY, readStoredLanguage } = await import('../src/locale-core.js');
  const store = new Map();
  globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) };
  try {
    store.clear();
    assert.equal(readStoredLanguage(), 'en');
    store.set(OLDER_LANGUAGE_STORAGE_KEY, 'ru');
    assert.equal(readStoredLanguage(), 'ru');
    store.set(LEGACY_LANGUAGE_STORAGE_KEY, 'en');
    assert.equal(readStoredLanguage(), 'en');
    store.set(LANGUAGE_STORAGE_KEY, 'ru');
    assert.equal(readStoredLanguage(), 'ru');
  } finally { delete globalThis.localStorage; }
});
