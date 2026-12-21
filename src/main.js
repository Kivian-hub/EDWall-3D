import { createModelFederationController } from './features/model-federation.js';
import { createNwdWorkspaceController } from './features/nwd-workspace.js';
import { button, element, rows, percent, downloadBlob, fileStem, modelFormatLabel } from './features/dom-helpers.js';
import { createLayoutController } from './features/layout-controller.js';
import { createSceneToolsController } from './features/scene-tools.js';
import { createExcelExportActions } from './features/excel-export-actions.js';
import {clampCompactCatalogW, readCatalogLayout, saveCatalogLayout} from './catalog-layout.js';
import { bindDialogFocusReturn, currentLanguage, onLanguageChange, setI18nText, setI18nTitle, setupLanguage, setupSettings, t, translateText } from './i18n.js';
import { NWD_DETAIL_LEVELS, NWD_GEOMETRY_BUDGETS, NWD_GEOMETRY_BUDGET_8GB, NWD_GEOMETRY_BUDGET_16GB, NWD_GEOMETRY_BUDGET_32GB, NWD_GEOMETRY_BUDGET_SAFE, deviceMemoryHintGb, maximumNwdGeometryEnabled, normalizeNwdGeometryBudget, readNwdDetailLevel, readNwdGeometryBudget, writeNwdDetailLevel, writeNwdGeometryBudget } from './nwd-geometry-budget.js';
import { setupSoma } from './soma-ui.js';
import { tagFields, nwdFields } from './soma-card.js';
import { createCatalogNavigation } from './catalog-navigation.js';
import { setupServerProjects } from './desktop-projects.js';
import { isPortalPath } from '../server/local-policy.mjs';
import './style.css';
import './themes.css';
import { initTheme } from './themes.js';
import { createViewer } from './viewer.js';
import { nwdCheckedRanges, nwdRangeAt } from './nwd-checked-ranges.js';
import { createViewerHud } from './viewer-hud.js';
import { setupExcelImport } from './excel-dialog.js';
import { setupExcelTables } from './excel-tables.js';
import { valueOriginsPanel } from './value-origins.js';
import { setupNwdMatchReview } from './nwd-match-review.js';
import { setupRuleEditor } from './rule-editor.js';
import { setupSearchPanel } from './search-panel.js';
import { findModelMatches, resultBadge } from './project-search.js';
import { searchToken } from '../core/dataset/project-query.mjs';
import { setupSavedViews } from './saved-views.js';
import { setupPresentations } from './presentations.js';
import { setupModelColors } from './model-colors.js';
import { setupDatasetWorkspace } from './dataset-workspace.js';
import { nwdModelKey } from '../core/ifc/model-colors.mjs';
import { mergeNwdTagMatches } from '../core/nwd/nwd-tag-matcher.mjs';
import { setupDocumentWorkspace } from './document-workspace.js';
import { setupPostgresWorkspace } from './postgres-workspace.js';
import { setupTagMetrics } from './tag-metrics.js';
import { setupIfcAudit } from './ifc-audit.js';
import { setupIfcImport } from './ifc-import.js';
import { setupLinkWizard } from './link-wizard.js';
import { setupQualityDialog } from './quality-dialog.js';
import { autoLinkTagsToElements } from '../core/catalog/tag-linker.mjs';
import { exportNwdWorkbookBytes } from '../core/excel/excel-export.mjs';
import { matchesExportedNode, modelsForNwdRow } from '../core/excel/excel-nwd-workbook.mjs';
import { apiFetch, isPortableMode, projectPrefix } from './transport.js';
import { netFetch } from './network-runtime.js';
import { setupNetworkModeSettings } from './network-settings.js';
import { createLocalPortalRuntime } from './local-api.js';
import { setupPortableStartScreen } from './start-screen.js';
import { setupSnapshotWorkspace } from './snapshot-workspace.js';
import { setupWorkflowNavigation } from './workflow-nav.js';
import { startSnapshotReportViewer } from './snapshot-report-mode.js';
import { setupDemoMode } from './demo-mode.js';
import { ruleFields, ruleOperators } from '../core/dataset/rule-fields.mjs';
import {
  createConfirmDialog, createToaster, detectClientEnvironment, formatBytes, initNetworkDialog,
  openTagQrDialog, registerPwa, setupCommandPalette
} from './portal-ui.js';

const LAYOUT_KEY = '3d-portal-layout-v1';
const report = location.pathname.endsWith('/expanded-portal.html') && parent !== window
  ? (parent.tectumReportBridge || parent.reportPortal) : null;
let reportViewerCallbacks;
const COMPACT_LAYOUT_KEY = '3d-portal-compact-layout-v1';
const SESSION_STATE_KEY = report ? '3d-report-session-' + report.model.url : '3d-portal-session-v1' + projectPrefix;
const clientEnv = detectClientEnvironment();
const toaster = createToaster();
const confirmDialog = createConfirmDialog();
if (!report && !window.__TECTUM_SNAPSHOT_REPORT__ && !window.__TECTUM_SNAPSHOT_REPORT_URL__) registerPwa();

const get = (id) => document.getElementById(id);
const tree = get('tag-tree');
const card = get('tag-card');
const search = get('search');
const aiForm = get('ai-search-form');
const aiInput = get('ai-search');
const aiSubmit = get('ai-search-submit');
const aiStatus = get('ai-search-status');
const aiReset = get('ai-search-reset');
const isolateButton = get('isolate');
let showShell = false;
let catalogSection = 'tree';
const resetButton = get('reset-view');
const app = {
  get activateSavedSet() { return activateSavedSet; },
  get activeDrawer() { return activeDrawer; }, set activeDrawer(value) { activeDrawer = value; },
  get activeGroup() { return activeGroup; }, set activeGroup(value) { activeGroup = value; },
  get activeModelUrl() { return activeModelUrl; }, set activeModelUrl(value) { activeModelUrl = value; },
  get activeNwd() { return activeNwd; }, set activeNwd(value) { activeNwd = value; },
  get activeNwdRows() { return activeNwdRows; },
  get activeSetId() { return activeSetId; }, set activeSetId(value) { activeSetId = value; },
  get activeTag() { return activeTag; }, set activeTag(value) { activeTag = value; },
  get aiForm() { return aiForm; },
  get aiInput() { return aiInput; },
  get aiSubmit() { return aiSubmit; },
  get availableModels() { return availableModels; }, set availableModels(value) { availableModels = value; },
  get bumpSearchRevisions() { return bumpSearchRevisions; },
  get cachedNavigationLayers() { return cachedNavigationLayers; },
  get card() { return card; },
  get catalogPinned() { return catalogPinned; }, set catalogPinned(value) { catalogPinned = value; },
  get catalogSection() { return catalogSection; }, set catalogSection(value) { catalogSection = value; },
  get checkedNwd() { return checkedNwd; }, set checkedNwd(value) { checkedNwd = value; },
  get checkedNwdGuids() { return checkedNwdGuids; }, set checkedNwdGuids(value) { checkedNwdGuids = value; },
  get checkedNwdRanges() { return checkedNwdRanges; }, set checkedNwdRanges(value) { checkedNwdRanges = value; },
  get checkedSelection() { return checkedSelection; }, set checkedSelection(value) { checkedSelection = value; },
  get chooseGeometry() { return chooseGeometry; },
  get chooseTag() { return chooseTag; },
  get clearDatasetPaintState() { return clearDatasetPaintState; },
  get clearExactResults() { return clearExactResults; },
  get clearQueryContext() { return clearQueryContext; },
  get clearedLayers() { return clearedLayers; }, set clearedLayers(value) { clearedLayers = value; },
  get clearingScene() { return clearingScene; }, set clearingScene(value) { clearingScene = value; },
  get clientEnv() { return clientEnv; },
  get commitProjectSelection() { return commitProjectSelection; },
  get compactCatalogW() { return compactCatalogW; }, set compactCatalogW(value) { compactCatalogW = value; },
  get compactMode() { return compactMode; }, set compactMode(value) { compactMode = value; },
  get confirmDialog() { return confirmDialog; },
  get connection() { return connection; },
  get datasetWorkspace() { return datasetWorkspace; },
  get detailCollapsedPreference() { return detailCollapsedPreference; }, set detailCollapsedPreference(value) { detailCollapsedPreference = value; },
  get detailPinned() { return detailPinned; }, set detailPinned(value) { detailPinned = value; },
  get dimOpacity() { return dimOpacity; }, set dimOpacity(value) { dimOpacity = value; },
  get exactSearchPane() { return exactSearchPane; },
  get excelTables() { return excelTables; },
  get federatedUrls() { return federatedUrls; }, set federatedUrls(value) { federatedUrls = value; },
  get finishManualSelection() { return finishManualSelection; },
  get hiddenCodes() { return hiddenCodes; }, set hiddenCodes(value) { hiddenCodes = value; },
  get hiddenGeometry() { return hiddenGeometry; }, set hiddenGeometry(value) { hiddenGeometry = value; },
  get hiddenNwdCount() { return hiddenNwdCount; },
  get hud() { return hud; }, set hud(value) { hud = value; },
  get importedNwdMatches() { return importedNwdMatches; }, set importedNwdMatches(value) { importedNwdMatches = value; },
  get indexingNwdLinks() { return indexingNwdLinks; }, set indexingNwdLinks(value) { indexingNwdLinks = value; },
  get isolateButton() { return isolateButton; },
  get isolated() { return isolated; }, set isolated(value) { isolated = value; },
  get linkingTagCode() { return linkingTagCode; }, set linkingTagCode(value) { linkingTagCode = value; },
  get measureActive() { return measureActive; }, set measureActive(value) { measureActive = value; },
  get modelColors() { return modelColors; },
  get modelLinksUnavailable() { return modelLinksUnavailable; }, set modelLinksUnavailable(value) { modelLinksUnavailable = value; },
  get modelLoadProgress() { return modelLoadProgress; },
  get modelPollTimer() { return modelPollTimer; }, set modelPollTimer(value) { modelPollTimer = value; },
  get modelReady() { return modelReady; }, set modelReady(value) { modelReady = value; },
  get navigateFromCatalog() { return navigateFromCatalog; },
  get netDialog() { return netDialog; },
  get nextScenePreviewGeneration() { return nextScenePreviewGeneration; },
  get nwdExportPending() { return nwdExportPending; }, set nwdExportPending(value) { nwdExportPending = value; },
  get nwdMatchReview() { return nwdMatchReview; },
  get nwdNumber() { return nwdNumber; },
  get nwdRegistryMatches() { return nwdRegistryMatches; }, set nwdRegistryMatches(value) { nwdRegistryMatches = value; },
  get nwdTagLocations() { return nwdTagLocations; }, set nwdTagLocations(value) { nwdTagLocations = value; },
  get nwdTreeViews() { return nwdTreeViews; },
  get openingModel() { return openingModel; }, set openingModel(value) { openingModel = value; },
  get openingProject() { return openingProject; }, set openingProject(value) { openingProject = value; },
  get pendingLayerLoads() { return pendingLayerLoads; }, set pendingLayerLoads(value) { pendingLayerLoads = value; },
  get promptIfcImportForLayer() { return promptIfcImportForLayer; },
  get read() { return read; },
  get releaseScenePreviews() { return releaseScenePreviews; },
  get renderCard() { return renderCard; },
  get renderSelection() { return renderSelection; },
  get renderTree() { return renderTree; },
  get report() { return report; },
  get resetButton() { return resetButton; },
  get resetCatalogNavigation() { return resetCatalogNavigation; },
  get resetSelection() { return resetSelection; },
  get resolveDeferredTag() { return resolveDeferredTag; },
  get runAutoLink() { return runAutoLink; },
  get saveSessionContext() { return saveSessionContext; },
  get savedSets() { return savedSets; }, set savedSets(value) { savedSets = value; },
  get savedViews() { return savedViews; },
  get sceneProgressWrap() { return sceneProgressWrap; },
  get search() { return search; },
  get selectedGeometryIds() { return selectedGeometryIds; },
  get selectedTags() { return selectedTags; },
  get selectionPanel() { return selectionPanel; },
  get selectionRevision() { return selectionRevision; }, set selectionRevision(value) { selectionRevision = value; },
  get selectionStatus() { return selectionStatus; },
  get setList() { return setList; },
  get setSceneProgress() { return setSceneProgress; },
  get setSearchMode() { return setSearchMode; },
  get showFileStart() { return showFileStart; },
  get showModel() { return showModel; },
  get showShell() { return showShell; }, set showShell(value) { showShell = value; },
  get soma() { return soma; },
  get standardCard() { return standardCard; },
  get syncSavedSets() { return syncSavedSets; },
  get syncTree() { return syncTree; },
  get tagByGuid() { return tagByGuid; }, set tagByGuid(value) { tagByGuid = value; },
  get tagLink() { return tagLink; },
  get tags() { return tags; }, set tags(value) { tags = value; },
  get tagsByCode() { return tagsByCode; }, set tagsByCode(value) { tagsByCode = value; },
  get toaster() { return toaster; },
  get tree() { return tree; },
  get unverifiedNwdCodes() { return unverifiedNwdCodes; }, set unverifiedNwdCodes(value) { unverifiedNwdCodes = value; },
  get updateProjectSearchActions() { return updateProjectSearchActions; },
  get utilMount() { return utilMount; },
  get viewer() { return viewer; }, set viewer(value) { viewer = value; },
  get write() { return write; },
};
Object.assign(app, { get });

function bumpSearchRevisions() { ++searchOpenRevision; ++searchScopeRevision; }
function clearDatasetPaintState() { beforeDatasetPaint = datasetPaint = undefined; }
function nextScenePreviewGeneration() { return ++scenePreviewGeneration; }

const sceneToolsMenu = get('scene-tools-menu');
const sceneTools = createSceneToolsController(app);
Object.assign(app, sceneTools);
const {
  syncSectionInputs, resetSections, captureView, restoreView, closeSceneTools, updateSceneToolsBadge,
  activateSceneToolsTab, setFrameSelection, deselectScene, selectSceneRectangle, setMeasure
} = sceneTools;

const excelActions = createExcelExportActions(app);
Object.assign(app, excelActions);
const { exportNwdXlsx, exportTagsXlsx } = excelActions;

const modelFederation = createModelFederationController(app);
Object.assign(app, modelFederation);
const {
  allFormats, activeModelTypes, syncModelPanel, renderFederationList, loadModelList, loadFederatedGeometry,
  addFederatedModel, openFederatedLayer, switchModel, chooseModelFiles
} = modelFederation;

const nwdWorkspace = createNwdWorkspaceController(app);
Object.assign(app, nwdWorkspace);
const {
  registryNwdGuids, loadRegistryNwdGeometry, nwdNodeRef, openExcelNwdRow, showNwdSourceNode, nwdRangesFor,
  setCheckedNwd, setNwdMatches, matchImportedNwdTags, applyNwdProposals, syncNwdTagBindings, refreshCheckedNwd,
  toggleNwdSelection, syncNwdTree, updateNwdTreeMeta, isCurrentNwdView, renderNwdSearch, revealNwdPath,
  nwdLocationFor, revealNwdLocation, selectNwdLocation, syncNwdSelection, renderNwdCard, refreshNwdGeometryRows,
  setNwdGeometryBusy, renderNwdProperties, nwdGeometryRows
} = nwdWorkspace;
const sceneMessage = get('scene-message');
const selectionStatus = get('selection-status');
const connection = get('connection');
const selectionPanel = get('selection-panel');
const setList = get('set-list');
const setDialog = get('set-dialog');
const setName = get('set-name');
const setError = get('set-dialog-error');
const setSubmit = get('submit-set');
const setCancel = get('cancel-set');
const pluralRulesByLang = { en: new Intl.PluralRules('en'), ru: new Intl.PluralRules('ru') };
function objectCountLabel(count) {
  const lang = currentLanguage() === 'en' ? 'en' : 'ru';
  const labels = { one: t('main.objectOne'), few: t('main.objectFew'), many: t('main.objectMany'), other: t('main.objectOther') };
  return labels[pluralRulesByLang[lang].select(count)] || labels.other;
}

let tags = [];
let tagsByCode = new Map();
let tagByGuid = new Map();
let filteredTags = [];
let exactMatches;
let exactReasons = {};
let excelSearch;
let similarResults = [];
let indexSearch;
let indexSearchError = '';
let indexTimer;
let searchOpenRevision = 0;
let searchBranchesExpanded = false;
let exactPending = false;
let exactFailure = '';
let rawModelMatches = [];
let bulkSearchGeometry;
let searchScopeRevision = 0;
let searchBulkBusy = false;
let searchBulkMessage = '';
let searchingOtherModels = false;
const reasonFieldLabels = {
  code: t('main.fieldCode'), displayName: t('main.fieldName'), ifcName: 'IFC', category: t('main.fieldClass'),
  module: t('main.fieldModule'), discipline: t('main.fieldDiscipline'), pbs: 'PBS', status: t('main.fieldStatus')
};
let exactTimer;
let exactRevision = 0;
let queryResult;
let aiRevision = 0;
let viewer;
let hud;
let modelReady = false;
let openingModel = false;
let indexingNwdLinks = false;
let modelLinksUnavailable = false;
let deferredTag;
let activeTag;
let activeGroup;
let activeNwd;
let checkedSelection;
let checkedNwd = new Map();
let checkedNwdRanges = new Map();
let checkedNwdGuids = [];
let nwdExportPending = false;
let activeSetId;
let savedSets = [];
let setsReady = false;
let setOperation;
let setPending = false;
let isolated = false;
let reportCubeSide = 0;
let reportActive = false, cubeGeneration = 0, cubeBusy = false, revealCube = false;
let cubeScope = '', cubeJob = Promise.resolve();
let selectionRevision = 0;
let hiddenCodes = new Set();
let hiddenGeometry = new Set();
let clearedLayers = new Set();
let clearingScene = false;
let dimOpacity = 0.45;
let measureActive = false;
let linkingTagCode = null;
let availableModels = [];
let activeModelUrl = '/model.ifc';
let federatedUrls = new Set(['/model.ifc']);
let promptedImportUrls = new Set();
let modelPollTimer = null;
let compactMode = false;
// A missing preference follows the contents of the inspector.
let detailCollapsedPreference = null;
let activeDrawer = 'none';
let catalogPinned = false;
let detailPinned = false;
let compactCatalogW = 260;
const sceneProgressWrap = get('scene-progress-wrap');
const sceneProgressFill = get('scene-progress-fill');
const sceneProgressBar = sceneProgressFill?.parentElement;
// Keep file selection separate from loading, errors and the unloaded NWD state.
function showFileStart(enabled) {
  get('first-file').hidden = !enabled || Boolean(report);
  if (enabled) get('first-file').querySelector('strong').textContent = tags.length ? t('main.addModelOrTable') : t('main.addFirstFile');
}
function setSceneProgress(text, percent) {
  if (text) showFileStart(false);
  if (text !== undefined) {
    if (sceneProgressWrap) sceneProgressWrap.hidden = !text;
    if (sceneMessage) {
      sceneMessage.hidden = !text;
      if (text) sceneMessage.textContent = text;
    }
  }
  if (!sceneProgressBar) return;
  if (percent === null) {
    sceneProgressBar.hidden = false;
    sceneProgressBar.removeAttribute('aria-valuenow');
    sceneProgressFill.style.width = '';
  } else if (typeof percent === 'number') {
    const value = Math.round(Math.max(0, Math.min(100, percent)));
    sceneProgressBar.hidden = !value;
    sceneProgressBar.setAttribute('aria-valuenow', String(value));
    sceneProgressFill.style.width = value + '%';
  }
}
const modelLoadProgress = {
  spatialIndex: true,
  onProgress: (message) => setSceneProgress(message),
  onPercent: (percent) => setSceneProgress(undefined, percent)
};
const branches = new Map();
const tagButtons = new Map();





async function read(path, options) {
  const response = await apiFetch(path, options);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || t('main.dataUnavailable'));
  }
  return response.json();
}

