import { button, element, nwdNodeIcon, treeEyeIcon } from './dom-helpers.js';
import { setI18nAriaLabel, setI18nText, t } from '../i18n.js';

const fold = value => String(value ?? '').trim().toLowerCase();
const includes = (value, query) => fold(value).includes(fold(query));
function hasProperty(values, name, query, prefix = '') {
  return Object.entries(values ?? {}).some(([key, value]) => {
    const path = prefix + key;
    if (value && typeof value === 'object' && !Array.isArray(value) && !Object.hasOwn(value, 'value')) {
      return hasProperty(value, name, query, path + '.');
    }
    return (fold(key) === name || fold(path) === name) && includes(value?.value ?? value, query);
  });
}

export function matchesTreeAttribute(filter, meta, tag) {
  if (!filter) return true;
  const { field, value, property } = filter;
  if (field === 'name') return includes(meta?.name, value);
  if (field === 'class') return includes(meta?.ifcClass, value);
  if (field === 'category') return includes(tag?.category, value);
  if (field === 'tag') return includes(tag?.code || meta?.tag, value);
  const fields = { Storey: meta?.storey, System: meta?.system, Description: meta?.description,
    ObjectType: meta?.objectType, Discipline: tag?.discipline, Module: tag?.module };
  return [fields, meta?.psets, tag?.attributes, tag?.excelAttributes].some(values =>
    hasProperty(values, fold(property), value));
}

export function modelBranches(elements, filter, tagFor) {
  const root = new Map();
  for (const meta of elements) {
    const tag = tagFor(meta.guid);
    if (!matchesTreeAttribute(filter, meta, tag)) continue;
    const name = meta.name || tag?.code || meta.tag || meta.ifcClass || meta.guid;
    const path = meta.hierarchy?.length ? meta.hierarchy : [[meta.guid, name, meta.ifcClass]];
    let children = root;
    let node;
    for (const [id, label, type] of path) {
      if (!children.has(id)) children.set(id, { id, name: label || String(id), type, children: new Map() });
      node = children.get(id);
      children = node.children;
    }
    node.guid = meta.guid;
    node.type = meta.ifcClass || node.type;
  }
  return root;
}

function geometryIn(node) {
  const ids = [];
  const remaining = [node];
  while (remaining.length) {
    const next = remaining.pop();
    if (next.guid) ids.push(next.guid);
    for (const child of next.children.values()) remaining.push(child);
  }
  return ids;
}

