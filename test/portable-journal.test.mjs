import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { listEntries, propose, decide, previewTransfer, readPacket, recordHandoff } from '../src/portable-journal.js';

function open(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return db;
}

function packet(kind = 'E11') {
  const root = new URL('./fixtures/au8-wire/AU8-' + kind + '-01/', import.meta.url);
  const bytes = readFileSync(new URL('manifest.json', root));
  const files = {};
  for (const file of JSON.parse(bytes).files) {
    files[file.path] = readFileSync(new URL('files/' + file.path, root)).toString('base64');
  }
  return { kind, manifest: bytes.toString('base64'), files };
}

const encode = packet => Buffer.from(JSON.stringify(packet));
const validators = ['INVALID_PACKAGE', 'PROJECT_MISMATCH', 'REVISION_UNAVAILABLE', 'IDENTITY_CONFLICT'];

test('Local decisions stay separate from shared roles and existing projects remain unchanged on read', t => {
  const db = open(t);
  assert.deepEqual(listEntries(db), []);
  assert.deepEqual(db.prepare('SELECT name FROM sqlite_master').all(), []);
  assert.throws(() => propose(db, { title: ' ', author: 'John' }), { code: 'INVALID_INPUT' });
  propose(db, { title: 'Check the register', author: 'John' });
  const [first] = listEntries(db);
  assert.equal(first.status, 'pending');
  const decision = { status: 'approved', author: 'Анна', reason: 'Данные совпали' };
  assert.throws(() => decide(db, first.seq, { ...decision, reason: '' }), { code: 'INVALID_INPUT' });
  decide(db, first.seq, decision);
  assert.throws(() => decide(db, first.seq, { ...decision, status: 'rejected' }), { code: 'STALE_REVISION' });
  const [saved] = listEntries(db);
  assert.equal(saved.decidedBy, decision.author);
  assert.equal(saved.decisionReason, decision.reason);
  assert.equal(saved.status, 'approved');
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name), ['portable_journal']);
});

test('File receipts require an intact packet, a matching project and the database used for preview', t => {
  const db = open(t);
  const original = packet();
  const preview = (data, id = 'PS-01') => previewTransfer(db, id, encode(data));
  const other = open(t);
  assert.throws(() => preview(original, 'other'), { code: 'PROJECT_MISMATCH' });
  assert.throws(() => preview({ ...original, files: {} }), { code: 'INVALID_PACKAGE' });
  assert.throws(() => preview({ ...original, manifest: '!!!!' }), { code: 'INVALID_PACKAGE' });
  assert.throws(() => previewTransfer(db, 'PS-01', Buffer.from('{"kind":1,"kind":2}')), { code: 'INVALID_PACKAGE' });
  assert.throws(() => preview(packet('E12')), e => validators.includes(e.code));
  const first = preview(original);
  const stale = preview(original);
  assert.equal(first.preview.summary.observations, 8);
  assert.equal(first.duplicate, false);
  first.preview.packageId = 'changed';
  assert.deepEqual(listEntries(db), []);
  assert.throws(() => first.register(other), { code: 'STALE_REVISION' });
  assert.equal(first.register(db), true);
  assert.throws(() => stale.register(db), { code: 'STALE_REVISION' });
  const duplicate = preview(original);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.register(db), false);
  const conflict = { ...original, manifest: Buffer.concat([Buffer.from(original.manifest, 'base64'), Buffer.from(' ')]).toString('base64') };
  assert.throws(() => preview(conflict), { code: 'IDENTITY_CONFLICT' });
  assert.equal(listEntries(db).length, 1);
  const [receipt] = listEntries(db);
  assert.equal(receipt.packageId, 'AU8-E11-01');
  assert.equal(receipt.activated, false);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(readPacket(db, receipt.seq))), original);
  assert.deepEqual(listEntries(other), []);
});

test('Confirmed workbook transfers retain counts and hashes without tokens or source bytes', t => {
  const db = open(t);
  const event = { direction: 'outbound', sha256: 'a'.repeat(64), count: 3, nonce: 'secret',
    bytes: new Uint8Array(5), standard: { project: 'Training', revision: '1', extra: 'secret' } };
  assert.throws(() => recordHandoff(db, { ...event, count: 0 }), { code: 'INVALID_INPUT' });
  recordHandoff(db, event);
  const [receipt] = listEntries(db);
  assert.equal(receipt.sha256, event.sha256);
  assert.equal(receipt.count, 3);
  assert.deepEqual(receipt.standard, { project: 'Training', revision: '1' });
  assert.equal('bytes' in receipt, false);
  assert.ok(!JSON.stringify(receipt).includes('secret'));
});
