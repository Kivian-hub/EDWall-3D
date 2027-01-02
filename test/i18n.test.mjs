import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePackedJson, formatTranslation, LOCALES } from '../src/locale-core.js';
import { legacyWords as packedLegacyWords } from '../src/locales/packed.js';

function placeholders(str) {
  return [...str.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

test('EN and RU locale dictionaries have 100% key and placeholder parity without Synapse leaks', () => {
  const enKeys = Object.keys(LOCALES.en).sort();
  const ruKeys = Object.keys(LOCALES.ru).sort();
  assert.deepEqual(enKeys, ruKeys);
  assert.ok(enKeys.length >= 60);

  for (const key of enKeys) {
    assert.ok(typeof LOCALES.en[key] === 'string' && LOCALES.en[key].length > 0, 'Empty EN value: ' + key);
    assert.ok(typeof LOCALES.ru[key] === 'string' && LOCALES.ru[key].length > 0, 'Empty RU value: ' + key);
    assert.deepEqual(placeholders(LOCALES.en[key]), placeholders(LOCALES.ru[key]), 'Placeholder mismatch: ' + key);
    assert.doesNotMatch(LOCALES.en[key], /\bSynapse\b/i, 'Synapse leak in EN: ' + key);
    assert.doesNotMatch(LOCALES.ru[key], /\bSynapse\b/i, 'Synapse leak in RU: ' + key);
    assert.doesNotMatch(LOCALES.en[key], /[А-ЯЁа-яё]/, 'Cyrillic leak in EN locale: ' + key);
  }

  assert.equal(formatTranslation('themes.tooltipWithName', 'en', { name: 'Dark' }), 'Themes · Dark');
  assert.equal(formatTranslation('themes.tooltipWithName', 'ru', { name: 'Тёмная' }), 'Темы оформления · Тёмная');
  assert.equal(formatTranslation('quality.without3dHeading', 'en', { count: 7 }), 'Tags without 3D link (7)');
  assert.equal(formatTranslation('quality.without3dHeading', 'ru', { count: 7 }), 'Теги без привязки к 3D (7)');

  for (const locale of Object.values(LOCALES)) {
    for (const key of ['linkWizard.tagCodeOption', 'linkWizard.displayNameOption']) {
      assert.doesNotMatch(locale[key], /\((?:code|displayName)\)/, key);
    }
  }

  const i18nSrc = readFileSync(new URL('../src/i18n.js', import.meta.url), 'utf8');
  assert.doesNotMatch(i18nSrc, /Could not open Synapse|large for Synapse/);

  const legacyWords = readFileSync(new URL('../src/en.json', import.meta.url), 'utf8');
  assert.doesNotMatch(legacyWords, /\bSynapse\b/);

  // packed.js must stay a faithful, freshly generated encoding of the JSON sources.
  assert.deepEqual(LOCALES.en, JSON.parse(readFileSync(new URL('../src/locales/en.json', import.meta.url), 'utf8')));
  assert.deepEqual(LOCALES.ru, JSON.parse(readFileSync(new URL('../src/locales/ru.json', import.meta.url), 'utf8')));
  assert.deepEqual(decodePackedJson(packedLegacyWords), JSON.parse(legacyWords));
});

test('translated table controls preserve exact workbook and sheet names', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const tables = readFileSync(new URL('../src/excel-tables.js', import.meta.url), 'utf8');
  // Ordinary interface words such as "Объекты" can also be names in a source file.
  for (const id of ['excel-table-choice', 'excel-table-meta']) {
    const tag = html.match(new RegExp('<[^>]*id="' + id + '"[^>]*>'))?.[0];
    assert.match(tag, /translate="no"/, id);
  }
  assert.match(tables, /originalLabel\('summary', book\.name\)/);
  assert.match(tables, /originalLabel\('button', sheet\.sheet\)/);
  assert.match(tables, /node\.translate = false/);
  assert.match(tables, /setI18nText\(element\('th'\), 'excelTables\.row'\)/);
});

test('IFC keys stay literal in the import picker, tag card and Audit projection', () => {
  const read = name => readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8');
  const picker = read('ifc-import');
  for (const control of ['fields', 'source', 'preview', 'layerNote', 'layerSelect']) {
    assert.ok(picker.includes(control + '.translate = false;'), control);
  }
  const card = read('features/tag-card');
  assert.match(card, /const list = rows\(values\);\s+list\.translate = false;/);
  for (const fields of ['psetRows', 'Object.entries(importedIfc)', 'context.fields', 'tag.excelAttributes']) {
    assert.ok(card.includes('sourceRows(' + fields), fields);
  }
  const selection = read('audit-selection');
  assert.match(selection, /text\.translate = false;\s+text\.append\(box,document\.createTextNode\(field\)\)/);
  assert.match(selection, /choices\.append\(summary\)/);
  assert.doesNotMatch(selection, /choices\.translate = false/);
});
