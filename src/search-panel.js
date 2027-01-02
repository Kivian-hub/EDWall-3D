import { onLanguageChange, t } from './i18n.js';
import { geometryFacetLabels, ruleFields, ruleOperators, searchFacetFields } from '../core/dataset/rule-fields.mjs';
import { geometryRulePredicate } from '../core/catalog/tag-search.mjs';

export function setupSearchPanel({ read, write, refresh, openRules, confirmDelete, notify, canSave, hasGeometry }) {
  const get = (id) => document.getElementById(id);
  const input = get('search');
  const filters = get('search-facet-fields');
  const refinements = get('search-refinements');
  const feedback = get('exact-search-feedback');
  const status = get('exact-search-status');
  const retry = get('search-retry');
  const rulesButton = get('search-conditions');
  const save = get('search-save');
  const saved = get('saved-searches');
  const list = get('saved-search-list');
  const dialog = get('save-search-dialog');
  const form = get('save-search-form');
  const name = get('save-search-name');
  const error = get('save-search-error');
  const cancel = get('save-search-cancel');
  const submit = get('save-search-submit');
  const selects = new Map();
  let tags;
  let facets = {};
  let rules = [];
  let match = 'all';
  let codes;
  let geometryRules = [];
  let pending = false;
  let failure = '';
  let revision = 0;
  let savedRevision = 0;
  let lastResult = null;

  function showResult(state) {
    lastResult = state;
    const { searching, count, total, nwd } = state;
    feedback.hidden = !searching;
    save.hidden = !canSave || !searching;
    retry.hidden = !failure;
    if (state.ranking) {
      status.textContent = t('main.searchingProject');
      return;
    }
    const message = failure || (pending ? t('searchPanel.applying') : t('searchPanel.tagCount', { count, total }));
    const summary = !pending && !failure && active() && nwd ? message + t('searchPanel.registryFilters') : message;
    if (status.textContent !== summary) status.textContent = summary;
  }

  function button(label, action, className = 'secondary-action') {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = className;
    control.textContent = label;
    control.addEventListener('click', action);
    return control;
  }

  function facetValue(tag, field) {
    if (field !== 'geometry') return tag[field];
    const linked = hasGeometry(tag);
    if (linked === undefined) return undefined;
    return linked ? 'linked' : 'missing';
  }
  const facetLabel = (field, value) => field === 'geometry' ? geometryFacetLabels[value] : value;
  const active = () => Boolean(rules.length || Object.keys(facets).length);

  function updateOptions() {
    for (const [field, select] of selects) {
      const values = field === 'geometry' ? Object.keys(geometryFacetLabels)
        : [...new Set(tags.map(tag => facetValue(tag, field)).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
      if (facets[field] && !values.includes(facets[field])) values.push(facets[field]);
      select.replaceChildren(new Option(t('searchPanel.anyValue'), ''),
        ...values.map(value => new Option(facetLabel(field, value), value)));
      select.value = facets[field] || '';
      select.disabled = !values.length;
      select.parentElement.hidden = select.disabled;
    }
  }

  for (const field of searchFacetFields) {
    const label = document.createElement('label');
    const caption = document.createElement('span');
    const select = document.createElement('select');
    caption.id = 'search-facet-label-' + field;
    caption.textContent = ruleFields[field];
    select.setAttribute('aria-labelledby', caption.id);
    label.append(caption, select);
    label.hidden = true;
    filters.append(label);
    selects.set(field, select);
    select.disabled = true;
    select.addEventListener('change', () => {
      if (select.value) facets[field] = select.value;
      else delete facets[field];
      updateRefinements();
      refresh();
    });
  }

  function updateRefinements() {
    const facetCount = Object.keys(facets).length;
    const count = get('search-facet-count');
    count.textContent = facetCount || '';
    count.hidden = !facetCount;
    const ruleCount = get('search-rule-count');
    ruleCount.textContent = rules.length || '';
    ruleCount.hidden = !rules.length;
    refinements.replaceChildren();
    refinements.hidden = !active();

    function addChip(text, label, remove) {
      const chip = button(text + ' ×', () => {
        remove();
        const next = refinements.querySelector('button');
        (next ?? input).focus();
      }, 'filter-chip');
      chip.setAttribute('aria-label', label + ' ' + text);
      refinements.append(chip);
    }

    for (const [field, value] of Object.entries(facets)) {
      addChip(ruleFields[field] + ' — ' + facetLabel(field, value), t('searchPanel.removeFilter'), () => {
        delete facets[field];
        selects.get(field).value = '';
        updateRefinements();
        refresh();
      });
    }
    for (const [index, { field, op = 'eq', value }] of rules.entries()) {
      if (index) {
        const join = document.createElement('span');
        join.textContent = match === 'any' ? t('searchPanel.or') : t('searchPanel.and');
        refinements.append(join);
      }
      addChip(ruleFields[field] + ' ' + ruleOperators[op] + ' ' + value, t('searchPanel.removeCondition'), () => {
        rules = rules.filter((_, position) => position !== index);
        updateRefinements();
        void loadRules();
      });
    }
  }

  async function loadRules() {
    const request = ++revision;
    const registryRules = rules.filter(({ field }) => field !== 'geometry');
    geometryRules = rules.filter(({ field }) => field === 'geometry').map(geometryRulePredicate);
    pending = Boolean(registryRules.length);
    failure = '';
    codes = undefined;
    refresh();
    if (!pending) return;
    try {
      const result = await write('/api/tag-query', 'POST', { rules: registryRules, match });
      if (request === revision) codes = new Set(result.codes);
    } catch (cause) {
      if (request === revision) failure = cause.message;
    } finally {
      if (request === revision) {
        pending = false;
        refresh();
      }
    }
  }

  function reset() {
    revision++;
    facets = {};
    rules = [];
    match = 'all';
    codes = undefined;
    geometryRules = [];
    failure = '';
    pending = false;
    input.value = '';
    for (const select of selects.values()) select.value = '';
    updateRefinements();
    input.dispatchEvent(new Event('input'));
  }

  function restore(criteria) {
    input.value = criteria.query;
    facets = { ...criteria.facets };
    rules = criteria.rules;
    match = criteria.match;
    updateOptions();
    updateRefinements();
    void loadRules();
    input.dispatchEvent(new Event('input'));
  }

  function renderSaved(searches) {
    list.replaceChildren();
    if (!searches.length) {
      list.textContent = t('searchPanel.noSavedSearches');
      return;
    }
    for (const { id, name, criteria } of searches) {
      const row = document.createElement('div');
      row.className = 'saved-search-row';
      const apply = button(name, () => restore(criteria), 'set-button');
      const remove = button('×', async () => {
        if (!await confirmDelete(name)) return;
        try {
          await read('/api/saved-searches/' + id, { method: 'DELETE' });
          await loadSaved();
          saved.querySelector('summary').focus();
        } catch (cause) {
          notify(cause.message);
        }
      });
      remove.setAttribute('aria-label', t('searchPanel.deleteSearch', { name }));
      row.append(apply, remove);
      list.append(row);
    }
  }

  async function loadSaved() {
    const request = ++savedRevision;
    list.textContent = t('searchPanel.loading');
    try {
      const { searches } = await read('/api/saved-searches');
      if (request === savedRevision) renderSaved(searches);
    } catch (cause) {
      if (request === savedRevision) list.textContent = cause.message;
    }
  }

  saved.hidden = !canSave;
  saved.addEventListener('toggle', () => { if (saved.open) void loadSaved(); });
  get('search-clear').addEventListener('click', () => {
    reset();
    input.focus();
  });
  retry.addEventListener('click', () => void loadRules());
  onLanguageChange(() => {
    for (const [field, label] of Object.entries(ruleFields)) {
      const caption = get('search-facet-label-' + field);
      if (caption) caption.textContent = label;
    }
    if (tags) updateOptions();
    if (lastResult) showResult(lastResult);
  });
  rulesButton.addEventListener('click', () => openRules(rules, undefined, match, (next, _, how) => {
    rules = next;
    match = how;
    updateRefinements();
    void loadRules();
  }));
  save.addEventListener('click', () => {
    form.reset();
    error.hidden = true;
    dialog.showModal();
    name.focus();
  });
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => { if (submit.disabled) event.preventDefault(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    cancel.disabled = submit.disabled = true;
    error.hidden = true;
    try {
      await write('/api/saved-searches', 'POST', {
        name: name.value, criteria: { query: input.value.trim(), facets, rules, match }
      });
      dialog.close();
      if (saved.open) await loadSaved();
      else saved.open = true;
    } catch (cause) {
      error.textContent = cause.message;
      error.hidden = false;
    } finally {
      cancel.disabled = submit.disabled = false;
    }
  });

  return {
    active,
    includesModelOnly: () => !rules.length && Object.entries(facets).every(([field, value]) =>
      field === 'geometry' && value === 'linked'),
    waiting: () => pending || Boolean(failure),
    accepts(tag) {
      if (pending || failure || !Object.entries(facets).every(([field, value]) => facetValue(tag, field) === value)) {
        return false;
      }
      if (!rules.length) return true;
      const linked = hasGeometry(tag);
      return match === 'any'
          ? Boolean(codes?.has(tag.code)) || (linked !== undefined && geometryRules.some(test => test(linked)))
          : (!codes || codes.has(tag.code)) && geometryRules.every(test => linked !== undefined && test(linked));
    },
    setRegistry(next) {
      tags = next;
      rulesButton.disabled = false;
      updateOptions();
      if (rules.length) void loadRules();
    },
    reset,
    changeProject() {
      reset();
      savedRevision++;
      saved.open = false;
      list.replaceChildren();
    },
    showResult
  };
}
