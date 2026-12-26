import { ruleFields, ruleOperators } from '../core/dataset/rule-fields.mjs';
import { t } from './i18n.js';

export function setupRuleEditor({ onApply, getSuggestions }) {
  const get = (id) => document.getElementById(id);
  const dialog = get('rule-dialog');
  const list = get('rule-list');
  const add = get('rule-add');
  const cancel = get('rule-cancel');
  const submit = get('rule-submit');
  const error = get('rule-error');
  const matchSelect = get('rule-match');
  let suggestionsBar = get('rule-suggestions');
  if (!suggestionsBar) {
    suggestionsBar = document.createElement('div');
    suggestionsBar.id = 'rule-suggestions';
    suggestionsBar.className = 'rule-suggestions';
    suggestionsBar.hidden = true;
    list.after(suggestionsBar);
  }
  let set;
  let apply = onApply;
  let busy = false;
  let allSuggestions = {};
  let activeInput;

  function renderSuggestions(field, targetInput) {
    activeInput = targetInput;
    const values = field === 'geometry' ? [t('rules.with3d'), t('rules.without3d')] : (allSuggestions[field] ?? []);
    if (!values.length) {
      suggestionsBar.hidden = true;
      suggestionsBar.replaceChildren();
      return;
    }
    suggestionsBar.hidden = false;
    const label = document.createElement('span');
    label.className = 'rule-sug-label';
    label.textContent = t('rules.suggestions', { field: ruleFields[field] });
    const maxVisible = 6;
    const makeChip = (val) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'filter-chip';
      chip.textContent = val;
      chip.addEventListener('click', () => {
        if (!activeInput) return;
        activeInput.value = val;
        activeInput.focus();
      });
      return chip;
    };
    const chips = values.slice(0, maxVisible).map(makeChip);
    if (values.length > maxVisible) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'filter-chip';
      moreBtn.textContent = t('rules.more', { count: values.length - maxVisible });
      moreBtn.addEventListener('click', () => {
        moreBtn.replaceWith(...values.slice(maxVisible, 20).map(makeChip));
      });
      chips.push(moreBtn);
    }
    suggestionsBar.replaceChildren(label, ...chips);
  }

  function labelRows() {
    const rows = [...list.children];
    for (const [index, row] of rows.entries()) {
      const number = index + 1;
      const selects = row.querySelectorAll('select');
      selects[0].setAttribute('aria-label', t('rules.fieldAria', { number }));
      selects[1].setAttribute('aria-label', t('rules.operatorAria', { number }));
      row.querySelector('input').setAttribute('aria-label', t('rules.valueAria', { number }));
      const remove = row.querySelector('button');
      remove.setAttribute('aria-label', t('rules.removeAria', { number }));
      remove.disabled = rows.length === 1;
    }
    add.disabled = rows.length >= 12;
  }

  function append({ field = 'category', op = 'eq', value = '' } = {}) {
    const row = document.createElement('div');
    row.className = 'rule-row';
    const select = document.createElement('select');
    select.replaceChildren(...Object.entries(ruleFields).map(([key, label]) => new Option(label, key)));
    select.value = field;

    const opSelect = document.createElement('select');
    opSelect.className = 'rule-op';
    opSelect.replaceChildren(...Object.entries(ruleOperators).map(([key, label]) => new Option(label, key)));
    opSelect.value = op || 'eq';

    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.placeholder = field === 'geometry' ? t('rules.geometryPlaceholder') : t('rules.valuePlaceholder');
    input.required = true;
    input.maxLength = 150;
    select.addEventListener('change', () => {
      input.placeholder = select.value === 'geometry' ? t('rules.geometryPlaceholder') : t('rules.valuePlaceholder');
      renderSuggestions(select.value, input);
    });
    input.addEventListener('focus', () => renderSuggestions(select.value, input));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary-action';
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      row.remove();
      labelRows();
      (list.querySelector('input') ?? add).focus();
    });
    row.append(select, opSelect, input, remove);
    list.append(row);
    labelRows();
    return input;
  }

  add.addEventListener('click', () => append().focus());
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  get('rule-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const rows = [...list.children];
    const rules = [];
    for (const row of rows) {
      const [fieldSel, opSel] = row.querySelectorAll('select');
      const input = row.querySelector('input');
      const trimmed = input.value.trim();
      if (!trimmed) {
        error.textContent = t('rules.emptyValue');
        error.hidden = false;
        input.focus();
        return;
      }
      const item = { field: fieldSel.value, value: trimmed };
      if (opSel.value && opSel.value !== 'eq') item.op = opSel.value;
      rules.push(item);
    }
    const match = matchSelect?.value === 'any' ? 'any' : 'all';
    busy = true;
    submit.disabled = true;
    cancel.disabled = true;
    error.hidden = true;
    try {
      await apply(rules, set, match);
      dialog.close();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      busy = false;
      submit.disabled = false;
      cancel.disabled = false;
    }
  });

  return function open(rules, editing, match = 'all', applyOverride = onApply) {
    set = editing;
    apply = applyOverride;
    error.hidden = true;
    allSuggestions = getSuggestions?.() ?? {};
    if (matchSelect) {
      matchSelect.value = match;
      matchSelect.disabled = Boolean(set);
    }
    get('rule-note').textContent = set
      ? t('rules.editingSet', { name: set.name })
      : t('rules.intro');
    submit.textContent = set ? t('rules.saveConditions') : t('rules.apply');
    list.replaceChildren();
    for (const rule of rules?.length ? rules : [{}]) append(rule);
    dialog.showModal();
    const firstInput = list.querySelector('input');
    firstInput.focus();
    renderSuggestions(list.querySelector('select').value, firstInput);
  };
}
