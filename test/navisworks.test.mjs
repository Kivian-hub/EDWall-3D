import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isNavisworksBytes,
  navisworksFormatFromName,
  NAVISWORKS_EXT_RE
} from '@tectum-3d/nwd-parser';

const LC_HEADER = '#LcUStream-V1.1 binary double release C lichunk-008\n';

test('isNavisworksBytes распознаёт контейнер LcUStream (NWD/NWF/NWC)', () => {
  assert.equal(isNavisworksBytes(Buffer.from(LC_HEADER, 'latin1')), true);
  assert.equal(isNavisworksBytes(new Uint8Array(Buffer.from(LC_HEADER, 'latin1'))), true);
  const withPayload = Buffer.concat([Buffer.from(LC_HEADER, 'latin1'), Buffer.from([0x78, 0x9c, 0x03, 0x00])]);
  assert.equal(isNavisworksBytes(withPayload), true);
});

test('isNavisworksBytes отклоняет IFC, RVM, ATT и пустые данные', () => {
  assert.equal(isNavisworksBytes(Buffer.from('ISO-10303-21;\nHEADER;\n', 'latin1')), false);
  assert.equal(isNavisworksBytes(Buffer.from([0, 0, 0, 0x48, 0, 0, 0, 0x45, 0, 0, 0, 0x41, 0, 0, 0, 0x44])), false);
  assert.equal(isNavisworksBytes(Buffer.from('NEW /VALVE\n', 'utf8')), false);
  assert.equal(isNavisworksBytes(Buffer.alloc(0)), false);
  assert.equal(isNavisworksBytes(null), false);
  assert.equal(isNavisworksBytes(Buffer.from('#LcU', 'latin1')), false);
});

test('navisworksFormatFromName определяет формат по расширению без учёта регистра', () => {
  assert.equal(navisworksFormatFromName('model.nwd'), 'nwd');
  assert.equal(navisworksFormatFromName('FEDERATION.NWF'), 'nwf');
  assert.equal(navisworksFormatFromName('cache.nwc'), 'nwc');
  assert.equal(navisworksFormatFromName('models/uuid.Nwd'), 'nwd');
  assert.equal(navisworksFormatFromName('model.ifc'), '');
  assert.equal(navisworksFormatFromName('model.rvm'), '');
  assert.equal(navisworksFormatFromName(''), '');
  assert.equal(navisworksFormatFromName(null), '');
});

test('NAVISWORKS_EXT_RE совпадает с расширениями nwd/nwf/nwc', () => {
  assert.equal(NAVISWORKS_EXT_RE.test('a.nwd'), true);
  assert.equal(NAVISWORKS_EXT_RE.test('a.NWF'), true);
  assert.equal(NAVISWORKS_EXT_RE.test('a.nwc'), true);
  assert.equal(NAVISWORKS_EXT_RE.test('a.ifc'), false);
  assert.equal(NAVISWORKS_EXT_RE.test('a.nwd.ifc'), false);
});