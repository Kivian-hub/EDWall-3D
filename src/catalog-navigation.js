import { setI18nText } from './i18n.js';
// Only the latest navigation in this project can install a return action.
export function createCatalogNavigation({ get, report, activeSection, captureNavigationScene, openCatalogSection }) {
  let catalogJourney;
  let navigationGeneration = 0;
  function reset() {
    ++navigationGeneration;
    catalogJourney = undefined;
    get('catalog-return-source').hidden = get('catalog-return-table').hidden = true;
  }

  async function navigateFromCatalog(open, { section = activeSection(), trigger = document.activeElement, current = () => true, restoreSource, returnLabelKey } = {}) {
    if (report) return open();
    const generation = ++navigationGeneration;
    const source = get('catalog-content-' + section);
    const scroll = [source?.scrollLeft || 0, source?.scrollTop || 0];
    const label = trigger?.textContent;
    const nodeId = trigger?.closest('[data-nwd-id]')?.dataset.nwdId;
    const key = ['data-nwd-hit', 'data-source-row'].find(attribute => trigger?.hasAttribute(attribute));
    const hitSelector = key && '[' + key + '="' + CSS.escape(trigger.getAttribute(key)) + '"]';
    const restoreScene = captureNavigationScene();
    await open();
    if (generation !== navigationGeneration || !current()) return;
    catalogJourney = () => {
      restoreScene();
      if (!get('excel-tables-panel').hidden) get('excel-tables-close').click();
      if (restoreSource) { restoreSource(); return; }
      openCatalogSection(section);
      const replacement = hitSelector ? source?.querySelector(hitSelector)
        : nodeId ? source?.querySelector('[data-nwd-id="' + CSS.escape(nodeId) + '"] .nwd-name')
        : [...source?.querySelectorAll('button') || []].find(item => item.textContent === label);
      (trigger?.isConnected ? trigger : replacement)?.focus({ preventScroll: true });
      source?.scrollTo(...scroll);
    };
    const backKey = returnLabelKey || (section === 'search' ? 'catalogNavigation.backToSearch' : 'catalogNavigation.backToTree');
    for (const id of ['catalog-return-source', 'catalog-return-table']) {
      const back = get(id);
      setI18nText(back, backKey);
      back.hidden = false;
    }
  }

  for (const id of ['catalog-return-source', 'catalog-return-table']) {
    get(id).addEventListener('click', () => {
      if (!catalogJourney) return;
      const restore = catalogJourney;
      reset();
      restore();
    });
  }

  return { navigateFromCatalog, reset };
}
