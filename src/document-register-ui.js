import { currentLanguage, t, onLanguageChange } from './i18n.js';

const endpoint = '/api/documents/register';

// One set of presenters per open project. A stale dialog or worker completion
// must never save to a project selected after the operation started.
export function setupDocumentRegister({ read, write, openAnchor, show, onDocumentsChanged }) {
  const get = id => document.getElementById(id);
  const status = get('documents-status');
  const launcher = get('documents-register');
  let generation = 0, view, presenter, loading;
  const current = token => {
    if (generation !== token) throw new Error(t('documents.changed'));
  };
  function labels() {
    launcher.textContent = t('documents.register');
    presenter?.refresh();
  }
  labels();
  onLanguageChange(labels);
  function reset() {
    generation++;
    presenter?.destroy();
    view = presenter = loading = null;
  }
  async function saveLinks(snapshot, token) {
    current(token);
    if (!view || view.readOnly) throw new Error(t('documents.changed'));
    const saved = await write(endpoint, 'POST', { version:view.version, registry:snapshot });
    current(token);
    view = saved;
    onDocumentsChanged?.();
  }
  function sourceFor(data,row) {
    return data.documents.find(item => item.name === row.document &&
      String(item.revision) === row.revision && row.sha256 && row.sha256 === item.checksum);
  }
  async function openSource(row, token) {
    const fresh = await read(endpoint);
    current(token);
    const file = sourceFor(fresh,row);
    if (!file || fresh.registry.project !== view.registry.project) {
      await show(row.tag);
      status.textContent = t('documents.missingSource');
      return;
    }
    await openAnchor(row.tag, { ...file, page:row.page, location:row.locator, excerpt:row.fragment });
  }
  async function initialize(token) {
    await import('../core/documents/registry-store.mjs');
    current(token);
    const L = globalThis.EDWallLinks;
    presenter = L.mount({
      module:'3D',language:currentLanguage,get:() => view?.registry,readOnly:() => !!view?.readOnly,
      hasSource:row => !!sourceFor(view,row),
      set:snapshot => saveLinks(snapshot,token), open:row => openSource(row,token)
    });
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
  async function openRegister(tag,auditOnly = false) {
    const token = generation;
    try {
      await ready();
      current(token);
      const result = await read(endpoint);
      current(token);
      view = result;
      presenter.show(tag,auditOnly);
    } catch {
      if (token !== generation) return;
      if (!get('documents-dialog').open) await show(tag);
      status.textContent = t('documents.readFailed');
    }
  }
  return {ready,reset,openRegister,generation:() => generation,current};
}