function write(path, method, value) {
  return read(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
}

const soma = setupSoma({read,write,report,notify:message=>toaster.show(message),
  refresh:()=>{renderTree();renderCard();},
  openRow:(id,row)=>{if(compactMode)setDrawer('none');void excelTables.openRow(id,row);}
});
function standardCard(obj,fields){
  const block=element('section',undefined,'soma-card');
  card.append(block);
  soma.card(block,obj,fields);
}

const documentCountCache = new Map();
const documentAnchorsCache = new Map();
const documentWorkspace = setupDocumentWorkspace({
  read, write, apiFetch,
  onSaveSet: saveResult,
  onSelectTag: (code) => { void chooseTag(code, true, true); },
  onDocumentsChanged: () => { documentCountCache.clear(); documentAnchorsCache.clear(); if (activeTag) renderCard(); },
  getReturnRow: () => excelTables?.getReturnState?.() ?? null,
  onReturnRow: () => { void excelTables?.returnToSheet?.(); }
});
window.__TECTUM_DOCUMENT_WORKSPACE__ = documentWorkspace;
window.__TECTUM_ACTIVE_TAG__ = () => activeTag;
get('postgres-open').hidden = isPortableMode();
setupPostgresWorkspace({ read, write, onImported: showImportedRegistry });

function tagLink(code) {
  if (isPortableMode()) {
    const nextHash = code ? '#tag=' + encodeURIComponent(code) : '';
    if (window.location.hash !== nextHash) {
      history.replaceState(null, '', nextHash || window.location.pathname);
    }
    return;
  }
  const url = new URL(window.location.href);
  if (code) url.searchParams.set('tag', code);
  else url.searchParams.delete('tag');
  if (url.href !== window.location.href) history.replaceState(null, '', url);
}

function initialLinkedTag() {
  const fromQuery = new URL(window.location.href).searchParams.get('tag');
  if (fromQuery) return fromQuery;
  const h = window.location.hash.replace(/^#/, '');
  if (h) {
    const m = h.match(/(?:^|&)tag=([^&]+)/);
    if (m) return decodeURIComponent(m[1]);
  }
  return null;
}

function renderTree() {
  tree.replaceChildren();
  const open = new Set([...branches].filter(([, entry]) => !entry.children.hidden).map(([name]) => name));
  branches.clear();
  tagButtons.clear();
  const exact = catalogSection === 'search' && !exactSearchPane.hidden;
  const query = exact ? searchToken(search.value) : '';
  const refined = exact && searchPanel.active();
  const projectSearch = Boolean(query || refined || (catalogSection === 'search' && queryResult?.source === 'ai'));
  const modelText = query && searchPanel.includesModelOnly();
  const waiting = refined && searchPanel.waiting();
  const treeResult = catalogSection === 'search' && !query && !refined ? queryResult : undefined;
  get('catalog-search-results').hidden = !query && !treeResult && !refined;
  get('nwd-branch-actions').hidden = !query || !nwdTreeViews.size || refined;
  const modelMatches = findModelMatches(viewer, query);
  const modelTags = new Set([...modelMatches.keys()].map(guid => tagByGuid.get(guid)?.code).filter(Boolean));
  rawModelMatches = modelText ? [...modelMatches.values()].filter(({ guid }) => !tagByGuid.has(guid)) : [];
  filteredTags = tags.filter((tag) => {
    if (treeResult && !treeResult.codes.has(tag.code)) return false;
    if (refined && !searchPanel.accepts(tag)) return false;
    if (!query) return true;
    if (modelTags.has(tag.code)) return true;
    return exactMatches ? exactMatches.has(tag.code) :
      [tag.code, tag.ifcName, tag.displayName].some(value => searchToken(value).includes(query));
  });
  const inModelTree = catalogSection === 'tree';
  const browseTags = inModelTree ? filteredTags.filter(tag => !tag.nwdBranch) : filteredTags;
  const registryOnly = inModelTree && filteredTags.length > 0 && !browseTags.length;
  if (inModelTree) {
    const counter = get('tag-count');
    counter.textContent = String(browseTags.length);
    counter.hidden = registryOnly || nwdTreeViews.size > 0;
  }
  searchPanel.showResult({ searching: Boolean(query || refined), count: filteredTags.length,
    total: tags.length, nwd: nwdTreeViews.size > 0 && !modelText });
  for (const view of nwdTreeViews.values()) {
    if (refined && !modelText) {
      renderNwdSearch(view, '', []);
      continue;
    }
    const ids = filteredTags.flatMap(({ code }) => {
      const location = nwdTagLocations.get(code);
      return location?.view === view ? [location.nodeId] : [];
    });
    renderNwdSearch(view, query, ids, Boolean(refined));
    if (!query) tree.append(view.section);
  }
  const groups = new Map();
  for (const tag of browseTags) {
    if (!query && (!refined || modelText) && nwdTagLocations.has(tag.code)) continue;
    const name = tag.category || t('main.noGroup');
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(tag);
  }
  if (!waiting && !exactPending && !groups.size && !rawModelMatches.length &&
      (refined || !nwdTreeViews.size || (!query && treeResult))) {
    const emptyBox = element('div', undefined, 'tree-empty');
    emptyBox.append(element('p', registryOnly ? t('main.treeAfterModel') : t('main.noTagsFound')));
    if (!exact && treeResult) {
      emptyBox.append(button(t('main.clearSearch'), 'secondary-action', () => {
        search.value = '';
        aiInput.value = '';
        clearExactResults();
        clearQueryContext();
        renderTree();
        renderSelection();
        showModel({ overview: true });
        if (catalogSection === 'search') search.focus();
      }));
    }
    tree.append(emptyBox);
  }
  const sorted = [...groups.keys()].sort((a, b) => {
    if (query) {
      const rank = group => Number(groups.get(group).some(tag => exactReasons[tag.code]?.kind === 'exactCode'));
      if (rank(b) !== rank(a)) return rank(b) - rank(a);
    }
    if (a === '\u041a\u043b\u0430\u043f\u0430\u043d\u044b' || b === '\u041a\u043b\u0430\u043f\u0430\u043d\u044b') return a === '\u041a\u043b\u0430\u043f\u0430\u043d\u044b' ? -1 : 1;
    return a.localeCompare(b, 'ru', { numeric: true });
  });
  if (query && groups.size) tree.append(element('h3', t('main.registryTagsCount', { count: filteredTags.length }), 'project-source-name'));

  const tagRoot = !query && !refined && nwdTreeViews.size && groups.size ? element('details', undefined, 'tree-group') : tree;
  if (tagRoot !== tree) {
    tagRoot.open = true;
    tagRoot.append(element('summary', t('main.tagsOutsideNwd'), 'nwd-tag-root'));
    tree.append(tagRoot);
  }
  for (const [index, name] of sorted.entries()) {
    const results = groups.get(name);
    if (query) results.sort((a,b) => Number(exactReasons[b.code]?.kind === 'exactCode') - Number(exactReasons[a.code]?.kind === 'exactCode'));
    const section = element('section', undefined, 'tree-group');
    const header = element('div', undefined, 'tree-head');
    const children = element('div', undefined, 'tree-children');
    children.id = 'tag-branch-' + index;
    const toggle = button(undefined, 'tree-toggle', () => {
      setExpanded(children.hidden);
      syncTree();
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
      selectionRevision++;
      activeNwd = undefined;
      const selectionResult = catalogSection === 'tree' && queryResult?.source !== 'ai' ? queryResult : treeResult;
      if (selectionResult) {
        if (selectionResult.source === 'set') activeSetId = undefined;
        queryResult = { ...selectionResult, rules: [], source: 'manual' };
      }
      checkedSelection ??= new Set();
      for (const tag of results) {
        if (groupCheckbox.checked) checkedSelection.add(tag.code);
        else checkedSelection.delete(tag.code);
      }
      if (!checkedSelection.size) checkedSelection = undefined;
      activeGroup = undefined;
      tagLink();
      syncTree();
      renderSelection({ activate: true });
      renderCard();
      showModel({ focus: Boolean(checkedSelection?.size) });
      saveSessionContext();
    });
    groupCheckWrap.append(groupCheckbox);

    const choose = button(undefined, 'group-button', () => {
      setExpanded(true);
      chooseGroup(name);
    });
    choose.setAttribute('aria-label', t('main.chooseGroupAria', { name }));
    choose.append(element('span', name), element('span', String(results.length)));
    header.append(toggle, groupCheckWrap, choose);

    let rendered = 0;
    const more = button(t('main.showMore'), 'secondary-action', () => {
      renderNextPage();
      syncTree();
    });
    children.append(more);
    function renderNextPage() {
      const page = results.slice(rendered, rendered + 150);
      for (const tag of page) renderTagRow(tag);
      rendered += page.length;
      more.hidden = rendered >= results.length;
    }
    function renderTagRow(tag) {
      if (tagButtons.has(tag.code)) return;
      const row = button(tag.code, 'tag-button', event => {
        if (projectSearch) openSearchHit(event.currentTarget, current => chooseTag(tag.code, true, false, undefined, current));
        else void navigateFromCatalog(() => chooseTag(tag.code, true), { section: 'tree', trigger: event.currentTarget });
      });
      row.translate = false;
      row.title = tag.displayName || tag.ifcName;
      const wrapper = element('div', undefined, 'tag-row');
      const label = element('label', undefined, 'tag-check');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.setAttribute('aria-label', t('main.chooseTagAria', { code: tag.code }));
      checkbox.addEventListener('change', () => toggleManualTag(tag.code, checkbox.checked));
      label.append(checkbox);
      const stateContainer = element('span', undefined, 'tree-row-states');
      soma.mark(row,tag.code);
      wrapper.append(label, row, stateContainer);
      const searchMeta = projectSearch ? element('div', undefined, 'project-search-meta') : null;
      if (searchMeta) {
        searchMeta.append(resultBadge(searchGeometryKind(tag)));
        wrapper.append(searchMeta);
      }
      const reason = (query ? exactReasons?.[tag.code] : null) || treeResult?.reasons?.[tag.code];
      if (reason && (query || treeResult?.fuzzy)) {
        const field = reasonFieldLabels[reason.field] || reason.field;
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
      tagButtons.set(tag.code, { row, checkbox, wrapper, stateContainer, tag });
    }
    function reveal(tag) {
      setExpanded(true);
      renderTagRow(tag);
    }
    setExpanded(Boolean(query || refined) || name === '\u041a\u043b\u0430\u043f\u0430\u043d\u044b' || open.has(name) || groups.size === 1);
    section.append(header, children);
    tagRoot.append(section);
    branches.set(name, { choose, children, groupCheckbox, reveal, codes: results.map((t) => t.code) });
  }
  if (query && nwdTreeViews.size && (!refined || modelText)) {
    const details = element('details');
    details.open = searchBranchesExpanded;
    details.append(element('summary', t('main.matchTreeOpenNwd'), 'project-source-name'));
    details.addEventListener('toggle', () => { if (details.isConnected) searchBranchesExpanded = details.open; });
    for (const view of nwdTreeViews.values()) details.append(view.section);
    tree.append(details);
  }
  syncTree();
  renderProjectSearch(projectSearch, Boolean(query), refined);
}

function hasSearchGeometry(tag) {
  return Boolean(tag && (tag.geometryIds?.length || nwdTagLocations.has(tag.code) || nwdRegistryMatches.has(tag.code)));
}

function searchGeometryKind(tag) {
  if (hasSearchGeometry(tag)) return 'linked';
  if (openingModel || indexingNwdLinks) return 'pending';
  return modelLinksUnavailable || unverifiedNwdCodes.has(tag?.code) ? 'unavailable' : 'data';
}

function openSearchHit(trigger, open) {
  const revision = ++searchOpenRevision;
  const current = () => revision === searchOpenRevision;
  void navigateFromCatalog(() => open(current), { section: 'search', trigger, current }).catch(error => {
    if (current()) toaster.show(error.message);
  });
}

let neighborhood;
let datasetPaint, beforeDatasetPaint;
const cachedNavigationLayers = new Set();
let scenePreviewGeneration = 0;

async function releaseScenePreviews(after = 0) {
  if (report || !viewer) return;
  const previews = [...nwdTreeViews.values()];
  const results = await Promise.allSettled(previews.map(async view => {
    const { guids } = await viewer.unloadNwdGeometry(view.session, {previewAfter:after});
    if (guids.length && isCurrentNwdView(view)) {
      await refreshNwdGeometryRows(view);
      return true;
    }
    return false;
  }));
  if (results.some(result=>result.status === 'fulfilled' && result.value)) showModel();
}

function captureNavigationScene() {
  const previewAtStart = scenePreviewGeneration;
  const camera = viewer?.captureCamera();
  const section = viewer?.getSections();
  const projection = viewer?.getProjection();
  const layers = new Map((viewer?.getLoadedModels() || []).map(layer => [layer.key, layer]));
  const originalUrls = new Set([...federatedUrls, ...pendingLayerLoads.keys()]);
  const hiddenNodes = new Map([...nwdTreeViews.values()].map(view => [view.session, new Set(view.hidden)]));
  const ai = { input: aiInput.value, status: aiStatus.textContent, hidden: aiStatus.hidden, resetHidden: aiReset.hidden };
  const saved = { activeTag, activeNwd, activeGroup, activeSetId, queryResult, bulkSearchGeometry,
    isolated, showShell, neighborhood, checkedSelection: checkedSelection && new Set(checkedSelection),
    nodes: [...checkedNwd.values()], guids: [...checkedNwdGuids], hidden: new Set(hiddenCodes),
    hiddenGeometry: new Set(hiddenGeometry), clearedLayers: new Set(clearedLayers) };
  return () => {
    ++selectionRevision;
    deferredTag = undefined;
    for (const layer of viewer?.getLoadedModels() || []) {
      const original = layers.get(layer.key);
      const visible = original?.visible ?? originalUrls.has(layer.key);
      if (layer.visible !== visible) viewer.setModelVisibility(layer.key, visible);
      if (original && layer.opacity !== original.opacity) viewer.setModelOpacity(layer.key, original.opacity);
      if (!original && !originalUrls.has(layer.key)) cachedNavigationLayers.add(layer.key);
    }
    federatedUrls = new Set(originalUrls);
    syncNwdTree();
    renderFederationList();
    for (const view of nwdTreeViews.values()) {
      if (hiddenNodes.has(view.session)) view.hidden = new Set(hiddenNodes.get(view.session));
    }
    aiInput.value = ai.input;
    aiStatus.textContent = ai.status;
    aiStatus.hidden = ai.hidden;
    aiReset.hidden = ai.resetHidden;
    ({ activeTag, activeGroup, activeSetId, queryResult, isolated, showShell, checkedSelection } = saved);
    activeNwd = saved.activeNwd && isCurrentNwdView(saved.activeNwd.view) ? saved.activeNwd : undefined;
    bulkSearchGeometry = saved.bulkSearchGeometry && { ...saved.bulkSearchGeometry, revision: selectionRevision };
    neighborhood = saved.neighborhood && { ...saved.neighborhood, revision: selectionRevision };
    hiddenCodes = saved.hidden;
    hiddenGeometry = saved.hiddenGeometry;
    clearedLayers = saved.clearedLayers;
    setCheckedNwd(saved.nodes);
    checkedNwdGuids = saved.guids;
    if (section && viewer) { viewer.section(section); syncSectionInputs(section); }
    if (projection && viewer) viewer.setProjection(projection);
    tagLink(activeTag?.code);
    syncTree();
    syncSavedSets();
    renderSelection();
    renderCard();
    showModel();
    if (camera && viewer) viewer.restoreCamera(camera);
    void releaseScenePreviews(previewAtStart);
  };
}

const {navigateFromCatalog, reset:resetCatalogNavigation} = createCatalogNavigation({
  get, report, activeSection: () => catalogSection, captureNavigationScene,
  openCatalogSection: section => openCatalogSection(section)
});

function renderIndexedSearch(withText, refined) {
  const container = get('project-index-search-results');
  const coverage = get('project-search-coverage');
  const models = indexSearch?.models ?? [];
  coverage.hidden = !withText;
  if (withText) {
    const sources = [t('main.registryTagsShort', { count: filteredTags.length }), t('main.tableRowsShort', { count: excelSearch?.total ?? (exactFailure ? t('main.unavailable') : '…') })];
    const stateNames = { ready: t('main.indexReady'), queued: t('main.indexQueued'), building: t('main.indexBuilding'), error: t('main.indexError') };
    if (indexSearchError) sources.push(t('main.nwdSearchUnavailable', { message: indexSearchError }));
    else if (!indexSearch) sources.push(t('main.checkingNwdSources'));
    else if (models.length) {
      sources.push(t('main.nwdNodesShort', { count: indexSearch.total }) + (indexSearch.complete ? '' : t('main.incompleteIndexSuffix')));
      for (const m of models) sources.push((m.modelName || m.model) + ' — ' + (stateNames[m.status] || m.status) +
        (m.status === 'building' ? ' ' + Math.round(m.progress || 0) + '%' : '') +
        (m.status === 'error' && m.error ? ' · ' + m.error : ''));
    }
    const otherModels = availableModels.filter(m => !['nwd','nwc','nwf'].includes(m.format));
    if (otherModels.length) sources.push(t('main.otherModelsOpen', { open: otherModels.length - remainingSearchModels().length, total: otherModels.length }));
    if (refined) sources.push(t('main.filtersApplied'));
    const summary = sources.join(' · ');
    if (coverage.textContent !== summary) coverage.textContent = summary;
  }
  container.replaceChildren();
  const failures = models.some(m => m.status === 'error') || indexSearchError;
  container.hidden = !withText || (!indexSearch?.items?.length && !failures && !models.length);
  if (container.hidden) return;
  const fields = [...new Set(models.flatMap(m => m.fields || []))];
  if (fields.length) {
    const details = element('details', undefined, 'project-row-context');
    details.append(element('summary', t('main.nwdSearchFields')), element('p', [t('main.nodeName'), t('main.nodeId'), 'GUID NWD', ...fields].join(' · ')));
    container.append(details);
  }
  if (failures) container.append(button(t('main.retryNwdSearch'), 'secondary-action', () =>
    void fetchIndexedSearch(search.value.trim(), exactRevision, 0, true)));
  if (!indexSearch?.items?.length || refined) return;
  container.prepend(element('h3', t('main.nwdNodesAndProperties', { count: indexSearch.total }), 'project-source-name'));
  for (const hit of indexSearch.items) {
    const row = element('div', undefined, 'project-source-row');
    const open = button(hit.name || '#' + hit.id, 'tag-button', event => openSearchHit(event.currentTarget,
      current => showNwdSourceNode(hit.model, hit.id, current, (node, view) =>
        hit.revision === view.session.contentHash && node?.name === hit.name && node.path === hit.path, { allowEmpty: true })));
    open.dataset.nwdHit = hit.model + '#' + hit.id;
    const value = String(hit.value ?? '').slice(0, 150);
    open.append(element('span', [hit.modelName || hit.model, '#' + hit.id, hit.field, value].filter(Boolean).join(' · '), 'project-row-context'));
    open.title = hit.path || '';
    row.append(open);
    container.append(row);
  }
  if (indexSearch.complete && indexSearch.items.length < indexSearch.total) container.append(button(t('main.showMoreNodes'), 'secondary-action',
    event => { event.currentTarget.disabled = true; void fetchIndexedSearch(search.value.trim(), exactRevision, indexSearch.items.length); }));
}

async function fetchIndexedSearch(query, revision, offset = 0, retry = false) {
  clearTimeout(indexTimer);
  try {
    const params = new URLSearchParams({ q: query, offset: String(offset), limit: '50' });
    if (retry) params.set('retry', '1');
    const page = await read('/api/nwd-search?' + params);
    if (revision !== exactRevision) return;
    indexSearchError = '';
    indexSearch = offset ? { ...page, items: [...indexSearch.items, ...page.items] } : page;
    if (!page.complete && page.models.some(m => m.status === 'queued' || m.status === 'building')) {
      indexTimer = setTimeout(() => fetchIndexedSearch(query, revision), 1400);
    }
  } catch (error) {
    if (revision !== exactRevision) return;
    indexSearchError = error.message;
  }
  // Polling must preserve a focused hit in the other sources and the open tree.
  renderIndexedSearch(catalogSection === 'search' && !exactSearchPane.hidden, searchPanel.active());
  updateProjectSearchActions();
}

function renderProjectSearch(active, withText, refined) {
  renderIndexedSearch(withText, refined);
  const similar = get('project-similar-search-results');
  similar.replaceChildren();
  similar.hidden = !withText || refined || !similarResults.length;
  if (!similar.hidden) {
    similar.append(element('h3', t('main.similarTagsCount', { count: similarResults.length }), 'project-source-name'));
    for (const hit of similarResults) {
      const item = button(hit.code, 'tag-button', () => {
        search.value = hit.code;
        search.dispatchEvent(new Event('input'));
        search.focus();
      });
      soma.mark(item,hit.code);
      item.title = t('main.searchExactCode', { code: hit.code });
      item.append(element('span', t('main.similarSpelling', { field: reasonFieldLabels[hit.field] || hit.field, value: hit.value }), 'project-row-context'));
      similar.append(item);
    }
  }
  const modelList = get('project-model-search-results');
  modelList.replaceChildren();
  modelList.hidden = !active || !rawModelMatches.length;
  if (!modelList.hidden) {
    modelList.append(element('h3', t('main.modelOnlyCount', { count: rawModelMatches.length }), 'project-source-name'));
    let shown = 0;
    const more = button(t('main.showMore'), 'secondary-action', append);
    modelList.append(more);
    function append() {
      for (const { guid, key, name, field, value } of rawModelMatches.slice(shown, shown + 50)) {
        const row = element('div', undefined, 'project-source-row');
        const item = button(name, 'tag-button', event => openSearchHit(event.currentTarget, () => {
          viewer.setModelVisibility(key, true);
          commitProjectSelection([], [guid], false);
        }));
        item.append(element('span', field + ' · ' + value.slice(0, 140), 'project-row-context'));
        row.append(item, resultBadge('model'));
        modelList.insertBefore(row, more);
      }
      shown += 50;
      more.hidden = shown >= rawModelMatches.length;
    }
    append();
  }
  const excelList = get('project-excel-search-results');
  excelList.replaceChildren();
  const rows = (excelSearch?.rows ?? []).filter(({ code }) =>
    !refined || (tagsByCode.has(code) && searchPanel.accepts(tagsByCode.get(code))));
  excelList.hidden = !withText || !(rows.length || excelSearch?.total && refined);
  if (!excelList.hidden) {
    const title = refined ? t('main.tableRows') : t('main.tableRowsCount', { count: excelSearch.total });
    excelList.append(element('h3', title, 'project-source-name'));
    for (const { tableId, name, source, rowNumber, sheet, column, letter, code, value } of rows) {
      const row = element('div', undefined, 'project-source-row');
      const open = button(t('main.nameRowNumber', { name, rowNumber }), 'tag-button', event => openSearchHit(event.currentTarget, () => {
        if (compactMode && activeDrawer === 'catalog') setDrawer('none');
        return excelTables.openRow(tableId, rowNumber);
      }));
      open.dataset.sourceRow = tableId + '/' + rowNumber;
      const context = [source, sheet, letter ? letter + rowNumber : '', column, String(value ?? '').slice(0, 140)].filter(Boolean).join(' · ');
      if (context) open.append(element('span', context, 'project-row-context'));
      row.append(open);
      if (code && tagsByCode.has(code)) row.append(resultBadge(searchGeometryKind(tagsByCode.get(code))));
      excelList.append(row);
    }
    if (excelSearch.rows.length < excelSearch.total) {
      excelList.append(button(t('main.showMoreRows'), 'secondary-action', () => void loadMoreSearchRows()));
    }
  }
  get('project-search-actions').hidden = !active;
  updateProjectSearchActions();
}

async function loadMoreSearchRows() {
  const revision = exactRevision;
  const page = excelSearch;
  const more = get('project-excel-search-results').querySelector('.secondary-action');
  more.disabled = true;
  try {
    const params = new URLSearchParams({ q: search.value.trim(), scope: 'project', excelOffset: page.rows.length });
    const { excel } = await read('/api/search?' + params);
    if (revision !== exactRevision || excelSearch !== page) return;
    excelSearch = { ...excel, rows: [...page.rows, ...excel.rows] };
    renderTree();
    get('project-excel-search-results').querySelector('.secondary-action')?.focus();
  } catch (error) {
    if (revision === exactRevision) toaster.show(error.message);
  } finally {
    more.disabled = false;
  }
}

function remainingSearchModels() {
  const loaded = new Set(viewer?.getLoadedModels().map(({ key }) => key) ?? []);
  return availableModels.filter(({ url, format }) => !loaded.has(url) && !['nwd', 'nwc', 'nwf'].includes(format));
}

function updateProjectSearchActions() {
  const actions = get('project-search-actions');
  const other = get('search-other-models');
  const remaining = remainingSearchModels().length;
  other.hidden = actions.hidden || exactSearchPane.hidden || !remaining || !modelReady;
  other.disabled = searchingOtherModels || searchBulkBusy;
  other.textContent = t('main.searchDisabledModels', { count: remaining });
  const nwd = [...nwdTreeViews.values()].map(view => view.searchResults).filter(Boolean);
  const waiting = openingModel || indexingNwdLinks || exactPending || nwd.some(result => result.geometryCount === undefined);
  const canApply = Boolean(rawModelMatches.length || filteredTags.some(hasSearchGeometry) ||
    nwd.some(result => result.geometryCount));
  const disabled = actions.hidden || !modelReady || !canApply || waiting || searchBulkBusy || searchingOtherModels;
  const save = get('search-save-set');
  const includeIndex = !exactSearchPane.hidden && search.value.trim() && !searchPanel.active();
  const indexed = includeIndex ? indexSearch?.total ?? 0 : 0;
  const building = includeIndex && !indexSearchError && (!indexSearch ||
    indexSearch.models.some(m => ['queued','building'].includes(m.status)));
  save.hidden = Boolean(report);
  save.disabled = actions.hidden || exactPending || Boolean(exactFailure) || searchPanel.waiting() ||
    !setsReady || searchingOtherModels || building || !(filteredTags.length || rawModelMatches.length || indexed);
  save.title = t('main.searchSaveTitle', { tags: filteredTags.length, untagged: rawModelMatches.length, nwd: indexed });
  get('search-highlight-all').disabled = disabled;
  get('search-isolate-all').disabled = disabled;
  const message = searchBulkMessage || (searchBulkBusy ? t('main.preparingMatchedGeometry')
    : searchingOtherModels ? t('main.openingRemainingModels')
    : waiting ? t('main.searchingProject') : exactFailure ||
      (!canApply ? (modelLinksUnavailable ? t('main.linkCheckUnavailable') : t('main.noGeometryForGroupSelection')) : ''));
  const status = get('project-search-status');
  status.hidden = actions.hidden || !message;
  if (status.textContent !== message) status.textContent = message;
}

async function includeOtherSearchModels() {
  if (searchingOtherModels) return;
  searchingOtherModels = true;
  updateProjectSearchActions();
  try {
    for (const model of remainingSearchModels()) {
      if (!await addFederatedModel(model, { link: false })) break;
    }
  } finally {
    searchingOtherModels = false;
    renderTree();
  }
}

function commitProjectSelection(codes, ids, isolate, { focus = true, source } = {}) {
  for (const code of codes) hiddenCodes.delete(code);
  for (const guid of ids) hiddenGeometry.delete(guid);
  for (const view of nwdTreeViews.values()) {
    for (const guid of ids) view.hidden.delete(guid);
  }
  selectionRevision++;
  activeTag = activeGroup = activeNwd = activeSetId = undefined;
  checkedSelection = new Set(codes);
  setCheckedNwd();
  bulkSearchGeometry = { revision: selectionRevision, ids, source };
  isolated = isolate;
  if (report) report.setContext({ mode: isolated ? 'isolate' : 'context' });
  tagLink();
  syncTree();
  syncSavedSets();
  renderSelection({ activate: true });
  renderCard();
  showModel({ focus });
  if (compactMode && activeDrawer === 'catalog') setDrawer('none');
}

async function applyProjectSearch(isolate) {
  if (searchBulkBusy) return;
  const scope = searchScopeRevision;
  const selection = selectionRevision;
  const current = () => catalogSection === 'search' && scope === searchScopeRevision && selection === selectionRevision;
  const linked = filteredTags.filter(hasSearchGeometry);
  const codes = linked.map(({ code }) => code);
  const ids = new Set(rawModelMatches.map(({ guid }) => guid));
  searchBulkBusy = true;
  searchBulkMessage = '';
  updateProjectSearchActions();
  try {
    await releaseScenePreviews();
    if (!current()) return;
    const preview = report ? 0 : ++scenePreviewGeneration;
    const plans = await Promise.all([...nwdTreeViews.values()].map(async view => {
      const extra = codes.map(code => nwdTagLocations.get(code))
        .filter(location => location?.view === view).map(({ nodeId }) => nodeId);
      const elements = codes.flatMap(code => nwdRegistryMatches.get(code) ?? [])
        .filter(match => match.view === view).flatMap(({ ids }) => ids);
      const filterId = view.searchResults?.filterId;
      if (!filterId && !extra.length && !elements.length) return null;
      const plan = await viewer.nwdSearchGeometry(view.session, filterId, extra, elements);
      if (plan.overLimit || view.session.loadedTriangles + plan.triangles > view.session.branchCap) {
        throw new Error(t('main.searchGeometryLimit', { filename: view.filename }));
      }
      return { view, plan };
    }));
    if (!current()) return;
    if (report && codes.length) await report.loadCodes(codes);
    for (const entry of plans.filter(Boolean)) {
      if (!current() || !isCurrentNwdView(entry.view)) return;
      const { view, plan } = entry;
      setNwdGeometryBusy(view, true);
      try {
        await viewer.loadNwdSearchGeometry(view.session, plan, current, preview);
      } finally {
        if (isCurrentNwdView(view)) setNwdGeometryBusy(view, false);
      }
      if (!current()) return;
      await refreshNwdGeometryRows(view);
      for (const guid of plan.guids) ids.add(guid);
    }
    if (!current()) return;
    for (const tag of linked) {
      for (const guid of tag.geometryIds) if (viewer.hasGeometry(guid)) ids.add(guid);
    }
    if (ids.size) commitProjectSelection(codes, [...ids], isolate);
    else searchBulkMessage = t('main.foundTagsNotLinked');
  } catch (error) {
    if (current() && error.name !== 'AbortError') searchBulkMessage = error.message;
  } finally {
    searchBulkBusy = false;
    updateProjectSearchActions();
  }
}

function syncTree() {
  excelTables.syncTag(activeTag?.code);
  syncNwdSelection();
  for (const [name, { choose, groupCheckbox, codes }] of branches) {
    choose.setAttribute('aria-pressed', String(name === activeGroup));
    if (groupCheckbox && codes?.length) {
      const checkedCount = checkedSelection ? codes.filter((c) => checkedSelection.has(c)).length : 0;
      groupCheckbox.checked = checkedCount === codes.length;
      groupCheckbox.indeterminate = checkedCount > 0 && checkedCount < codes.length;
    }
  }
  for (const [code, { row, checkbox, wrapper, stateContainer, tag }] of tagButtons) {
    const isChecked = checkedSelection?.has(code) ?? false;
    const isCurrent = code === activeTag?.code;
    checkbox.checked = isChecked;
    if (isCurrent) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
    if (wrapper && stateContainer && tag) {
      const isSelected = isCurrent || isChecked;
      const guids = [...(tag.geometryIds ?? []), ...registryNwdGuids(code)];
      const loadedGuids = guids.filter((g) => viewer?.hasGeometry?.(g));
      const isHidden = hiddenCodes.has(code) || (loadedGuids.length > 0 && loadedGuids.every((g) => hiddenGeometry.has(g) || [...nwdTreeViews.values()].some((v) => v.hidden.has(g))));
      const isUnloaded = (nwdTagLocations.has(code) || Boolean(tag.nwdBranch)) && loadedGuids.length === 0;
      const isReview = importedNwdMatches.has(code) && importedNwdMatches.get(code).selected == null;
      const isNoLink = !isReview && !isUnloaded && searchGeometryKind(tag) === 'data';
      wrapper.dataset.selected = String(isSelected);
      wrapper.dataset.hidden = String(isHidden);
      wrapper.dataset.unloaded = String(isUnloaded);
      wrapper.dataset.review = String(isReview);
      wrapper.dataset.noLink = String(isNoLink);
      const pills = [];
      const labels = [];
      const addPill = (cls, key) => {
        const text = t(key);
        const pill = element('span', text, 'tree-state-pill ' + cls);
        pill.dataset.state = cls.replace(/^is-/, '');
        pills.push(pill);
        labels.push(text);
      };
      if (isSelected) addPill('is-selected', 'tree.selected');
      if (isHidden) addPill('is-hidden', 'tree.hidden');
      if (isUnloaded) addPill('is-unloaded', 'tree.unloaded');
      if (isReview) addPill('is-review', 'registry.link.review');
      if (isNoLink) addPill('is-unlinked', 'registry.link.none');
      stateContainer.replaceChildren(...pills);
      if (labels.length) row.setAttribute('aria-description', labels.join(' · '));
      else row.removeAttribute('aria-description');
    }
  }
}

function selectedTags() {
  if (checkedNwd.size) {
    const codes = new Set(checkedSelection);
    for (const [code, { view, nodeId }] of nwdTagLocations) {
      if (nwdCheckState(nwdRangesFor(view), nodeId)) codes.add(code);
    }
    return [...codes].map((code) => tagsByCode.get(code)).filter(Boolean);
  }
  if (checkedSelection) {
    return [...checkedSelection].map((code) => tagsByCode.get(code)).filter(Boolean);
  }
  if (activeTag) return [activeTag];
  return activeGroup
    ? filteredTags.filter((tag) => (tag.category || t('main.noGroup')) === activeGroup)
    : [];
}

function selectedGeometryIds(chosen = selectedTags()) {
  const bulk = bulkSearchGeometry?.revision === selectionRevision ? bulkSearchGeometry : null;
  if (bulk && bulk.source !== 'saved') return bulk.ids;
  if (activeNwd && !checkedSelection && !checkedNwd.size) return activeNwd.guids;
  const picked = bulk && new Set(bulk.ids);
  const explicit = chosen.filter(tag => (!checkedNwd.size || checkedSelection?.has(tag.code)) &&
    (!picked || !tag.geometryIds.some(guid => picked.has(guid))));
  const tagGuids = explicit.flatMap((tag) => nwdTagLocations.has(tag.code)
    ? tag.geometryIds.filter((id) => viewer?.hasGeometry(id))
    : tag.geometryIds);
  return [...new Set([...tagGuids, ...explicit.flatMap(tag => registryNwdGuids(tag.code)), ...checkedNwdGuids, ...(bulk?.ids ?? [])])];
}

function hiddenNwdCount() {
  let count = 0;
  for (const view of nwdTreeViews.values()) count += view.hidden.size;
  return count;
}

function renderSavedSets() {
  setList.replaceChildren();
  get('set-count').textContent = savedSets.length ? String(savedSets.length) : '';
  const setsDetails = setList.closest('details');
  if (!savedSets.length) {
    setList.append(element('p', t('main.emptySavedSetsHint')));
  }
  if (setsDetails) setsDetails.open = true;
  for (const set of savedSets) {
    const row = element('div', undefined, 'view-row');
    const item = button(undefined, 'set-button', () => { void activateSavedSet(set); });
    item.dataset.setId = String(set.id);
    item.setAttribute('aria-label', t('main.showSetAria', { name: set.name }));
    item.append(element('span', set.name), element('span', set.rules ? t('main.byConditions') : [set.codes.length && t('main.setTagsCount', { count: set.codes.length }), set.geometryIds?.length && '3D ' + set.geometryIds.length, set.nwdNodes?.length && 'NWD ' + countNwdRanges(groupNwdRanges(set.nwdNodes))].filter(Boolean).join(' · ')));
    const editBtn = button('✎', 'secondary-action view-remove', () => openSetDialog('rename', set));
    editBtn.title = t('main.renameSet');
    editBtn.setAttribute('aria-label', t('main.renameSetAria', { name: set.name }));
    const delBtn = button('×', 'secondary-action view-remove', () => openSetDialog('delete', set));
    delBtn.title = t('main.deleteSet');
    delBtn.setAttribute('aria-label', t('main.deleteSetAria', { name: set.name }));
    row.append(item, editBtn, delBtn);
    setList.append(row);
  }
  syncSavedSets();
}

function syncSavedSets() {
  for (const item of setList.querySelectorAll('button[data-set-id]')) {
    item.setAttribute('aria-pressed', String(Number(item.dataset.setId) === activeSetId));
  }
}

function rememberSet(saved) {
  savedSets = [...savedSets.filter((item) => item.id !== saved.id), saved]
    .sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  renderSavedSets();
}

function setRegistry(latest) {
  void soma.checkTags(latest);
  tags = latest;
  if (!get('first-file').hidden) showFileStart(true);
  tagsByCode = new Map(tags.map((tag) => [tag.code, tag]));
  tagByGuid = new Map();
  for (const tag of tags) {
    for (const id of tag.geometryIds) tagByGuid.set(id, tag);
  }
  searchPanel.setRegistry(tags);
  void syncNwdTagBindings();
}

async function runAutoLink({ targetTags = null, notify = true } = {}) {
  const loadedElements = viewer?.getAllElementsMeta?.() || [];
  const elements = loadedElements.filter(({ nwdOccurrence }) => nwdOccurrence == null);
  if (!elements.length) return { matchedTags: 0, matchedElements: 0 };
  const pool = targetTags || tags;
  const hasUnlinked = pool.some((t) => !t.geometryIds || !t.geometryIds.length);
  if (!hasUnlinked) return { matchedTags: 0, matchedElements: 0 };

  let savedRules = [];
  try {
    const res = await read('/api/link-rules');
    if (!Array.isArray(res.rules)) throw new Error(t('main.invalidRules'));
    savedRules = res.rules;
  } catch (error) {
    toaster.show(t('main.rulesReadFailed'));
    return { matchedTags: 0, matchedElements: 0, skipped: true };
  }

  const auto = autoLinkTagsToElements({ tags: pool, elements, savedRules });
  return applyAutoLinks(auto,notify);
}

async function applyAutoLinks(auto,notify=false) {
  if (!auto.links.length) return { matchedTags: 0, matchedElements: 0 };
  const applied = await write('/api/geometry/apply-links', 'POST', { links: auto.links, replaceExisting: false });
  if (applied.skipped) {
    auto.matchedTags = auto.matchedElements = applied.linked;
    toaster.show(t('main.partialAlreadyLinked', { count: applied.skipped }));
  }
  const { tags: latest } = await read('/api/tags');
  setRegistry(latest);
  renderTree();
  renderSelection();
  renderCard();
  showModel();
  if (notify) {
    toaster.show(t('main.autoLinkedToast', { tags: auto.matchedTags, elements: auto.matchedElements }));
  }
  return auto;
}

async function showImportedRegistry({ kind, set, tableId, tags: importedTags, stats }, nwdBranch = '', plan) {
  if (kind === 'table-source') {
    toaster.show(t('main.sourceSavedRows', { count: stats.rows }));
    await excelTables.openRow(tableId);
    return;
  }
  if (kind === 'nwd-export') {
    const message = [t('main.tableNodesCount', { count: stats.objects }), t('main.propertyRowsCount', { count: stats.properties })];
    const display = get('excel-result');
    display.textContent = message.join(' · ');
    display.hidden = false;
    toaster.show(display.textContent);
    void excelTables.openRow(tableId, 2);
    return;
  }
  for (const tag of importedTags) tagsByCode.set(tag.code, tag);
  setRegistry([...tagsByCode.values()].sort((a, b) => a.code.localeCompare(b.code, 'ru', { numeric: true })));
  search.value = '';
  clearExactResults();
  renderTree();
  if (set) {
    rememberSet(set);
    applySavedSet(set);
    toaster.show(t('main.setSavedToast', { name: set.name }));
  }
  excelTables.remember(tableId);

  let autoLinked = 0;
  let nwd = { linked: 0, pending: 0, found: new Set() };
  if (nwdTreeViews.size) {
    const result = get('excel-result');
    result.textContent = t('main.searchingTagCodesNwd');
    result.hidden = false;
  }
  try {
    nwd = plan ? await applyNwdProposals(importedTags,plan.proposed) : await matchImportedNwdTags(importedTags, nwdBranch);
    const auto = plan ? await applyAutoLinks(plan.auto) :
      await runAutoLink({ targetTags: importedTags.filter(({ code }) => !nwd.found.has(code)), notify: false });
    autoLinked = auto.matchedTags;
    if (autoLinked > 0 && set) {
      applySavedSet(set);
    }
  } catch (error) {
    if (error.name !== 'AbortError') toaster.show(t('main.autoLinkFailed', { message: error.message }));
  }

  const remainingWithout = Math.max(0, stats.withoutGeometry - autoLinked - nwd.linked - nwd.pending);
  const result = get('excel-result');
  const parts = [t('main.importedTagsCount', { count: stats.total })];
  if (autoLinked > 0) parts.push(t('main.autoLinkedTo3d', { count: autoLinked }));
  if (nwd.linked) parts.push(t('main.linkedWithNwd', { count: nwd.linked }));
  if (nwd.pending) parts.push(t('main.pendingNwdReview', { count: nwd.pending }));
  parts.push(t('main.withoutGeometryCount', { count: remainingWithout }));
  if (stats.conflicts) parts.push(t('main.conflictingFieldsCount', { count: stats.conflicts }));
  if (stats.noTag || stats.invalidTags) parts.push(t('main.rowsWithoutRecognizedTag', { count: stats.noTag + stats.invalidTags }));
  result.textContent = parts.join(', ') + '.';
  result.hidden = false;
  if (!set) await excelTables.openRow(tableId);
  if (autoLinked > 0) {
    toaster.show(t('main.importCompleteAutoLinked', { linked: autoLinked, total: stats.total }));
  }
}

async function loadSavedSets() {
  try {
    const { sets } = await read('/api/tag-sets');
    savedSets = sets;
    setsReady = true;
    updateProjectSearchActions();
    renderSavedSets();
    renderSelection();
  } catch (error) {
    setList.replaceChildren(element('p', error.message));
  }
}

async function activateSavedSet(set) {
  const revision = ++selectionRevision;
  await releaseScenePreviews();
  if (revision !== selectionRevision) return;
  try {
    if (set.rules) {
      const [{ tags: latest }, current] = await Promise.all([
        read('/api/tags'), read('/api/tag-sets/' + set.id)
      ]);
      if (revision !== selectionRevision) return;
      setRegistry(latest);
      savedSets = savedSets.map((item) => item.id === current.id ? current : item);
      set = current;
    }
    const missing = new Set();
    for (const ref of set.nwdNodes ?? []) {
      const model = availableModels.find(({ filename, sizeBytes }) => filename === ref.model && sizeBytes === ref.size);
      if (model && !federatedUrls.has(model.url)) missing.add(model);
    }
    for (const model of missing) {
      if (revision !== selectionRevision) return;
      await addFederatedModel(model);
    }
    if (revision !== selectionRevision) return;
    const views = new Map([...nwdTreeViews.values()].map(v => [v.filename, v]));
    if (set.nwdNodes?.some(ref => ref.revision && views.get(ref.model)?.session.contentHash !== ref.revision)) {
      toaster.show(t('main.setRequiresOriginalNwd'));
      return;
    }
    applySavedSet(set, false, true);
  } catch (error) {
    if (revision === selectionRevision) selectionStatus.textContent = error.message;
  }
}

function renderSelection({ activate = false } = {}) {
  selectionPanel.replaceChildren();
  selectionPanel.hidden = !checkedSelection && !checkedNwd.size && !activeGroup && !activeTag && !activeNwd;
  get('scene-selection-actions').hidden = Boolean(report) || selectionPanel.hidden;
  get('clear-scene-selection').disabled = selectionPanel.hidden;
  if (!modelReady) {
    isolateButton.hidden = true;
    get('scene-save-set').hidden = get('scene-neighborhood').hidden = true;
  }
  // Keep the active object and the checked set in the same scroll area.
  const grouped = Boolean(checkedSelection || checkedNwd.size || activeGroup);
  const content = get('detail-content');
  const first = grouped ? selectionPanel : card;
  if (content.firstElementChild !== first) content.prepend(first);
  selectionPanel.classList.toggle('single-object', !grouped);
  if (activate) content.scrollTop = 0;
  syncDetailVisibility();
  if (selectionPanel.hidden) return;
  const set = savedSets.find((item) => item.id === activeSetId);
  const chosen = selectedTags();
  const actions = element('div', undefined, 'selection-actions');
  if (activeGroup) {
    selectionPanel.append(element('h3', activeGroup), rows([
      [t('main.tagsInSelection'), chosen.length], [t('main.withGeometry'), chosen.filter(hasSearchGeometry).length]
    ]));
  } else {
    const bulk = bulkSearchGeometry?.revision === selectionRevision ? bulkSearchGeometry : null;
    const title = bulk ? (bulk.source === 'frame' ? t('main.selectionIn3d') : t('main.searchResults')) : queryResult?.source === 'ai' ? t('main.aiSearchResults') :
      queryResult ? t('main.conditionalSelection') : t('main.manualSelection');
    const single = !checkedSelection && !checkedNwd.size && (activeNwd?.node.name || activeTag?.code);
    if (!single || set) selectionPanel.append(element('h3', set?.name ?? title));
    const chosenCodes = checkedNwd.size ? new Set(checkedSelection) : new Set(chosen.map(({ code }) => code));
    const changed = set && (set.codes.length !== chosenCodes.size ||
      set.codes.some((code) => !chosenCodes.has(code)) ||
      (set.nwdNodes?.length ?? 0) !== checkedNwd.size ||
      set.nwdNodes?.some((ref) => Boolean(checkedNwd.get(nwdRefKey(ref))?.excluded) !== Boolean(ref.excluded) ||
        !checkedNwd.has(nwdRefKey(ref))));
    const tagSuffix = chosen.length ? t('main.tagsCountSuffix', { count: chosen.length }) : '';
    const count = single && activeNwd ? t('main.nwdNodesCount', { count: activeNwd.node.end - activeNwd.node.id + 1 }) : bulk ? t('main.objects3dCount', { count: bulk.ids.length }) + tagSuffix
      : checkedNwd.size
      ? t('main.nwdElementsAndBranches', { count: countNwdRanges(checkedNwdRanges) }) + tagSuffix
      : t('main.tagsInSelectionCount', { count: chosen.length });
    selectionPanel.append(element('p', count +
      (changed ? t('main.selectionChangedSuffix') : ''), 'selection-count'));
    const missing = chosen.filter((tag) => !hasSearchGeometry(tag)).length;
    if (missing) selectionPanel.append(element('p', t('main.withoutGeometryDash', { count: missing }), 'selection-count'));
  }
  if (queryResult?.rules.length) {
    if (queryResult.source !== 'ai') {
      selectionPanel.append(element('p', describeRules(queryResult.rules), 'selection-count'));
      actions.append(button(set?.rules ? t('main.editSetConditions') : t('main.editConditions'),
        'secondary-action', () => openRuleEditor(queryResult.rules, set?.rules ? set : undefined)));
    }
  }
  const hasObjects = bulkSearchGeometry?.revision === selectionRevision && bulkSearchGeometry.ids.length;
  const saveNew = button(report ? t('main.saveSetInTectum') : t('main.saveToSet'),
    report ? 'secondary-action' : 'detail-action', () => openSetDialog('create'));
  saveNew.disabled = !setsReady || (!chosen.length && !checkedNwd.size && !hasObjects && !activeNwd);
  if (set && !set.rules) {
    const update = button(t('main.saveChanges'), 'detail-action', () => openSetDialog('update', set));
    update.disabled = !chosen.length && !checkedNwd.size && !hasObjects;
    actions.append(update);
  }
  const nwdCount = countNwdRanges(checkedNwdRanges);
  const paintCodes = (nwdCount ? chosen.filter(({ code }) => checkedSelection?.has(code)) : chosen).map(({ code }) => code);
  const paint = button(t('main.colorSelection'), 'secondary-action', () => {
    const nwdRanges = [...checkedNwdRanges].flatMap(([key, ranges]) => {
      const [model, size] = JSON.parse(key);
      return ranges.map((range) => ({ model, size, ...range }));
    });
    const label = [nwdCount ? t('main.nwdNodesCount', { count: nwdCount }) : '', paintCodes.length ? t('main.tagsCountLong', { count: paintCodes.length }) : '']
      .filter(Boolean).join(' · ');
    modelColors.open({ codes: paintCodes, nwdRanges }, label);
  });
  paint.disabled = !paintCodes.length && !nwdCount;
  actions.append(paint);
  const exportSelection = button(nwdExportPending ? t('main.exportingXlsx') : t('main.exportXlsx'), 'secondary-action', () => {
    if (nwdCount) void exportNwdXlsx(chosen);
    else void exportTagsXlsx(chosen.map(({ code }) => code));
  });
  exportSelection.disabled = nwdExportPending || (!chosen.length && !nwdCount);
  actions.append(exportSelection);
  if (report) actions.append(button(t('main.saveToMetabase'), 'detail-action', report.openSets));
  if (!saveNew.disabled && (checkedSelection || checkedNwd.size || activeGroup || report || !modelReady)) {
    saveNew.title = t('main.currentSelectionTooltip', { tags: chosen.length, nwd: nwdCount });
    actions.prepend(saveNew);
  }
  if (report) actions.append(button(t('main.clearSelection'), 'secondary-action', resetSelection));
  if (set) actions.append(button(t('main.deleteSet'), 'secondary-action danger-action', () => openSetDialog('delete', set)));
  selectionPanel.append(actions);
}

function applySavedSet(set, preserveView = false, load = false) {
  selectionRevision++;
  activeNwd = undefined;
  const wasScoped = Boolean(queryResult);
  clearQueryContext();
  checkedSelection = new Set(set.codes);
  setCheckedNwd(set.nwdNodes);
  bulkSearchGeometry = set.geometryIds?.length
    ? { revision: selectionRevision, ids: set.geometryIds, source: 'saved' } : undefined;
  if (set.rules) {
    queryResult = { source: 'set', rules: set.rules, codes: new Set(set.codes) };
    search.value = '';
    clearExactResults();
  }
  activeSetId = set.id;
  activeGroup = undefined;
  if (!preserveView) {
    activeTag = undefined;
    isolated = false;
  }
  tagLink();
  if (wasScoped || set.rules) renderTree();
  else syncTree();
  syncSavedSets();
  renderSelection({ activate: true });
  renderCard();
  showModel({ focus: !preserveView });
  const loading = refreshCheckedNwd({ load, focus: !preserveView });
  if (compactMode && activeDrawer === 'catalog') setDrawer('none');
  return loading;
}

function toggleManualTag(code, enabled) {
  checkedSelection ??= new Set();
  if (enabled) checkedSelection.add(code);
  else checkedSelection.delete(code);
  finishManualSelection();
}

function finishManualSelection() {
  selectionRevision++;
  activeNwd = undefined;
  if (queryResult) {
    if (queryResult.source === 'set') activeSetId = undefined;
    queryResult = { ...queryResult, rules: [], source: 'manual' };
  }
  if (!checkedSelection?.size && !activeSetId) checkedSelection = undefined;
  checkedNwdGuids = [];
  activeGroup = undefined;
  tagLink();
  syncTree();
  renderSelection({ activate: true });
  renderCard();
  showModel();
  void refreshCheckedNwd({ focus: true });
  saveSessionContext();
}

function saveResult(result) {
  if (result.codes.length || result.geometryIds?.length || result.nwdNodes?.length) openSetDialog('create', undefined, result);
}

const destination = get('set-existing');
function setDestination(append) {
  get('set-new').setAttribute('aria-pressed', String(!append));
  get('set-append').setAttribute('aria-pressed', String(append));
  get('set-existing-field').hidden = destination.disabled = !append;
  get('set-name-field').hidden = setName.disabled = append;
  setSubmit.textContent = append ? t('main.add') : t('main.save');
  const selected = savedSets.find(set => set.id === Number(destination.value));
  const note = get('set-append-note');
  note.hidden = !append;
  note.textContent = selected?.rules
    ? t('main.appendRulesNote')
    : t('main.appendItemsNote');
  if (append && selected && !selected.rules && setOperation.codes.length &&
      !setOperation.nwdNodes.length && !setOperation.geometryIds.length) {
    const current = new Set(selected.codes);
    const codes = new Set(setOperation.codes);
    const added = [...codes].filter(code => !current.has(code)).length;
    note.textContent = added
      ? t('main.newTagsSummary', { added, duplicates: codes.size - added, total: current.size + added })
      : t('main.allTagsAlreadyInSet');
  }
  setError.hidden = true;
}
get('set-new').onclick = () => { setDestination(false); setName.select(); };
get('set-append').onclick = () => { setDestination(true); destination.focus(); };
destination.onchange = () => setDestination(true);

function openSetDialog(action, set, result) {
  const deleting = action === 'delete';
  const rename = action === 'rename';
  const singleNode = activeNwd && !checkedNwd.size && !checkedSelection;
  const bulk = bulkSearchGeometry?.revision === selectionRevision ? bulkSearchGeometry : null;
  const snapshot = result ?? (rename || deleting ? set : {
    codes: checkedNwd.size ? [...(checkedSelection ?? [])] : singleNode ? [] : selectedTags().map(t => t.code),
    nwdNodes: singleNode ? [nwdNodeRef(activeNwd.view, activeNwd.node)] : [...checkedNwd.values()],
    geometryIds: bulk?.ids ?? []
  });
  const { codes, nwdNodes = [], geometryIds = [], rules } = snapshot;
  setOperation = { action, set, codes, nwdNodes, geometryIds, rules, result };
  get('set-dialog-title').textContent = deleting ? t('main.deleteSet') : rename ? t('main.renameSet') :
    action === 'update' ? t('main.editSet') : t('main.saveSet');
  get('set-dialog-note').textContent = deleting ? t('main.deleteSetConfirm', { name: set.name }) :
    rules ? describeRules(rules) : [
      codes.length && t('main.tagsCountLong', { count: codes.length }),
      nwdNodes.length && t('main.nwdNodesCount', { count: countNwdRanges(groupNwdRanges(nwdNodes)) }),
      geometryIds.length && t('main.objects3dCount', { count: geometryIds.length }),
      result?.partial && t('main.withoutUnavailableNwd'),
      result?.skipped && t('main.rowsWithoutValidTag', { count: result.skipped }),
      result?.unlinked && t('main.codesForRegistry', { count: result.unlinked })
    ].filter(Boolean).join(' · ');
  get('set-destination').hidden = action !== 'create';
  destination.replaceChildren(...savedSets.map(item => new Option(item.name, String(item.id))));
  if (activeSetId != null && savedSets.some(s => s.id === activeSetId)) destination.value = String(activeSetId);
  get('set-append').disabled = !savedSets.length;
  get('set-append').title = savedSets.length ? '' : t('main.noSetsYet');
  setDestination(false);
  get('set-name-field').hidden = deleting;
  setName.disabled = deleting;
  setName.value = deleting ? '' : (set?.name ?? result?.name ?? '').slice(0,80);
  setSubmit.textContent = deleting ? t('main.delete') : t('main.save');
  setSubmit.classList.toggle('danger-submit', deleting);
  setError.hidden = true;
  setDialog.showModal();
  if (deleting) setCancel.focus();
  else setName.select();
}

get('set-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!setOperation || setPending) return;
  const { action, set, codes, nwdNodes, geometryIds, rules, result } = setOperation;
  const deleting = action === 'delete';
  const appendTo = action === 'create' && !destination.disabled ? Number(destination.value) : undefined;
  setPending = true;
  get('set-destination').inert = true;
  setName.readOnly = true;
  setSubmit.disabled = true;
  setCancel.disabled = true;
  setError.hidden = true;
  try {
    const path = '/api/tag-sets' + (set ? '/' + set.id : '');
    if (result?.importSheet) {
      await result.importSheet({ createSet:true, appendTo, setName:setName.value });
      setDialog.close();
      return;
    }
    if (deleting) {
      await read(path, { method: 'DELETE' });
      savedSets = savedSets.filter((item) => item.id !== set.id);
      activeSetId = undefined;
      if (queryResult?.source === 'set') queryResult.source = 'rules';
      renderSavedSets();
      renderSelection();
      toaster.show(t('main.setDeletedToast', { name: set.name }));
    } else {
      const name = setName.value;
      const saved = result?.path
        ? await write(result.path, 'POST', { ...result.options, save: { name, appendTo, codes, unlinked:result.unlinked } })
        : await write(path, action === 'create' ? 'POST' : 'PUT',
            { name, appendTo, ...(rules ? { rules } : { codes, nwdNodes, geometryIds }) });
      rememberSet(saved);
      if (result?.unlinked) {
        try {
          setRegistry((await read('/api/tags')).tags);
          renderTree();
          result.reload();
        } catch {
          toaster.show(t('main.setSavedPageRefresh'));
        }
      }
      if (result && appendTo === activeSetId && appendTo != null) {
        // Keep the source filters and the current selection, but don't let a stale
        // selection overwrite the expanded set via “Save changes”.
        activeSetId = undefined;
        syncSavedSets();
      }
      if (!result && action !== 'rename') applySavedSet(saved, true);
      else renderSelection();
      toaster.show(action === 'create' && !appendTo ? t('main.setSavedName', { name: saved.name }) : t('main.setUpdatedName', { name: saved.name }));
    }
    setDialog.close();
    const details = setList.closest('details');
    if (savedSets.length) details.open = true;
    if (result) return;
    const focus = setList.querySelector('[aria-pressed="true"]') ?? details.querySelector('summary');
    focus.focus({ preventScroll: true });
  } catch (error) {
    setError.textContent = error.message;
    setError.hidden = false;
  } finally {
    setPending = false;
    get('set-destination').inert = false;
    setName.readOnly = false;
    setSubmit.disabled = false;
    setCancel.disabled = false;
  }
});
setCancel.addEventListener('click', () => setDialog.close());
setDialog.addEventListener('cancel', (event) => {
  if (setPending) event.preventDefault();
});

function geometryFor(records) {
  const linked = [];
  const missing = [];
  for (const tag of records) {
    const hasGeometry = tag.geometryIds.some(viewer.hasGeometry) || registryNwdGuids(tag.code).some(viewer.hasGeometry);
    const group = hasGeometry ? linked : missing;
    group.push(tag);
  }
  return { linked, missing };
}

function showModel({ focus = false, overview = false, fullExtent = false } = {}) {
  if (!modelReady) return;
  const chosen = selectedTags();
  const selectionActive = Boolean(checkedSelection || checkedNwd.size || activeTag || activeGroup);
  const { linked, missing } = geometryFor(chosen);
  const scope = selectionActive ? linked : geometryFor(tags).linked;
  const ids = selectedGeometryIds(chosen);
  const hiddenIds = new Set([...hiddenCodes].flatMap(code =>
    [...(tagsByCode.get(code)?.geometryIds ?? []), ...registryNwdGuids(code)]));
  for (const guid of hiddenGeometry) hiddenIds.add(guid);
  for (const view of nwdTreeViews.values()) {
    for (const guid of view.hidden) hiddenIds.add(guid);
  }
  const cube = reportCubeSide && ids.length ? viewer.selectionCube(ids, reportCubeSide) : null;
  const localCube = !report && neighborhood?.revision === selectionRevision ? neighborhood.box : null;
  const region = isolated ? null : (cube || localCube);
  if (report) {
    const scope = cube ? [selectionRevision, ...cube.min.toArray(), ...cube.max.toArray()].join('/') : '';
    if (scope !== cubeScope) {
      cubeScope = scope;
      cubeGeneration++;
      cubeBusy = revealCube = false;
      get('report-cube-status').textContent = '';
    }
    if (isolated && cubeBusy) {
      cubeGeneration++;
      cubeBusy = false;
      get('report-cube-status').textContent = '';
    }
    get('report-cube-status').hidden = isolated;
  }
  const visuals = modelColors.visuals(tags, scope, nwdTreeViews.values());
  if (datasetPaint?.revision === selectionRevision) {
    visuals.colors = new Map([...visuals.colors, ...datasetPaint.colors]);
    visuals.emphasize = new Set(datasetPaint.colors.keys());
    const normalNwdColor = visuals.nwdColor;
    visuals.nwdColor = (model, occurrence, guid) => datasetPaint.colors.get(guid) || normalNwdColor?.(model, occurrence);
  } else {
    get('dataset-scene-legend').hidden = true;
  }
  const display = viewer.present(ids, {
    isolate: isolated,
    region,
    showShell,
    hidden: hiddenIds.size && !(region && revealCube) ? hiddenIds : null,
    clearedLayers,
    dimOpacity,
    ...visuals
  });
  isolated = display.isolationActive;
  if (!report) {
    const layers = viewer.getLoadedModels();
    const waitingForPart = !display.visible && nwdTreeViews.size > 0 &&
      !layers.some(layer => layer.visible && layer.elements) &&
      layers.some(layer => layer.visible && viewer.hasNwdSession(layer.key));
    get('viewer').classList.toggle('awaiting-geometry', waitingForPart);
    get('overview').hidden = !modelReady || waitingForPart;
    if (connection.dataset.state === 'ready' && modelReady && !openingModel) {
      connection.hidden = waitingForPart;
    }
    isolateButton.textContent = isolated ? t('main.showAll') : t('main.isolateSelection');
  }
  tagMetrics.render({ chosen, linked, missing, enabled: selectionActive });
  isolateButton.disabled = display.picked === 0;
  const sceneLabel = get('scene-selected-object');
  const objectName = activeNwd?.node.name || activeTag?.displayName || activeTag?.ifcName?.replace(/\s+unknown$/i, '').trim();
  sceneLabel.textContent = [...new Set([activeTag?.code, objectName].filter(Boolean))].join(' · ');
  sceneLabel.title = sceneLabel.textContent;
  sceneLabel.hidden = Boolean(report) || !sceneLabel.textContent;
  const around = get('scene-neighborhood');
  const single = !checkedSelection && !checkedNwd.size && !activeGroup && Boolean(activeTag || activeNwd);
  get('scene-save-set').hidden = !single;
  get('scene-selection-actions').hidden = Boolean(report) || !hasSceneSelection();
  around.hidden = !display.picked;
  isolateButton.hidden = !display.picked || Boolean(localCube && !isolated);
  around.textContent = localCube && !isolated ? t('main.objectOnly') : t('main.showContext');
  around.setAttribute('aria-pressed', String(Boolean(localCube && !isolated)));
  isolateButton.setAttribute('aria-pressed', String(isolated));
  if (report) {
    isolateButton.textContent = isolated ? t('main.restoreContext') : t('main.isolateSelection');
    get('report-side').disabled = !display.picked;
    get('report-transparency').disabled = !region;
    get('report-load-all').disabled = !display.picked || isolated || cubeBusy;
    get('report-transparency').value = String(100 - Math.round(dimOpacity * 100));
    get('report-percent').textContent = get('report-transparency').value + '%';
  }
  const hideBtn = get('hide-selected');
  const showHiddenBtn = get('show-hidden');
  get('box-selection').disabled = Boolean(report) || clearingScene || !display.visible;
  get('clear-scene-selection').disabled = !hasSceneSelection();
  get('clear-scene').disabled = Boolean(report) || clearingScene ||
    (!hasSceneSelection() && !viewer.getLoadedModels().some(layer => layer.elements && !clearedLayers.has(layer.key)));
  if (hideBtn) hideBtn.hidden = hideBtn.disabled = display.picked === 0;
  if (showHiddenBtn) {
    const count = hiddenCodes.size + hiddenGeometry.size + hiddenNwdCount();
    showHiddenBtn.hidden = !count && !clearedLayers.size;
    showHiddenBtn.textContent = clearedLayers.size ? t('main.showHidden') : t('main.showHiddenCount', { count });
  }
  const hiddenTotalCount = hiddenCodes.size + hiddenGeometry.size + hiddenNwdCount();
  const quickFit = get('scene-fit-selection');
  const quickIsolate = get('scene-quick-isolate');
  const quickHide = get('scene-quick-hide');
  const quickRestore = get('scene-quick-restore');
  const quickMeasure = get('scene-quick-measure');
  if (quickFit) quickFit.disabled = display.picked === 0;
  if (quickIsolate) {
    quickIsolate.disabled = display.picked === 0;
    quickIsolate.setAttribute('aria-pressed', String(isolated));
  }
  if (quickHide) quickHide.disabled = display.picked === 0;
  if (quickRestore) quickRestore.hidden = !hiddenTotalCount && !clearedLayers.size;
  if (quickMeasure) {
    quickMeasure.disabled = Boolean(report) || !modelReady;
    quickMeasure.setAttribute('aria-pressed', String(Boolean(measureActive)));
  }
  window.__TECTUM_SCENE_DIAGNOSTICS__ = {
    visible: display.visible,
    picked: display.picked,
    hiddenCount: hiddenIds.size,
    isolated,
    activeTag: activeTag?.code || '',
    activeNwdId: activeNwd?.node?.id ?? null,
    clearedLayers: clearedLayers.size
  };
  get('shown-count').textContent = t('main.inFrame', { count: display.visible, objects: objectCountLabel(display.visible) });
  selectionStatus.textContent = !activeNwd && queryResult && !queryResult.codes.size
    ? (queryResult.source === 'ai' ? t('main.noAiResults') : t('main.noConditionResults'))
    : ids.length
    ? t('main.highlighted', { picked: display.picked, total: ids.length })
    : activeNwd ? (activeNwd.node.totalCount ? t('main.geometryDisabled') : t('main.nwdNodeNoGeometry'))
    : chosen.length ? (openingModel || indexingNwdLinks ? t('main.checkingModelLink')
      : modelLinksUnavailable ? t('main.modelLinkCheckUnavailable') : t('main.selectionNotLinked')) : t('main.overview');
  if (focus && display.picked) viewer.fit(ids);
  if (overview || (focus && !display.picked && !activeNwd)) viewer.fit([], { resetDirection: true, fullExtent });
}

get('scene-selected-object').addEventListener('click', () => {
  openDetail();
  if (!compactMode && card.firstElementChild) get('detail-content').scrollTop = card.offsetTop - get('detail-content').offsetTop;
});
get('scene-neighborhood').addEventListener('click', async () => {
  const ids = selectedGeometryIds();
  if (!viewer || !ids.length || report) return;
  if (neighborhood?.revision === selectionRevision) {
    neighborhood = undefined;
    isolated = true;
    showModel({ focus: true });
    return;
  }
  const box = viewer.selectionCube(ids, 10);
  if (!box) return;
  const request = { revision: selectionRevision, box };
  const current = () => neighborhood === request && request.revision === selectionRevision;
  neighborhood = request;
  isolated = false;
  showModel();
  viewer.fit([]);
  try {
    for (const session of viewer.getNwdSessions()) {
      if (!current()) break;
      if (federatedUrls.has(session.modelKey)) await viewer.fillReportCube(session, box, false, current, () => showModel());
    }
    if (current()) { showModel(); viewer.fit([]); }
  } catch (error) {
    if (current()) toaster.show(error.message);
  }
});





let excelSourceContext;
function renderCard({ activate = false } = {}) {
  card.replaceChildren();
  if (activate) get('detail-content').scrollTop = 0;
  syncDetailVisibility();
  const hasSelection = Boolean(activeNwd || activeTag || activeGroup || checkedSelection?.size || checkedNwd.size);
  if (selectionStatus) selectionStatus.classList.toggle('is-clickable', compactMode && hasSelection);
  if (!activeTag) {
    if(soma.active && bulkSearchGeometry?.revision===selectionRevision && bulkSearchGeometry.source==='frame' &&
       bulkSearchGeometry.ids.length===1 && !activeNwd && !checkedSelection?.size){
      const guid=bulkSearchGeometry.ids[0];
      const meta=viewer?.getElementMeta(guid);
      card.append(element('h3',meta?.name||guid));
      standardCard({element:'geometry:'+guid,category:meta?.ifcClass},async()=>tagFields({},[{id:guid,meta}],[]));
      return;
    }
    if (activeNwd) {
      renderNwdCard(activeNwd);
      return;
    }
    if (selectionPanel.hidden) card.append(element('p', t('main.selectObjectHint'), 'empty-card'));
    return;
  }
  const tag = activeTag;
  const registryGeometry = registryNwdGuids(tag.code);
  const geometry = activeNwd?.guids ?? [...tag.geometryIds, ...registryGeometry];
  const firstMeta = geometry[0] ? viewer?.getElementMeta?.(geometry[0]) : null;
  const modelFormat = activeNwd || firstMeta?.nwdOccurrence != null ? 'NWD' : 'IFC';
  const crumbs = activeNwd?.path.map(({ name }) => name) ?? [
    tag.storey || firstMeta?.storey,
    firstMeta?.system || tag.discipline,
    tag.module,
    tag.code
  ].filter(Boolean);
  let pathInfo;
  if (crumbs.length > 1) {
    const bc = element('nav', undefined, 'card-breadcrumbs');
    bc.setAttribute('aria-label', t('main.objectPath'));
    bc.textContent = crumbs.join(' › ');
    pathInfo = bc;
  }
  const sourceRow = excelSourceContext?.code === tag.code ? excelSourceContext : null;
  const sourceName = sourceRow?.fields.find(([field]) => /^\u043d\u0430\u0438\u043c\u0435\u043d\u043e\u0432\u0430\u043d\u0438\u0435$/i.test(field.trim()));
  const rawLabel = tag.displayName || tag.ifcName || '';
  const cleanedIfcLabel = !tag.displayName && rawLabel
    ? rawLabel.replace(/\s+unknown$/i, '').trim()
    : rawLabel;
  const label = cleanedIfcLabel && cleanedIfcLabel !== tag.code ? cleanedIfcLabel : '';
  const show = button(t('main.showOnModel'), 'detail-action', () => {
    if (isolated && (checkedSelection || checkedNwd.size) && !checkedSelection?.has(tag.code)) {
      isolated = false;
      showModel();
    }
    viewer.fit(geometry);
  });
  show.disabled = !modelReady || !geometry.length;
  card.append(element('h3', tag.code));
  soma.mark(card.lastElementChild,tag.code);
  if (label && label !== sourceName?.[1]) card.append(element('p', label, 'ifc-name'));
  const relation = searchGeometryKind(tag);
  if (!geometry.length && !activeNwd && !report) {
    const note = { data: t('main.no3d'), pending: t('main.checkingLink'), unavailable: t('main.linkNotChecked'), linked: t('main.partModelNotLoaded') };
    card.append(element('p', note[relation], 'card-relation'));
    if (relation === 'linked') {
      card.append(button(t('main.loadAndShow'), 'detail-action', () => void chooseTag(tag.code, true, true)));
    } else if (relation !== 'pending') {
      card.append(button(t('main.checkLink'), 'secondary-action', () => openCatalogSection('links')));
    }
  }
  if (!sourceRow && !soma.active) card.append(rows([
    [t('main.statusLabel'), tag.excelSource ? undefined : tag.status], [t('main.classLabel'), tag.category, true], [t('main.moduleLabel'), tag.module, true]
  ]));
  if (sourceRow) {
    const context = sourceRow;
    const box = element('section', undefined, 'tag-links-box');
    box.append(element('h4', t('main.sheetRowTitle', { sheet: context.sheet, row: context.row })));
    if (sourceName) box.append(element('strong', sourceName[1], 'source-name'));
    if(!soma.active)box.append(rows(context.fields.filter(entry => entry !== sourceName)));
    box.title = context.source || context.sheet;
    const steps = element('div', undefined, 'card-tool-row');
    if (context.previous) steps.append(button(t('main.previousRow'), 'secondary-action', context.previous));
    if (context.next) steps.append(button(t('main.nextRow'), 'secondary-action', context.next));
    if (steps.children.length) box.append(steps);
    card.append(box);
  }
  if (!show.disabled || report) {
    if (!report) {
      show.textContent = t('main.zoomIn');
      show.className = 'secondary-action';
    }
    card.append(show);
  }
  const cachedDocumentCount = documentCountCache.get(tag.code);
  const documentsButton = button(cachedDocumentCount > 0 ? t('main.documentsCount', { count: cachedDocumentCount }) : t('main.documents'), 'secondary-action', () => void documentWorkspace.show(tag.code));
  if (cachedDocumentCount === undefined) {
    void documentWorkspace.mentionedCount(tag.code).then(count => {
      documentCountCache.set(tag.code, count);
      if (documentsButton.isConnected) {
        if (count > 0) documentsButton.textContent = t('main.documentsCount', { count });
      } else if (activeTag?.code === tag.code) renderCard();
    }).catch(() => {});
  }
  const anchorsBox = element('section', undefined, 'card-document-anchors');
  anchorsBox.hidden = true;
  const renderAnchorList = (anchors) => {
    if (!anchors?.length) { anchorsBox.hidden = true; return; }
    anchorsBox.replaceChildren(element('h4', t('viewer.linkedDocuments')));
    for (const anchor of anchors.slice(0, 6)) {
      const labelText = anchor.page != null
        ? t('documents.openAnchor', { file: anchor.name, page: anchor.page })
        : anchor.location
          ? t('documents.openLocation', { file: anchor.name, location: anchor.location })
          : anchor.name;
      const btn = button(undefined, 'secondary-action card-document-anchor-btn', () => void documentWorkspace.openAnchor(tag.code, anchor));
      btn.append(element('span', labelText));
      anchorsBox.append(btn);
    }
    anchorsBox.hidden = false;
  };
  const cachedAnchors = documentAnchorsCache.get(tag.code);
  if (cachedAnchors) {
    renderAnchorList(cachedAnchors);
  } else if (!report) {
    void documentWorkspace.anchorsForTag(tag.code).then(anchors => {
      documentAnchorsCache.set(tag.code, anchors);
      if (anchorsBox.isConnected && activeTag?.code === tag.code) renderAnchorList(anchors);
    }).catch(() => {});
  }
  card.append(anchorsBox);
  const cardTools = element('div', undefined, 'card-tool-row');
  cardTools.append(
    button(t('main.colorTag'), 'secondary-action paint-tag-button', () =>
      modelColors.open({ codes: [tag.code] }, t('main.tagLabel', { code: tag.code }))),
    button(t('main.edit'), 'secondary-action', () => openTagEdit(tag)),
    documentsButton,
    button(t('main.qrLabel'), 'secondary-action', () => openTagQrDialog(tag.code, label))
  );
  if (!tag.geometryIds.length && !registryGeometry.length && !activeNwd && modelReady && !indexingNwdLinks) {
    const linkBtn = button(linkingTagCode === tag.code ? t('main.cancelLinking') : t('main.linkTo3d'), 'secondary-action', () => {
      linkingTagCode = linkingTagCode === tag.code ? null : tag.code;
      selectionStatus.textContent = linkingTagCode
        ? t('main.clickObjectToLink', { code: tag.code })
        : t('main.linkingCanceled');
      renderCard();
    });
    card.append(linkBtn);
  }
  const actions = element('details', undefined, 'card-options');
  actions.append(element('summary', t('main.tagActions')), cardTools);
  card.append(actions);
  const hasExcelStatus = Boolean(tag.excelSource && tag.excelAttributes?.some(({ value }) => String(value ?? '').trim() === tag.status));
  const storeyDisplay = tag.storey === 'Plant level' ? t('main.plantLevel') : tag.storey;
  const mainRows = [
    [t('main.classLabel'), sourceRow && tag.category || '', true], [t('main.formatClass', { format: modelFormat }), tag.ifcClass], [t('main.discipline'), tag.discipline, true],
    [t('main.moduleLabel'), sourceRow && tag.module || '', true], ['PBS', tag.pbs, true], [t('main.level'), storeyDisplay, true],
    [t('main.statusLabel'), hasExcelStatus || (!sourceRow && !tag.excelSource) ? '' : tag.status],
    [t('main.nameInFormat', { format: modelFormat }), tag.displayName ? tag.ifcName : '']
  ];
  if (!tag.geometryIds.length && !activeNwd) {
    const linkLabel = { pending: t('main.checkingModelLink'), unavailable: t('main.checkUnavailable'),
      linked: t('main.byNwdBranch'), data: t('main.noLink') };
    mainRows.push([t('main.link3d'), linkLabel[searchGeometryKind(tag)], true]);
  }
  const properties = element('details', undefined, 'card-options');
  properties.append(element('summary', t('main.modelProperties')));
  if (pathInfo) properties.append(pathInfo);
  properties.append(rows(mainRows));
  if(soma.active){
    if(pathInfo)card.append(pathInfo);
    const nwd=activeNwd;
    standardCard(tag,async()=>[
      ...tagFields(tag,[...new Set(geometry)].map(id=>({id,meta:viewer?.getElementMeta?.(id)})),mainRows),
      ...(nwd?await nwdFields(nwd,viewer):[])
    ]);
  }else card.append(properties);
  if (tag.geometryIds.length) {
    const tech = element('details', undefined, 'tech-meta');
    tech.append(element('summary', t('main.technicalData', { format: modelFormat })), rows([
      ['GlobalId', tag.geometryIds.join(', ')]
    ]));
    properties.append(tech);
  }

  if (tag.links?.length) {
    const linksBox = element('section', undefined, 'tag-links-box');
    linksBox.append(element('h4', t('main.documentsAndLinks')));
    const ul = element('ul', undefined, 'tag-links-list');
    for (const item of tag.links) {
      const li = element('li');
      if (isPortableMode() || !isPortalPath(item.url)) {
        li.textContent = item.label + t('main.linkDisabledSuffix');
        ul.append(li);
        continue;
      }
      const a = element('a', item.label);
      a.href = item.url;
      a.target = '_blank';
      a.rel = 'noopener';
      li.append(a);
      ul.append(li);
    }
    linksBox.append(ul);
    card.append(linksBox);
  }

  // Local attachments (PDF / photos)
  const attSection = element('details', undefined, 'card-options');
  attSection.append(element('summary', t('main.filesAndPhotos')));
  const attHead = element('div', undefined, 'attachments-head');
  attHead.append(element('span', t('main.attachments')));
  const attInput = document.createElement('input');
  attInput.type = 'file';
  attInput.accept = '.pdf,.png,.jpg,.jpeg,.webp,.svg,.txt,.csv,.xlsx,.docx';
  attInput.hidden = true;
  const attAddBtn = button(t('main.plusFile'), 'secondary-action', () => attInput.click());
  attInput.addEventListener('change', async () => {
    const file = attInput.files?.[0];
    attInput.value = '';
    if (!file) return;
    attAddBtn.disabled = true;
    try {
      const res = await apiFetch('/api/attachments?entityType=tag&entityId=' + encodeURIComponent(tag.code), {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name)
        },
        body: file
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error || t('main.fileUploadFailed'));
      toaster.show(t('main.fileAttached', { name: file.name }));
      await chooseTag(tag.code, false, false);
    } catch (error) {
      toaster.show(error.message);
    } finally {
      attAddBtn.disabled = false;
    }
  });
  attHead.append(attAddBtn, attInput);
  attSection.append(attHead);
  const attList = element('div', undefined, 'attachments-box');
  const atts = tag.attachments || [];
  if (!atts.length) {
    attList.append(element('p', t('main.attachmentEmptyHint'), 'form-note'));
  } else {
    for (const att of atts) {
      const row = element('div', undefined, 'attachment-row');
      const fileUrl = '/api/attachments/' + att.id + '/file';
      if (att.mimeType?.startsWith('image/')) {
        const img = document.createElement('img');
        img.alt = att.originalName;
        img.className = 'attachment-thumb';
        if (isPortableMode()) {
          void apiFetch(fileUrl).then((r) => r.blob()).then((b) => { img.src = URL.createObjectURL(b); }).catch(() => {});
        } else {
          img.src = fileUrl;
        }
        row.append(img);
      }
      const a = element('a', `${att.originalName} (${formatBytes(att.sizeBytes)})`);
      a.href = isPortableMode() ? '#' : fileUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      if (isPortableMode()) {
        a.addEventListener('click', async (ev) => {
          ev.preventDefault();
          try {
            const r = await apiFetch(fileUrl);
            const blob = await r.blob();
            downloadBlob(blob, att.originalName);
          } catch (err) { toaster.show(err.message); }
        });
      }
      const del = button('×', 'mini-del-btn', async () => {
        const ok = await confirmDialog({
          title: t('main.deleteAttachment'),
          message: t('main.deleteAttachmentConfirm', { name: att.originalName, code: tag.code }),
          confirmLabel: t('main.delete'),
          danger: true
        });
        if (!ok) return;
        try {
          await read('/api/attachments/' + att.id, { method: 'DELETE' });
          toaster.show(t('main.fileDeleted', { name: att.originalName }));
          await chooseTag(tag.code, false, false);
        } catch (err) {
          toaster.show(err.message);
        }
      });
      del.title = t('main.deleteAttachment');
      del.setAttribute('aria-label', t('main.deleteAttachmentAria', { name: att.originalName }));
      row.append(a, del);
      attList.append(row);
    }
  }
  attSection.append(attList);
  card.append(attSection);

  // Live IFC PropertySets from loaded model (Source: IFC)
  if (firstMeta && !soma.active) {
    const psetRows = [
      [t('main.ifcClass'), firstMeta.ifcClass],
      ['IFC Name', firstMeta.name],
      ['IFC Tag', firstMeta.tag],
      ['ObjectType', firstMeta.objectType],
      [t('main.floorIfc'), firstMeta.storey],
      [t('main.systemIfc'), firstMeta.system],
      [t('main.description'), firstMeta.description],
      ...Object.entries(firstMeta.psets || {})
    ].filter(([, v]) => v);
    if (psetRows.length) {
      const det = document.createElement('details');
      det.className = 'card-extra-details';
      const sum = document.createElement('summary');
      sum.textContent = t('main.modelPropertiesCount', { format: modelFormat, count: psetRows.length });
      det.append(sum, rows(psetRows));
      card.append(det);
    }
  }

  // Change history (Source: Audit log)
  if (Array.isArray(tag.history) && tag.history.length) {
    const det = document.createElement('details');
    det.className = 'card-extra-details';
    const sum = document.createElement('summary');
    sum.textContent = t('main.changeHistoryCount', { count: tag.history.length });
    const list = document.createElement('ul');
    list.className = 'tag-history-list';
    for (const h of tag.history.slice(0, 15)) {
      const li = document.createElement('li');
      li.textContent = `${h.changedAt.slice(0, 16)} · ${h.field}: «${h.oldValue || '—'}» → «${h.newValue || '—'}»`;
      list.append(li);
    }
    det.append(sum, list);
    card.append(det);
  }

  if (tag.excelSource) {
    const section = element('section', undefined, 'excel-card');
    section.append(element('h4', t('main.excelAttributes')), element('p', t('main.lastImport', { source: tag.excelSource }), 'excel-source'));
    if (tag.excelAttributes?.length) {
      section.append(rows(tag.excelAttributes.map(({ label, value }) => [label, value])));
    }
    if (sourceRow) {
      const lastImport = element('details', undefined, 'card-options');
      lastImport.append(element('summary', t('main.lastImportAttributes')), section);
      if(!soma.active)card.append(lastImport);
    } else if(!soma.active)card.append(section);
    card.append(valueOriginsPanel(tag.code, read, (tableId, rowNumber) => {
      if (compactMode) setDrawer('none');
      void excelTables.openRow(tableId, rowNumber);
    }, async choice=>{
      const updated=await write('/api/tags/'+encodeURIComponent(tag.code)+'/value-origins','POST',choice);
      const latest=await read('/api/tags');
      setRegistry(latest.tags);
      if (activeTag?.code===tag.code) {activeTag=updated;renderCard();}
      renderTree();
      toaster.show(t('main.valueSourceChosen', { code: tag.code }));
    }));
  }

  if(soma.active)return;
  if (activeNwd) renderNwdProperties(activeNwd);

  const scan = tag.attributes;
  const { IFC: importedIfc, ...scanAttributes } = scan || {};
  if (importedIfc && Object.keys(importedIfc).length) {
    const section = element('details', undefined, 'card-extra-details');
    section.append(element('summary', t('main.attributesImportedIfc')), rows(Object.entries(importedIfc)));
    card.append(section);
  }
  if (Object.keys(scanAttributes).length) {
    const section = element('details', undefined, 'scan');
    section.append(element('summary', t('main.scanProperties')), rows([
      [t('main.scanObjectType'), scanAttributes.ScanType], [t('main.subtype'), scanAttributes.Subtype],
      [t('main.observation'), scanAttributes.Status], [t('main.measuredFraction'), percent(scanAttributes.ObservedFraction)],
      [t('main.confidenceScore'), percent(scanAttributes.Confidence)], [t('main.note'), scanAttributes.OcclusionNote]
    ]));
    card.append(section);
  }
}

function chooseGroup(name) {
  selectionRevision++;
  activeNwd = undefined;
  checkedSelection = undefined;
  setCheckedNwd();
  activeSetId = undefined;
  activeGroup = name;
  activeTag = undefined;
  isolated = false;
  tagLink();
  syncTree();
  syncSavedSets();
  renderSelection({ activate: true });
  renderCard();
  showModel({ focus: true });
  if (compactMode && activeDrawer === 'catalog') setDrawer('none');
}

async function chooseTag(code, focus, reveal = false, nwdSelection, current = () => true) {
  const location = nwdTagLocations.get(code);
  if (!nwdSelection && location && isCurrentNwdView(location.view)) {
    if (focus && !report) {
      const pending = ++selectionRevision;
      const { view, nodeId } = location;
      const stillCurrent = () => current() && pending === selectionRevision && isCurrentNwdView(view);
      try {
        const [node] = await viewer.nwdStates(view.session, [nodeId], true);
        if (!stillCurrent()) return;
        if (node.loadedCount < node.totalCount) {
          selectionStatus.textContent = t('main.loadingTagGeometry');
          const plan = await viewer.nwdSearchGeometry(view.session, undefined, [nodeId], []);
          if (!stillCurrent()) return;
          if (plan.overLimit) throw new Error(t('main.tagGeometryLimit'));
          await viewer.loadNwdSearchGeometry(view.session, plan, stillCurrent, ++scenePreviewGeneration);
          if (!stillCurrent()) return;
          await refreshNwdGeometryRows(view);
          if (!stillCurrent()) return;
        }
      } catch (error) {
        if (stillCurrent()) toaster.show(error.message);
        if (!stillCurrent()) return;
      }
    }
    return selectNwdLocation(location, { focus, reveal: true, current });
  }
  const revision = ++selectionRevision;
  const selectedDuringIndexing = !nwdSelection && !report && (openingModel || indexingNwdLinks);
  try {
    const result = await read('/api/tags/' + encodeURIComponent(code));
    if (report && !nwdSelection) await report.loadCodes([code]);
    if (!nwdSelection && revision === selectionRevision) {
      await loadRegistryNwdGeometry([code], () => revision === selectionRevision);
    }
    if (!current() || revision !== selectionRevision || (nwdSelection && !isCurrentNwdView(nwdSelection.view))) return;
    activeNwd = nwdSelection;
    activeTag = result;
    activeGroup = undefined;
    if (!checkedSelection?.size && activeSetId === undefined) checkedSelection = undefined;
    if (!checkedSelection && !checkedNwd.size) isolated = false;
    tagLink(checkedSelection || checkedNwd.size ? undefined : result.code);
    if (reveal) {
      const branch = [...branches.values()].find(({ codes }) => codes.includes(result.code));
      branch?.reveal(result);
    }
    if (!nwdSelection) {
    let location;
      for (const id of result.geometryIds) {
        location = nwdLocationFor(id);
        if (location) break;
      }
      if (location) void revealNwdLocation(location, revision);
    }
    syncTree();
    renderSelection();
    renderCard({ activate: true });
    showModel({ focus: focus && !checkedSelection && !checkedNwd.size });
    if (compactMode && activeDrawer === 'catalog') setDrawer('none');
    if (selectedDuringIndexing) {
      deferredTag = { code, focus, reveal, revision };
      resolveDeferredTag();
    }
  } catch (error) {
    if (revision === selectionRevision) {
      card.replaceChildren(element('p', error.message, 'empty-card'));
    }
  }
}

function resolveDeferredTag() {
  if (!deferredTag || openingModel || indexingNwdLinks) return;
  const { code, focus, reveal, revision } = deferredTag;
  deferredTag = undefined;
  if (revision !== selectionRevision || activeTag?.code !== code) return;
  if (modelReady && (nwdTagLocations.has(code) || nwdRegistryMatches.has(code))) {
    void chooseTag(code, focus, reveal);
  } else {
    renderCard();
    showModel({ focus });
  }
}

async function chooseGeometry(guid, mods = {}) {
  if (clearingScene) return;
  if (linkingTagCode) {
    const code = linkingTagCode;
    linkingTagCode = null;
    try {
      await write('/api/tags/' + encodeURIComponent(code) + '/geometry', 'POST', { globalId: guid });
      const { tags: latest } = await read('/api/tags');
      setRegistry(latest);
      renderTree();
      await chooseTag(code, true, true);
      selectionStatus.textContent = t('main.objectLinkedTo', { guid, code });
      toaster.show(t('main.linkSaved', { code }));
    } catch (error) {
      selectionStatus.textContent = error.message;
    }
    return;
  }
  const location = viewer?.getNwdLocation(guid);
  const multi = mods.ctrlKey || mods.metaKey || mods.shiftKey;
  if (location) {
    await selectNwdLocation(location, { multi });
    return;
  }
  if (!tagByGuid.has(guid) || (multi && (bulkSearchGeometry?.revision === selectionRevision ||
      tagByGuid.get(guid).geometryIds.length > 1))) {
    const ids = new Set(multi ? selectedGeometryIds() : []);
    if (ids.has(guid)) ids.delete(guid);
    else ids.add(guid);
    if (ids.size) selectSceneRectangle([...ids], false);
    else resetSelection({ overview:false });
    return;
  }
  const revision = ++selectionRevision;
  try {
    const { code } = await read('/api/geometry/' + encodeURIComponent(guid));
    if (revision !== selectionRevision) return;
    if (multi) {
      if (!checkedSelection) {
        checkedSelection = new Set(activeTag ? [activeTag.code] : []);
      }
      const next = !checkedSelection.has(code);
      toggleManualTag(code, next);
      toaster.show(next ? t('main.addedToSelection', { code, count: checkedSelection.size }) : t('main.removedFromSelection', { code }));
      return;
    }
    await chooseTag(code, false, true);
    if (activeTag?.code === code && !checkedSelection && !checkedNwd.size && activeTag.geometryIds.length > 1) {
      bulkSearchGeometry = { revision:selectionRevision, ids:[guid], source:'pick' };
      showModel();
    }
  } catch (error) {
    if (revision === selectionRevision) selectionStatus.textContent = error.message;
  }
}

function refreshSearchTree() {
  searchScopeRevision++;
  searchBulkMessage = '';
  renderTree();
  if (activeGroup) {
    renderSelection();
    renderCard();
    showModel({ focus: true });
  }
}

function clearExactResults() {
  clearTimeout(exactTimer);
  clearTimeout(indexTimer);
  searchOpenRevision++;
  indexSearch = undefined;
  indexSearchError = '';
  similarResults = [];
  exactMatches = undefined;
  exactReasons = {};
  excelSearch = undefined;
  exactPending = false;
  exactFailure = '';
  return ++exactRevision;
}

// Unified search mode toggle (Exact | AI)
const exactSearchPane = get('exact-search-pane');
const searchModeLabel = get('search-mode-label');
function setSearchMode(mode, { focus = false } = {}) {
  const isAi = mode === 'ai';
  if (exactSearchPane) exactSearchPane.hidden = isAi;
  if (aiForm) aiForm.hidden = !isAi;
  if (searchModeLabel) searchModeLabel.htmlFor = isAi ? 'ai-search' : 'search';
  for (const tab of document.querySelectorAll('.search-mode-tab')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.searchMode === (isAi ? 'ai' : 'exact')));
  }
  if (!isAi && !aiStatus.hidden) {
    if (queryResult?.source === 'ai' || queryResult?.source === 'manual') resetSelection({ overview: false });
    else clearQueryContext();
  }
  refreshSearchTree();
  if (focus) (isAi ? aiInput : search)?.focus();
}
for (const tab of document.querySelectorAll('.search-mode-tab')) {
  tab.addEventListener('click', () => setSearchMode(tab.dataset.searchMode, { focus: true }));
}