export function createModelHierarchy(ctx, actions) {
  const form = ctx.get('model-tree-filter');
  const field = ctx.get('model-filter-field');
  const input = ctx.get('model-filter-value');
  const propertyInput = ctx.get('model-filter-property');
  const indicator = ctx.get('model-filter-applied');
  const views = new Map();
  let filter;

  field.addEventListener('change', () => {
    const custom = field.value === 'property';
    propertyInput.closest('label').hidden = !custom;
    propertyInput.required = custom;
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim();
    const property = propertyInput.value.trim();
    filter = value && (field.value !== 'property' || property) ? { field: field.value, value, property } : undefined;
    updateIndicator();
    ctx.renderTree();
  });
  ctx.get('model-filter-clear').addEventListener('click', () => {
    resetFilter();
    ctx.renderTree();
    input.focus();
  });
  function updateIndicator() {
    indicator.hidden = !filter;
    if (filter) setI18nText(indicator, 'modelTree.applied', { field: filter.field === 'property'
      ? filter.property : t('modelTree.' + filter.field), value: filter.value });
  }
  function resetFilter() {
    filter = undefined;
    input.value = '';
    propertyInput.value = '';
    updateIndicator();
  }

  function renderLayer(view, title) {
    const heading = element('div', undefined, 'nwd-heading');
    const body = element('div', undefined, 'nwd-root');
    const arrow = element('span', undefined, 'nwd-model-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    const toggle = button(undefined, 'nwd-model-toggle', () => {
      view.open = !view.open;
      update();
    });
    function update() {
      toggle.setAttribute('aria-expanded', String(view.open));
      body.hidden = !view.open;
    }
    const label = element('span', title, 'nwd-model-title');
    label.setAttribute('translate', 'no');
    toggle.append(arrow, nwdNodeIcon('partition'), label);
    heading.append(toggle);
    const scroll = element('div', undefined, 'nwd-model-body');
    scroll.append(body);
    view.section.replaceChildren(heading, scroll);
    update();
    if (view.branch.size) {
      if (view.filter) setI18nText(body.appendChild(element('p', undefined, 'tree-empty')),
        'modelTree.matchCount', { count: geometryIn({ children: view.branch }).length });
      appendPage(view, body, [...view.branch.values()]);
    } else setI18nText(body.appendChild(element('p', undefined, 'tree-empty')), 'modelTree.noMatches');
  }

  function appendPage(view, container, nodes, offset = 0) {
    const end = Math.min(offset + 150, nodes.length);
    for (let i = offset; i < end; i++) appendRow(view, container, nodes[i]);
    if (end < nodes.length) {
      const more = button(undefined, 'secondary-action nwd-more', () => {
        more.remove();
        appendPage(view, container, nodes, end);
        sync();
      });
      setI18nText(more, 'nwdWorkspace.showMore');
      container.append(more);
    }
  }

  function appendRow(view, container, node) {
    const wrap = element('div', undefined, 'nwd-branch');
    const row = element('div', undefined, 'nwd-row model-hierarchy-row');
    const children = element('div', undefined, 'nwd-children');
    children.hidden = true;
    const list = [...node.children.values()];
    let materialized = false;
    const toggle = list.length ? button(undefined, 'tree-toggle nwd-exp', () => expand(children.hidden))
      : element('span', undefined, 'nwd-exp-placeholder');
    function expand(open) {
      children.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      setI18nAriaLabel(toggle, open ? 'modelTree.collapse' : 'modelTree.expand', { name: node.name });
      if (open && !materialized) {
        materialized = true;
        appendPage(view, children, list);
        sync();
      }
    }
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    setI18nAriaLabel(checkbox, 'nwdWorkspace.addToSelection', { name: node.name });
    checkbox.addEventListener('change', () => actions.check(geometryIn(node), checkbox.checked));
    const check = element('label', undefined, 'tag-check');
    check.append(checkbox);
    const name = button(undefined, 'tag-button nwd-name', (event) => {
      const mods = { ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey };
      const open = () => node.guid && !list.length ? ctx.chooseGeometry(node.guid, mods) : actions.select(geometryIn(node), mods);
      if (mods.ctrlKey || mods.metaKey || mods.shiftKey) void open();
      else void ctx.navigateFromCatalog(open, { section: 'tree', trigger: event.currentTarget });
    });
    const caption = element('span', node.name);
    caption.setAttribute('translate', 'no');
    name.append(nwdNodeIcon(list.length ? 'group' : 'element'), caption);
    if (node.type) name.title = node.name + ' (' + node.type + ')';
    const eye = button(undefined, 'secondary-action nwd-geometry', () => actions.visibility(view.key, geometryIn(node)));
    eye.append(treeEyeIcon());
    row.append(toggle, check, name, eye);
    wrap.append(row, children);
    container.append(wrap);
    view.rows.set(node, { row, checkbox, eye });
    if (list.length) expand(view.openPath.has(node));
  }

  function sync() {
    if (ctx.catalogSection !== 'tree' || !views.size) return;
    const picked = new Set(ctx.selectedGeometryIds());
    const visible = new Map((ctx.viewer?.getLoadedModels() ?? []).map(layer => [layer.key, layer.visible]));
    for (const view of views.values()) {
      // Aggregate each rendered branch only when selection or visibility changes.
      for (const [node, { row, checkbox, eye }] of view.rows) {
        const ids = geometryIn(node);
        const selected = ids.filter(id => picked.has(id)).length;
        const shown = ids.filter(id => actions.visible(view.key, id, visible.get(view.key))).length;
        checkbox.checked = Boolean(selected && selected === ids.length);
        checkbox.indeterminate = Boolean(selected && selected < ids.length);
        row.dataset.selected = String(Boolean(selected));
        row.dataset.hidden = String(!shown);
        eye.setAttribute('aria-pressed', shown === ids.length ? 'true' : shown ? 'mixed' : 'false');
        setI18nAriaLabel(eye, shown ? 'modelTree.hide' : 'modelTree.show', { name: node.name });
      }
    }
  }

  function render(host, renderNative) {
    const native = new Map([...ctx.nwdTreeViews.values()].map(view => [view.session.modelKey, view]));
    const models = (ctx.viewer?.getLoadedModels() ?? []).filter(layer => !ctx.cachedNavigationLayers.has(layer.key));
    const ordinary = new Set(models.filter(({ key }) => !native.has(key)).map(({ key }) => key));
    for (const key of views.keys()) if (!ordinary.has(key)) views.delete(key);
    const sections = new Set();
    for (const { key } of models) {
      if (native.has(key)) {
        const view = native.get(key);
        renderNative(view, filter);
        sections.add(view.section);
        host.append(view.section);
        continue;
      }
      const revision = ctx.viewer.getModelTreeRevision(key);
      const registry = filter ? ctx.tags : null;
      let view = views.get(key);
      if (!view || view.revision !== revision || view.filter !== filter || view.registry !== registry) {
        const branch = modelBranches(ctx.viewer.getAllElementsMeta(key), filter, id => ctx.tagByGuid.get(id));
        const openPath = new Set();
        if (filter) {
          let node = branch.values().next().value;
          while (node && !node.guid && node.children.size) {
            openPath.add(node);
            node = node.children.values().next().value;
          }
        }
        view = { key, revision, filter, registry, branch, openPath, open: Boolean(filter) || (view?.open ?? true), rows: new Map(),
          section: element('section', undefined, 'tree-group model-hierarchy nwd-section') };
        views.set(key, view);
        const model = ctx.availableModels.find(item => item.url === key);
        renderLayer(view, model?.name || decodeName(key));
      }
      if (!view.branch.size && !filter) continue;
      sections.add(view.section);
      host.append(view.section);
    }
    for (const view of native.values()) {
      if (sections.has(view.section)) continue;
      renderNative(view, filter);
      sections.add(view.section);
      host.append(view.section);
    }
    form.hidden = !sections.size;
    if (!sections.size) {
      setI18nText(host.appendChild(element('p', undefined, 'tree-empty')), 'modelTree.empty');
    }
    updateIndicator();
    sync();
  }
  return { render, sync, reset() { views.clear(); resetFilter(); } };
}

function decodeName(url) {
  const filename = url.split('?')[0].split('/').pop();
  try { return decodeURIComponent(filename); }
  catch { return filename; }
}
