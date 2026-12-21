import assert from 'node:assert/strict';
import test from 'node:test';
import { autoLinkTagsToElements, computeTagLinks, normalizeKey, scanIfcCandidateKeys } from '../core/catalog/tag-linker.mjs';

test('normalizeKey handles homoglyphs, separators, prefixes and regex extraction', () => {
  // Cyrillic Р-101А matches Latin P-101A
  assert.equal(normalizeKey('Р-101А'), normalizeKey('P 101A'));
  assert.equal(normalizeKey('  с-01_н  '), normalizeKey('C01H'));
  // Regex capture group for E3D style "P-101A / Насос центробежный"
  assert.equal(
    normalizeKey('P-101A / Насос центробежный', { regex: '^(\\S+)\\s*/' }),
    'P101A'
  );
  // Prefix / suffix strip
  assert.equal(normalizeKey('EQ-V3_NE_HI-01', { stripPrefix: 'EQ-', stripSuffix: '-01' }), 'V3NEHI');
});

test('scanIfcCandidateKeys ranks built-in and Pset keys by coverage', () => {
  const elements = [
    { guid: 'aaaaaaaaaaaaaaaaaaaaaa', name: 'V-101', tag: '101', psets: { 'Pset_Valve.TagCode': 'V-101' } },
    { guid: 'bbbbbbbbbbbbbbbbbbbbbb', name: 'P-202', tag: '', psets: { 'Pset_Valve.TagCode': 'P-202' } }
  ];
  const keys = scanIfcCandidateKeys(elements);
  assert.equal(keys[0].key, 'Name');
  assert.equal(keys[0].pct, 100);
  const pset = keys.find((k) => k.key === 'Pset_Valve.TagCode');
  assert.ok(pset && pset.pct === 100);
});

test('computeTagLinks matches 1:1, detects Cyrillic/Latin lookalikes, unmatched and ambiguous', () => {
  const tags = [
    { code: 'Р-101', displayName: 'Насос 1' }, // Cyrillic Р
    { code: 'V-01', displayName: 'Клапан 1' },
    { code: 'V 01', displayName: 'Дубль клапана' },
    { code: 'ORPHAN-9', displayName: 'Без 3D' }
  ];
  const elements = [
    { guid: '1111111111111111111111', name: 'P-101 / Main Pump', ifcClass: 'IfcPump' }, // Latin P
    { guid: '2222222222222222222222', name: 'V-01 / Valve', ifcClass: 'IfcValve' },
    { guid: '3333333333333333333333', name: 'WALL-01 / Wall', ifcClass: 'IfcWall' }
  ];
  const res = computeTagLinks({
    tags,
    elements,
    ifcKey: 'Name',
    registryKey: 'code',
    options: { regex: '^(\\S+)\\s*/', homoglyphs: true, ignoreSeparators: true }
  });
  assert.equal(res.stats.matchedTags, 1);
  assert.equal(res.matches[0].code, 'Р-101');
  assert.deepEqual(res.matches[0].globalIds, ['1111111111111111111111']);
  assert.equal(res.stats.ambiguous, 1);
  assert.equal(res.stats.ifcWithoutTag, 1);
  assert.ok(res.tagsWithout3d.some((t) => t.code === 'ORPHAN-9'));
});

test('computeTagLinks with matchInsideName finds tags inside long IFC names without false prefix hits', () => {
  const tags = [
    { code: 'V3_NE_HI', displayName: 'Клапан' },
    { code: 'Р-101A', displayName: 'Насос 101A' }, // Cyrillic Р
    { code: 'V-1', displayName: 'Малый клапан' },
    { code: '100-HW-001', displayName: 'Линия' }
  ];
  const elements = [
    { guid: '1111111111111111111111', name: 'V3_NE_HI unknown', ifcClass: 'IfcValve' },
    { guid: '2222222222222222222222', name: '/P-101A_Body:987654', ifcClass: 'IfcPump' },
    { guid: '3333333333333333333333', name: 'Задвижка V-10 DN150', ifcClass: 'IfcValve' }, // must NOT match V-1!
    { guid: '4444444444444444444444', name: 'Pipe 100 HW 001 Seg3', ifcClass: 'IfcPipeSegment' }
  ];

  const res = computeTagLinks({
    tags,
    elements,
    ifcKey: 'Name',
    registryKey: 'code',
    options: { ignoreCase: true, ignoreSeparators: true, homoglyphs: true, matchInsideName: true }
  });

  const byCode = new Map(res.matches.map((m) => [m.code, m.globalIds]));
  assert.deepEqual(byCode.get('V3_NE_HI'), ['1111111111111111111111']);
  assert.deepEqual(byCode.get('Р-101A'), ['2222222222222222222222']);
  assert.deepEqual(byCode.get('100-HW-001'), ['4444444444444444444444']);
  assert.equal(byCode.has('V-1'), false, 'V-1 must not falsely match V-10');
});

test('autoLinkTagsToElements links only unlinked tags across Name/Tag/ObjectType/Description', () => {
  const tags = [
    { code: 'ALREADY', geometryIds: ['9999999999999999999999'] },
    { code: 'V3_NE_HI', geometryIds: [] },
    { code: 'EQ-205', geometryIds: [] }
  ];
  const elements = [
    { guid: '1111111111111111111111', name: 'V3_NE_HI unknown', tag: '' },
    { guid: '2222222222222222222222', name: 'Generic Pump', tag: 'EQ-205' },
    { guid: '3333333333333333333333', name: 'ALREADY', tag: '' }
  ];
  const auto = autoLinkTagsToElements({ tags, elements });
  assert.equal(auto.matchedTags, 1);
  assert.equal(auto.matchedElements, 1);
  assert.ok(!auto.links.some(l => l.code === 'V3_NE_HI'));
  assert.ok(auto.links.some((l) => l.code === 'EQ-205' && l.globalIds[0] === '2222222222222222222222'));
  assert.equal(auto.links.some((l) => l.code === 'ALREADY'), false, 'already linked tag must stay untouched');
});
