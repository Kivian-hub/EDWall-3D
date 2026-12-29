import { currentLanguage, t, onLanguageChange } from './i18n.js';

const endpoint = '/api/documents/register';
const reviewPath = endpoint + '/review';

// One set of presenters per open project. A stale dialog or worker completion
// must never save to a project selected after the operation started.
export function setupDocumentRegister({ read, write, apiFetch, extractPdf, openAnchor, show, onDocumentsChanged }) {
  const get = id => document.getElementById(id);
  const status = get('documents-status');
  const launcher = get('documents-register');
  const reviewHost = get('documents-review');
  const scanButton = get('documents-scan');
  let generation = 0, review, panel, view, presenter, loading;
  const current = token => {
    if (generation !== token) throw new Error(t('documents.changed'));
  };
  function labels() {
    launcher.textContent = t('documents.register');
    scanButton.textContent = t('documents.checkPdfs');
    presenter?.refresh();
    panel?.refresh();
  }
  labels();
  onLanguageChange(labels);
  function reset() {
    generation++;
    presenter?.destroy();
    panel?.destroy();
    reviewHost.replaceChildren();
    view = review = presenter = panel = loading = null;
  }
  async function saveLinks(snapshot, token) {
    current(token);
    if (!view || view.readOnly) throw new Error(t('documents.changed'));
    const saved = await write(endpoint, 'POST', { version:view.version, registry:snapshot });
    current(token);
    view = saved;
    onDocumentsChanged?.();
  }
  async function openSource(row, token) {
    const fresh = await read(endpoint);
    current(token);
    const file = fresh.documents.find(item => item.name === row.document &&
      String(item.revision) === row.revision && row.sha256 && row.sha256 === item.checksum);
    if (!file || fresh.registry.project !== view.registry.project) {
      await show(row.tag);
      status.textContent = t('documents.missingSource');
      return;
    }
    await openAnchor(row.tag, { ...file, page:row.page, location:row.locator, excerpt:row.fragment });
  }
  async function initialize(token) {
    const [data] = await Promise.all([read(reviewPath), import('../core/documents/registry-store.mjs'), import('../core/documents/offline-ocr.mjs')]);
    current(token);
    review = data;
    scanButton.hidden = !!data.readOnly;
    const L = globalThis.EDWallLinks;
    presenter = L.mount({
      module:'3D',language:currentLanguage,get:() => view?.registry,readOnly:() => !!view?.readOnly,
      set:snapshot => saveLinks(snapshot,token), open:row => openSource(row,token),
      async onFile(file,revision) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        current(token);
        return panel.scan({ name:file.name, bytes, revision });
      }
    });
    panel = globalThis.EDWallPDF.mount({
      module:'3D',host:reviewHost,language:currentLanguage,
      readOnly:!!data.readOnly,
      project:() => review?.project, get:() => review?.report,
      async standard() {
        const active = await read('/api/soma');
        current(token);
        return active.data;
      },
      extract:bytes => extractPdf(bytes),
      async set(report) {
        current(token);
        if (data.readOnly) throw new Error(t('documents.changed'));
        const saved = await write(reviewPath,'POST',{version:review.version,report});
        current(token);
        review = saved;
      },
      async onLinks(snapshot) {
        const result = await read(endpoint);
        current(token);
        view = result;
        await saveLinks(L.merge(view.registry,snapshot),token);
      }
    });
    for (const button of reviewHost.querySelectorAll('button')) button.classList.add('secondary-action');
  }
  async function ready() {
    if (!loading) {
      const token = generation;
      loading = initialize(token).catch(error => {
        if (token === generation) loading = null;
        throw error;
      });
    }
    await loading;
  }
  async function openRegister(tag) {
    const token = generation;
    try {
      await ready();
      current(token);
      const result = await read(endpoint);
      current(token);
      view = result;
      presenter.show(tag);
    } catch {
      if (token !== generation) return;
      if (!get('documents-dialog').open) await show(tag);
      status.textContent = t('documents.readFailed');
    }
  }
  async function scan(file) {
    const token = generation;
    await ready();
    current(token);
    const result = await panel.scan(file);
    current(token);
    return result;
  }
  async function applyPublication(data) {
    // Finish PDFs waiting for rules, without opening the workspace or changing
    // the publication associated with a previously saved result.
    if (!loading) return;
    const token = generation;
    await loading;
    current(token);
    if (!review.readOnly) await panel.applyStandard(data);
  }
  scanButton.onclick = async () => {
    const token = generation;
    scanButton.disabled = true;
    try {
      await ready();
      current(token);
      const result = await read(endpoint);
      current(token);
      const files = result.documents.filter(doc => /[.]pdf$/i.test(doc.name));
      if (!files.length) { status.textContent = t('documents.noPdfs'); return; }
      for (const [i,doc] of files.entries()) {
        status.textContent = t('documents.scanning', { done:i+1,total:files.length });
        const path = '/api/documents/' + doc.id;
        const { locations } = await read(path + '/locations');
        current(token);
        const response = await apiFetch(path + '/file');
        if (!response.ok) throw new Error(t('documents.unavailable'));
        const bytes = new Uint8Array(await response.arrayBuffer());
        current(token);
        await scan({ name:doc.name,revision:String(doc.revision),sha256:doc.checksum,locations,bytes });
      }
      status.textContent = '';
      panel.show();
    } catch {
      if (token === generation) status.textContent = t('documents.scanFailed');
    } finally { scanButton.disabled = false; }
  };
  return {ready,reset,openRegister,scan,applyPublication,generation:() => generation,current};
}
