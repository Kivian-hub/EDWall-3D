import { clampCompactCatalogW, readCatalogLayout, saveCatalogLayout } from '../catalog-layout.js';
import { setI18nAriaLabel, setI18nTitle, t } from '../i18n.js';
import { initTheme } from '../themes.js';
import { setupCommandPalette } from '../portal-ui.js';
import { isPortableMode } from '../transport.js';

const LAYOUT_KEY = '3d-portal-layout-v1';
const COMPACT_LAYOUT_KEY = '3d-portal-compact-layout-v1';

export function createLayoutController(ctx) {
  const { get } = ctx;
  const catalogSections = [...document.querySelectorAll('[data-catalog-section]')];
  for (const control of catalogSections) control.dataset.compactLabel = control.getAttribute('aria-label');
  const networkAvailable = !isPortableMode();
  get('catalog-toggle-network').hidden = !networkAvailable;

  const atlasPhone = () => document.documentElement.hasAttribute('data-atlas') && window.innerWidth <= 560;
  const catalogPinned = () => ctx.catalogPinned && !atlasPhone();
  const detailPinned = () => ctx.detailPinned && !atlasPhone();

  function isCatalogOpen() {
    return ctx.compactMode ? catalogPinned() || ctx.activeDrawer === 'catalog' : !workspaceEl.classList.contains('collapse-catalog');
  }

  function syncCatalogRail() {
    for (const control of catalogSections) {
      control.setAttribute('aria-expanded', String(isCatalogOpen() && control.dataset.catalogSection === ctx.catalogSection));
    }
  }

  function selectCatalogSection(name) {
    ctx.catalogSection = name;
    for (const control of catalogSections) {
      get(control.getAttribute('aria-controls')).hidden = control.dataset.catalogSection !== name;
    }
    const panel = get('catalog-pane-' + name);
    get('catalog-panel').setAttribute('aria-labelledby', panel.getAttribute('aria-labelledby'));
    panel.querySelector('[data-close-catalog]').before(get('pin-catalog'));
    if (name === 'tree' || name === 'search') {
      const target = get(name === 'search' ? 'catalog-search-results' : 'catalog-content-tree');
      if (ctx.tree.parentElement !== target) target.append(ctx.tree);
      ctx.renderTree();
    } else if (name === 'network') {
      void ctx.netDialog.open();
    } else if (name === 'data') {
      void ctx.excelTables.refreshLibrary();
    } else if (name === 'model') {
      ctx.syncModelPanel();
    } else if (name === 'links') {
      ctx.syncModelPanel();
      get('links-quality').disabled = get('quality-open').disabled;
      get('links-ifc').disabled = get('link-wizard-open').disabled;
    }
    syncCatalogRail();
  }

  function openCatalogSection(name) {
    selectCatalogSection(name);
    if (ctx.compactMode) setDrawer('catalog');
    else setCollapsed('catalog', false);
  }

  get('data-open-links').addEventListener('click', () => {
    openCatalogSection('links');
    const target = get('nwd-review-open').hidden ? get('links-quality') : get('nwd-review-open');
    target.focus({ preventScroll: true });
  });
  for (const [shortcut, original] of [
    ['links-revisions', 'nwd-revisions-open'], ['links-quality', 'quality-open'], ['links-ifc', 'link-wizard-open']
  ]) {
    get(shortcut).addEventListener('click', () => get(original).click());
  }

  for (const control of catalogSections) {
    control.addEventListener('click', () => {
      const name = control.dataset.catalogSection;
      if (isCatalogOpen() && ctx.catalogSection === name) closeCatalog();
      else {
        openCatalogSection(name);
        if (name === 'search' && !ctx.compactMode) {
          get('catalog-content-search').scrollTop = 0;
          (ctx.exactSearchPane.hidden ? ctx.aiInput : ctx.search).focus();
        }
      }
    });
    control.addEventListener('keydown', moveRailFocus);
  }

  if (ctx.utilMount) {
    const helpBtn = document.createElement('button');
    helpBtn.type = 'button';
    helpBtn.id = 'shortcuts-open';
    helpBtn.className = 'hdr-icon-btn hdr-help-btn';
    helpBtn.textContent = '?';
    setI18nTitle(helpBtn, 'layoutCtl.helpTitle');
    setI18nAriaLabel(helpBtn, 'layoutCtl.helpAria');
    helpBtn.addEventListener('click', () => get('shortcuts-dialog')?.showModal());
    ctx.utilMount.append(helpBtn);
  }

  const themeCtrl = initTheme(ctx.utilMount);
  const cmdPalette = setupCommandPalette({
    mountEl: ctx.utilMount,
    getItems() {
      const items = [
        { title: t('layoutCtl.overview'), subtitle: t('layoutCtl.overviewHint'), group: t('layoutCtl.commandGroup'), action: () => ctx.resetSelection({ overview: true }) },
        { title: t('layoutCtl.isolate'), subtitle: t('layoutCtl.isolateHint'), group: t('layoutCtl.commandGroup'), action: () => { if (!ctx.isolateButton.disabled) ctx.isolateButton.click(); } },
        { title: t('layoutCtl.measure'), subtitle: t('layoutCtl.measureHint'), group: t('layoutCtl.commandGroup'), action: () => { if (ctx.modelReady) ctx.setMeasure(!ctx.measureActive); } },
        { title: t('layoutCtl.ortho'), subtitle: t('layoutCtl.orthoHint'), group: t('layoutCtl.commandGroup'), action: () => get('ortho-toggle')?.click() },
        { title: t('layoutCtl.color'), subtitle: t('layoutCtl.colorHint'), group: t('layoutCtl.commandGroup'), action: () => { get('presentation-color-toggle').click(); } },
        { title: t('layoutCtl.screenshot'), subtitle: t('layoutCtl.screenshotHint'), group: t('layoutCtl.commandGroup'), action: () => get('screenshot-btn')?.click() },
        { title: t('layoutCtl.sectionObject'), subtitle: t('layoutCtl.sectionBounds'), group: t('layoutCtl.commandGroup'), action: () => get('sec-around')?.click() },
        { title: t('layoutCtl.resetSections'), subtitle: t('layoutCtl.resetSectionsHint'), group: t('layoutCtl.commandGroup'), action: () => ctx.resetSections() },
        {
          title: t('layoutCtl.filters'), subtitle: t('layoutCtl.filtersHint'), group: t('layoutCtl.toolGroup'),
          action: () => {
            openCatalogSection('search');
            ctx.setSearchMode('exact');
            get('search-conditions').click();
          }
        },
        { title: t('layoutCtl.excel'), subtitle: t('layoutCtl.excelHint'), group: t('layoutCtl.toolGroup'), action: () => openCatalogSection('data') },
        { title: t('layoutCtl.ifcAudit'), subtitle: t('layoutCtl.ifcAuditHint'), group: t('layoutCtl.toolGroup'), action: () => get('audit-open')?.click() },
        { title: t('layoutCtl.presentation'), subtitle: t('layoutCtl.presentationHint'), group: t('layoutCtl.toolGroup'), action: () => get('presentation-open')?.click() },
        {
          title: t('layoutCtl.catalog'), subtitle: t('layoutCtl.catalogHint'), group: t('layoutCtl.interfaceGroup'),
          action: () => {
            if (!ctx.compactMode) setCollapsed('catalog', !workspaceEl?.classList.contains('collapse-catalog'));
            else setDrawer(ctx.activeDrawer === 'catalog' ? 'none' : 'catalog');
          }
        },
        { title: t('layoutCtl.detail'), subtitle: t('layoutCtl.detailHint'), group: t('layoutCtl.interfaceGroup'), action: () => toggleDetail() },
        { title: t('layoutCtl.theme'), subtitle: t('layoutCtl.themeHint'), group: t('layoutCtl.interfaceGroup'), action: themeCtrl.open },
        { title: t('layoutCtl.helpAria'), subtitle: t('layoutCtl.shortcutsHint'), group: t('layoutCtl.interfaceGroup'), action: () => get('shortcuts-dialog')?.showModal() },
        ...(networkAvailable ? [{ title: t('layoutCtl.network'), subtitle: t('layoutCtl.networkHint'), group: t('layoutCtl.networkGroup'), action: () => openCatalogSection('network') }] : [])
      ];
      for (const v of ctx.savedViews.list()) {
        items.push({ title: v.name, subtitle: t('layoutCtl.savedView'), group: t('layoutCtl.viewGroup'), action: () => ctx.restoreView(v.state) });
      }
      for (const s of ctx.savedSets) {
        items.push({ title: s.name, subtitle: s.rules ? t('layoutCtl.dynamicSet') : t('layoutCtl.tagsCount', { count: s.codes.length }), group: t('layoutCtl.setGroup'), action: () => void ctx.activateSavedSet(s) });
      }
      for (const item of ctx.tags) {
        items.push({
          title: item.code,
          subtitle: [item.displayName || item.ifcName, item.category, item.status].filter(Boolean).join(' · '),
          group: t('layoutCtl.tagGroup'),
          action: () => void ctx.chooseTag(item.code, true, true)
        });
      }
      return items;
    }
  });

  const drawerBackdrop = get('drawer-backdrop');
  const workspaceEl = get('workspace');
  const pinCatalogBtn = get('pin-catalog');
  const pinDetailBtn = get('pin-detail');
  const detailToggle = get('expand-detail');

  function isDetailOpen() {
    return ctx.compactMode ? detailPinned() || ctx.activeDrawer === 'detail' : !workspaceEl.classList.contains('collapse-detail');
  }

  function syncDetailRail() {
    const back = get('excel-return-row');
    if (!ctx.compactMode && !ctx.report && isDetailOpen()) {
      if (back.parentElement !== get('detail-panel')) get('detail-content').before(back);
    } else if (back.parentElement === get('detail-panel')) {
      get('catalog-return-source').after(back);
    }
    detailToggle.setAttribute('aria-expanded', String(isDetailOpen()));
    detailToggle.classList.toggle('has-content', Boolean(ctx.activeNwd || ctx.activeTag || !ctx.selectionPanel.hidden));
  }

  function openDetail() {
    if (ctx.compactMode) setDrawer('detail');
    else setCollapsed('detail', false);
    saveLayout();
  }

  function closeDetail() {
    if (!atlasPhone()) ctx.detailPinned = false;
    if (ctx.compactMode) setDrawer('none');
    else setCollapsed('detail', true);
    syncDetailVisibility();
    saveLayout();
    detailToggle.focus({ preventScroll: true });
  }

  function toggleDetail() {
    if (isDetailOpen()) closeDetail();
    else openDetail();
  }

  function applyCompactCatalogW(forDrawer = false) {
    if (!workspaceEl) return;
    const clamped = clampCompactCatalogW(ctx.compactCatalogW, forDrawer);
    workspaceEl.style.setProperty('--compact-catalog-w', clamped + 'px');
  }
  function saveCompactLayout() {
    saveCatalogLayout(COMPACT_LAYOUT_KEY, ctx.catalogPinned, ctx.compactCatalogW);
  }
  function loadCompactLayout() {
    const saved = readCatalogLayout(COMPACT_LAYOUT_KEY);
    if (!saved) return;
    ctx.compactCatalogW = saved.width ?? ctx.compactCatalogW;
    ctx.catalogPinned = saved.pinned;
  }
  function syncPinButton() {
    pinCatalogBtn.setAttribute('aria-pressed', String(catalogPinned()));
    const label = catalogPinned() ? t('layoutCtl.unpinCatalog') : t('layoutCtl.pinCatalog');
    pinCatalogBtn.title = label;
    pinCatalogBtn.setAttribute('aria-label', label);
    const detailLabel = detailPinned() ? t('layoutCtl.unpinDetail') : t('layoutCtl.pinDetail');
    pinDetailBtn.setAttribute('aria-pressed', String(detailPinned()));
    pinDetailBtn.title = detailLabel;
    pinDetailBtn.setAttribute('aria-label', detailLabel);
  }

  function isCompactViewport() {
    return window.innerWidth <= 960
      || (ctx.clientEnv.isTouchDevice && window.innerWidth <= 1180);
  }

  let drawerReturnFocus = null;
  function focusDrawerTrigger(trigger) {
    const more = atlasPhone() && trigger?.closest('#mobile-more:not([open])');
    (more ? more.querySelector('summary') : trigger)?.focus({ preventScroll: true });
  }

  function setDrawer(next) {
    const prev = ctx.activeDrawer;
    ctx.activeDrawer = next;
    if (!workspaceEl) return;
    const catalogPanel = get('catalog-panel');
    const detailPanel = get('detail-panel');
    if (ctx.compactMode) {
      if (catalogPinned() && ctx.activeDrawer === 'catalog') ctx.activeDrawer = 'none';
      if (detailPinned() && ctx.activeDrawer === 'detail') ctx.activeDrawer = 'none';
      if (prev === 'none' && ctx.activeDrawer !== 'none') {
        drawerReturnFocus = document.activeElement;
      }
      workspaceEl.dataset.drawer = ctx.activeDrawer;
      workspaceEl.classList.toggle('pin-catalog', catalogPinned());
      applyCompactCatalogW(!catalogPinned());
      if (drawerBackdrop) drawerBackdrop.hidden = ctx.activeDrawer === 'none';
      const mb = get('mobile-bar');
      if (mb) {
        const sheetKey = ctx.activeDrawer === 'catalog' ? 'catalog' : ctx.activeDrawer === 'detail' ? 'detail' : 'none';
        mb.querySelectorAll('button[data-sheet]').forEach((b) => {
          b.setAttribute('aria-pressed', String(b.dataset.sheet === sheetKey));
        });
      }
      for (const [panel, key] of [[catalogPanel, 'catalog'], [detailPanel, 'detail']]) {
        if (!panel) continue;
        if (ctx.activeDrawer === key) {
          panel.setAttribute('role', 'dialog');
          if (key === 'detail') panel.setAttribute('aria-modal', 'true');
        } else {
          panel.removeAttribute('role');
          panel.removeAttribute('aria-modal');
        }
      }
      if (ctx.activeDrawer !== 'none' && ctx.sceneToolsMenu) ctx.sceneToolsMenu.open = false;
      if (ctx.activeDrawer === 'catalog') {
        get('catalog-pane-' + ctx.catalogSection).querySelector('[data-close-catalog]').focus({ preventScroll: true });
      } else if (ctx.activeDrawer === 'detail') {
        get('toggle-detail')?.focus({ preventScroll: true });
      } else if (prev !== 'none' && drawerReturnFocus?.focus) {
        focusDrawerTrigger(drawerReturnFocus);
        drawerReturnFocus = null;
      }
    } else {
      delete workspaceEl.dataset.drawer;
      workspaceEl.classList.remove('pin-catalog');
      for (const panel of [catalogPanel, detailPanel]) {
        panel?.removeAttribute('role');
        panel?.removeAttribute('aria-modal');
      }
      if (drawerBackdrop) drawerBackdrop.hidden = true;
    }
    syncDetailVisibility();
    syncCatalogRail();
  }

  document.addEventListener('keydown', (event) => {
    if (!ctx.compactMode || ctx.activeDrawer === 'none' || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape' && atlasPhone()) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setDrawer('none');
      return;
    }
    if (event.key !== 'Tab') return;
    const panel = get(ctx.activeDrawer === 'catalog' ? 'catalog-panel' : 'detail-panel');
    if (!panel) return;
    const panelControls = [...panel.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]')];
    const focusables = [...(ctx.activeDrawer === 'catalog' ? catalogSections : [detailToggle]), ...panelControls]
      .filter((el) => el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  ctx.search.addEventListener('input', () => {
    get('catalog-content-search').scrollTop = 0;
  });
  get('tree-models').addEventListener('click', () => openCatalogSection('model'));
  get('add-model').addEventListener('click', () => ctx.chooseModelFiles(ctx.allFormats));
  get('add-table').addEventListener('click', () => {
    get('excel-open').click();
    if (get('excel-dialog').open) get('excel-file').click();
  });
  get('overview').addEventListener('click', () => ctx.resetButton.click());

  const actionMenus = [...document.querySelectorAll('.action-menu')];
  function dismissMenus(event) {
    for (const menu of actionMenus) {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    }
  }
  document.addEventListener('pointerdown', dismissMenus);
  document.addEventListener('focusin', dismissMenus);
  for (const menu of actionMenus) {
    menu.addEventListener('toggle', () => {
      if (!menu.open) return;
      const popup = menu.querySelector(':scope > div');
      popup.style.removeProperty('right');
      const bounds = menu.closest('.catalog-scroll, .excel-dock, .model-status').getBoundingClientRect();
      const rect = popup.getBoundingClientRect();
      const shift = Math.max(bounds.left + 3 - rect.left, Math.min(0, bounds.right - rect.right - 3));
      popup.style.right = -shift + 'px';
    });
    menu.addEventListener('click', (event) => {
      if (!event.target.closest('button')) return;
      menu.open = false;
      if (menu.contains(document.activeElement)) menu.querySelector('summary').focus({ preventScroll: true });
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const menu = actionMenus.find((item) => item.open);
    if (!menu) return;
    menu.open = false;
    menu.querySelector('summary').focus();
    event.preventDefault();
    event.stopPropagation();
  }, true);

  function syncCompactMode() {
    if (!workspaceEl?.isConnected) return;
    const nextCompact = isCompactViewport();
    const expandedRail = !nextCompact && !ctx.report;
    arrangeMobileNavigation(window.innerWidth <= 560);
    workspaceEl.classList.toggle('expanded-rail', expandedRail);
    for (const control of catalogSections) {
      const label = expandedRail ? control.dataset.caption : control.dataset.compactLabel;
      if (control.getAttribute('aria-label') !== label) control.setAttribute('aria-label', label);
    }
    const changed = nextCompact !== ctx.compactMode;
    ctx.compactMode = nextCompact;
    document.documentElement.classList.toggle('compact-ui', ctx.compactMode);
    workspaceEl?.classList.toggle('compact-ui', ctx.compactMode);
    syncDetailRail();

    if (ctx.compactMode) {
      if (changed) {
        setDrawer('none');
        const setsDetails = ctx.setList?.closest('details');
        if (setsDetails && !ctx.savedSets.length) setsDetails.open = false;
      } else {
        setDrawer(ctx.activeDrawer);
      }
    } else {
      setDrawer('none');
    }
    const hasSelection = Boolean(ctx.activeNwd || ctx.activeTag || ctx.activeGroup || ctx.checkedSelection?.size || ctx.checkedNwd.size);
    if (ctx.selectionStatus) ctx.selectionStatus.classList.toggle('is-clickable', ctx.compactMode && hasSelection);
  }

  pinCatalogBtn?.addEventListener('click', () => {
    if (!ctx.compactMode || atlasPhone()) return;
    if (ctx.catalogPinned) {
      ctx.catalogPinned = false;
      setDrawer('catalog');
    } else {
      ctx.catalogPinned = true;
      setDrawer('none');
    }
    saveCompactLayout();
    syncCompactMode();
  });

  pinDetailBtn.addEventListener('click', () => {
    if (atlasPhone()) return;
    ctx.detailPinned = !ctx.detailPinned;
    ctx.detailCollapsedPreference = false;
    if (ctx.compactMode) setDrawer(ctx.detailPinned ? 'none' : 'detail');
    else syncDetailVisibility();
    saveLayout();
    pinDetailBtn.focus({ preventScroll: true });
  });

  drawerBackdrop?.addEventListener('click', () => setDrawer('none'));
  document.addEventListener('pointerdown', (event) => {
    if (ctx.sceneToolsMenu.open && !ctx.sceneToolsMenu.contains(event.target)) ctx.sceneToolsMenu.open = false;
  });
  ctx.selectionStatus?.addEventListener('click', () => {
    if (!ctx.compactMode) return;
    if (ctx.activeNwd || ctx.activeTag || ctx.activeGroup || ctx.checkedSelection?.size || ctx.checkedNwd.size) openDetail();
  });

  const mobileBar = get('mobile-bar');
  const mobileMore = get('mobile-more');
  const mobileExtraItems = ['catalog-toggle-sets', 'catalog-toggle-links', 'catalog-toggle-model', 'catalog-toggle-network'].map(get);
  const navigationRails = [...document.querySelectorAll('.workspace > .catalog-rail')];
  const navigationHomes = new Map([...navigationRails, ...mobileExtraItems].map((control) => {
    const home = document.createComment(control.id || 'navigation');
    control.before(home);
    return [control, home];
  }));
  let singleNavigation = false;
  function arrangeMobileNavigation(narrow) {
    if (narrow === singleNavigation) return;
    singleNavigation = narrow;
    if (narrow) {
      for (const rail of navigationRails) mobileBar.insertBefore(rail, mobileMore);
      get('mobile-more-items').append(...mobileExtraItems);
      get('catalog-toggle-tree').dataset.sheet = 'catalog';
      get('expand-detail').dataset.sheet = 'detail';
    } else {
      for (const [control, home] of navigationHomes) home.after(control);
      delete get('catalog-toggle-tree').dataset.sheet;
      delete get('expand-detail').dataset.sheet;
      mobileMore.open = false;
    }
  }
  mobileMore.addEventListener('click', (event) => {
    if (event.target.closest('button')) mobileMore.open = false;
  });
  document.addEventListener('pointerdown', (event) => {
    if (mobileMore.open && !mobileMore.contains(event.target)) mobileMore.open = false;
  });
  mobileMore.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { mobileMore.open = false; mobileMore.querySelector('summary').focus(); }
  });
  if (mobileBar) {
    mobileBar.querySelectorAll('button[data-sheet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sheet = btn.dataset.sheet;
        if (sheet === 'none' && !get('excel-tables-panel').hidden) get('excel-tables-close').click();
        mobileBar.querySelectorAll('button[data-sheet]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        if (ctx.compactMode) {
          if (sheet === 'detail') openDetail();
          else setDrawer(sheet === 'catalog' ? 'catalog' : 'none');
        } else if (sheet === 'none') get('viewer')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        else if (sheet === 'catalog') get('catalog-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else if (sheet === 'detail') get('detail-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function saveLayout() {
    try {
      const ws = get('workspace');
      if (!ws) return;
      localStorage.setItem(LAYOUT_KEY, JSON.stringify({
        catalogW: ws.style.getPropertyValue('--catalog-w') || '',
        detailW: ws.style.getPropertyValue('--detail-w') || '',
        collapseCatalog: ws.classList.contains('collapse-catalog'),
        collapseDetail: ctx.detailCollapsedPreference,
        pinDetail: ctx.detailPinned
      }));
    } catch {}
  }
  function loadLayout() {
    try {
      const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null');
      const ws = get('workspace');
      if (!saved || !ws) return;
      if (saved.catalogW) ws.style.setProperty('--catalog-w', saved.catalogW);
      if (saved.detailW) ws.style.setProperty('--detail-w', saved.detailW);
      ws.classList.toggle('collapse-catalog', Boolean(saved.collapseCatalog));
      if (typeof saved.collapseDetail === 'boolean') ctx.detailCollapsedPreference = saved.collapseDetail;
      ctx.detailPinned = Boolean(saved.pinDetail);
    } catch {}
  }

  for (const chip of document.querySelectorAll('.ai-chip')) {
    chip.addEventListener('click', () => {
      if (ctx.aiSubmit.disabled) return;
      ctx.aiInput.value = chip.dataset.query || '';
      ctx.aiForm.requestSubmit();
    });
  }

  function syncDetailVisibility() {
    const collapsed = !detailPinned() && (ctx.detailCollapsedPreference ?? (ctx.selectionPanel.hidden && !ctx.activeNwd && !ctx.activeTag));
    workspaceEl.classList.toggle('pin-detail', detailPinned());
    workspaceEl.classList.toggle('collapse-detail', collapsed);
    syncPinButton();
    syncDetailRail();
  }
  function setCollapsed(side, collapsed) {
    if (side === 'detail') ctx.detailCollapsedPreference = collapsed;
    workspaceEl?.classList.toggle('collapse-' + side, collapsed);
    if (side === 'catalog') syncCatalogRail();
    else syncDetailRail();
    saveLayout();
  }
  function closeCatalog() {
    if (ctx.compactMode) {
      if (catalogPinned()) {
        ctx.catalogPinned = false;
        saveCompactLayout();
      }
      setDrawer('none');
    } else {
      setCollapsed('catalog', true);
    }
    const trigger = get('catalog-toggle-' + ctx.catalogSection);
    focusDrawerTrigger(trigger);
  }
  document.querySelectorAll('[data-close-catalog]').forEach((control) => {
    control.addEventListener('click', closeCatalog);
  });
  get('toggle-detail').addEventListener('click', closeDetail);
  detailToggle.addEventListener('click', toggleDetail);

  function moveRailFocus(event) {
    const current = event.currentTarget;
    const rail = current.closest('.catalog-rail, #mobile-more-items');
    if (!rail) return;
    const visible = [...rail.querySelectorAll('.catalog-rail-button')].filter((item) => item.getClientRects().length);
    const at = visible.indexOf(current);
    if (at < 0) return;
    const next = {
      ArrowUp: (at - 1 + visible.length) % visible.length,
      ArrowDown: (at + 1) % visible.length,
      Home: 0,
      End: visible.length - 1
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    visible[next].focus();
  }

  function wireHorizontalResizer(handleId, cssVar, side, { compactOnly = false } = {}) {
    const handle = get(handleId);
    if (!handle || !workspaceEl) return;
    const setWidth = (nextPx, isCompactResize) => {
      if (isCompactResize) {
        ctx.compactCatalogW = clampCompactCatalogW(nextPx, !ctx.catalogPinned);
        workspaceEl.style.setProperty('--compact-catalog-w', ctx.compactCatalogW + 'px');
        handle.setAttribute('aria-valuemin', '170');
        handle.setAttribute('aria-valuemax', '440');
        handle.setAttribute('aria-valuenow', String(ctx.compactCatalogW));
      } else {
        const next = Math.round(Math.max(195, Math.min(440, nextPx)));
        workspaceEl.style.setProperty(cssVar, next + 'px');
        handle.setAttribute('aria-valuemin', '195');
        handle.setAttribute('aria-valuemax', '440');
        handle.setAttribute('aria-valuenow', String(next));
      }
    };
    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      try { handle.setPointerCapture(event.pointerId); } catch {}
      handle.classList.add('is-dragging');
      const startX = event.clientX;
      const panel = get(side + '-panel');
      const startW = panel.getBoundingClientRect().width;
      const isCompactResize = compactOnly || (ctx.compactMode && side === 'catalog');
      const onMove = (moveEvent) => {
        const delta = side === 'catalog' ? moveEvent.clientX - startX : startX - moveEvent.clientX;
        setWidth(startW + delta, isCompactResize);
      };
      const onUp = () => {
        handle.classList.remove('is-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (isCompactResize) {
          saveCompactLayout();
          syncCompactMode();
        } else {
          saveLayout();
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
    handle.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 40 : 16;
      const panel = get(side + '-panel');
      const startW = panel.getBoundingClientRect().width;
      const isCompactResize = compactOnly || (ctx.compactMode && side === 'catalog');
      let delta = 0;
      if (event.key === 'ArrowRight') delta = side === 'catalog' ? step : -step;
      else if (event.key === 'ArrowLeft') delta = side === 'catalog' ? -step : step;
      else if (event.key === 'Home') delta = -1000;
      else if (event.key === 'End') delta = 1000;
      else return;
      event.preventDefault();
      setWidth(startW + delta, isCompactResize);
      if (isCompactResize) { saveCompactLayout(); syncCompactMode(); }
      else saveLayout();
    });
  }

  wireHorizontalResizer('catalog-resize', '--catalog-w', 'catalog');
  wireHorizontalResizer('catalog-drawer-resize', '--compact-catalog-w', 'catalog', { compactOnly: true });
  wireHorizontalResizer('detail-resize', '--detail-w', 'detail');
  loadLayout();
  syncDetailVisibility();
  loadCompactLayout();
  syncCompactMode();
  window.addEventListener('resize', syncCompactMode);

  return {
    themeCtrl,
    cmdPalette,
    isCatalogOpen,
    syncCatalogRail,
    selectCatalogSection,
    openCatalogSection,
    isDetailOpen,
    syncDetailRail,
    openDetail,
    closeDetail,
    toggleDetail,
    setDrawer,
    syncCompactMode,
    saveLayout,
    syncDetailVisibility,
    setCollapsed,
    closeCatalog
  };
}
