import test from 'node:test';
import assert from 'node:assert/strict';
import { installLegacyEnvAliases } from '../server/env-compat.mjs';

test('legacy CADLINK_* env names alias to KLADIS_* without logging values', () => {
  const env = { CADLINK_PORT: '8799', CADLINK_ALLOWED_LAN_HOSTS: 'secret-host.example' };
  const warnings = [];
  const result = installLegacyEnvAliases(env, (message) => warnings.push(message));
  assert.equal(env.KLADIS_PORT, '8799');
  assert.equal(env.KLADIS_ALLOWED_LAN_HOSTS, 'secret-host.example');
  assert.deepEqual(result.adopted, ['KLADIS_ALLOWED_LAN_HOSTS', 'KLADIS_PORT']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /CADLINK_|KLADIS_/);
  assert.doesNotMatch(warnings[0], /secret-host|8799/);
});

test('KLADIS_* wins when both new and legacy env names are present', () => {
  const env = { KLADIS_PORT: '9000', CADLINK_PORT: '9001' };
  const warnings = [];
  const result = installLegacyEnvAliases(env, (message) => warnings.push(message));
  assert.equal(env.KLADIS_PORT, '9000');
  assert.deepEqual(result.adopted, []);
  assert.deepEqual(result.ignored, ['KLADIS_PORT']);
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
