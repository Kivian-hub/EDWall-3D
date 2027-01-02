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
test('workbook selection keeps the leading reference sheet ahead of a journal or related objects', async () => {
  const {suggestWorksheet} = await import('../core/excel/excel-registry.mjs');
  const replies = {data:[['Коллизия', 'Версия', 'Автор'], ['CL-13', 'V1', 'P-80']]};
  const log = {data:[['Дата', 'Версия', 'Событие'], ['2026-12-08', 'V1', 'Отправлено']]};
  const linked = {data:[['RecordId', 'Label'], ['M-101', 'P-80']]};
  assert.equal(suggestTagColumn(log.data[0], log.data.slice(1), codes).index, -1);
  assert.equal(suggestWorksheet([replies, log], codes), 0);
  assert.equal(suggestWorksheet([replies, linked], codes), 0);
  assert.equal(suggestWorksheet([log, {data:[['Tag', 'Class'], ['P-80', 'Pump']]}], codes), 1);
  assert.equal(suggestWorksheet([{data:[['Notes']]}, linked], codes), 1);
});
test('cross-reference rows cannot turn a Record ID into a new tag suggestion', () => {
  const rows = [['R-11', 'M03', 'P-80', '3abc', 'sheet.pdf']];
  const headers = ['RecordId', 'Module', 'Label V1', 'GlobalId', 'Document'];
  assert.deepEqual(suggestTagColumn(headers, rows, new Set()), {index: -1, score: 0});
  assert.equal(suggestTagColumn(headers, rows, codes).index, -1);
  assert.equal(suggestTagColumn(['RecordId', 'Модуль', 'Изделие', 'GlobalId для поиска'], rows, codes).index, -1);
  assert.equal(suggestTagColumn(['RecordId', 'Module', 'Tag', 'GlobalId', 'Document'], rows, codes).index, 2);
});
