import { bindDialogFocusReturn, onLanguageChange, setI18nText, setI18nTitle, t } from './i18n.js';
import { appearanceKey, interfaceKey, interfaces, loadAppearance, modes, readInterface, saveAppearance, saveInterface } from './atlas-appearance.js';

import { launchOption } from './portable-launch.js';

const labels = { auto: 'themes.system', light: 'themes.toneLight', dark: 'themes.toneDark' };

export function initAtlasTheme(trigger, system) {
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');

  let storage;
  try { storage = window.localStorage; } catch { /* Session-only preferences. */ }
  const initial = loadAppearance(storage);
  const launchMode = launchOption('theme', modes);
  const family = launchOption('ui', interfaces) ?? readInterface(storage, null);
  root.toggleAttribute('data-interface-chosen', Boolean(family));
  let committed = {
    ...initial.preference,
    mode: launchMode ?? initial.preference.mode,
    family: family ?? 'atlas'
  };
  let current = committed;
  let sessionOnly = false;
  let dialog;

  function updateTitle() {
    trigger.title = t('themes.tooltipWithName', { name: t(labels[current.mode]) }) + ' · ' + t('themes.' + current.family) +
      (sessionOnly ? ' · ' + t('themes.sessionOnly') : '');
  }

  function apply(preference) {
    current = preference;
    root.dataset.atlas = '';
    root.dataset.interface = preference.family;
    root.dataset.themeMode = preference.mode;
    root.dataset.theme = preference.mode === 'auto' ? (system.matches ? 'dark' : 'light') : preference.mode;
    root.dataset.sceneBackground = preference.background ? 'theme' : 'plain';
    meta?.setAttribute('content', getComputedStyle(root).getPropertyValue('--paper').trim());
    updateTitle();
    window.dispatchEvent(new Event('tectum:theme'));
  }

  function buildDialog() {
    const modal = document.createElement('dialog');
    modal.id = 'themes';
    modal.className = 'atlas-appearance';
    modal.setAttribute('aria-labelledby', 'atlas-appearance-title');
    const title = document.createElement('h2');
    title.id = 'atlas-appearance-title';
    setI18nText(title, 'themes.heading');

    const familyGroup = document.createElement('fieldset');
    const legend = document.createElement('legend');
    setI18nText(legend, 'themes.family');
    familyGroup.append(legend);
    const radios = interfaces.map(family => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'interface';
      input.value = family;
      const name = document.createElement('strong');
      setI18nText(name, 'themes.' + family);
      const hint = document.createElement('small');
      setI18nText(hint, 'themes.' + family + 'Hint');
      label.append(input, name, hint);
      familyGroup.append(label);
      return input;
    });

    const themeLabel = document.createElement('label');
    const themeText = document.createElement('span');
    setI18nText(themeText, 'themes.button');
    const choice = document.createElement('select');
    choice.name = 'theme';
    for (const mode of modes) {
      const option = document.createElement('option');
      option.value = mode;
      setI18nText(option, labels[mode]);
      choice.append(option);
    }
    themeLabel.append(themeText, choice);

    const backgroundLabel = document.createElement('label');
    const backgroundText = document.createElement('span');
    setI18nText(backgroundText, 'themes.backgroundPattern');
    setI18nTitle(backgroundLabel, 'themes.backgroundTitle');
    const background = document.createElement('input');
    background.type = 'checkbox';
    background.name = 'background';
    backgroundLabel.append(background, backgroundText);

    const actions = document.createElement('div');
    actions.className = 'theme-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    setI18nText(cancel, 'common.cancel');
    const save = document.createElement('button');
    save.type = 'button';
    save.dataset.save = '';
    setI18nText(save, 'common.apply');
    actions.append(cancel, save);
    modal.append(title, familyGroup, themeLabel, backgroundLabel, actions);
    bindDialogFocusReturn(modal);
    document.body.append(modal);

    function dismiss() {
      apply(committed);
      modal.close();
    }
    modal.addEventListener('change', () => apply({
      family: radios.find(input => input.checked).value,
      mode: choice.value, background: background.checked
    }));
    modal.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    modal.addEventListener('keydown', event => event.stopPropagation());
    cancel.addEventListener('click', dismiss);
    save.addEventListener('click', () => {
      committed = current;
      root.toggleAttribute('data-interface-chosen', true);
      const { family, ...appearance } = committed;
      const savedFamily = saveInterface(storage, family);
      sessionOnly = !saveAppearance(storage, appearance) || !savedFamily;
      updateTitle();
      modal.close();
    });
    return { modal, radios, choice, background };
  }

  function open() {
    dialog ??= buildDialog();
    if (dialog.modal.open) return;
    for (const radio of dialog.radios) radio.checked = radio.value === committed.family;
    dialog.choice.value = committed.mode;
    dialog.background.checked = committed.background;
    dialog.modal.showModal();
    dialog.choice.focus();
  }

  trigger.addEventListener('click', open);
  onLanguageChange(updateTitle);
  system.addEventListener('change', () => {
    if (current.mode === 'auto') apply(current);
  });
  window.addEventListener('storage', event => {
    if (event.storageArea !== storage || ![interfaceKey, appearanceKey, null].includes(event.key)) return;
    if (event.key !== interfaceKey) committed = { ...committed, ...loadAppearance(storage).preference };
    if (event.key !== appearanceKey) {
      const saved = readInterface(storage, null);
      root.toggleAttribute('data-interface-chosen', Boolean(saved));
      committed = { ...committed, family: saved ?? 'atlas' };
    }
    if (!dialog?.modal.open) apply(committed);
  });
  apply(committed);
  if (initial.needsSave && !launchMode) {
    sessionOnly = !saveAppearance(storage, initial.preference);
    updateTitle();
  }
  return { open };
}
