import './workflow-nav.css';
import { onLanguageChange, t } from './i18n.js';

const PRIMARY = [
  ['tree', 'model'], ['data', 'table'], ['links', 'links']
];

let initialized = false;

export function setupWorkflowNavigation({ openSection } = {}) {
  if (initialized || typeof document === 'undefined' || typeof openSection !== 'function') return null;
  const header = document.querySelector('.portal-header');
  if (!header) return null;
  initialized = true;
  const nav = document.createElement('nav');
  nav.id = 'workflow-nav';
  nav.className = 'workflow-nav';
  const labels = [];
  const addLabel = (element, key) => { element.textContent = t(key); labels.push([element, key]); };
  nav.setAttribute('aria-label', t('workflow.label'));

  const tabs = new Map();
  for (const [section, key] of PRIMARY) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'workflow-tab'; button.dataset.workflow = section;
    addLabel(button, 'workflow.' + key);
    button.addEventListener('click', () => openSection(section));
    tabs.set(section, button); nav.append(button);
  }
  const documents = document.createElement('button');
  documents.type = 'button'; documents.className = 'workflow-tab'; documents.dataset.workflow = 'documents';
  addLabel(documents, 'workflow.documents');
  documents.addEventListener('click', () => document.getElementById('documents-open')?.click());
  const reports = document.createElement('button');
  reports.type = 'button'; reports.className = 'workflow-tab'; reports.dataset.workflow = 'reports';
  addLabel(reports, 'workflow.reports');
  reports.addEventListener('click', () => document.getElementById('snapshot-publish-open')?.click());
  nav.append(documents, reports);

  const details = document.createElement('details'); details.className = 'workflow-advanced';
  const summary = document.createElement('summary'); summary.className = 'workflow-tab';
  addLabel(summary, 'workflow.advanced');
  const menu = document.createElement('div'); menu.className = 'workflow-advanced-menu';
  const addItem = (key, handler) => {
    const button = document.createElement('button'); button.type = 'button';
    addLabel(button, key);
    button.addEventListener('click', () => { details.open = false; handler(); });
    menu.append(button);
  };
  addItem('workflow.search', () => openSection('search'));
  addItem('workflow.sets', () => openSection('sets'));
  addItem('workflow.modelFiles', () => openSection('model'));
  addItem('workflow.themes', () => document.getElementById('theme-open')?.click());
  addItem('workflow.soma', () => document.getElementById('soma-open')?.click());
  addItem('workflow.ai', () => { openSection('search'); document.getElementById('search-mode-ai')?.click(); });
  details.append(summary, menu); nav.append(details);
  header.after(nav);
  document.documentElement.dataset.workflowNav = 'on';

  const syncActive = () => {
    const id = document.getElementById('catalog-panel')?.getAttribute('aria-labelledby') || '';
    const section = id === 'catalog-title-tree' ? 'tree' : id === 'catalog-title-data' ? 'data' : id === 'catalog-title-links' ? 'links' : '';
    for (const [key, button] of tabs) {
      if (key === section) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  };
  new MutationObserver(syncActive).observe(document.getElementById('catalog-panel'), { attributes: true, attributeFilter: ['aria-labelledby'] });
  syncActive();

  document.addEventListener('pointerdown', (event) => { if (details.open && !details.contains(event.target)) details.open = false; });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && details.open) { details.open = false; summary.focus(); } });
  onLanguageChange(() => {
    nav.setAttribute('aria-label', t('workflow.label'));
    for (const [element, key] of labels) element.textContent = t(key);
  });
  return { describe: () => [...nav.querySelectorAll('button')].map(button => button.textContent) };
}
