import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { appearanceKey, loadAppearance, saveAppearance } from '../src/appearance.js';

const themeKey = '3d-portal-theme';
const optionsKey = '3d-portal-appearance';

function memory(entries = []) {
  const values = new Map(entries);
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  };
}

test('Default appearance follows the system', () => {
  assert.equal(loadAppearance(memory()).preference.mode, 'auto');
});

test('Appearance migrates all legacy IDs, including the two stored tones for special palettes', () => {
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

test('Appearance uses a valid versioned preference before legacy storage', () => {
  const storage = memory([[themeKey, 'dark']]);
  assert.equal(saveAppearance(storage, { mode: 'auto', background: false }), true);
  storage.setItem(themeKey, 'light');
  assert.deepEqual(loadAppearance(storage), { preference: { mode: 'auto', background: false }, needsSave: false });
  storage.setItem(appearanceKey, '{"version":2,"mode":"dark","background":false}');
  assert.deepEqual(loadAppearance(storage), { preference: { mode: 'light', background: true }, needsSave: true });
});

test('Appearance preserves readable settings and supports blocked storage', () => {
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

test('IFC import checkboxes leave space for long attribute names in a constrained dialog', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const list = css.match(/\.ifc-import-fields\s*\{([^}]*)\}/)?.[1];
  const box = css.match(/\.ifc-import-fields input\[type="checkbox"\]\s*\{([^}]*)\}/)?.[1];
  const source = css.match(/#ifc-import-dialog \.lw-field :is\(select, input\)\s*\{([^}]*)\}/)?.[1];
  assert.match(source, /min-width:\s*0;/);
  assert.match(source, /max-width:\s*100%/);
  assert.match(list, /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(box, /\bwidth:\s*[\d.]+rem/);
  assert.match(css, /\.ifc-import-fields label\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

test('model field choices retain room for the label inside the shared confirmation dialog', () => {
  const css = readFileSync(new URL('../src/glass.css', import.meta.url), 'utf8');
  const box = css.match(/\.audit-options input\[type="checkbox"\]\s*\{([^}]*)\}/)?.[1];
  assert.match(box, /flex:\s*none/);
  assert.match(box, /width:\s*[\d.]+rem/);
  assert.match(box, /padding:\s*0/);
  assert.match(css, /\.audit-options\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test('the snapshot receipt can wrap an unbroken manifest digest', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.snapshot-facts dd\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.snapshot-dialog \.set-dialog-actions\s*\{[^}]*flex-wrap:\s*wrap/);
});