// Keyboard arrow navigation inside #tag-tree
tree?.addEventListener('keydown', (event) => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const items = [...tree.querySelectorAll('button.group-button, button.tag-button')]
    .filter((el) => el.offsetParent !== null);
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement);
  if (idx === -1) return;
  event.preventDefault();
  let nextIdx = idx;
  if (event.key === 'ArrowDown') nextIdx = Math.min(items.length - 1, idx + 1);
  else if (event.key === 'ArrowUp') nextIdx = Math.max(0, idx - 1);
  else if (event.key === 'Home') nextIdx = 0;
  else if (event.key === 'End') nextIdx = items.length - 1;
  items[nextIdx]?.focus();
});

search.addEventListener('input', () => {
  if (!get('show-nwd-search-branches').disabled) get('nwd-branch-status').textContent = '';
  const revision = clearExactResults();
  const query = search.value.trim();
  exactPending = Boolean(query);
  refreshSearchTree();
  if (!query) return;
  exactTimer = setTimeout(async () => {
    void fetchIndexedSearch(query, revision);
    try {
      const { codes, reasons, excel, similar } = await read('/api/search?scope=project&q=' + encodeURIComponent(query));
      if (exactRevision !== revision) return;
      exactMatches = new Set(codes);
      exactReasons = reasons || {};
      excelSearch = excel;
      similarResults = similar || [];
    } catch {
      if (exactRevision === revision) exactFailure = t('main.tableSearchUnavailable');
    } finally {
      if (exactRevision === revision) {
        exactPending = false;
        refreshSearchTree();
      }
    }
  }, 120);
});

