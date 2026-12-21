import { currentLanguage, t } from './i18n.js';
import { apiFetch } from './transport.js';

export function setupReportWorkspace({ viewer, model, tags, getCode, getContext, setContext, isNwd, version, prepare, loadCodes, resume }) {
  const get = id => document.getElementById(id);
  const pane = get('workspace'), frame = get('full-portal'), dialog = get('sets-dialog');
  let active = false, portal, transition = 0, lastCode, layers = [], opening, listVersion = 0;
  const endpoint = '/model-selections?' + new URLSearchParams({ model: isNwd ? 'nwd' : 'ifc', version });
  get('workspace-name').textContent = model.name;
  async function enter() {
    if (!active || !portal) return;
    const ticket = transition;
    const code = getCode();
    get('sets').disabled = true;
    try {
      await portal.enter(code, code !== lastCode, getContext());
      if (active && ticket === transition) {
        lastCode = code;
        get('sets').disabled = false;
        get('workspace-status').textContent = '';
      }
    } catch (error) { if (active) get('workspace-status').textContent = error.message; }
  }
  const reportBridge = {
    model, tags, viewer, loadCodes, setContext,
    openSets() { if (!get('sets').disabled) get('sets').click(); },
    connect(api) { portal = api; void enter(); },
    failed(error) { get('workspace-status').textContent = t('reportWorkspace.openFailed', { message: error.message }); }
  };
  window.tectumReportBridge = reportBridge;
  window.reportPortal = reportBridge;
  async function expand() {
    if (active) return;
    active = true;
    const ticket = ++transition;
    pane.hidden = false;
    get('sets').disabled = true;
    get('workspace-status').textContent = t('reportWorkspace.opening');
    try {
      await pane.requestFullscreen();
      if (!active || ticket !== transition) return;
      opening = prepare();
      await opening;
      if (!active || ticket !== transition) return;
      for (const layer of layers) {
        viewer.setModelVisibility(layer.key, layer.visible);
        viewer.setModelOpacity(layer.key, layer.opacity);
      }
      if (!frame.hasAttribute('src')) frame.src = '/expanded-portal.html';
      else await enter();
      get('collapse').focus();
    } catch (error) {
      await collapse();
      get('status').textContent = t('reportWorkspace.fullscreenUnavailable', { message: error.message });
    }
  }
  async function collapse() {
    if (!active) return;
    active = false;
    const leaving = portal && frame.contentDocument?.querySelector('#viewer canvas') ? portal.leave() : null;
    ++transition;
    if (dialog.open) dialog.close();
    if (document.fullscreenElement === pane) await document.exitFullscreen().catch(() => {});
    await Promise.all([opening, leaving]);
    pane.hidden = true;
    layers = viewer.getLoadedModels();
    for (const layer of layers) viewer.setModelVisibility(layer.key, layer.key === model.url);
    viewer.setModelOpacity(model.url, 1);
    resume();
    get('expand').focus();
  }
  get('expand').disabled = false;
  get('expand').onclick = expand;
  get('collapse').onclick = collapse;
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && active) void collapse(); });

  async function request(body) {
    const result = await apiFetch(endpoint, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await result.json();
    if (!result.ok) throw new Error(data.error || t('reportWorkspace.metabaseError'));
    return data;
  }
  async function populate() {
    const version = ++listVersion;
    const { items } = await request();
    if (version !== listVersion) return;
    const list = get('set-list');
    list.replaceChildren();
    if (!items.length) list.textContent = t('reportWorkspace.noSets');
    for (const item of items) {
      const button = document.createElement('button');
      button.textContent = item.name + ' · ' + (item.codes.length + item.nwdNodes.length);
      button.onclick = async () => {
        button.disabled = true;
        try { await portal.apply(item); dialog.close(); }
        catch (error) { get('sets-feedback').textContent = error.message; }
        finally { button.disabled = false; }
      };
      list.append(button);
    }
  }
  let selection, saving = false;
  get('sets').onclick = async () => {
    selection = portal.capture();
    const count = selection.codes.length + selection.nwdNodes.length;
    get('set-count').textContent = count ? t('reportWorkspace.selectionCount', { tags: selection.codes.length, nodes: selection.nwdNodes.length }) :
      t('reportWorkspace.selectHint');
    get('set-name').value = '';
    get('save-set').disabled = true;
    get('set-name').oninput = () => { get('save-set').disabled = saving || !count || !get('set-name').value.trim(); };
    get('sets-feedback').textContent = '';
    get('set-list').textContent = t('reportWorkspace.loading');
    dialog.showModal();
    try { await populate(); } catch (error) { get('set-list').textContent = error.message; }
  };
  get('close-sets').onclick = () => dialog.close();
  get('save-set').onclick = async () => {
    if (saving) return;
    saving = true;
    get('save-set').disabled = true;
    try {
      const card = await request({ name: get('set-name').value.trim(), lang: currentLanguage(), ...selection });
      get('sets-feedback').textContent = t('reportWorkspace.saved', { name: card.name });
      get('set-name').value = '';
      await populate();
    } catch (error) { get('sets-feedback').textContent = error.message; }
    finally { saving = false; get('set-name').oninput(); }
  };
  return { get active() { return active; }, tagChanged() { ++transition; void enter(); } };
}
