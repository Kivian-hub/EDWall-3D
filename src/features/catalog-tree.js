import { button, element } from './dom-helpers.js';
import { setI18nText, setI18nTitle, t } from '../i18n.js';
import { findModelMatches, resultBadge } from '../project-search.js';
import { searchToken } from '../../core/dataset/project-query.mjs';

export function createCatalogTreeController(ctx) {
  function renderTree() {
    const restoreFocus = ctx.tree.contains(document.activeElement) ? document.activeElement : null;
    ctx.tree.replaceChildren();
    const open = new Set([...ctx.branches].filter(([, entry]) => !entry.children.hidden).map(([name]) => name));
    ctx.branches.clear();
    ctx.tagButtons.clear();
    const exact = ctx.catalogSection === 'search';
    const query = exact ? searchToken(ctx.search.value) : '';
    const refined = exact && ctx.searchPanel.active();
    const projectSearch = Boolean(query || refined);
    const modelText = query && ctx.searchPanel.includesModelOnly();
    const waiting = refined && ctx.searchPanel.waiting();
    const treeResult = ctx.catalogSection === 'search' && !query && !refined ? ctx.queryResult : undefined;
    ctx.get('catalog-search-results').hidden = !query && !treeResult && !refined;
    ctx.get('nwd-branch-actions').hidden = !query || !ctx.nwdTreeViews.size || refined;
    // Do not keep a provisional row clickable while the final exact match
    // is still being ranked. Scan model properties once, after the debounce.
    if (projectSearch && ctx.exactPending) {
      ctx.filteredTags = [];
      ctx.rawModelMatches = [];
      ctx.searchPanel.showResult({ searching: true, ranking: true });
      ctx.renderProjectSearch(false, false, refined);
      return;
    }
    const modelMatches = findModelMatches(ctx.viewer, query);
    const modelTags = new Set([...modelMatches.keys()].map(guid => ctx.tagByGuid.get(guid)?.code).filter(Boolean));
    ctx.rawModelMatches = modelText ? [...modelMatches.values()].filter(({ guid }) => !ctx.tagByGuid.has(guid)) : [];
    ctx.filteredTags = ctx.tags.filter((tag) => {
      if (treeResult && !treeResult.codes.has(tag.code)) return false;
      if (refined && !ctx.searchPanel.accepts(tag)) return false;
      if (!query) return true;
      if (modelTags.has(tag.code)) return true;
      return ctx.exactMatches ? ctx.exactMatches.has(tag.code) :
        [tag.code, tag.ifcName, tag.displayName].some(value => searchToken(value).includes(query));
    });
    const inModelTree = ctx.catalogSection === 'tree';
    if (inModelTree && !ctx.report) {
      ctx.get('tag-count').hidden = true;
      ctx.modelHierarchy.render(ctx.tree, ctx.renderNwdHierarchy);
      if (restoreFocus?.isConnected && document.activeElement === document.body) restoreFocus.focus({ preventScroll: true });
      return;
    }
    const browseTags = inModelTree ? ctx.filteredTags.filter(tag => !tag.nwdBranch) : ctx.filteredTags;
    const registryOnly = inModelTree && ctx.filteredTags.length > 0 && !browseTags.length;
    if (inModelTree) {
      const counter = ctx.get('tag-count');
      counter.textContent = String(browseTags.length);
      counter.hidden = registryOnly || ctx.nwdTreeViews.size > 0;
    }
    ctx.searchPanel.showResult({ searching: Boolean(query || refined), count: ctx.filteredTags.length,
      total: ctx.tags.length, nwd: ctx.nwdTreeViews.size > 0 && !modelText });
    for (const view of ctx.nwdTreeViews.values()) {
      if (refined && !modelText) {
        ctx.renderNwdSearch(view, '', []);
        continue;
      }
      const ids = ctx.filteredTags.flatMap(({ code }) => {
        const location = ctx.nwdTagLocations.get(code);
        return location?.view === view ? [location.nodeId] : [];
      });
      ctx.renderNwdSearch(view, query, ids, Boolean(refined));
      if (!query) ctx.tree.append(view.section);
    }
    const groups = new Map();
    for (const tag of browseTags) {
      if (!query && (!refined || modelText) && ctx.nwdTagLocations.has(tag.code)) continue;
      const name = tag.category || t('main.noGroup');
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(tag);
    }
    if (!waiting && !ctx.exactPending && !groups.size && !ctx.rawModelMatches.length &&
        (refined || !ctx.nwdTreeViews.size || (!query && treeResult))) {
      const emptyBox = element('div', undefined, 'tree-empty');
      emptyBox.append(element('p', registryOnly ? t('main.treeAfterModel') : t('main.noTagsFound')));
      if (!exact && treeResult) {
        emptyBox.append(button(t('main.clearSearch'), 'secondary-action', () => {
          ctx.search.value = '';
          ctx.clearExactResults();
          ctx.clearQueryContext();
          renderTree();
          ctx.renderSelection();
          ctx.showModel({ overview: true });
          if (ctx.catalogSection === 'search') ctx.search.focus();
        }));
      }
      ctx.tree.append(emptyBox);
    }
    const sorted = [...groups.keys()].sort((a, b) => {
      if (query) {
        const rank = group => Number(groups.get(group).some(tag => ctx.exactReasons[tag.code]?.kind === 'exactCode'));
        if (rank(b) !== rank(a)) return rank(b) - rank(a);
      }
      if (a === '\u041a\u043b\u0430\u043f\u0430\u043d\u044b' || b === '\u041a\u043b\u0430\u043f\u0430\u043d\u044b') return a === '\u041a\u043b\u0430\u043f\u0430\u043d\u044b' ? -1 : 1;
      return a.localeCompare(b, 'ru', { numeric: true });
    });
    if (query && groups.size) ctx.tree.append(element('h3', t('main.registryTagsCount', { count: ctx.filteredTags.length }), 'project-source-name'));

    const tagRoot = !query && !refined && ctx.nwdTreeViews.size && groups.size ? element('details', undefined, 'tree-group') : ctx.tree;
    if (tagRoot !== ctx.tree) {
      tagRoot.open = true;
      tagRoot.append(element('summary', t('main.tagsOutsideNwd'), 'nwd-tag-root'));
      ctx.tree.append(tagRoot);
    }
    for (const [index, name] of sorted.entries()) {
      const results = groups.get(name);
      if (query) results.sort((a,b) => Number(ctx.exactReasons[b.code]?.kind === 'exactCode') - Number(ctx.exactReasons[a.code]?.kind === 'exactCode'));
      const section = element('section', undefined, 'tree-group');
      const header = element('div', undefined, 'tree-head');
      const children = element('div', undefined, 'tree-children');
      children.id = 'tag-branch-' + index;
      const toggle = button(undefined, 'tree-toggle', () => {
        setExpanded(children.hidden);
        ctx.syncTree();
      });
      function setExpanded(expanded) {
        children.hidden = !expanded;
        if (expanded && !rendered) renderNextPage();
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.setAttribute('aria-label', t(expanded ? 'main.collapseLabel' : 'main.expandLabel') + name);
      }
      toggle.setAttribute('aria-controls', children.id);

      const groupCheckWrap = element('label', undefined, 'tree-group-check');
      const groupCheckbox = document.createElement('input');
      groupCheckbox.type = 'checkbox';
      groupCheckbox.setAttribute('aria-label', t('main.selectWholeGroupAria', { name }));
      groupCheckbox.title = t('main.toggleWholeGroup');
      groupCheckbox.addEventListener('change', () => {
        ctx.selectionRevision++;
        ctx.activeNwd = undefined;
        const selectionResult = ctx.catalogSection === 'tree' ? ctx.queryResult : treeResult;
        if (selectionResult) {
          if (selectionResult.source === 'set') ctx.activeSetId = undefined;
          ctx.queryResult = { ...selectionResult, rules: [], source: 'manual' };
        }
        ctx.checkedSelection ??= new Set();
        for (const tag of results) {
          if (groupCheckbox.checked) ctx.checkedSelection.add(tag.code);
          else ctx.checkedSelection.delete(tag.code);
        }
        if (!ctx.checkedSelection.size) ctx.checkedSelection = undefined;
        ctx.activeGroup = undefined;
        ctx.tagLink();
        ctx.syncTree();
        ctx.renderSelection({ activate: true });
        ctx.renderCard();
        ctx.showModel({ focus: Boolean(ctx.checkedSelection?.size) });
        ctx.saveSessionContext();
      });
      groupCheckWrap.append(groupCheckbox);

      const choose = button(undefined, 'group-button', () => {
        setExpanded(true);
        ctx.chooseGroup(name);
      });
      choose.setAttribute('aria-label', t('main.chooseGroupAria', { name }));
      choose.append(element('span', name), element('span', String(results.length)));
      header.append(toggle, groupCheckWrap, choose);

      let rendered = 0;
      const more = button(t('main.showMore'), 'secondary-action', () => {
        renderNextPage();
        ctx.syncTree();
      });
      children.append(more);
      function renderNextPage() {
        const page = results.slice(rendered, rendered + 150);
        for (const tag of page) renderTagRow(tag);
        rendered += page.length;
        more.hidden = rendered >= results.length;
      }
      function renderTagRow(tag) {
        if (ctx.tagButtons.has(tag.code)) return;
        const row = button(tag.code, 'tag-button', event => {
          if (projectSearch) ctx.openSearchHit(event.currentTarget, current => ctx.chooseTag(tag.code, true, false, undefined, current));
          else void ctx.navigateFromCatalog(() => ctx.chooseTag(tag.code, true), { section: 'tree', trigger: event.currentTarget });
        });
        row.translate = false;
        row.title = tag.displayName || tag.ifcName;
        const wrapper = element('div', undefined, 'tag-row');
        const label = element('label', undefined, 'tag-check');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.setAttribute('aria-label', t('main.chooseTagAria', { code: tag.code }));
        checkbox.addEventListener('change', () => ctx.toggleManualTag(tag.code, checkbox.checked));
        label.append(checkbox);
        const stateContainer = element('span', undefined, 'tree-row-states');
        ctx.soma.mark(row,tag.code);
        wrapper.append(label, row, stateContainer);
        const searchMeta = projectSearch ? element('div', undefined, 'project-search-meta') : null;
        if (searchMeta) {
          searchMeta.append(resultBadge(ctx.searchGeometryKind(tag)));
          wrapper.append(searchMeta);
        }
        const reason = (query ? ctx.exactReasons?.[tag.code] : null) || treeResult?.reasons?.[tag.code];
        if (reason && (query || treeResult?.fuzzy)) {
          const field = ctx.reasonFieldLabels[reason.field] || reason.field;
          const badge = element('span', undefined, 'match-reason');
          if (reason.kind === 'exactCode') {
            setI18nText(badge, 'main.exactCodeTag');
            setI18nTitle(badge, 'main.exactCodeTag');
          } else {
            const text = reason.kind ? t('main.tagMatchReason', { field, value: reason.value }) : '≈ ' + field;
            badge.textContent = text.slice(0, 160);
            badge.title = t('main.foundInField', { field, value: reason.value });
          }
          (searchMeta || wrapper).append(badge);
        }
        children.insertBefore(wrapper, more);
        ctx.tagButtons.set(tag.code, { row, checkbox, wrapper, stateContainer, tag });
      }
      function reveal(tag) {
        setExpanded(true);
        renderTagRow(tag);
      }
      setExpanded(Boolean(query || refined) || name === '\u041a\u043b\u0430\u043f\u0430\u043d\u044b' || open.has(name) || groups.size === 1);
      section.append(header, children);
      tagRoot.append(section);
      ctx.branches.set(name, { choose, children, groupCheckbox, reveal, codes: results.map((t) => t.code) });
    }
    if (query && ctx.nwdTreeViews.size && (!refined || modelText)) {
      const details = element('details');
      details.open = ctx.searchBranchesExpanded;
      details.append(element('summary', t('main.matchTreeOpenNwd'), 'project-source-name'));
      details.addEventListener('toggle', () => { if (details.isConnected) ctx.searchBranchesExpanded = details.open; });
      for (const view of ctx.nwdTreeViews.values()) details.append(view.section);
      ctx.tree.append(details);
    }
    ctx.syncTree();
    ctx.renderProjectSearch(projectSearch, Boolean(query), refined);
  }

  return { renderTree };
}