function clearQueryContext() {
  aiRevision++;
  queryResult = undefined;
  aiInput.value = '';
  aiStatus.hidden = true;
  aiReset.hidden = true;
  aiSubmit.disabled = false;
}

function describeRules(rules) {
  return rules.map(({ field, value, op }) => {
    const opLabel = op && op !== 'eq' ? ' (' + ruleOperators[op] + ')' : '';
    return ruleFields[field] + opLabel + ' — ' + value;
  }).join(' · ');
}

function applyQueryResult(result, source) {
  selectionRevision++;
  activeNwd = undefined;
  if (source !== 'ai') {
    clearExactResults();
    search.value = '';
  }
  queryResult = { source, codes: new Set(result.codes), rules: result.rules ?? [], reasons: result.reasons || {}, fuzzy: Boolean(result.fuzzy) };
  checkedSelection = new Set(result.codes);
  setCheckedNwd();
  activeSetId = undefined;
  activeGroup = undefined;
  activeTag = undefined;
  isolated = false;
  tagLink();
  syncSavedSets();
  renderTree();
  renderSelection({ activate: true });
  renderCard();
  showModel({ focus: result.codes.length > 0, overview: !result.codes.length });
  const revision = selectionRevision;
  void releaseScenePreviews().then(() => {
    if (revision === selectionRevision) return refreshCheckedNwd({load:true, focus:result.codes.length > 0});
  });

}

