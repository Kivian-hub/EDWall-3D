import { t } from './i18n.js';
export function setupExcelColumnFilters({ getTable, request, reload }) {
  const get = (id) => document.getElementById(id);
  const dialog = get('excel-column-dialog');
  const title = get('excel-column-title');
  const search = get('excel-column-search');
  const list = get('excel-column-values');
  const status = get('excel-column-status');
  const clearAll = get('excel-clear-filters');
  const sortControl = get('excel-column-sort');
  const geometryField = get('excel-column-geometry-field');
  const geometryControl = get('excel-column-geometry');
  let filters = new Map();
  let draft = new Map();
  let activeColumn;
  let sort = null;
  let geometry = '';
  let revision = 0;

  const state = () => ({ filters:[...filters].map(([column, values]) => ({ column, values })), geometry, sort });
  const isActive = () => Boolean(filters.size || geometry || sort);
  function changed() {
    clearAll.hidden = !isActive();
    reload();
  }

  function requestPage(params, geometryChoice = geometry) {
    const active = state();
    active.geometry = geometryChoice;
    const url = '/api/excel-tables/' + getTable().id + '?' + params;
    return active.filters.length || active.geometry || active.sort ? request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(active)
    }) : request(url);
  }

  async function refresh() {
    const current = ++revision;
    const { query } = getTable();
    const params = new URLSearchParams({ column: String(activeColumn), q: query, search: search.value });
    list.replaceChildren();
    const geometryChoice = geometryField.hidden ? geometry : geometryControl.value;
    status.textContent = geometryChoice ? t('excelTables.checking3d') : t('excelColumnFilters.loadingValues');
    try {
      const { values, more } = await requestPage(params, geometryChoice);
      if (current !== revision || !dialog.open) return;
      const items = new Map(values.map(({ value, count }) => [JSON.stringify(value), { value, count }]));
      for (const [key, value] of draft) if (!items.has(key)) items.set(key, { value });
      for (const [key, { value, count }] of items) {
        const label = document.createElement('label');
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = draft.has(key);
        check.setAttribute('aria-label', value == null || value === '' ? t('excelColumnFilters.emptyValue') :
          typeof value === 'boolean' ? (value ? t('valueOrigins.yes') : t('valueOrigins.no')) : String(value));
        check.addEventListener('change', () => {
          if (check.checked) draft.set(key, value);
          else draft.delete(key);
        });
        const text = document.createElement('span');
        text.textContent = check.getAttribute('aria-label');
        label.append(check, text);
        if (count != null) {
          const total = document.createElement('small');
          total.textContent = String(count);
          label.append(total);
        }
        list.append(label);
      }
      status.textContent = more ? t('excelColumnFilters.moreValues') :
        items.size ? '' : t('excelColumnFilters.noValues');
    } catch (error) {
      if (current === revision && dialog.open) status.textContent = error.message;
    }
  }

  search.addEventListener('input', () => void refresh());
  geometryControl.addEventListener('change', () => void refresh());
  get('excel-column-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (draft.size) filters.set(activeColumn, [...draft.values()]);
    else filters.delete(activeColumn);
    if (sortControl.value) sort = { column:activeColumn, direction:sortControl.value };
    else if (sort?.column === activeColumn) sort = null;
    if (!geometryField.hidden) geometry = geometryControl.value;
    dialog.close();
    changed();
  });
  get('excel-column-clear').addEventListener('click', () => {
    filters.delete(activeColumn);
    if (sort?.column === activeColumn) sort = null;
    if (!geometryField.hidden) geometry = '';
    dialog.close();
    changed();
  });
  get('excel-column-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => revision++);
  clearAll.addEventListener('click', () => {
    filters.clear();
    sort = null;
    geometry = '';
    changed();
  });

  return {
    requestPage,
    state,
    isActive,
    direction(index) { return sort?.column === index ? sort.direction : ''; },
    restore(saved) {
      filters = new Map(saved.filters.map(({ column, values }) => [column, values]));
      sort = saved.sort;
      geometry = saved.geometry;
      clearAll.hidden = !isActive();
    },
    button(column, index) {
      const button = document.createElement('button');
      button.className = 'excel-filter-button';
      button.type = 'button';
      const direction = sort?.column === index ? sort.direction : '';
      button.textContent = column.label + (direction ? (direction === 'asc' ? ' ↑' : ' ↓') : '');
      button.setAttribute('aria-label', t('excelColumnFilters.filterColumn', { label: column.label }));
      button.setAttribute('aria-pressed', String(filters.has(index) || Boolean(direction) || Boolean(column.isTag && geometry)));
      button.addEventListener('click', () => {
        activeColumn = index;
        draft = new Map((filters.get(index) ?? []).map((value) => [JSON.stringify(value), value]));
        title.textContent = t('excelColumnFilters.filterTitle', { label: column.label });
        geometryField.hidden = !column.isTag;
        geometryControl.value = geometry;
        sortControl.value = direction;
        search.value = '';
        dialog.showModal();
        void refresh();
      });
      return button;
    },
    reset() {
      filters = new Map();
      sort = null;
      geometry = '';
      clearAll.hidden = true;
      if (dialog.open) dialog.close();
    }
  };
}
