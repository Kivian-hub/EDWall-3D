import { apiFetch } from './transport.js';
import { createEw03SceneApi, EW03_SCENE_ROUTE, EW03_SCENE_SETTING_KEY } from '../server/ew03-scene-api.mjs';
import { bindDialogFocusReturn, t, onLanguageChange } from './i18n.js';
import './ew03-scene-review.css';

const byId = id => document.getElementById(id);
function make(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'className') el.className = value;
    else if (key === 'text') el.textContent = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.filter(value => value != null));
  return el;
}
function makeSelect(id, options) {
  const select = make('select', { id });
  for (const [value, label] of options) select.append(make('option', { value, text: label }));
  return select;
}

export function setupEw03SceneReview({ toaster } = {}) {
  const dlg = document.createElement('dialog');
  dlg.id = 'ew03-scene-dialog'; dlg.className = 'set-dialog ew03-scene-dialog';
  dlg.setAttribute('aria-modal', 'true');
  dlg.setAttribute('aria-labelledby', 'ew03-title');
  bindDialogFocusReturn(dlg);
  const wrap = make('div', { className: 'ew03-wrap' });
  wrap.append(
    make('div', { className: 'ew03-head' }, make('h2', { id: 'ew03-title' }), make('button', { id: 'ew03-close', type: 'button', className: 'detail-action' })),
    make('p', { id: 'ew03-hint', className: 'form-note' }),
    make('div', { className: 'ew03-toolbar' }, make('strong', { id: 'ew03-revision-label' }),
      make('button', { id: 'ew03-revision-R1', type: 'button', 'aria-pressed': 'false', text: 'R1' }), make('button', { id: 'ew03-revision-R2', type: 'button', 'aria-pressed': 'false', text: 'R2' }),
      make('span', { id: 'ew03-counts', className: 'form-note' })),
    make('p', { id: 'ew03-status', role: 'status', 'aria-live': 'polite' }),
    make('div', { className: 'ew03-grid' },
      make('section', { className: 'ew03-panel' }, make('h3', { id: 'ew03-elements-label' }), make('div', { id: 'ew03-scene-list' })),
      make('aside', {},
        make('section', { className: 'ew03-panel' }, make('h3', { id: 'ew03-coloring-label' }),
          make('div', { className: 'ew03-row' }, makeSelect('ew03-paint-element', []),
            makeSelect('ew03-paint-color', [['orange', 'orange'], ['green', 'green'], ['gray', 'gray']])),
          make('div', { className: 'ew03-row' }, make('button', { id: 'ew03-paint-submit', type: 'button' }), make('button', { id: 'ew03-clear-color', type: 'button' }))),
        make('section', { className: 'ew03-panel' }, make('h3', { id: 'ew03-filter-label' }),
          make('div', { className: 'ew03-row' }, make('input', { id: 'ew03-filter-text', placeholder: 'P-102' }),
            makeSelect('ew03-filter-color', [['', ''], ['orange', 'orange'], ['green', 'green'], ['gray', 'gray']]),
            makeSelect('ew03-filter-binding', [['', ''], ['candidate', 'candidate'], ['confirmed-training', 'confirmed-training'], ['unresolved-candidate', 'unresolved-candidate']])),
          make('div', { className: 'ew03-row' }, make('button', { id: 'ew03-filter-submit', type: 'button' }), make('button', { id: 'ew03-filter-clear', type: 'button' })),
          make('p', { id: 'ew03-filter-readout', className: 'form-note' })),
        make('section', { className: 'ew03-panel' }, make('h3', { id: 'ew03-candidates-label' }), make('ul', { id: 'ew03-candidate-list' })),
        make('section', { className: 'ew03-panel' }, make('h3', { id: 'ew03-finding-label' }), make('button', { id: 'ew03-finding-open', type: 'button' }),
          make('div', { className: 'ew03-row' }, make('button', { id: 'ew03-finding-close', type: 'button' }), make('button', { id: 'ew03-finding-reopen', type: 'button' })),
          make('details', { className: 'ew03-finding-details' }, make('summary', { id: 'ew03-finding-raw-label' }), make('pre', { id: 'ew03-finding-view' }))))),
  );
  dlg.append(wrap);
  document.body.append(dlg);
  let snap = null, matches = null;

  function labels() {
    const pairs = [
      ['ew03-title', 'ew03.title'], ['ew03-hint', 'ew03.hint'], ['ew03-elements-label', 'ew03.elements'],
      ['ew03-coloring-label', 'ew03.coloring'], ['ew03-filter-label', 'ew03.filter'], ['ew03-candidates-label', 'ew03.candidates'],
      ['ew03-finding-label', 'ew03.finding'], ['ew03-paint-submit', 'ew03.paint'], ['ew03-clear-color', 'ew03.clearColor'],
      ['ew03-filter-submit', 'ew03.show'], ['ew03-filter-clear', 'ew03.reset'], ['ew03-finding-open', 'ew03.openFinding'],
      ['ew03-finding-close', 'ew03.closeView'], ['ew03-finding-reopen', 'ew03.reopen'], ['ew03-close', 'ew03.close'],
      ['ew03-finding-raw-label', 'ew03.rawData']
    ];
    for (const [id, key] of pairs) byId(id).textContent = t(key);
    const paintColor = byId('ew03-paint-color');
    paintColor.options[0].textContent = t('ew03.colorOrange');
    paintColor.options[1].textContent = t('ew03.colorGreen');
    paintColor.options[2].textContent = t('ew03.colorGray');
    const filterColor = byId('ew03-filter-color');
    filterColor.options[0].textContent = t('ew03.anyColor');
    filterColor.options[1].textContent = t('ew03.colorOrange');
    filterColor.options[2].textContent = t('ew03.colorGreen');
    filterColor.options[3].textContent = t('ew03.colorGray');
    const filterBinding = byId('ew03-filter-binding');
    filterBinding.options[0].textContent = t('ew03.anyBinding');
    filterBinding.options[1].textContent = t('ew03.bindingCandidate');
    filterBinding.options[2].textContent = t('ew03.bindingConfirmed');
    filterBinding.options[3].textContent = t('ew03.bindingUnresolved');
    byId('ew03-revision-label').textContent = t('ew03.revision');
    byId('ew03-paint-element').setAttribute('aria-label', t('ew03.anyElement'));
    paintColor.setAttribute('aria-label', t('ew03.coloring'));
    byId('ew03-filter-text').setAttribute('aria-label', t('ew03.filter'));
    filterColor.setAttribute('aria-label', t('ew03.anyColor'));
    filterBinding.setAttribute('aria-label', t('ew03.anyBinding'));
  }
  function setStatus(message, error = false) { const el = byId('ew03-status'); el.textContent = message || ''; el.classList.toggle('ew03-error', error); }
  function displayLabel(select, value) {
    return [...byId(select).options].find(option => option.value === value)?.textContent ?? '—';
  }
  function renderSceneList(shown) {
    const list = byId('ew03-scene-list'); list.replaceChildren();
    for (const e of shown) {
      const card = document.createElement('article'); card.className = 'ew03-element';
      card.dataset.elementId = e.elementId; card.dataset.color = e.color || '';
      const lines = [
        t('ew03.fieldRevision', { value: e.modelRevision }),
        t('ew03.fieldObjectId', { value: e.bindingStatus === 'confirmed-training' && e.objectId ? e.tag : '—' }),
        t('ew03.fieldBinding', { value: displayLabel('ew03-filter-binding', e.bindingStatus) }),
        t('ew03.fieldPower', { value: e.value ?? '—' }),
        ...(e.color ? [t('ew03.fieldColor', { value: displayLabel('ew03-filter-color', e.color) })] : [])
      ];
      card.append(make('h3', { text: e.elementId + ' · ' + e.tag }),
        make('div', { className: 'form-note', text: lines.join('\n') }));
      list.append(card);
    }
  }
  function render() {
    if (!snap) return;
    for (const revision of ['R1', 'R2']) {
      byId('ew03-revision-' + revision).setAttribute('aria-pressed', String(snap.revision === revision));
    }
    byId('ew03-counts').textContent = t('ew03.counts', {
      elements: snap.elements.length,
      candidates: snap.candidates.length,
      findings: snap.findings.length
    });
    const all = snap.elements; const shown = matches ? all.filter(e => matches.includes(e.elementId)) : all;
    renderSceneList(shown);
    const sel = byId('ew03-paint-element'); const previous = sel.value;
    sel.replaceChildren(...all.map(e => make('option', { value: e.elementId, text: e.elementId + ' · ' + e.tag })));
    if (all.some(e => e.elementId === previous)) sel.value = previous;
    const candidateList = byId('ew03-candidate-list'); candidateList.replaceChildren();
    for (const candidate of snap.candidates) {
      const item = document.createElement('li'); item.dataset.candidateId = candidate.candidateId;
      item.textContent = t('ew03.candidateItem', {
        elementId: candidate.elementId,
        status: displayLabel('ew03-filter-binding', candidate.status),
        confirmed: candidate.confirmed ? t('ew03.yes') : t('ew03.no')
      });
      candidateList.append(item);
    }
    byId('ew03-finding-open').dataset.finding = snap.findings[0]?.findingId || '';
    byId('ew03-finding-reopen').disabled = !snap.savedFindingViews.some(v => v.findingId === snap.findings[0]?.findingId);
    byId('ew03-finding-close').disabled = !snap.activeFindingId;
    const view = snap.savedFindingViews.find(x => x.findingId === snap.activeFindingId);
    byId('ew03-finding-view').textContent = view ? t('ew03.view', { elementId: view.elementId, revision: view.revision }) : t('ew03.noActive');
    byId('ew03-filter-readout').textContent = matches ? t('ew03.filtered', { count: matches.length }) + ' · ' + matches.join(', ') : '';
  }
  function accept(data) { snap = data.state; render(); return data; }
  // Each exercise owns its settings. Older project exercises are opened as a copy.
  let exercise;
  function send(path, body) {
    const { json } = exercise.handle(body === undefined ? 'GET' : 'POST', EW03_SCENE_ROUTE + path, body);
    if (!json.ok) throw new Error(json.message || json.error);
    return json;
  }
  async function open(fromProject) {
    if (dlg.open) return;
    const settings = new Map();
    try {
      if (fromProject) {
        const response = await apiFetch(EW03_SCENE_ROUTE + '/exercise');
        if (!response.ok) throw new Error('HTTP ' + response.status);
        settings.set(EW03_SCENE_SETTING_KEY, await response.json());
      }
      exercise = createEw03SceneApi({ catalog: { settings } });
      matches = null;
      for (const id of ['ew03-filter-text', 'ew03-filter-color', 'ew03-filter-binding']) byId(id).value = '';
      accept(send(''));
      setStatus(t('ew03.loaded'));
      dlg.showModal();
    } catch {
      toaster?.show(t('ew03.error'));
    }
  }
  function act(path, body) { try { const data = send(path, body); matches = null; accept(data); setStatus(t('ew03.statusOk')); return data; } catch { setStatus(t('ew03.error'), true); toaster?.show(t('ew03.error')); return null; } }
  byId('ew03-close').addEventListener('click', () => dlg.close());
  byId('ew03-revision-R1').addEventListener('click', () => act('/revision', { revision: 'R1' }));
  byId('ew03-revision-R2').addEventListener('click', () => act('/revision', { revision: 'R2' }));
  byId('ew03-paint-submit').addEventListener('click', () => act('/paint', { elementId: byId('ew03-paint-element').value, color: byId('ew03-paint-color').value }));
  byId('ew03-clear-color').addEventListener('click', () => act('/clear-color', { elementId: byId('ew03-paint-element').value }));
  byId('ew03-filter-submit').addEventListener('click', () => { try { const data = send('/filter', { text: byId('ew03-filter-text').value, color: byId('ew03-filter-color').value, bindingStatus: byId('ew03-filter-binding').value }); matches = data.matches.map(x => x.elementId); accept(data); setStatus(t('ew03.filtered', { count: matches.length })); } catch { setStatus(t('ew03.error'), true); } });
  byId('ew03-filter-clear').addEventListener('click', () => { matches = null; byId('ew03-filter-text').value = ''; byId('ew03-filter-color').value = ''; byId('ew03-filter-binding').value = ''; render(); });
  byId('ew03-finding-open').addEventListener('click', () => { const data = act('/finding/open', { findingId: byId('ew03-finding-open').dataset.finding }); if (data?.view) setStatus(t('ew03.opened', { element: data.view.elementId })); });
  byId('ew03-finding-close').addEventListener('click', () => act('/finding/close', {}));
  byId('ew03-finding-reopen').addEventListener('click', () => { const data = act('/finding/reopen', { findingId: snap?.findings[0]?.findingId }); if (data?.view) setStatus(t('ew03.reopened', { element: data.view.elementId, revision: data.view.revision })); });
  onLanguageChange(() => { labels(); render(); });
  labels();
  return { open, close: () => dlg.close() };
}