function applyAiResult(result) {
  applyQueryResult(result, 'ai');
  const count = element('span', t('main.aiFoundCount', { found: result.codes.length, onModel: result.withGeometry }));
  aiStatus.replaceChildren(count);
  if (result.filters.length) {
    const filters = element('span', result.filters.map(({ label, value }) => label + ' — ' + value).join(' · '),
      'ai-search-filters');
    aiStatus.append(filters);
  }
  aiStatus.append(button(t('main.editConditions'), 'ai-search-reset', () => openRuleEditor(result.rules)));
}

aiForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const query = aiInput.value.trim();
  if (!query || aiSubmit.disabled) return;
  const revision = ++aiRevision;
  aiSubmit.disabled = true;
  aiStatus.hidden = false;
  aiStatus.removeAttribute('data-error');
  aiStatus.textContent = t('main.localModelParsing');
  aiReset.hidden = false;
  try {
    const result = await read('/api/ai-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query })
    });
    if (revision === aiRevision) applyAiResult(result);
  } catch (error) {
    if (revision !== aiRevision) return;
    aiStatus.dataset.error = 'true';
    aiStatus.replaceChildren(
      element('span', error.message + ' '),
      button(t('main.exactSearch'), 'ai-search-reset', () => {
        setSearchMode('exact', { focus: true });
        search.value = query;
        search.dispatchEvent(new Event('input'));
      })
    );
  } finally {
    if (revision === aiRevision) aiSubmit.disabled = false;
  }
});
aiReset.addEventListener('click', resetSelection);

