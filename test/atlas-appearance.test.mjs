import assert from 'node:assert/strict';
import test from 'node:test';
import { appearanceKey, interfaceKey, loadAppearance, readInterface, saveAppearance, saveInterface } from '../src/atlas-appearance.js';

const themeKey = '3d-portal-theme';
const optionsKey = '3d-portal-appearance';

function memory(entries = []) {
  const values = new Map(entries);
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  };
}

test('Workspace family is independent of tone and rejects invalid or unavailable storage', () => {
  const storage = memory([[interfaceKey, 'invalid']]);
  assert.equal(readInterface(storage), 'atlas');
  assert.equal(saveInterface(storage, 'eims'), true);
  assert.equal(saveAppearance(storage, { mode: 'auto', background: true }), true);
  assert.equal(readInterface(storage), 'eims');
  assert.equal(saveInterface(storage, 'other'), false);
  assert.equal(readInterface(storage), 'eims');
  assert.equal(saveInterface(undefined, 'eims'), false);
  assert.equal(readInterface(undefined), 'atlas');
  assert.equal(saveInterface(storage, 'studio'), true);
  assert.equal(readInterface(storage), 'studio');
  assert.equal(loadAppearance(memory()).preference.mode, 'auto');
});

test('Atlas migrates all legacy IDs, including the two stored tones for special palettes', () => {
  const cases = [
    { ids: ['light', 'sky', 'sand', 'mint'], fallback: 'light', special: false },
    { ids: ['dark', 'ocean', 'ember', 'forest'], fallback: 'dark', special: false },
    { ids: ['xp', 'win95', 'macos', 'ipados'], fallback: 'light', special: true },
    { ids: ['matrix', 'fallout', 'pixel8', 'pixel16'], fallback: 'dark', special: true }
  ];
  for (const { ids, fallback, special } of cases) {
    for (const id of ids) {
      for (const tone of [undefined, 'light', 'dark', 'invalid']) {
        const options = JSON.stringify({ tone, background: false });
        const storage = memory([[themeKey, id], [optionsKey, options]]);
        const mode = special && ['light', 'dark'].includes(tone) ? tone : fallback;
        assert.deepEqual(loadAppearance(storage), { preference: { mode, background: false }, needsSave: true }, id);
        assert.equal(saveAppearance(storage, { mode, background: false }), true);
        assert.equal(storage.getItem(themeKey), id);
        assert.equal(storage.getItem(optionsKey), options);
        assert.deepEqual(loadAppearance(storage), { preference: { mode, background: false }, needsSave: false }, id);
      }
    }
  }
});

test('Atlas uses a valid versioned preference before legacy storage', () => {
  const storage = memory([[themeKey, 'dark']]);
  assert.equal(saveAppearance(storage, { mode: 'auto', background: false }), true);
  storage.setItem(themeKey, 'light');
  assert.deepEqual(loadAppearance(storage), { preference: { mode: 'auto', background: false }, needsSave: false });
  storage.setItem(appearanceKey, '{"version":2,"mode":"dark","background":false}');
  assert.deepEqual(loadAppearance(storage), { preference: { mode: 'light', background: true }, needsSave: true });
});

test('Atlas preserves readable settings and supports blocked storage', () => {
  for (const [id, expected] of [[null, 'auto'], ['unknown', 'light'], ['auto', 'auto']]) {
    const storage = memory([[themeKey, id], [optionsKey, '{"background":false,"tone":"dark"}']]);
    assert.deepEqual(loadAppearance(storage), { preference: { mode: expected, background: false }, needsSave: true });
  }
  const corrupt = memory([[appearanceKey, '{bad'], [themeKey, 'matrix'], [optionsKey, '{bad']]);
  assert.deepEqual(loadAppearance(corrupt), { preference: { mode: 'dark', background: true }, needsSave: true });
  const blocked = {
    getItem() { throw new Error('Denied'); },
    setItem() { throw new Error('Denied'); }
  };
  for (const storage of [blocked, undefined]) {
    assert.deepEqual(loadAppearance(storage), { preference: { mode: 'auto', background: true }, needsSave: true });
    assert.equal(saveAppearance(storage, { mode: 'light', background: true }), false);
  }
});
