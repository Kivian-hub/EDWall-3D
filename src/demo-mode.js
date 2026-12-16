import { setI18nAriaLabel, setI18nText, setI18nTitle, t } from './i18n.js';
import './demo-mode.css';

/**
 * Static GitHub Pages demo chrome. All data stays in the browser: the demo
 * boots from local assets and only proxies calls to the in-memory runtime.
 */
export function setupDemoMode({ onConflict, onReview, onOpenModel, onOpenSpreadsheet, onLocalFiles } = {}) {
  const bar = document.createElement('section');
  bar.className = 'demo-bar';
  bar.id = 'demo-bar';
  setI18nAriaLabel(bar, 'demo.ariaLabel');

  const copy = document.createElement('div');
  copy.className = 'demo-bar-copy';
  const kicker = document.createElement('p');
  kicker.className = 'demo-bar-kicker';
  setI18nText(kicker, 'demo.kicker');
  const title = document.createElement('strong');
  title.className = 'demo-bar-title';
  setI18nText(title, 'demo.title');
  const pitch = document.createElement('p');
  pitch.className = 'demo-bar-pitch';
  setI18nText(pitch, 'demo.pitch');
  copy.append(kicker, title, pitch);

  const actions = document.createElement('div');
  actions.className = 'demo-bar-actions';
  const addAction = (key, handler, className = 'secondary-action', parent = actions) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    setI18nText(button, key);
    button.addEventListener('click', () => handler?.());
    parent.append(button);
    return button;
  };
  addAction('demo.conflict', onConflict, 'primary-action');
  addAction('demo.review', onReview);

  const dropzone = document.createElement('div');
  dropzone.className = 'demo-dropzone';
  dropzone.id = 'demo-dropzone';
  setI18nAriaLabel(dropzone, 'demo.dropAria');
  const openModelButton = addAction('demo.openModel', onOpenModel, 'secondary-action', dropzone);
  openModelButton.id = 'demo-open-model';
  const dropHint = document.createElement('span');
  dropHint.className = 'demo-drop-hint';
  setI18nText(dropHint, 'demo.dropHint');
  const localBadge = document.createElement('span');
  localBadge.className = 'demo-local-badge';
  localBadge.id = 'demo-local-badge';
  setI18nText(localBadge, 'demo.localBadge');
  dropzone.append(dropHint, localBadge);

  const carriesFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
  dropzone.addEventListener('dragover', (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    dropzone.classList.add('is-dragging');
  });
  dropzone.addEventListener('dragleave', (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) dropzone.classList.remove('is-dragging');
  });
  dropzone.addEventListener('drop', (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    dropzone.classList.remove('is-dragging');
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length) onLocalFiles?.(files);
  });
  actions.append(dropzone);
  addAction('demo.openSpreadsheet', onOpenSpreadsheet);

  const badge = document.createElement('span');
  badge.className = 'demo-bar-badge';
  setI18nText(badge, 'demo.clientBadge');
  setI18nTitle(badge, 'demo.clientBadgeTitle');
  actions.append(badge);

  bar.append(copy, actions);
  const anchor = document.querySelector('main.workspace');
  if (anchor) anchor.before(bar);
  else document.body.append(bar);
  document.body.classList.add('demo-mode');
  return {
    bar,
    dropzone,
    setConflictBusy(busy) { bar.toggleAttribute('aria-busy', Boolean(busy)); },
    showError(message) {
      pitch.textContent = message ? t('demo.loadFailed', { message }) : t('demo.pitch');
      pitch.classList.toggle('demo-bar-error', Boolean(message));
    }
  };
}