isolateButton.addEventListener('click', () => {
  isolated = !isolated;
  if (isolated) neighborhood = undefined;
  if (report) {
    reportCubeSide ||= Number(get('report-side').value);
    report.setContext({ mode: isolated ? 'isolate' : 'context' });
  }
  showModel({ focus: isolated || Boolean(report) });
});

if (report) {
  get('report-cube').hidden = false;
  get('report-isolate-slot').append(isolateButton);
  get('report-side').onchange = () => {
    reportCubeSide = Number(get('report-side').value);
    isolated = false;
    report.setContext({ side: reportCubeSide, mode: 'context' });
    showModel({ focus: true });
    requestCubeGeometry(false);
  };
  get('report-transparency').oninput = () => {
    get('dim-opacity').value = String(100 - Number(get('report-transparency').value));
    get('dim-opacity').dispatchEvent(new Event('input'));
  };
  get('report-load-all').onclick = () => {
    reportCubeSide ||= Number(get('report-side').value);
    showShell = true;
    report.setContext({ side: reportCubeSide, mode: 'context' });
    showModel();
    requestCubeGeometry(true);
  };
}

function requestCubeGeometry(all) {
  const box = viewer.selectionCube(selectedGeometryIds(), reportCubeSide);
  if (!box || !reportActive) return;
  const generation = ++cubeGeneration;
  const current = () => reportActive && generation === cubeGeneration;
  const status = get('report-cube-status');
  cubeBusy = true;
  revealCube = all;
  showModel();
  status.textContent = all ? t('main.checkingLayersBranches') : t('main.loadingSurroundings');
  cubeJob = cubeJob.then(async () => {
    let matched = 0;
    for (const layer of [...availableModels]) {
      if (!current()) return;
      const added = !federatedUrls.has(layer.url);
      if (added && !all) continue;
      let retain = false;
      try {
        if (added) await loadFederatedGeometry(layer, { initiallyHidden: true });
        if (!current()) return;
        const view = viewer.getNwdSessions().find(s => s.modelKey === layer.url);
        const hit = view
          ? await viewer.fillReportCube(view, box, all, current, () => showModel())
          : viewer.modelIntersectsCube(layer.url, box);
        if (!current()) return;
        if (hit) {
          matched++;
          if (all) viewer.setModelVisibility(layer.url, true);
          if (added) { retain = true; federatedUrls.add(layer.url); }
        }
      } finally {
        if (added && !retain) viewer.unloadModel(layer.url);
      }
    }
    if (!current()) return;
    syncNwdTree();
    renderFederationList();
    for (const view of nwdTreeViews.values()) {
      await refreshNwdGeometryRows(view);
      if (!current()) return;
      for (const row of nwdGeometryRows(view)) row.paint();
    }
    status.textContent = all ? t('main.cubeAllDone', { count: matched }) : '';
  }).catch(error => { if (current()) status.textContent = error.message; })
    .finally(() => {
      if (current()) cubeBusy = false;
      if (reportActive) showModel();
    });
}
function hasSceneSelection() {
  return Boolean(activeTag || activeGroup || activeNwd || activeSetId != null || checkedNwd.size || checkedSelection ||
    bulkSearchGeometry?.revision === selectionRevision);
}

function resetSelection({ overview = true, fullExtent = false } = {}) {
  selectionRevision++;
  deferredTag = undefined;
  bulkSearchGeometry = undefined;
  activeNwd = undefined;
  const wasScoped = Boolean(queryResult);
  clearQueryContext();
  activeTag = undefined;
  activeGroup = undefined;
  checkedSelection = undefined;
  setCheckedNwd();
  activeSetId = undefined;
  isolated = false;
  tagLink();
  if (wasScoped) renderTree();
  else syncTree();
  syncSavedSets();
  renderSelection();
  renderCard();
  showModel({ overview, fullExtent });
  clearSessionContext();
}
resetButton.addEventListener('click', resetSelection);

