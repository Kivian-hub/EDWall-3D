import './workflow-nav.css';
import { onLanguageChange, t } from './i18n.js';

let initialized = false;

export function setupWorkflowNavigation({ openSection, reportsAvailable } = {}) {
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

  const addAction = (id, key, target) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'workflow-tab';
    button.dataset.workflow = id;
    addLabel(button, key);
    button.addEventListener('click', () => document.getElementById(target)?.click());
    nav.append(button);
  };
  addAction('import-model', 'workflow.importModel', 'add-model');
  addAction('import-table', 'workflow.importTable', 'add-table');
  addAction('documents', 'workflow.documents', 'documents-open');
  if (reportsAvailable) addAction('reports', 'workflow.reports', 'snapshot-publish-open');

  const importModel = nav.querySelector('[data-workflow="import-model"]');
  const picker = document.getElementById('ifc-upload-btn');
  const syncUpload = () => { importModel.disabled = picker.disabled; };
  new MutationObserver(syncUpload).observe(picker, { attributes: true, attributeFilter: ['disabled'] });
  syncUpload();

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
  addItem('workflow.themes', () => document.getElementById('theme-open')?.click());
  addItem('workflow.soma', () => document.getElementById('soma-open')?.click());
  details.append(summary, menu);
  if (reportsAvailable) nav.append(details);
  header.after(nav);
  document.documentElement.dataset.workflowNav = reportsAvailable ? 'portable' : 'desktop';

  // On a zoomed desktop, wrapping two toolbars can consume the entire scene.
  // Move the existing controls so that listeners and current settings survive a resize.
  const short = window.matchMedia('(max-width: 960px) and (max-height: 500px)');
  const commands = document.createElement('details');
  commands.id = 'compact-commands';
  const trigger = document.createElement('summary');
  addLabel(trigger, 'workflow.commands');
  const panel = document.createElement('div');
  commands.append(trigger, panel);
  const utilities = document.getElementById('header-utilities');
  const tools = utilities.parentNode;
  const quick = document.getElementById('scene-quick-bar');
  const scene = document.getElementById('scene-tools-menu');
  function arrangeCommands() {
    commands.open = false;
    details.open = false;
    if (short.matches) {
      header.append(commands);
      panel.append(utilities, nav);
      // Keep the same controls, but leave the model and View preset picker clear.
      scene.querySelector('.scene-tools-popover').prepend(quick);
    } else if (commands.isConnected) {
      scene.after(quick);
      tools.prepend(utilities);
      header.after(nav);
      commands.remove();
    }
  }
  short.addEventListener('change', arrangeCommands);
  arrangeCommands();
  document.addEventListener('pointerdown', event => {
    if (commands.open && !commands.contains(event.target)) commands.open = false;
  });
  // Escape dismisses one menu at a time without clearing the selected equipment.
  commands.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !commands.open) return;
    event.preventDefault();
    event.stopPropagation();
    commands.open = false;
    trigger.focus();
  });
  commands.addEventListener('focusout', event => {
    if (event.relatedTarget && !commands.contains(event.relatedTarget)) commands.open = false;
  });

  document.addEventListener('pointerdown', (event) => { if (details.open && !details.contains(event.target)) details.open = false; });
  nav.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !details.open) return;
    event.preventDefault();
    event.stopPropagation();
    details.open = false;
    summary.focus();
  });
  onLanguageChange(() => {
    nav.setAttribute('aria-label', t('workflow.label'));
    for (const [element, key] of labels) element.textContent = t(key);
  });
  return { describe: () => [...nav.querySelectorAll('button')].map(button => button.textContent) };
}
