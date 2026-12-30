import { setI18nText, t } from '../i18n.js';
import { resultBadge } from '../project-search.js';
import { isNwdMemoryError } from '../nwd-geometry-budget.js';
import { button, element, nwdNodeIcon, treeEyeIcon } from './dom-helpers.js';

export function createNwdGeometryTree({
  ctx, updateNwdTreeMeta, isCurrentNwdView, refreshCheckedNwd, selectNwdLocation,
  readNwdTreePage, toggleNwdSelection, registryNwdGuids
}) {
  function nwdGeometryRows(view) {
    return [...view.rows.values(), ...(view.searchResults?.rows.values() ?? [])];
  }

  function setNwdGeometryBusy(view, busy) {
    view.busy = busy;
    if (busy) view.root.setAttribute('aria-busy', 'true');
    else view.root.removeAttribute('aria-busy');
    for (const row of nwdGeometryRows(view)) row.paint();
  }

  async function refreshNwdGeometryRows(view, extraNodes = []) {
    updateNwdTreeMeta(view);
    const updatedNodes = [...extraNodes, ...nwdGeometryRows(view).map((row) => row.node)];
    const states = await ctx.viewer.nwdStates(view.session, [...new Set(updatedNodes.map(({ id }) => id))]);
    if (!isCurrentNwdView(view)) return;
    const byId = new Map(states.map((state) => [state.id, state]));
    for (const node of updatedNodes) Object.assign(node, byId.get(node.id));
    for (const row of nwdGeometryRows(view)) row.paint();
  }

  function warnIncomplete(view, node) {
    view.incompleteNode = node;
    const params = {
      name: node.name, loaded: ctx.nwdNumber.format(node.loadedCount), total: ctx.nwdNumber.format(node.totalCount)
    };
    setI18nText(view.loadWarning, 'nwdWorkspace.incompleteGeometry', params);
    view.loadWarning.hidden = false;
    ctx.toaster.show(t('nwdWorkspace.incompleteGeometry', params));
  }

  function eyeLoadsBranch(view, node) {
    return !node.loadedCount || (node.loadedCount < node.totalCount && !view.enabledRoots.has(node.id));
  }

  async function changeNwdGeometry(view, node) {
    if (ctx.clearingScene || view.busy || !isCurrentNwdView(view)) return;
    const turnOn = eyeLoadsBranch(view, node);
    if (turnOn) {
      ctx.selectionStatus.textContent = node.totalCount
        ? t('tree.branch.progress', { current: node.loadedCount, total: node.totalCount })
        : t('nwdWorkspace.loadingGeometry');
    }
    setNwdGeometryBusy(view, true);
    try {
      const target = { subtree: node.id };
      if (turnOn) {
        let loaded = node.loadedCount;
        // A simplified mesh can free budget after a batch is committed.
        // Keep loading on the same click until the branch is complete or stalls.
        while (isCurrentNwdView(view)) {
          const stats = await ctx.viewer.loadNwdGeometry(view.session, target);
          if (!isCurrentNwdView(view) || stats?.memoryLimited) break;
          const [state] = await ctx.viewer.nwdStates(view.session, [node.id]);
          if (!state || state.loadedCount <= loaded || state.loadedCount === state.totalCount ||
              view.session.loadedTriangles >= view.session.branchCap) break;
          loaded = state.loadedCount;
          ctx.selectionStatus.textContent = t('tree.branch.progress', { current: loaded, total: state.totalCount });
        }
        view.enabledRoots.add(node.id);
      } else {
        await ctx.viewer.unloadNwdGeometry(view.session, target);
        for (const id of view.enabledRoots) if (id >= node.id && id <= node.end) view.enabledRoots.delete(id);
      }
      if (!isCurrentNwdView(view)) return;
      await refreshNwdGeometryRows(view, [node, ...(ctx.activeNwd?.view === view ? [ctx.activeNwd.node] : [])]);
      if (!isCurrentNwdView(view)) return;
      if (turnOn && node.loadedCount < node.totalCount) warnIncomplete(view, node);
      else if (view.incompleteNode && node.id <= view.incompleteNode.id && node.end >= view.incompleteNode.end) {
        view.incompleteNode = undefined;
        view.loadWarning.hidden = true;
      }
      let focus = false;
      const selection = ctx.activeNwd;
      if (selection?.view === view) {
        const { guids } = await ctx.viewer.nwdSelection(view.session, selection.node.id);
        if (!isCurrentNwdView(view)) return;
        if (selection === ctx.activeNwd) {
          focus = turnOn && !selection.guids.length && guids.length > 0;
          selection.guids = guids;
          ctx.renderCard();
        }
      }
      ctx.syncTree();
      ctx.showModel({ focus });
      if (ctx.checkedNwd.size || ctx.checkedSelection?.size) void refreshCheckedNwd({ focus });
    } catch (error) {
      if (isCurrentNwdView(view) && error.name !== 'AbortError') {
        if (turnOn && (error.code === 'NWD_MEMORY' || isNwdMemoryError(error))) warnIncomplete(view, node);
        else ctx.toaster.show(t('nwdWorkspace.toggleGeometryFailed', { message: error.message }));
      }
    } finally {
      if (isCurrentNwdView(view)) setNwdGeometryBusy(view, false);
    }
  }

  function nwdNodeRow(view, node, results) {
    const wrap = element('div', undefined, 'nwd-branch');
    wrap.dataset.nwdId = node.id;
    const row = element('div', undefined, 'nwd-row');
    const kids = element('div', undefined, 'nwd-children');
    kids.hidden = true;
    const name = button(undefined, 'tag-button nwd-name', (event) => {
      const multi = event.ctrlKey || event.metaKey || event.shiftKey;
      const open = () => selectNwdLocation({ session: view.session, nodeId: node.id }, { focus: true, reveal: false, multi });
      if (multi) void open();
      else void ctx.navigateFromCatalog(open, { section: 'tree', trigger: event.currentTarget });
    });
    name.append(nwdNodeIcon(node.kind), element('span', node.name));
    const nodeTitle = node.cls ? node.name + ' (' + node.cls + ')' : node.name;
    if (node.searchMatch) name.classList.add('nwd-search-match');
    let loading;
    let loadedKids = false;
    const exp = node.hasChildren ? button(undefined, 'tree-toggle nwd-exp', () => expand(kids.hidden)) : null;
    function expand(expanded) {
      if (!exp) return;
      kids.hidden = !expanded;
      exp.setAttribute('aria-expanded', String(expanded));
      exp.setAttribute('aria-label', (expanded ? t('nwdWorkspace.collapseLabel') : t('nwdWorkspace.expandLabel')) + node.name);
      if (expanded && !loadedKids && !loading) {
        loading = readNwdTreePage(view, kids, node.id, 0, undefined, results).then((ok) => {
          loadedKids = ok;
          loading = null;
        });
      }
      return loading;
    }
    const marker = element('span', undefined, 'nwd-exp-placeholder');
    marker.setAttribute('aria-hidden', 'true');
    const label = element('label', undefined, 'tag-check');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
      checkbox.setAttribute('aria-label', t('nwdWorkspace.addToSelection', { name: node.name }));
    checkbox.addEventListener('change', () => toggleNwdSelection(view, node, checkbox.checked));
    label.append(checkbox);
    const content = element('div', undefined, 'nwd-label');
    const stateContainer = element('span', undefined, 'tree-row-states');
    content.append(name, stateContainer);
    let badge;
    row.append(exp || marker, label, content);
    expand(false);

    const toggle = node.totalCount ? button(undefined, 'secondary-action nwd-geometry', () => changeNwdGeometry(view, node)) : null;
    if (toggle) {
      toggle.append(treeEyeIcon());
      row.append(toggle);
    }

    let linkedCode, countHint = '';
    function updateHint(code) {
      linkedCode = code;
      ctx.soma.mark(name, code || '');
      const tagHint = code && code !== node.name ? t('nwdWorkspace.tagSuffix', { code }) : '';
      const title = nodeTitle + tagHint + countHint;
      if (name.title !== title) name.title = title;
    }

    function isNodeHidden() {
      if (!node.loadedCount) return false;
      if (node.guid && (view.hidden.has(node.guid) || ctx.hiddenGeometry.has(node.guid))) return true;
      if (linkedCode && ctx.hiddenCodes.has(linkedCode)) return true;
      if (linkedCode) {
        const linkedGuids = [...(ctx.tagsByCode.get(linkedCode)?.geometryIds ?? []), ...registryNwdGuids(linkedCode)]
          .filter((guid) => ctx.viewer?.hasGeometry?.(guid));
        if (linkedGuids.length && linkedGuids.every((guid) => view.hidden.has(guid) || ctx.hiddenGeometry.has(guid))) return true;
      }
      if (ctx.activeNwd?.view === view && ctx.activeNwd.node.id === node.id && ctx.activeNwd.guids.length) {
        const loadedGuids = ctx.activeNwd.guids.filter((guid) => ctx.viewer?.hasGeometry?.(guid));
        if (loadedGuids.length && loadedGuids.every((guid) => view.hidden.has(guid) || ctx.hiddenGeometry.has(guid))) return true;
      }
      return false;
    }

    function paint() {
      if (results && node.searchMatch) {
        const linked = ctx.tagByGuid.get(node.guid) || view.tagByNode.has(node.id) || view.registryGuids?.has(node.guid);
        const kind = node.totalCount ? (linked ? 'linked' : 'model') : 'data';
        if (badge?.dataset.kind !== kind) {
          const next = resultBadge(kind);
          if (badge) badge.replaceWith(next);
          else content.append(next);
          badge = next;
        }
      }
      const isSelected = name.getAttribute('aria-current') === 'true' || checkbox.checked;
      const isHidden = isNodeHidden();
      const isUnloaded = node.totalCount > 0 && node.loadedCount === 0;
      const isNoLink = (node.totalCount === 0 && !node.hasChildren) || (ctx.tags.length > 0 && !node.hasChildren && !linkedCode);
      row.dataset.selected = String(isSelected);
      row.dataset.hidden = String(isHidden);
      row.dataset.unloaded = String(isUnloaded);
      row.dataset.noLink = String(isNoLink);
      const statePills = [];
      const stateLabels = [];
      const addPill = (cls, key) => {
        const text = t(key);
        const pill = element('span', text, 'tree-state-pill ' + cls);
        pill.dataset.state = cls.replace(/^is-/, '');
        statePills.push(pill);
        stateLabels.push(text);
      };
      if (isSelected) addPill('is-selected', 'tree.selected');
      if (isHidden) addPill('is-hidden', 'tree.hidden');
      if (isUnloaded) addPill('is-unloaded', 'tree.unloaded');
      if (node.loadedCount > 0 && node.loadedCount < node.totalCount) addPill('is-partial', 'nwdWorkspace.incomplete');
      if (isNoLink) addPill('is-unlinked', 'registry.link.none');
      stateContainer.replaceChildren(...statePills);

      const summary = node.hasChildren && node.totalCount
        ? t('nwdWorkspace.loadedElementsSummary', { loaded: ctx.nwdNumber.format(node.loadedCount), total: ctx.nwdNumber.format(node.totalCount) })
        : '';
      countHint = summary ? '\n' + summary : '';
      const descParts = [...stateLabels, ...(summary ? [summary] : [])];
      if (descParts.length) name.setAttribute('aria-description', descParts.join(' · '));
      else name.removeAttribute('aria-description');
      if (toggle && summary) toggle.setAttribute('aria-description', summary);
      updateHint(linkedCode);
      if (!toggle) return;
      const loads = eyeLoadsBranch(view, node);
      const action = (loads ? t('nwdWorkspace.enableVerb') : t('nwdWorkspace.disableVerb')) +
        (node.hasChildren ? t('nwdWorkspace.branchNoun') : t('nwdWorkspace.elementNoun')) + node.name;
      const state = !node.loadedCount ? 'false' : node.loadedCount === node.totalCount ? 'true' : 'mixed';
      toggle.disabled = view.busy;
      toggle.setAttribute('aria-label', action);
      toggle.setAttribute('aria-pressed', state);
      toggle.dataset.loadAction = loads ? t('tree.branch.load', { name: node.name }) : t('tree.branch.unload', { name: node.name });
      toggle.title = toggle.dataset.loadAction + (loads ? t('nwdWorkspace.showOnModelHint') : t('nwdWorkspace.unloadHint')) + countHint;
    }
    const entry = { node, name, checkbox, paint, updateHint, expand, wrap, kids };
    paint();
    wrap.append(row, kids);
    return entry;
  }

  return {
    refreshNwdGeometryRows, setNwdGeometryBusy, nwdGeometryRows, nwdNodeRow
  };
}