async function openExcelTag(code, current = () => true, replacePreview = false) {
  await openingProject;
  if (replacePreview) await releaseScenePreviews();
  if (!current()) return;
  if (indexingNwdLinks) await syncNwdTagBindings();
  if (!current()) return;
  const location = nwdTagLocations.get(code);
  if (location && isCurrentNwdView(location.view)) {
    await showNwdSourceNode(location.view.filename, location.nodeId, current,
      (node, view) => Boolean(node) && view === location.view, { allowEmpty: true });
    return;
  }
  resetSelection({ overview: false });
  renderTree();
  await chooseTag(code, true, true, undefined, current);
  if (activeTag?.code === code) {
    const destination = activeTag.geometryIds.length ? get('viewer') : card;
    destination.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

const sceneRetryBtn = get('scene-retry-btn');
sceneRetryBtn?.addEventListener('click', () => {
  sceneRetryBtn.hidden = true;
  void initialize();
});

let openingProject;
let pendingLayerLoads = new Map();
function initialize() {
  soma.reset();
  datasetWorkspace.reset();
  hiddenGeometry.clear();
  clearedLayers.clear();
  pendingLayerLoads = new Map();
  cachedNavigationLayers.clear();
  excelTables.clearReturn();
  openingProject = initializeProject();
  return openingProject;
}

async function initializeProject() {
  showFileStart(false);
  get('overview').hidden = true;
  get('viewer').classList.remove('awaiting-geometry');
  connection.hidden = false;
  if (sceneRetryBtn) sceneRetryBtn.hidden = true;
  if (isPortableMode() && localRuntime && !localRuntime.isReady) {
    connection.textContent = t('main.selectProjectFolder');
    sceneMessage.textContent = t('main.selectOrCreateProject');
    void portableStart?.open(true);
    return;
  }
  let catalog;
  try {
    catalog = await read('/api/tags');
    await soma.init();
    openingModel = Boolean(catalog.project.modelUrl);
    modelLinksUnavailable = false;
    setRegistry(catalog.tags);
    const datasetLink=new URLSearchParams(isPortableMode() ? location.hash.slice(1) : location.search);
    if (!report && datasetLink.has('dataset')) void datasetWorkspace.show(datasetLink.get('dataset'),datasetLink.get('revision'),datasetLink);
    const projectName = catalog.project.name === 'Demo · Pump station' ? t('project.defaultName') : catalog.project.name;
    document.title = [projectName, 'Tectum 3D'].filter(Boolean).join(' · ');
    get('model-name').textContent = projectName;
    get('model-name').title = [projectName, catalog.project.schema].filter(Boolean).join(' · ');
    connection.textContent = t('main.databaseConnected');
    get('excel-open').disabled = false;
    void excelTables.refreshLibrary();
    const nwd = await read('/api/nwd-tag-matches');
    setNwdMatches(nwd.matches);
    if (get('link-wizard-open')) get('link-wizard-open').disabled = false;
    if (get('quality-open')) get('quality-open').disabled = false;
    ifcAudit.start();
    aiSubmit.disabled = false;
    renderTree();
    void loadSavedSets();
    void savedViews.load();
    void presentations.load();
    void modelColors.load();
    const linkedTag = initialLinkedTag();
    if (linkedTag) void chooseTag(linkedTag, true, true);
  } catch (error) {
    openingModel = false;
    modelLinksUnavailable = true;
    connection.textContent = t('main.databaseConnectionError');
    sceneMessage.textContent = error.message;
    if (sceneRetryBtn) sceneRetryBtn.hidden = false;
    return;
  }

  try {
    const classByGuid = new Map(tags.flatMap((tag) => tag.geometryIds.map((id) => [id, tag.ifcClass])));
    const viewerBox = get('viewer');
    if (!hud) {
      hud = createViewerHud(viewerBox, {
        onPreset: (name) => {
          const chosenIds = selectedGeometryIds();
          viewer?.setViewPreset(name, chosenIds);
        }
      });
    }
    if (!viewer) {
      const callbacks = {
        onBoxSelect: selectSceneRectangle,
        onEmptyPick: () => {
          if (!clearingScene && !linkingTagCode && hasSceneSelection()) deselectScene();
        },
        useMaximumNwdGeometry: maximumNwdGeometryEnabled(),
        nwdLod: readNwdDetailLevel(),
        onHover: (info) => {
          if (!info) return hud.showTooltip(null);
          const tag = tagByGuid.get(info.guid);
          hud.showTooltip(tag ? {
            x: info.x, y: info.y, code: tag.code,
            subtitle: tag.displayName || tag.ifcName,
            badge: tag.status || tag.category
          } : { x: info.x, y: info.y, code: viewer.getElementMeta(info.guid)?.name || info.guid });
        },
        onContextMenu: ({ guid, clientX, clientY }) => {
          const tag = guid ? tagByGuid.get(guid) : null;
          const nwd = guid ? viewer.getNwdLocation(guid) : null;
          const items = [];
          if (tag) {
            items.push(
              { label: t('main.zoomToObject'), action: () => { void chooseTag(tag.code, true, true); } },
              { label: t('main.isolateObject'), action: async () => { await chooseTag(tag.code, false, true); isolated = true; showModel({ focus: true }); } },
              { label: t('main.hideObject'), action: () => { hiddenCodes.add(tag.code); showModel(); } },
              { label: t('main.colorTag'), action: () => modelColors.open({ codes: [tag.code] }, t('main.tagLabel', { code: tag.code })) },
              { label: t('main.editTag'), action: async () => { await chooseTag(tag.code, false, true); if (activeTag) openTagEdit(activeTag); } },
              { separator: true },
              { label: t('main.copyTagLink'), action: async () => {
                const u = new URL(location.href);
                if (isPortableMode()) { u.hash = 'tag=' + encodeURIComponent(tag.code); }
                else { u.searchParams.set('tag', tag.code); }
                try {
                  await navigator.clipboard.writeText(u.href);
                  toaster.show(t('main.tagLinkCopied'));
                } catch {
                  toaster.show(t('main.copyLinkFailed'));
                }
              } }
            );
          }
          if (nwd && !tag) {
            items.push(
              { label: t('main.zoomToObject'), action: () => selectNwdLocation(nwd, { focus: true }) },
              { label: t('main.isolateObject'), action: async () => {
                if (await selectNwdLocation(nwd)) {
                  isolated = true;
                  showModel({ focus: true });
                }
              } },
              { label: t('main.hideObject'), action: () => {
                nwdTreeViews.get(nwd.session)?.hidden.add(guid);
                showModel();
                updateSceneToolsBadge();
              } }
            );
          }
          if (guid && activeTag && !activeTag.geometryIds.length) {
            items.unshift(
              { label: t('main.linkToTag', { code: activeTag.code }), action: () => { linkingTagCode = activeTag.code; void chooseGeometry(guid); } },
              { separator: true }
            );
          }
          if (guid && tag) {
            items.push({ label: t('main.unlinkFromTag', { code: tag.code }), action: async () => {
              await read('/api/geometry/' + encodeURIComponent(guid), { method: 'DELETE' });
              const { tags: latest } = await read('/api/tags');
              setRegistry(latest);
              renderTree();
              renderCard();
              showModel();
              toaster.show(t('main.objectUnlinked', { code: tag.code }));
            } });
          }
          if (!items.length) {
            items.push(
              { label: t('main.overview'), action: () => resetSelection({ overview: true }) },
              { label: t('main.resetSections'), action: resetSections }
            );
          }
          const hiddenCount = hiddenCodes.size + hiddenNwdCount();
          if (hiddenCount) {
            items.push({ separator: true }, { label: t('main.showHiddenCount', { count: hiddenCount }), action: () => get('show-hidden').click() });
          }
          hud.showContextMenu({ clientX, clientY, header: tag?.code || (nwd && viewer.getElementMeta(guid)?.name) || t('main.scene3d'), items });
        },
        onCameraChange: () => hud?.updateCamera(viewer)
      };
      if (report) {
        reportViewerCallbacks = { ...callbacks, onPick: chooseGeometry };
        viewer = report.viewer;
      } else viewer = createViewer(viewerBox, chooseGeometry, callbacks);
    }
    if (!report) { viewer.clear(); syncNwdTree(); }
    promptedImportUrls = new Set();
    activeModelUrl = catalog.project.modelUrl;
    if (!activeModelUrl) {
      modelReady = false;
      federatedUrls = new Set();
      setSceneProgress('', 0);
      showFileStart(true);
      if (!compactMode && !tags.length && catalogSection === 'tree') {
        workspaceEl.classList.add('collapse-catalog');
        syncCatalogRail();
      }
      connection.textContent = t('main.noModel');
      connection.dataset.state = 'ready';
      const uploadBtn = get('ifc-upload-btn');
      if (uploadBtn) uploadBtn.disabled = false;
      void loadModelList();
      modelColors.start();
      presentations.start();
      savedViews.start();
      renderCard();
      return;
    }
    await loadModelList();
    const initialModel = availableModels.find((m) => m.url === activeModelUrl);
    const canvas = get('viewer').querySelector('canvas');
    if (canvas && initialModel) {
      canvas.setAttribute('aria-label', [initialModel.name, initialModel.format?.toUpperCase()].filter(Boolean).join(' · '));
    }
    federatedUrls = new Set([activeModelUrl]);
    if (!report) await viewer.load(activeModelUrl, classByGuid, {
      ...modelLoadProgress,
      meshUrl: initialModel?.meshUrl,
      attUrl: initialModel?.attUrl || '',
      format: initialModel?.format || ''
    });
    syncNwdTree();
    modelReady = true;
    openingModel = false;
    resolveDeferredTag();
    renderTree();
    setSceneProgress('', 100);
    connection.textContent = t('main.modelLoaded');
    connection.dataset.state = 'ready';
    resetButton.disabled = false;
    for (const id of [
      'measure-toggle', 'ortho-toggle', 'xray-toggle', 'sec-x', 'sec-y', 'sec-z', 'sec-x-min', 'sec-y-min', 'sec-z-min',
      'sec-around', 'screenshot-btn', 'dim-opacity', 'ifc-model-select', 'ifc-upload-btn'
    ]) {
      const node = get(id);
      if (node) node.disabled = false;
    }
    await loadModelList();
    modelColors.start();
    presentations.start();
    savedViews.start();
    renderCard();
    if (!report && !new URL(window.location.href).searchParams.get('tag')) {
      restoreSessionContext();
    }
    if (!report && !compactMode && catalogSection === 'tree') openCatalogSection('tree');
    if (!report) showModel(selectedTags().length ? { focus: true } : { overview: true });
    hud.updateCamera(viewer);
    updateSceneToolsBadge();
    if (report) {
      let viewState, inheritedOpacity;
      report.connect({
        leave() {
          reportActive = false;
          cubeGeneration++;
          cubeBusy = false;
          viewState = { section: viewer.getSections(), camera: viewer.captureCamera(), projection: viewer.getProjection() };
          setMeasure(false);
          selectionRevision++;
          return cubeJob;
        },
        async enter(code, changed, context) {
          reportActive = true;
          viewer.attach(viewerBox, reportViewerCallbacks);
          const side = context.mode === 'overview' && code ? 0 : context.side;
          const resized = reportCubeSide !== side;
          get('report-side').value = String(context.side);
          if (side && (changed || resized)) showShell = true;
          reportCubeSide = side;
          if (changed || resized || inheritedOpacity !== context.opacity) {
            inheritedOpacity = context.opacity;
            dimOpacity = context.opacity / 100;
            get('dim-opacity').min = '6';
            get('dim-opacity').value = String(context.opacity);
            get('dim-val').textContent = context.opacity + '%';
          }
          if (viewState) {
            viewer.section(viewState.section);
            viewer.setProjection(viewState.projection);
          }
          if (changed) {
            resetSelection({ overview: !code });
            if (code && tagsByCode.has(code)) await chooseTag(code, true, true);
          }
          if (context.mode === 'isolate' && code) isolated = true;
          else if (context.mode === 'context') isolated = false;
          if (!changed || isolated) {
            showModel({ focus: resized });
            if (!resized && viewState) viewer.restoreCamera(viewState.camera);
          }
          hud.updateCamera(viewer);
        },
        capture() {
          const { codes, nwdNodes = [] } = captureView();
          return { codes, nwdNodes };
        },
        async apply(selection) {
          if (selection.codes.some(code => !tagsByCode.has(code))) throw new Error(t('main.registerMissingSelectionTags'));
          for (const ref of selection.nwdNodes) {
            const view = [...nwdTreeViews.values()].find(v => v.filename === ref.model && v.session.size === ref.size);
            if (!view) throw new Error(t('main.selectionRequiresLayer', { model: ref.model }));
            const result = await viewer.nwdSelection(view.session, ref.id, true);
            if (result.path.at(-1)?.name !== ref.name) throw new Error(t('main.modelTreeChanged'));
          }
          await applySavedSet({ codes: selection.codes, nwdNodes: selection.nwdNodes });
        }
      });
    } else await runAutoLink({ notify: true }).catch(() => {});
    if (isPortableMode() && !tags.length) {
      const activeMeta = availableModels.find((m) => m.url === activeModelUrl);
      promptIfcImportForLayer(activeMeta?.name || '', activeModelUrl, { force: true });
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    openingModel = false;
    modelLinksUnavailable = true;
    renderTree();
    resolveDeferredTag();
    connection.textContent = t('main.databaseConnectedModelUnavailable');
    report?.failed(error);
    setSceneProgress(t('main.open3dModelFailed', { message: error.message }), 0);
    if (sceneRetryBtn) sceneRetryBtn.hidden = false;
    console.error(error);
  }
}

async function previewTagLinks(codes, branch, onlyTable) {
  const registry=tagsByCode, decisionsBefore=importedNwdMatches, views=[...nwdTreeViews.values()];
  const layers=()=>JSON.stringify(viewer?.getLoadedModels().map(({key,elements})=>[key,elements]));
  const layerSignature=layers();
  const current=()=>registry===tagsByCode && decisionsBefore===importedNwdMatches &&
    layerSignature===layers() && views.length===nwdTreeViews.size && views.every(isCurrentNwdView);
  const pool=codes.map(code=>tagsByCode.get(code) ?? {code,geometryIds:[]});
  const proposed = onlyTable ? [] : await matchImportedNwdTags(pool,branch,true);
  const decisions = new Map(proposed.map(m=>[m.code,m]));
  const states = new Map(), eligible=[];
  for (const tag of pool) {
    const saved=importedNwdMatches.get(tag.code);
    const candidate=saved?.selected!=null || saved?.history?.some(h=>h.action!=='auto') ? saved:decisions.get(tag.code) || saved;
    if (tag.geometryIds.length || candidate?.selected!=null || hasSearchGeometry(tag)) states.set(tag.code,0);
    else if (candidate || unverifiedNwdCodes.has(tag.code)) states.set(tag.code,1);
    else if (!onlyTable) eligible.push(tag);
  }
  const elements=viewer?.getAllElementsMeta?.() || [];
  let auto={links:[],matchedTags:0,matchedElements:0};
  if (eligible.length && elements.length) {
    const {rules}=await read('/api/link-rules');
    if (!Array.isArray(rules)) throw new Error(t('main.checkLinkingRulesFailed'));
    auto=autoLinkTagsToElements({tags:eligible,elements,savedRules:rules});
    auto.links=auto.links.filter(entry=>{
      const owned=tagByGuid.has(entry.globalIds[0]);
      states.set(entry.code,owned?1:0);
      return !owned;
    });
    auto.matchedTags=auto.matchedElements=auto.links.length;
    for (const code of auto.review || []) states.set(code,1);
  }
  return {states,proposed,auto,current};
}
const excelImport = setupExcelImport({ preserveText:()=>soma.active, hasNwd: () => activeModelTypes().navis, request: read, onSaveSet:saveResult, currentTags: () => tags, onImported: showImportedRegistry, previewTagLinks });
const excelTables = setupExcelTables({
  request: read,
  confirmDelete: (name) => confirmDialog({
    title: t('main.deleteFileTitle'),
    message: t('main.deleteFileMessage', { name })
  }),
  notify: (message) => toaster.show(message),
  async fetchWorkbook(id) {
    const response = await apiFetch('/api/excel-workbooks/' + id);
    if (!response.ok) throw new Error(t('main.sourceWorkbookUnavailable'));
    return response.blob();
  },
  onOpen: () => { if (compactMode && activeDrawer === 'catalog') setDrawer('none'); },
  onTag: openExcelTag,
  onSourceContext(context) {
    if (!excelSourceContext && !context) return;
    excelSourceContext = context;
    if (activeTag) renderCard();
  },
  captureScene: captureNavigationScene,
  onNwdRow: openExcelNwdRow,
  geometryKind: code => searchGeometryKind(tagsByCode.get(code)),
  onImport: () => get('excel-open').click(),
  onPaint: (scope, name) => modelColors.open(scope, name),
  onSaveSet: saveResult,
  onDataset: (tableId, group, selection) => { if (!report) void datasetWorkspace.showSource(tableId, group, selection); },
  onSelectCodes: (codes) => {
    const valid = codes.filter((c) => tagsByCode.has(c));
    if (!valid.length) return;
    selectionRevision++;
    clearQueryContext();
    checkedSelection = new Set(valid);
    setCheckedNwd();
    activeSetId = undefined;
    activeGroup = undefined;
    activeTag = undefined;
    activeNwd = undefined;
    syncTree();
    syncSavedSets();
    renderSelection({ activate: true });
    renderCard();
    showModel({ focus: true });
  },
  onExportCodes: (codes) => { void exportTagsXlsx(codes); }
});
get('nwd-find-candidates').addEventListener('click',async event=>{
  const button=event.currentTarget;
  if (!nwdTreeViews.size) return toaster.show(t('main.openNwdLayerFirst'));
  button.disabled=true;
  button.textContent=t('main.checkingNamesProperties');
  try{
    // A newly mounted tree can be visible before exact bindings are indexed.
    await syncNwdTagBindings();
    if (indexingNwdLinks || modelLinksUnavailable || !nwdTreeViews.size)
      throw new Error(t('main.updatingModelLinks'));
    const pool=tags.filter(t=>!t.geometryIds.length && !t.nwdBindings?.length &&
      importedNwdMatches.get(t.code)?.selected==null && !nwdRegistryMatches.has(t.code) && !nwdTagLocations.has(t.code));
    if (!pool.length) return toaster.show(t('main.noUnlinkedTags'));
    const groups=new Map();
    for(const tag of pool){
      const branch=tag.nwdBranch || '';
      if(!groups.has(branch)) groups.set(branch,[]);
      groups.get(branch).push(tag);
    }
    const proposals=[];
    const active=tagsByCode, decisions=importedNwdMatches;
    for(const [branch,source] of groups){
      const matches=await matchImportedNwdTags(source,branch,true);
      for(const row of matches) {
        const tag=active.get(row.code);
        // An explicit review request never confirms a suggestion by itself.
        const candidates=row.candidates.filter(c=>tag.nwdExpected == null || tag.nwdExpected===c.geometry);
        if(candidates.length) proposals.push({...row,candidates,selected:null});
      }
    }
    if (active!==tagsByCode || decisions!==importedNwdMatches) throw new Error(t('main.registryChanged'));
    if(!proposals.length) return toaster.show(t('main.noNewCandidates'));
    await applyNwdProposals(pool,proposals);
    get('nwd-review-open').click();
  }catch(error){toaster.show(error.message);}
  finally{button.disabled=false;button.textContent=t('main.findCandidates');}
});
const nwdMatchReview = setupNwdMatchReview({
  getModels: () => availableModels,
  onHistory: async () => (await read('/api/nwd-revisions')).report,
  onCompare: (files, signal) => read('/api/nwd-revisions/compare', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(files)
  }),
  onApply: values => storeRevisionDecision('apply', values),
  onRevisionDecision: values => storeRevisionDecision('decision', values),
  async onDecision(values) {
    const { matches } = await write('/api/nwd-tag-matches', 'PUT', values);
    setNwdMatches(matches);
    await syncNwdTagBindings();
    renderTree();
    renderCard();
    showModel();
  },
  onPreview(ref, current) {
    return showNwdSourceNode(ref.model, ref.id, current, (node, view) =>
      (!ref.revision || ref.revision === view.session.contentHash) && (!ref.size || ref.size === view.session.size) &&
      node?.name === ref.name && node.path === ref.path && (!ref.nativeGuid || (node.directNativeGuid || node.nativeGuid) === ref.nativeGuid) &&
      (!ref.property || node.groups.some(group => group.name === ref.property.group &&
        group.properties.some(prop => prop.name === ref.property.name && prop.value === ref.property.value))),
    { allowEmpty: true, parts:ref.parts });
  }
});

async function storeRevisionDecision(endpoint, values) {
  const report = await write('/api/nwd-revisions/' + endpoint, endpoint === 'decision' ? 'PUT' : 'POST', values);
  if (endpoint === 'apply') {
    const target = availableModels.find(model => model.filename === report.after.model);
    const previous = availableModels.find(model => model.filename === report.before.model);
    if (target && (federatedUrls.has(target.url) || await addFederatedModel(target, { link: false }))) {
      activeModelUrl = target.url;
      const select = get('ifc-model-select');
      if (select) select.value = target.url;
      if (previous && federatedUrls.delete(previous.url)) viewer.unloadModel(previous.url);
      syncNwdTree();
      renderFederationList();
    } else toaster.show(t('main.decisionsSavedRevisionFailed'));
  }
  const { tags: latest } = await read('/api/tags');
  setRegistry(latest);
  await syncNwdTagBindings();
  if (activeTag && tagsByCode.has(activeTag.code)) await chooseTag(activeTag.code, false);
  renderTree();
  renderCard();
  showModel();
  return report;
}
const openRuleEditor = setupRuleEditor({
  getSuggestions() {
    const uniq = (fn) => [...new Set(tags.map(fn).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
    return {
      category: uniq((t) => t.category),
      module: uniq((t) => t.module),
      pbs: uniq((t) => t.pbs),
      discipline: uniq((t) => t.discipline),
      status: uniq((t) => t.status),
      storey: uniq((t) => t.storey),
      ifcClass: uniq((t) => t.ifcClass)
    };
  },
  async onApply(rules, set, match = 'all') {
    const { tags: latest } = await read('/api/tags');
    if (set) {
      const saved = await write('/api/tag-sets/' + set.id, 'PUT', { name: set.name, rules });
      setRegistry(latest);
      rememberSet(saved);
      applySavedSet(saved);
    } else {
      const result = await write('/api/tag-query', 'POST', { rules, match });
      setRegistry(latest);
      clearQueryContext();
      applyQueryResult(result, 'rules');
    }
  }
});
const searchPanel = setupSearchPanel({
  read, write, refresh: refreshSearchTree, openRules: openRuleEditor, canSave: !report,
  hasGeometry(tag) {
    const kind = searchGeometryKind(tag);
    if (kind === 'linked') return true;
    if (kind === 'data') return false;
    return undefined;
  },
  notify: (message) => toaster.show(message),
  confirmDelete: (name) => confirmDialog({
    title: t('main.deleteSearch'), message: t('main.deleteSavedSearchConfirm', { name }),
    confirmLabel: t('main.delete'), danger: true
  })
});
get('search-save-set').onclick = async event => {
  const scope = searchScopeRevision;
  const revision = exactRevision;
  const query = search.value.trim();
  const current = () => catalogSection === 'search' && revision === exactRevision && scope === searchScopeRevision;
  const result = { codes: filteredTags.map(t => t.code), geometryIds: rawModelMatches.map(m => m.guid),
    name: exactSearchPane.hidden ? aiInput.value : query, nwdNodes: [] };
  const first = !exactSearchPane.hidden && query && !searchPanel.active() && indexSearch;
  if (!first?.total) {
    if (indexSearchError && !searchPanel.active()) result.partial = true;
    return saveResult(result);
  }
  event.currentTarget.disabled = true;
  try {
    if (!first.complete) throw new Error(t('main.nwdIndexIncomplete'));
    const versions = page => JSON.stringify(page.models.map(m => [m.model,m.revision]));
    const hits = [...first.items];
    while (hits.length < first.total) {
      const params = new URLSearchParams({ q: query, offset: String(hits.length), limit:'200' });
      const page = await read('/api/nwd-search?' + params);
      if (!current()) return;
      if (!page.complete || first.total !== page.total || versions(first) !== versions(page) || !page.items.length)
        throw new Error(t('main.nwdResultChanged'));
      hits.push(...page.items);
    }
    const sizes = new Map(availableModels.map(m => [m.filename, m.sizeBytes]));
    for (const v of nwdTreeViews.values()) sizes.set(v.filename, v.session.size);
    for (const {id,model,name,revision} of hits) {
      if (!sizes.get(model)) throw new Error(t('main.modelNotFoundRepeat'));
      result.nwdNodes.push({model, size:sizes.get(model), name:name || '#' + id, id, end:id, revision});
    }
    if (current()) saveResult(result);
  } catch (error) {
    if (current()) toaster.show(error.message);
  } finally { updateProjectSearchActions(); }
};
get('scene-save-set').onclick = () => openSetDialog('create');
get('search-highlight-all').addEventListener('click', () => void applyProjectSearch(false));
get('search-isolate-all').addEventListener('click', () => void applyProjectSearch(true));
get('search-other-models').addEventListener('click', () => void includeOtherSearchModels());































// Session context persistence (ephemeral work state across reloads)
function saveSessionContext() {
  try {
    const sec = viewer?.getSections?.();
    const hasSec = sec && (sec.x < 100 || sec.y < 100 || sec.z < 100 || sec.minX > 0 || sec.minY > 0 || sec.minZ > 0);
    const payload = {
      codes: checkedSelection?.size ? [...checkedSelection] : [],
      nwdNodes: [...checkedNwd.values()],
      hidden: hiddenCodes.size ? [...hiddenCodes] : [],
      isolated: Boolean(isolated),
      ...(hasSec ? { section: sec } : {})
    };
    if (!payload.codes.length && !payload.nwdNodes.length && !payload.hidden.length && !payload.section) {
      sessionStorage.removeItem(SESSION_STATE_KEY);
    } else {
      sessionStorage.setItem(SESSION_STATE_KEY, JSON.stringify(payload));
    }
  } catch {}
}
function clearSessionContext() {
  try { sessionStorage.removeItem(SESSION_STATE_KEY); } catch {}
}
function restoreSessionContext() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SESSION_STATE_KEY) || 'null');
    if (!saved) return;
    if (Array.isArray(saved.hidden) && saved.hidden.length) {
      hiddenCodes = new Set(saved.hidden.filter((c) => tagsByCode.has(c)));
    }
    if (saved.section && viewer) {
      viewer.section(saved.section);
      syncSectionInputs(saved.section);
    }
    const valid = Array.isArray(saved.codes) ? saved.codes.filter((code) => tagsByCode.has(code)) : [];
    setCheckedNwd(Array.isArray(saved.nwdNodes) ? saved.nwdNodes : []);
    if (valid.length || checkedNwd.size) {
      const revision = selectionRevision;
      checkedSelection = valid.length ? new Set(valid) : undefined;
      isolated = Boolean(saved.isolated);
      syncTree();
      renderSelection({ activate: true });
      renderCard();
      void refreshCheckedNwd().then(() => {
        if (selectionRevision === revision) {
          isolated = Boolean(saved.isolated);
          showModel();
        }
      });
    }
  } catch {}
}

// 3D Scene tools tabs & active indicator badge














// 3D Scene tools wiring (2-sided Section Box with min <= max guard)

















































// Header utilities: Help (?), Network QR & Backup, Theme, Command Palette (Ctrl+K)
const utilMount = get('header-utilities');
const networkPanel = get('catalog-network');
const netDialog = initNetworkDialog(null, { panel: networkPanel });

const workspaceEl = get('workspace');
const layout = createLayoutController(app);
Object.assign(app, layout);
const {
  themeCtrl, isCatalogOpen, syncCatalogRail, openCatalogSection, isDetailOpen, openDetail,
  closeDetail, toggleDetail, setDrawer, syncDetailVisibility, setCollapsed, closeCatalog
} = layout;
if (!report && isPortableMode()) setupWorkflowNavigation({ openSection: openCatalogSection });
























// Compact / mobile overlay drawers & model-first layout

















































// Mobile bottom bar quick navigation (kept wired for fallback)












// Layout persistence (widths & collapsed state)



// AI Search quick chips


// Collapsible & resizable sidebars



















// Tag Edit Dialog
const tagEditDialog = get('tag-edit-dialog');
const editLinksList = get('edit-links-list');
let editingTagCode;

function addLinkRow(item = { label: '', url: '' }) {
  const row = element('div', undefined, 'edit-link-row');
  const labelInput = document.createElement('input');
  labelInput.type = 'text';
  labelInput.placeholder = t('main.linkNamePlaceholder');
  labelInput.setAttribute('aria-label', t('main.linkNameAria'));
  labelInput.maxLength = 120;
  labelInput.value = item.label || '';
  const urlInput = document.createElement('input');
  urlInput.type = 'text';
  urlInput.placeholder = '/api/attachments/1/file';
  urlInput.setAttribute('aria-label', t('main.linkUrlAria'));
  urlInput.maxLength = 500;
  urlInput.value = item.url || '';
  const del = button('×', 'secondary-action', () => row.remove());
  del.setAttribute('aria-label', t('main.deleteLink'));
  row.append(labelInput, urlInput, del);
  editLinksList.append(row);
}

function openTagEdit(tag) {
  editingTagCode = tag.code;
  get('tag-edit-code').textContent = t('main.tagCodeLabel', { code: tag.code });
  get('edit-display-name').value = tag.displayName || '';
  get('edit-category').value = tag.category || '';
  get('edit-module').value = tag.module || '';
  get('edit-pbs').value = tag.pbs || '';
  get('edit-discipline').value = tag.discipline || '';
  get('edit-storey').value = tag.storey || '';
  get('edit-status').value = tag.status || '';
  editLinksList.replaceChildren();
  for (const link of tag.links ?? []) addLinkRow(link);
  get('tag-edit-error').hidden = true;
  tagEditDialog.showModal();
  get('edit-display-name').focus();
}

get('edit-link-add')?.addEventListener('click', () => addLinkRow());
get('tag-edit-cancel')?.addEventListener('click', () => tagEditDialog.close());
get('tag-edit-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!editingTagCode) return;
  const errEl = get('tag-edit-error');
  const submitBtn = get('tag-edit-submit');
  submitBtn.disabled = true;
  errEl.hidden = true;
  try {
    const links = [...editLinksList.children].map((row) => {
      const [l, u] = row.querySelectorAll('input');
      return { label: l.value.trim(), url: u.value.trim() };
    }).filter((item) => item.label || item.url);
    const updated = await write('/api/tags/' + encodeURIComponent(editingTagCode), 'PATCH', {
      displayName: get('edit-display-name').value,
      category: get('edit-category').value,
      module: get('edit-module').value,
      pbs: get('edit-pbs').value,
      discipline: get('edit-discipline').value,
      storey: get('edit-storey').value,
      status: get('edit-status').value,
      links
    });
    const { tags: latest } = await read('/api/tags');
    setRegistry(latest);
    activeTag = updated;
    renderTree();
    renderCard();
    showModel();
    tagEditDialog.close();
    toaster.show(t('main.tagUpdated', { code: updated.code }));
  } catch (error) {
    errEl.textContent = error.message;
    errEl.hidden = false;
  } finally {
    submitBtn.disabled = false;
  }
});

// Keyboard shortcuts
const shortcutsDialog = get('shortcuts-dialog');
get('mobile-help-shortcut').addEventListener('click', () => {
  closeSceneTools();
  shortcutsDialog.showModal();
});
get('shortcuts-close')?.addEventListener('click', () => shortcutsDialog?.close());
document.addEventListener('keydown', (event) => {
  if (document.body.classList.contains('presenting') || document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape') {
    if (get('box-selection').getAttribute('aria-pressed') === 'true') {
      event.preventDefault();
      setFrameSelection(false);
      return;
    }
    if (sceneToolsMenu?.open && (!hasSceneSelection() || sceneToolsMenu.contains(event.target))) {
      event.preventDefault();
      closeSceneTools();
      return;
    }
    if (!measureActive && !linkingTagCode && hasSceneSelection() &&
      !event.target.closest?.('input:not([type=checkbox]):not([type=radio]), select, textarea, [contenteditable=true]')) {
      event.preventDefault();
      if (sceneToolsMenu?.open) sceneToolsMenu.open = false;
      deselectScene();
      return;
    }
    if (activeDrawer === 'catalog' || (isCatalogOpen() && event.target.closest?.('.catalog, [data-catalog-section]'))) {
      event.preventDefault();
      closeCatalog();
      return;
    }
    if (compactMode && activeDrawer !== 'none') {
      event.preventDefault();
      setDrawer('none');
      return;
    }
    if (!detailPinned && isDetailOpen() && event.target.closest?.('.detail, #expand-detail')) {
      event.preventDefault();
      closeDetail();
      return;
    }
  }
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === '?') { event.preventDefault(); shortcutsDialog?.showModal(); }
  else if (event.key === '/') {
    event.preventDefault();
    openCatalogSection('search');
    setSearchMode('exact', { focus: true });
    search?.select();
  } else if ((event.key === '[' || key === '\u0445') && !compactMode) {
    event.preventDefault();
    setCollapsed('catalog', !workspaceEl?.classList.contains('collapse-catalog'));
  } else if (event.key === ']' || key === '\u044a') {
    event.preventDefault();
    toggleDetail();
  } else if ((key === 'f' || key === '\u0430') && modelReady) {
    event.preventDefault();
    const ids = selectedGeometryIds();
    viewer.fit(ids, { animate: true });
  } else if ((key === 'r' || key === '\u043a') && modelReady) {
    event.preventDefault();
    resetSelection({ overview: true });
  } else if ((key === 'i' || key === '\u0448') && !isolateButton.disabled) {
    event.preventDefault();
    isolateButton.click();
  } else if ((key === 'h' || key === '\u0440') && modelReady && selectedGeometryIds().length) {
    event.preventDefault();
    get('hide-selected')?.click();
  } else if ((key === 'm' || key === '\u044c') && modelReady) {
    event.preventDefault();
    setMeasure(!measureActive);
  } else if (event.key === 'Escape') {
    if (measureActive) setMeasure(false);
    else if (linkingTagCode) { linkingTagCode = null; renderCard(); }
    else if (hasSceneSelection()) deselectScene();
  }
});

