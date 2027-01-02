import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildDemoProject } from '../scripts/demo-project.mjs';

test('Offline PDF indexer finds the valve on page two without native Promise.try', { timeout: 15000 }, async () => {
  const { passport } = await buildDemoProject(fileURLToPath(new URL('..', import.meta.url)));
  const messages = [];
  // Run the actual worker entry in this isolated test process with an older JS feature set.
  const original = Object.getOwnPropertyDescriptor(Promise, 'try');
  try {
    delete Promise.try;
    globalThis.self = globalThis;
    globalThis.postMessage = message => messages.push(message);
    await import('../src/document-pdf-worker.js');
    await self.onmessage({ data: { bytes: new Uint8Array(passport.bytes) } });
    assert.deepEqual(messages.slice(0, -1).map(m => m.progress), [{done:1,total:2},{done:2,total:2}]);
    const pages = messages.at(-1).result;
    assert.deepEqual(pages.map(p => p.page), [1,2]);
    assert.doesNotMatch(pages[0].text, /V3_NE_HI/);
    assert.match(pages[1].text, /V3_NE_HI/);
  } finally {
    if (original) Object.defineProperty(Promise, 'try', original);
    else delete Promise.try;
    delete globalThis.postMessage;
    delete globalThis.onmessage;
    delete globalThis.self;
    delete globalThis.pdfjsWorker;
  }
});
