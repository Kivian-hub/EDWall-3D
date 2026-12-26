import assert from 'node:assert/strict';
import test from 'node:test';
import { fuzzySearchTags } from '../core/dataset/query-rules.mjs';

test('fuzzySearchTags handles Cyrillic/Latin lookalikes, typos and transliteration', () => {
  const tags = [
    { code: 'Р-101', displayName: 'Насос питательный', category: 'Насосы', module: 'М-01', status: 'Готов' },
    { code: 'V-202', displayName: 'Задвижка клиновая', category: 'Клапаны', module: 'М-02', status: 'В работе' },
    { code: 'EL-01', displayName: 'Щит силовой', category: 'Электрощиты', module: 'М-03', status: '' }
  ];

  // Latin P101 -> Cyrillic Р-101
  const lookalike = fuzzySearchTags(tags, 'P101');
  assert.equal(lookalike[0]?.code, 'Р-101');
  assert.equal(lookalike[0]?.field, 'code');

  // Typo "клапон" -> "Клапаны"
  const typo = fuzzySearchTags(tags, 'клапон');
  assert.equal(typo[0]?.code, 'V-202');

  // Transliteration "nasos" -> "Насос"
  const translit = fuzzySearchTags(tags, 'nasos');
  assert.equal(translit[0]?.code, 'Р-101');
});