const modelColors = setupModelColors({
  request: read, write,
  onChange: () => { showModel(); updateSceneToolsBadge(); },
  onNotify: (msg, opts) => toaster.show(msg, opts)
});
function clearDatasetPaint() {
  const restore=beforeDatasetPaint;
  beforeDatasetPaint=datasetPaint=undefined;
  get('dataset-scene-legend').hidden=true;
  restore?.();
}
let datasetPreviewStart = 0;
async function paintDatasetGroups(groups, groupKey, current, focus) {
  await openingProject;
  if (!current()) return;
  if (!modelReady) throw new Error(t('main.noOpen3dModel'));
  if(indexingNwdLinks) await syncNwdTagBindings();
  if (!current()) return;
  if (!beforeDatasetPaint) {
    beforeDatasetPaint = captureNavigationScene();
    datasetPreviewStart = scenePreviewGeneration;
  } else await releaseScenePreviews(datasetPreviewStart);
  if (!current()) return;
  const colorsByTag=new Map();
  for (const group of groups) {
    if (groupKey!==undefined && group.key!==groupKey) continue;
    for(const tag of group.tags) {
      const old=colorsByTag.get(tag);
      colorsByTag.set(tag,old && old!==group.color ? '#78828a' : group.color);
    }
  }
  const codes=[...colorsByTag.keys()];
  await loadRegistryNwdGeometry(codes,current);
  if (!current()) return;
  for(const view of nwdTreeViews.values()) {
    const nodes=codes.map(code=>nwdTagLocations.get(code)).filter(loc=>loc?.view===view).map(loc=>loc.nodeId);
    if (!nodes.length) continue;
    const plan=await viewer.nwdSearchGeometry(view.session,undefined,[...new Set(nodes)],[]);
    if (!current()) return;
    if (plan.overLimit) throw new Error(t('main.groupGeometryLimit'));
    await viewer.loadNwdSearchGeometry(view.session,plan,current,++scenePreviewGeneration);
    if (!current()) return;
  }
  const colors=new Map();
  for (const [code,color] of colorsByTag) {
    const loc=nwdTagLocations.get(code);
    const native=loc && isCurrentNwdView(loc.view) ? (await viewer.nwdSelection(loc.view.session,loc.nodeId)).guids : [];
    if (!current()) return;
    for(const guid of [...(tagsByCode.get(code)?.geometryIds || []),...registryNwdGuids(code),...native]) {
      if(viewer.hasGeometry(guid)) colors.set(guid,colors.has(guid) && colors.get(guid)!==color ? '#78828a' : color);
    }
  }
  if (!current()) return;
  datasetPaint={revision:selectionRevision+1,colors};
  commitProjectSelection(codes,[...colors.keys()],false);
  if(focus && !colors.size) throw new Error(t('main.noConfirmedGeometryRows'));
}
const datasetWorkspace = setupDatasetWorkspace({
  standardField:soma.standardField,
  read, write, geometryKind:code=>searchGeometryKind(tagsByCode.get(code)), paint:paintDatasetGroups, clearPaint:clearDatasetPaint,
  openSource:(tableId,row)=>excelTables.openRow(tableId,row),
  openScene:(open,restoreSource,trigger,scene)=>navigateFromCatalog(async()=>{
    if(scene && !get('excel-tables-panel').hidden) get('excel-tables-close').click();
    await open();
  },{section:'sets',trigger,restoreSource,returnLabelKey:'main.backToSet'}),
  martUrl:(id,revision)=>isPortableMode()?null:projectPrefix+'/api/datasets/'+id+'/mart.sqlite?revision='+revision,
  async downloadMart(id,revision) {
    const response=await apiFetch('/api/datasets/'+id+'/mart.sqlite?revision='+revision);
    if(!response.ok)throw new Error(t('main.martExportFailed'));
    downloadBlob(await response.blob(),'dataset-'+id+'-r'+revision+'.sqlite');
  },
});
const savedViews = setupSavedViews({
  request: read, capture: captureView, restore: restoreView,
  onChange: () => presentations.refresh(),
  onNotify: (msg) => toaster.show(msg)
});
const presentations = setupPresentations({
  request: read, write, views: savedViews.list, capture: captureView, restore: restoreView
});
const tagMetrics = setupTagMetrics(async (code) => {
  await chooseTag(code, true, true);
  if (activeTag?.code === code && modelReady && checkedSelection && activeTag.geometryIds.some(viewer.hasGeometry)) {
    viewer.fit(activeTag.geometryIds);
  }
});
const ifcAudit = setupIfcAudit({
  getTags: () => tags,
  confirmAction: confirmDialog,
  currentGeometry: () => {
    if (!modelReady) return null;
    const { linked, missing } = geometryFor(tags);
    return { linked: linked.length, missing: missing.length };
  },
  onRelinked: async () => {
    const { tags: latest } = await read('/api/tags');
    setRegistry(latest);
    renderTree();
    renderCard();
    showModel();
  }
});
const linkWizard = setupLinkWizard({
  getTags: () => tags,
  getElementsMeta: () => getLoadedLayerMetas().flatMap(layer => layer.elements),
  getFormat: () => activeModelTypes().attributes,
  request: read,
  write,
  toaster,
  onLinked: async () => {
    const { tags: latest } = await read('/api/tags');
    setRegistry(latest);
    renderTree();
    renderCard();
    showModel();
  }
});
const ifcImport = setupIfcImport({
  write,
  toaster,
  onImported: async () => {
    const { tags: latest } = await read('/api/tags');
    setRegistry(latest);
    renderTree();
    renderCard();
    showModel();
  }
});
function getLoadedLayerMetas() {
  if (!viewer) return [];
  const sources = new Map(activeModelTypes().selected.map(model=>[model.url,model]));
  return viewer.getLoadedModels()
    .filter(({key}) => sources.has(key) && !viewer.hasNwdSession(key) &&
      ['IFC','RVM'].includes(modelFormatLabel(sources.get(key).format)))
    .map(({ key }) => ({
      key,
      format: modelFormatLabel(sources.get(key).format),
      name: sources.get(key).name,
      elements: viewer.getAllElementsMeta(key)
    }))
    .filter(({ elements }) => elements.length > 0);
}

function promptIfcImportForLayer(modelName, modelUrl, { force = false } = {}) {
  if (viewer?.hasNwdSession(modelUrl)) return false;
  const layerMeta = viewer?.getAllElementsMeta(modelUrl) || [];
  if (!layerMeta.length) return false;
  if (!force && (promptedImportUrls.has(modelUrl) || layerMeta.some((el) => tagByGuid.has(el.guid)))) {
    return false;
  }
  promptedImportUrls.add(modelUrl);
  const layers = getLoadedLayerMetas();
  ifcImport.open(modelName, layerMeta, { layers, selectedKey: modelUrl });
  return true;
}

get('ifc-import-open')?.addEventListener('click', () => {
  const layers = getLoadedLayerMetas();
  const unlinkedLayer = layers.find(({ elements }) => !elements.some((el) => tagByGuid.has(el.guid)));
  ifcImport.open('', layers.flatMap(layer=>layer.elements), {
    layers,
    selectedKey: unlinkedLayer?.key || ''
  });
});
get('link-wizard-open')?.addEventListener('click', () => {
  if (!tags.length) {
    get('ifc-import-open').click();
    return;
  }
  void linkWizard.open();
});

const qualityDialog = setupQualityDialog({
  request: read,
  toaster,
  onSelectTag: (code) => { void chooseTag(code, true, true); },
  getFormat: () => activeModelTypes().attributes,
  onOpenLinkWizard: () => get('link-wizard-open').click()
});
get('quality-open')?.addEventListener('click', () => {
  void qualityDialog.open();
});

const nwdTreeViews = new Map();
const activeNwdRows = new Set();
const nwdNumberRu = new Intl.NumberFormat('ru-RU');
const nwdNumberEn = new Intl.NumberFormat('en-US');
const nwdNumber = { format: (n) => (currentLanguage() === 'en' ? nwdNumberEn : nwdNumberRu).format(n) };
let nwdTagLocations = new Map();
let nwdRegistryMatches = new Map();
let unverifiedNwdCodes = new Set();
let importedNwdMatches = new Map();
let nwdBindingRevision = 0;





function nwdRefKey({ model, size, id }) {
  return JSON.stringify([model, size, id]);
}







function groupNwdRanges(refs = []) {
  const groups = new Map();
  for (const ref of refs) {
    const key = nwdModelKey(ref);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ref);
  }
  return new Map([...groups].map(([key, group]) => [key, nwdCheckedRanges(group)]));
}

function countNwdRanges(groups) {
  let count = 0;
  for (const ranges of groups.values()) {
    for (const { start, end } of ranges) count += end - start + 1;
  }
  return count;
}



function nwdCheckState(ranges, id, end = id) {
  const range = nwdRangeAt(ranges, id);
  if (!range || range.start > end) return false;
  return range.start <= id && range.end >= end ? true : 'mixed';
}

























































function nwdNodeIcon(kind) {
  const icon = element('span', undefined, 'nwd-kind nwd-kind-' + kind);
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}









let localRuntime = null;
let portableStart = null;
if (isPortableMode()) {
  document.body.classList.add('portable-mode');
  document.title = 'Tectum 3D · Portable';
  // In a standalone HTML file the web root is not a project URL.
  const brand = document.querySelector('.portal-brand');
  brand.removeAttribute('href');
  brand.setAttribute('role', 'img');
  localRuntime = createLocalPortalRuntime({ activeNwdSession: url =>
    viewer?.getNwdSessions().find(session => session.modelKey === url) });
  window.__TECTUM_RUNTIME__ = localRuntime;
  // Read-only access for diagnostics/tests; UI code uses the controllers instead.
  localRuntime.getViewer = () => viewer;
  localRuntime.getActiveTag = () => activeTag;
  localRuntime.showDocuments = (code) => documentWorkspace.show(code);
  if (!report) portableStart = setupPortableStartScreen({
    runtime: localRuntime,
    mountHeaderEl: get('header-utilities'),
    openThemes: themeCtrl.open,
    toaster,
    onProjectOpened: () => {
      searchPanel.changeProject();
      modelColors.restore();
      return initialize();
    }
  });
  if (!report) setupSnapshotWorkspace({ runtime: localRuntime, toaster });
}
const demoMode = typeof window !== 'undefined' && window.__TECTUM_DEMO__ === true;

async function startDemo() {
  let demoProject = '';
  const base = new URL('./', window.location.href);
  const readAsset = async (path) => {
    const response = await netFetch(new URL(path, base), { purpose: 'live-demo-asset', connectorId: 'live-demo' });
    if (!response.ok) throw new Error(path + ' (' + response.status + ')');
    return new Uint8Array(await response.arrayBuffer());
  };
  const openPumpDemo = async () => {
    if (demoProject === 'pump') return;
    const [database, plant] = await Promise.all([
      readAsset('project.sqlite'), readAsset('models/plant-room.ifc')
    ]);
    clearSessionContext();
    search.value = '';
    await localRuntime.openDemo({
      name: 'Tectum 3D Live Demo',
      dbBytes: database,
      models: [{ filename: 'plant-room.ifc', file: new File([plant], 'plant-room.ifc') }],
      registry: [
        { filename: 'register-en.xlsx', file: new File([await readAsset('registry/register-en.xlsx')], 'register-en.xlsx') },
        { filename: 'site-update.csv', file: new File([await readAsset('registry/site-update.csv')], 'site-update.csv') }
      ]
    });
    demoProject = 'pump';
    await initialize();
  };
  const openReviewDemo = async () => {
    const [database, review, reviewCsv] = await Promise.all([
      readAsset('project-review.sqlite'), readAsset('models/review.ifc'), readAsset('registry/review.csv')
    ]);
    clearSessionContext();
    search.value = '';
    await localRuntime.openDemo({
      name: 'Tectum 3D Live Demo · Review case',
      dbBytes: database,
      models: [{ filename: 'review.ifc', file: new File([review], 'review.ifc') }],
      registry: [{ filename: 'review.csv', file: new File([reviewCsv], 'review.csv') }]
    });
    demoProject = 'review';
    await initialize();
    await excelImport.openRegistryFile('review.csv');
  };
  try {
    setupDemoMode({
      onConflict: async () => {
        await openPumpDemo();
        if (tagsByCode.has('V3_NE_HI')) await chooseTag('V3_NE_HI', true, true);
      },
      onReview: async () => {
        await openReviewDemo();
      },
      onOpenModel: () => get('ifc-upload-btn').click(),
      onOpenSpreadsheet: () => get('excel-open').click(),
      onLocalFiles: (files) => {
        const input = get('ifc-upload-input');
        if (!input) return;
        const transfer = new window.DataTransfer();
        for (const file of files) transfer.items.add(file);
        input.files = transfer.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await openPumpDemo();
  } catch (error) {
    console.error(error);
    connection.textContent = 'Live demo unavailable';
    sceneMessage.textContent = 'Live demo could not start: ' + error.message;
    get('overview').hidden = true;
    const pitch = document.querySelector('.demo-bar-pitch');
    if (pitch) {
      pitch.hidden = false;
      pitch.classList.add('demo-bar-error');
      pitch.replaceChildren(document.createTextNode('Live demo could not start: ' + error.message));
    }
  }
}


if (window.__TECTUM_SNAPSHOT_REPORT__ || window.__TECTUM_SNAPSHOT_REPORT_URL__) {
  void startSnapshotReportViewer();
} else {
  if (report) {
    localRuntime.openReport(report.model, report.tags).then(initialize).catch(report.failed);
  } else if (demoMode) {
    if (!isPortableMode()) void setupServerProjects({get, write, toaster, confirmDialog, clearSessionContext}).catch((error) => toaster.show(error.message));
    void startDemo();
  } else {
    if (!isPortableMode()) void setupServerProjects({get, write, toaster, confirmDialog, clearSessionContext}).catch((error) => toaster.show(error.message));
    void initialize();
  }

  setupLanguage('#header-utilities');
  setupSettings('#header-utilities');
  setupNwdGeometryBudgetSettings();
  setupNetworkModeSettings('#header-utilities');
  enhanceFilePickers();
  for (const dialogId of ['documents-dialog', 'shortcuts-dialog', 'project-create-dialog', 'excel-dialog', 'link-wizard-dialog', 'audit-dialog', 'quality-dialog', 'dataset-dialog', 'set-dialog', 'tag-edit-dialog']) {
    bindDialogFocusReturn(document.getElementById(dialogId));
  }
  const updateRevisionBadge = () => {
    const badge = get('project-revision-badge');
    if (!badge || report) return;
    const last = isPortableMode() ? localRuntime?.getCatalog?.()?.settings?.get?.('snapshot.last', null) : null;
    if (last?.revision) {
      setI18nText(badge, 'common.revisionShort', { rev: last.revision });
      badge.title = t('snapshot.last', { revision: last.revision, date: last.createdAt || '' });
      badge.dataset.revision = String(last.revision);
      badge.hidden = false;
    } else if (!isPortableMode() || localRuntime?.isReady) {
      setI18nText(badge, 'common.revisionDraft');
      badge.title = t('common.revision');
      badge.dataset.revision = '0';
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  };
  window.addEventListener('tectum:snapshot-published', updateRevisionBadge);
  if (isPortableMode() && localRuntime?.store?.subscribe) {
    localRuntime.store.subscribe(() => updateRevisionBadge());
  }
  updateRevisionBadge();
  onLanguageChange(() => {
    updateRevisionBadge();
    if (isPortableMode() && localRuntime && !localRuntime.isReady) {
      connection.textContent = t('main.selectProjectFolder');
      sceneMessage.textContent = t('main.selectOrCreateProject');
    } else if (connection.dataset.state === 'ready' && modelReady) {
      connection.textContent = t('main.modelLoaded');
    }
    if (catalogSection === 'search' || search.value.trim() || searchPanel.active()) {
      const activeEl = document.activeElement;
      const focusedTagCode = activeEl?.closest?.('.tag-row')?.dataset?.code || '';
      const focusedSearchInput = activeEl === search;
      renderTree();
      if (focusedSearchInput) search.focus({ preventScroll: true });
      else if (focusedTagCode) tagButtons.get(focusedTagCode)?.row?.querySelector('button')?.focus({ preventScroll: true });
    }
    syncTree();
    if (modelReady) showModel();
    if (activeTag || activeNwd) renderCard();
    if (!selectionPanel.hidden) {
      const content = get('detail-content');
      const scrollTop = content.scrollTop;
      // Changing language leaves the available selection actions and their order intact.
      const actions = selectionPanel.querySelectorAll('.selection-actions button');
      const focusedAction = Array.from(actions).indexOf(document.activeElement);
      renderSelection();
      content.scrollTop = scrollTop;
      selectionPanel.querySelectorAll('.selection-actions button')[focusedAction]?.focus({ preventScroll: true });
    }
  });
}

function enhanceFilePickers() {
  for (const input of document.querySelectorAll('.file-picker-input')) {
    const id = input.id;
    const trigger = document.querySelector(`[data-file-trigger="${id}"]`);
    const nameEl = document.querySelector(`[data-file-name="${id}"]`);
    if (!trigger || !nameEl) continue;
    const sync = () => {
      const files = input.files;
      if (files?.length) {
        nameEl.removeAttribute('data-i18n');
        nameEl.removeAttribute('data-i18n-vars');
        nameEl.textContent = files.length === 1 ? files[0].name : `${files[0].name} (+${files.length - 1})`;
        nameEl.title = nameEl.textContent;
      } else {
        setI18nText(nameEl, 'common.noFileChosen');
        nameEl.title = '';
      }
    };
    trigger.addEventListener('click', () => input.click());
    input.addEventListener('change', sync);
    input.addEventListener('file-picker-sync', sync);
    input.form?.addEventListener('reset', () => setTimeout(sync, 0));
    sync();
  }
}

function setupNwdGeometryBudgetSettings() {
  const dialog = document.getElementById('settings-dialog');
  if (!dialog || document.getElementById('settings-nwd-budget')) return;
  const section = document.createElement('section');
  section.id = 'settings-performance';
  section.className = 'settings-section';
  const heading = document.createElement('h3');
  heading.className = 'settings-section-title';
  setI18nText(heading, 'settings.performance');
  const label = document.createElement('label');
  label.className = 'settings-field';
  label.htmlFor = 'settings-nwd-budget';
  setI18nText(label, 'settings.nwdBudget');
  const select = document.createElement('select');
  select.id = 'settings-nwd-budget';
  const hint = document.createElement('p');
  hint.className = 'settings-hint';
  hint.id = 'settings-nwd-budget-hint';
  setI18nText(hint, 'settings.nwdBudgetHint');
  const device = document.createElement('p');
  device.className = 'settings-hint';
  device.id = 'settings-nwd-budget-device';
  const fillOptions = () => {
    const current = select.value || String(readNwdGeometryBudget());
    select.replaceChildren(
      new Option(t('settings.nwdBudget5'), String(NWD_GEOMETRY_BUDGET_SAFE)),
      new Option(t('settings.nwdBudget8'), String(NWD_GEOMETRY_BUDGET_8GB)),
      new Option(t('settings.nwdBudget16'), String(NWD_GEOMETRY_BUDGET_16GB)),
      new Option(t('settings.nwdBudget32'), String(NWD_GEOMETRY_BUDGET_32GB))
    );
    const numeric = Number(current);
    select.value = String(NWD_GEOMETRY_BUDGETS.includes(numeric) ? numeric : readNwdGeometryBudget());
  };
  const renderDevice = () => {
    const gb = deviceMemoryHintGb();
    device.textContent = gb === null ? t('settings.nwdBudgetDeviceUnknown') : t('settings.nwdBudgetDevice', { gb });
  };
  fillOptions();
  renderDevice();
  select.addEventListener('change', () => {
    const requested = Number(select.value);
    if (requested > NWD_GEOMETRY_BUDGET_SAFE && readNwdGeometryBudget() !== requested) {
      if (!window.confirm(t('settings.nwdBudgetWarn'))) {
        select.value = String(readNwdGeometryBudget());
        return;
      }
    }
    const chosen = writeNwdGeometryBudget(requested);
    select.value = String(chosen);
    viewer?.setNwdGeometryBudget?.(chosen);
    void loadModelList();
  });
  onLanguageChange(() => { fillOptions(); renderDevice(); });
  window.addEventListener('tectum:nwd-budget-fallback', () => {
    writeNwdGeometryBudget(NWD_GEOMETRY_BUDGET_SAFE);
    select.value = String(NWD_GEOMETRY_BUDGET_SAFE);
    void loadModelList();
  });
  const detailLabel = document.createElement('label');
  detailLabel.className = 'settings-field';
  detailLabel.htmlFor = 'settings-nwd-detail';
  setI18nText(detailLabel, 'settings.nwdDetail');
  const detail = document.createElement('select');
  detail.id = 'settings-nwd-detail';
  const detailHint = document.createElement('p');
  detailHint.className = 'settings-hint';
  detailHint.id = 'settings-nwd-detail-hint';
  setI18nText(detailHint, 'settings.nwdDetailHint');
  const fillDetail = () => {
    const current = Number(detail.value) || readNwdDetailLevel();
    detail.replaceChildren(
      new Option(t('settings.nwdDetailFull'), '1'),
      new Option(t('settings.nwdDetailHalf'), '0.5'),
      new Option(t('settings.nwdDetailQuarter'), '0.25')
    );
    detail.value = NWD_DETAIL_LEVELS.includes(current) ? String(current) : '1';
  };
  fillDetail();
  detail.addEventListener('change', () => {
    const chosen = writeNwdDetailLevel(Number(detail.value));
    detail.value = String(chosen);
    viewer?.setNwdLod?.(chosen);
  });
  onLanguageChange(() => { fillDetail(); });
  section.append(heading, label, select, hint, device, detailLabel, detail, detailHint);
  dialog.append(section);
}
