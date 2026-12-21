import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTranslation, LOCALES } from '../src/locale-core.js';

const REQUIRED_UX_KEYS = [
  'common.settings',
  'common.language',
  'common.language.switch',
  'common.project',
  'common.revision',
  'common.save.saved',
  'common.readOnly',
  'project.folder.open',
  'project.folder.rejected',
  'registry.title',
  'registry.link.review',
  'registry.link.none',
  'registry.returnRow',
  'scene.tools',
  'scene.focus',
  'scene.isolate',
  'scene.hide',
  'scene.restore',
  'scene.measure',
  'tree.selected',
  'tree.hidden',
  'tree.unloaded',
  'tree.branch.load',
  'tree.branch.unload',
  'tree.branch.progress',
  'documents.openAnchor',
  'documents.openLocation',
  'documents.noText',
  'documents.cancel',
  'documents.backToRow',
  'viewer.empty',
  'viewer.missingTag',
  'viewer.noGeometry',
  'viewer.revisionMissing',
  'viewer.backToReport',
  'viewer.linkedDocuments',
  'viewer.noLinkedDocuments',
  'viewer.resetOverview',
  'viewer.snapshotBadge',
  'viewer.sceneAria',
  'viewer.toolsSummary'
];

test('TD-02 UX-01 EN/RU keys exist, match placeholders, and keep current-language accessible labels', () => {
  for (const key of REQUIRED_UX_KEYS) {
    assert.ok(Object.hasOwn(LOCALES.en, key), 'Missing EN key: ' + key);
    assert.ok(Object.hasOwn(LOCALES.ru, key), 'Missing RU key: ' + key);
    assert.doesNotMatch(LOCALES.en[key], /[А-ЯЁа-яё]/, 'Cyrillic leak in EN: ' + key);
  }

  // Accessible name of language switch must be in the current UI language (UX-01 finding).
  assert.equal(LOCALES.en['common.language.switch'], 'Switch interface to Russian');
  assert.equal(LOCALES.ru['common.language.switch'], 'Переключить интерфейс на английский');

  // Unused workspace.* keys from abandoned draft must not remain.
  assert.equal(Object.keys(LOCALES.en).filter((k) => k.startsWith('workspace.')).length, 0);
  assert.equal(Object.keys(LOCALES.ru).filter((k) => k.startsWith('workspace.')).length, 0);

  // Interpolation leaves no raw template fragments.
  const samples = [
    ['tree.branch.load', { name: 'Piping' }],
    ['tree.branch.progress', { current: 2, total: 10 }],
    ['documents.openAnchor', { file: 'spec.pdf', page: 2 }],
    ['viewer.missingTag', { tag: 'P-101' }],
    ['viewer.noGeometry', { tag: 'P-101' }],
    ['viewer.revisionMissing', { rev: '99' }],
    ['viewer.snapshotBadge', { rev: '2' }]
  ];
  for (const [key, vars] of samples) {
    for (const lang of ['en', 'ru']) {
      const rendered = formatTranslation(key, lang, vars);
      assert.doesNotMatch(rendered, /\{[A-Za-z0-9_]+\}/, `Unresolved template in ${lang} ${key}: ${rendered}`);
      assert.notEqual(rendered, key, `Untranslated key in ${lang}: ${key}`);
    }
  }
});
