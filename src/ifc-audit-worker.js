import { textT as t } from './text-i18n.js';
import { IFCELEMENT, IfcAPI } from 'web-ifc';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import { compareRevisionLinks } from './ifc-revision-links.js';

async function readRevision(api, file) {
  const model = api.OpenModel(new Uint8Array(await file.arrayBuffer()));
  if (model < 0) throw new Error(t('ifcAuditWorker.readFailed', { file: file.name }));
  try {
    const ids = api.GetLineIDsWithType(model, IFCELEMENT, true);
    const values = [];
    for (let i = 0; i < ids.size(); i++) {
      const line = api.GetLine(model, ids.get(i));
      const id = line?.GlobalId?.value;
      if (id) values.push({ id, tag: line.Tag?.value, name: line.Name?.value });
    }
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
    const a = await readRevision(api, before);
    const b = await readRevision(api, after);
    self.postMessage({ result: compareRevisionLinks(tags, a, b) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
