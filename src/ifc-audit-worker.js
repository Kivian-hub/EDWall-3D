import { textT as t } from './text-i18n.js';
import { revisionReader } from '../core/ifc/revision-facts.mjs';
import { IfcAPI } from 'web-ifc';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import { compareRevisionLinks } from './ifc-revision-links.js';

async function readRevision(elements, api, file) {
  const model = api.OpenModel(new Uint8Array(await file.arrayBuffer()));
  if (model < 0) throw new Error(t('ifcAuditWorker.readFailed', { file: file.name }));
  try {
    const values = elements(api, model);
    if (!values.length) throw new Error(t('ifcAuditWorker.noGlobalIds', { file: file.name }));
    return values;
  } finally {
    api.CloseModel(model);
  }
}

self.onmessage = async ({ data: { before, after, tags } }) => {
  try {
    const api = new IfcAPI();
    await api.Init((file) => file.endsWith('.wasm') ? wasmUrl : file, true);
    const elements = revisionReader();
    const a = await readRevision(elements, api, before);
    const b = await readRevision(elements, api, after);
    self.postMessage({ result: compareRevisionLinks(tags, a, b) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
