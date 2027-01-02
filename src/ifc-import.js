import { exactTagKey } from '../core/catalog/tag-identity.mjs';
import { extractIfcFieldValue, scanIfcCandidateKeys } from '../core/catalog/tag-linker.mjs';
import { bindDialogFocusReturn, setI18nText, t } from './i18n.js';

export function setupIfcImport({ write, onImported, toaster }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'ifc-import-dialog';
  dialog.className = 'set-dialog link-wizard-dialog';
  dialog.setAttribute('aria-labelledby', 'ifc-import-title');
  bindDialogFocusReturn(dialog);

  const body = document.createElement('div');
  body.className = 'link-wizard-body';
  const title = document.createElement('h2');
  title.id = 'ifc-import-title';
  setI18nText(title, 'ifcImport.title');
  const layerNote = document.createElement('p');
  layerNote.className = 'form-note';
  layerNote.translate = false;
  layerNote.setAttribute('data-layer', '');

  const layerWrap = document.createElement('label');
  layerWrap.className = 'lw-field';
  layerWrap.setAttribute('data-layer-wrap', '');
  layerWrap.hidden = true;
  const layerLabelSpan = document.createElement('span');
  layerLabelSpan.setAttribute('data-layer-label', '');
  setI18nText(layerLabelSpan, 'ifcImport.layer');
  const layerSelect = document.createElement('select');
  layerSelect.setAttribute('data-layer-select', '');
  layerSelect.translate = false;
  layerWrap.append(layerLabelSpan, ' ', layerSelect);

  const sourceLabel = document.createElement('label');
  sourceLabel.className = 'lw-field';
  const sourceLabelSpan = document.createElement('span');
  setI18nText(sourceLabelSpan, 'ifcImport.nameSource');
  const source = document.createElement('select');
  source.setAttribute('data-source', '');
  source.translate = false;
  sourceLabel.append(sourceLabelSpan, ' ', source);

  const preview = document.createElement('p');
  preview.className = 'form-note';
  preview.translate = false;
  preview.setAttribute('aria-live', 'polite');
  preview.setAttribute('data-preview', '');

  const fieldset = document.createElement('fieldset');
  const legend = document.createElement('legend');
  setI18nText(legend, 'ifcImport.attributesLegend');
  const filterLabel = document.createElement('label');
  filterLabel.className = 'lw-field';
  const filterLabelSpan = document.createElement('span');
  setI18nText(filterLabelSpan, 'ifcImport.attributeSearch');
  const filter = document.createElement('input');
  filter.type = 'search';
  filterLabel.append(filterLabelSpan, ' ', filter);
  const fields = document.createElement('div');
  fields.className = 'ifc-import-fields';
  fields.translate = false;
  fieldset.append(legend, filterLabel, fields);

  const dupNote = document.createElement('p');
  dupNote.className = 'form-note';
  setI18nText(dupNote, 'ifcImport.duplicateNote');

  const problem = document.createElement('p');
  problem.className = 'form-error';
  problem.setAttribute('role', 'alert');
  problem.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'set-dialog-actions';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'secondary-action';
  close.setAttribute('data-close', '');
  setI18nText(close, 'common.later');
  const submit = document.createElement('button');
  submit.type = 'button';
  submit.className = 'detail-action';
  submit.setAttribute('data-import', '');
  setI18nText(submit, 'ifcImport.submit');
  actions.append(close, submit);

  body.append(title, layerNote, layerWrap, sourceLabel, preview, fieldset, dupNote, problem, actions);
  dialog.append(body);
  document.body.append(dialog);
  let elements = [];
  let candidates = [];
  let checked = new Set();
  let availableLayers = [];

  function bindElements(nextElements) {
    elements = nextElements || [];
    candidates = scanIfcCandidateKeys(elements);
    checked = new Set(candidates.some(({ key }) => key === 'Description') ? ['Description'] : []);
    source.replaceChildren(...candidates.map(({ key, pct }) => new Option(`${key} (${pct}%)`, key)));
    source.dispatchEvent(new Event('change'));
    filter.value = '';
    problem.hidden = true;
    renderFields();
  }

  function renderFields() {
    const query = filter.value.trim().toLowerCase();
    fields.replaceChildren();
    for (const { key, samples } of candidates) {
      if (!key.toLowerCase().includes(query)) continue;
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = checked.has(key);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) checked.add(key);
        else checked.delete(key);
      });
      label.title = samples[0] || '';
      label.append(checkbox, document.createTextNode(key));
      fields.append(label);
    }
  }

  function setFormat(key) {
    const layer = availableLayers.find(item=>item.key === key);
    const formats = [...new Set(availableLayers.map(item=>item.format).filter(Boolean))].sort().join(t('ifcImport.and'));
    const format = layer?.format || formats || t('ifcImport.fallback');
    dialog.querySelector('#ifc-import-title').textContent = t('ifcImport.title', { format });
    dialog.querySelector('[data-layer-label]').textContent = t('ifcImport.layer', { format: formats || t('ifcImport.fallback') });
  }
  layerSelect.addEventListener('change', () => {
    setFormat(layerSelect.value);
    const key = layerSelect.value;
    if (key === '__all__') {
      const merged = new Map();
      for (const layer of availableLayers) {
        for (const el of layer.elements) merged.set(el.guid, el);
      }
      bindElements([...merged.values()]);
    } else {
      const pickedLayer = availableLayers.find((layer) => layer.key === key);
      bindElements(pickedLayer ? pickedLayer.elements : []);
    }
  });
  source.addEventListener('change', () => {
    const selected = candidates.find(({ key }) => key === source.value);
    preview.textContent = selected
      ? t('ifcImport.filledSummary', { filled: selected.filled.toLocaleString('ru'), total: elements.length.toLocaleString('ru'), samples: selected.samples.join(' · ') })
      : '';
  });
  filter.addEventListener('input', renderFields);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    if (close.disabled) event.preventDefault();
  });
  dialog.addEventListener('close', () => { elements = []; availableLayers = []; });

  submit.addEventListener('click', async () => {
    submit.disabled = close.disabled = true;
    problem.hidden = true;
    try {
      const grouped = new Map();
      for (const el of elements) {
        const code = exactTagKey(String(extractIfcFieldValue(el, source.value)));
        if (!code) continue;
        if (!grouped.has(code)) {
          grouped.set(code, {
            code, ifcName: el.name, ifcClass: el.ifcClass, storey: el.storey,
            globalIds: [], attributes: Object.create(null)
          });
        }
        const row = grouped.get(code);
        for (const [key,field] of [['module','EDWall.Module'],['discipline','EDWall.Discipline']]) {
          const value=el.psets?.[field] || '';
          row[key]=row.globalIds.length && row[key]!==value ? '' : value;
        }
        row.globalIds.push(el.guid);
        for (const attr of checked) {
          const value = extractIfcFieldValue(el, attr);
          if (value && !Object.hasOwn(row.attributes, attr)) row.attributes[attr] = String(value);
        }
      }
      const result = await write('/api/ifc/import', 'POST', { items: [...grouped.values()] });
      await onImported();
      dialog.close();
      toaster.show(t('ifcImport.addedSummary', { added: result.added, linked: result.linked }) +
        (result.conflicts ? t('ifcImport.conflictsSaved', { conflicts: result.conflicts }) : ''));
    } catch (error) {
      problem.textContent = error.message;
      problem.hidden = false;
    } finally {
      submit.disabled = close.disabled = false;
    }
  });

  return {
    open(modelName, metadata, { layers = [], selectedKey = '' } = {}) {
      if (dialog.open) return;
      const validLayers = (layers || []).filter((layer) => layer?.elements?.length);
      if (!metadata?.length && !validLayers.length) {
        toaster.show(t('ifcImport.enableLayer'));
        return;
      }
      availableLayers = validLayers;
      setFormat(selectedKey);
      if (validLayers.length > 1) {
        const allMap = new Map();
        for (const layer of validLayers) {
          for (const el of layer.elements) allMap.set(el.guid, el);
        }
        layerWrap.hidden = false;
        layerNote.hidden = true;
        layerSelect.replaceChildren(
          ...validLayers.map((layer) => new Option(`${layer.name} (${layer.elements.length.toLocaleString('ru')})`, layer.key)),
          new Option(t('ifcImport.allLayers', { count: allMap.size.toLocaleString('ru') }), '__all__')
        );
        const initialKey = selectedKey && validLayers.some((layer) => layer.key === selectedKey)
          ? selectedKey
          : '__all__';
        layerSelect.value = initialKey;
        const initialElements = initialKey === '__all__'
          ? [...allMap.values()]
          : (validLayers.find((layer) => layer.key === initialKey)?.elements || metadata);
        bindElements(initialElements);
      } else {
        layerWrap.hidden = true;
        layerNote.hidden = false;
        layerNote.textContent = modelName || validLayers[0]?.name || t('ifcImport.loadedLayers');
        bindElements(metadata?.length ? metadata : validLayers[0].elements);
      }
      dialog.showModal();
    }
  };
}
