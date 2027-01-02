import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestHeaderRow, suggestTagColumn} from '../core/excel/excel-registry.mjs';

const codes = new Set(['P-80']);
const dictionary = [
  ['Код', 'Класс', 'ID класса', 'Роль', 'ID поля'],
  ['P', 'Насос', 'TYPE-82', 'Позиция', 'FIELD-101'],
  ['P', 'Насос', 'TYPE-82', 'Изделие', 'FIELD-102']
];
test('a role value in an attribute dictionary cannot replace its header', () => {
  assert.equal(suggestHeaderRow(dictionary, codes), 1);
  assert.equal(suggestHeaderRow([['Справочник'], ...dictionary], codes), 2);
  assert.equal(suggestTagColumn(dictionary[0], dictionary.slice(1), codes).index, -1);
});
test('reference IDs, a clash number and the author are not tag suggestions', () => {
  for (const [headers, values] of [
    [['Class', 'Class ID', 'A1'], ['Valve', 'C-137', 'Fluid']],
    [['Коллизия', 'Версия', 'Автор'], ['CL-007', 'V1', 'D-02']],
    [['Clash ID', 'Status'], ['CL-009', 'new']],
    [['Коллизия', 'Тег А', 'Тег Б'], ['CL-004', 'P-80', 'P-81']]
  ]) {
    assert.deepEqual(suggestTagColumn(headers, [values], codes), {index: -1, score: 0});
  }
});
test('explicit tag columns, real position registers and headerless input still work', () => {
  assert.equal(suggestTagColumn(['Коллизия', 'Тег'], [['CL-99', 'P-80']], codes).index, 1);
  assert.equal(suggestTagColumn(['Позиция', 'Класс', 'ID класса'], [['P-80', 'Клапан', 'CLASS-1']], codes).index, 0);
  assert.equal(suggestHeaderRow([['P-80'], ['P-81']], codes), 0);
});
