import { onLanguageChange, setI18nAriaLabel, setI18nText, setI18nTitle, t } from './i18n.js';
import { themePreview } from './theme-preview.js';
import { initAtlasTheme } from './atlas-theme.js';

const key = '3d-portal-theme';
const optionsKey = '3d-portal-appearance';
const groups = [
  { key: 'themes.group.special', choices: [
    ['matrix', t('themes.option.matrix'), 'dark'], ['fallout', 'Fallout', 'dark'],
    ['pixel8', t('themes.option.pixel8'), 'dark'], ['pixel16', t('themes.option.pixel16'), 'dark'],
    ['xp', 'Windows XP', 'light'], ['win95', 'Windows 95', 'light'],
    ['macos', 'macOS', 'light'], ['ipados', 'iPadOS', 'light']
  ] },
  { key: 'themes.group.light', choices: [
    ['light', 'EDWall-3D', 'light'], ['sky', t('themes.option.sky'), 'light'],
    ['sand', t('themes.option.sand'), 'light'], ['mint', t('themes.option.mint'), 'light']
  ] },
  { key: 'themes.group.dark', choices: [
    ['dark', 'EDWall-3D', 'dark'], ['ocean', t('themes.option.ocean'), 'dark'],
    ['ember', t('themes.option.ember'), 'dark'], ['forest', t('themes.option.forest'), 'dark']
  ] }
];

const choices = new Map(groups.flatMap(({ choices }, group) =>
  choices.map(([id, label, tone]) => [id, { label, tone, group }])));
choices.set('auto', { key: 'themes.system' });

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgIcon({ width, height, viewBox, fill, stroke, strokeWidth, paths }) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  if (width) svg.setAttribute('width', String(width));
  if (height) svg.setAttribute('height', String(height));
  svg.setAttribute('viewBox', viewBox);
  if (fill) svg.setAttribute('fill', fill);
  if (stroke) svg.setAttribute('stroke', stroke);
  if (strokeWidth) svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('aria-hidden', 'true');
  for (const spec of paths) {
    const node = document.createElementNS(SVG_NS, spec.tag || 'path');
    for (const [k, v] of Object.entries(spec)) {
      if (k !== 'tag') node.setAttribute(k, String(v));
    }
    svg.append(node);
  }
  return svg;
}

export function initTheme(mount, { fallback = 'light' } = {}) {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const trigger = document.createElement('button');
  trigger.className = 'hdr-icon-btn theme-trigger';
  trigger.id = 'theme-open';
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'dialog');
  setI18nAriaLabel(trigger, 'themes.ariaLabel');
  const triggerLabel = document.createElement('span');
  setI18nText(triggerLabel, 'themes.button');
  trigger.append(svgIcon({
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    paths: [
      { d: 'M12 3a9 9 0 1 0 0 18c1.8 0 2.3-1.5 1.45-2.7-1.15-1.65-.2-3.3 1.7-3.3H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8Z' },
      { d: 'M7 12h.1m2.1-4h.1m4.3-.8h.1m3.1 3.1h.1', 'stroke-width': '2.8', 'stroke-linecap': 'round' }
    ]
  }), triggerLabel);
  mount.append(trigger);
  if (import.meta.env.VITE_EDWALL_ATLAS === '1') return initAtlasTheme(trigger, system);

  function readAppearance() {
    let id = fallback;
    let settings;
    try {
      const saved = localStorage.getItem(key);
      if (choices.has(saved)) id = saved;
      settings = JSON.parse(localStorage.getItem(optionsKey));
    } catch { /* Portable can run without storage. */ }
    // Older installs saved only the theme name. Keep its original brightness.
    const tone = ['light', 'dark'].includes(settings?.tone) ? settings.tone
      : choices.get(id).tone || (system.matches ? 'dark' : 'light');
    return { id, tone, background: settings?.background !== false };
  }
  let committed = readAppearance();
  let { id: current, tone: specialTone, background } = committed;
  let dialog;
  let groupIndex = ['light', 'dark', 'auto'].includes(current) ? 0 : choices.get(current).group;

  function name(id) {
    if (id === 'light') return t('themes.name.light');
    if (id === 'dark') return t('themes.name.dark');
    if (id === 'auto') return t('themes.system');
    const choice = choices.get(id);
    if (choice.group === 0) {
      return t('themes.name.special', {
        label: choice.label,
        tone: t(specialTone === 'dark' ? 'themes.toneDark' : 'themes.toneLight').toLowerCase()
      });
    }
    return choice.label;
  }

  let sessionOnly = false;
  function updateTriggerTitle() {
    trigger.title = t('themes.tooltipWithName', { name: name(current) }) +
      (sessionOnly ? ' · ' + t('themes.sessionOnly') : '');
  }
  onLanguageChange(updateTriggerTitle);

  function preview(id) {
    current = id;
    const choice = choices.get(id);
    const tone = choice.group === 0 ? specialTone : choice.tone || (system.matches ? 'dark' : 'light');
    root.dataset.sceneBackground = background ? 'theme' : 'plain';
    root.dataset.theme = tone;
    root.dataset.themeMode = id;
    if (['auto', 'light', 'dark'].includes(id)) delete root.dataset.palette;
    else root.dataset.palette = id;
    updateTriggerTitle();
    meta?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bar').trim() || '#10232c');
    window.dispatchEvent(new Event('tectum:theme'));
    if (!dialog) return;
    syncControls();
  }

  function syncControls() {
    dialog.querySelectorAll('[data-choice]').forEach(button =>
      button.setAttribute('aria-pressed', String(button.dataset.choice === current)));
    dialog.querySelectorAll('[data-tone]').forEach(button =>
      button.setAttribute('aria-pressed', String(button.dataset.tone === specialTone)));
    dialog.querySelector('[data-background]').setAttribute('aria-checked', String(background));
    dialog.querySelector('.theme-current').textContent = name(current);
  }

  function showGroup(index) {
    groupIndex = index;
    dialog.querySelector('.theme-tone').hidden = index !== 0;
    dialog.querySelectorAll('[data-group]').forEach((btn, i) => btn.setAttribute('aria-pressed', String(index === i)));
    const list = dialog.querySelector('.theme-options');
    list.replaceChildren();
    for (const [id, label] of groups[index].choices) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'theme-option';
      item.dataset.choice = id;
      item.setAttribute('aria-pressed', String(current === id));
      const span = document.createElement('span');
      span.textContent = label;
      item.append(themePreview(id, specialTone, background), span);
      list.append(item);
    }
    list.scrollTop = 0;
  }

  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'themes';
    dialog.setAttribute('aria-labelledby', 'theme-heading');

    const head = document.createElement('div');
    head.className = 'theme-head';
    const heading = document.createElement('h2');
    heading.id = 'theme-heading';
    setI18nText(heading, 'themes.heading');
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.setAttribute('data-dismiss', '');
    setI18nAriaLabel(closeX, 'themes.closeWithoutChanges');
    closeX.textContent = '×';
    head.append(heading, closeX);

    const tabs = document.createElement('div');
    tabs.className = 'theme-tabs';
    tabs.setAttribute('role', 'group');
    setI18nAriaLabel(tabs, 'themes.categoriesLabel');
    groups.forEach((group, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.group = String(i);
      setI18nText(btn, group.key);
      tabs.append(btn);
    });

    const toneWrap = document.createElement('div');
    toneWrap.className = 'theme-tone';
    toneWrap.setAttribute('role', 'group');
    setI18nAriaLabel(toneWrap, 'themes.specialToneLabel');
    const lightToneBtn = document.createElement('button');
    lightToneBtn.type = 'button';
    lightToneBtn.dataset.tone = 'light';
    const lightToneSpan = document.createElement('span');
    setI18nText(lightToneSpan, 'themes.toneLight');
    lightToneBtn.append(
      svgIcon({
        viewBox: '0 0 24 24',
        paths: [
          { tag: 'circle', cx: 12, cy: 12, r: 4 },
          { d: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5' }
        ]
      }),
      lightToneSpan
    );
    const darkToneBtn = document.createElement('button');
    darkToneBtn.type = 'button';
    darkToneBtn.dataset.tone = 'dark';
    const darkToneSpan = document.createElement('span');
    setI18nText(darkToneSpan, 'themes.toneDark');
    darkToneBtn.append(
      svgIcon({
        viewBox: '0 0 24 24',
        paths: [{ d: 'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z' }]
      }),
      darkToneSpan
    );
    toneWrap.append(lightToneBtn, darkToneBtn);

    const optionsWrap = document.createElement('div');
    optionsWrap.className = 'theme-options';
    optionsWrap.setAttribute('role', 'group');
    setI18nAriaLabel(optionsWrap, 'themes.optionsLabel');

    const settingsWrap = document.createElement('div');
    settingsWrap.className = 'theme-settings';
    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'theme-auto';
    autoBtn.dataset.choice = 'auto';
    const autoSpan = document.createElement('span');
    setI18nText(autoSpan, 'themes.system');
    autoBtn.append(
      svgIcon({
        width: 18,
        height: 18,
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        paths: [
          { tag: 'circle', cx: 10, cy: 10, r: 8 },
          { fill: 'currentColor', d: 'M10 2a8 8 0 0 0 0 16Z' }
        ]
      }),
      autoSpan
    );
    const bgBtn = document.createElement('button');
    bgBtn.type = 'button';
    bgBtn.setAttribute('role', 'switch');
    bgBtn.setAttribute('data-background', '');
    setI18nTitle(bgBtn, 'themes.backgroundTitle');
    const bgLabel = document.createElement('span');
    setI18nText(bgLabel, 'themes.backgroundPattern');
    const bgIndicator = document.createElement('span');
    bgIndicator.setAttribute('aria-hidden', 'true');
    bgBtn.append(bgLabel, bgIndicator);
    settingsWrap.append(autoBtn, bgBtn);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'theme-actions';
    const currentLabel = document.createElement('span');
    currentLabel.className = 'theme-current';
    currentLabel.setAttribute('aria-live', 'polite');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.setAttribute('data-dismiss', '');
    setI18nText(cancelBtn, 'common.cancel');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-save', '');
    setI18nText(saveBtn, 'common.apply');
    actionsWrap.append(currentLabel, cancelBtn, saveBtn);

    dialog.append(head, tabs, toneWrap, optionsWrap, settingsWrap, actionsWrap);
    document.body.append(dialog);
    dialog.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) {
        if (event.target === dialog) {
          const r = dialog.getBoundingClientRect();
          if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dismiss();
        }
        return;
      }
      if (button.hasAttribute('data-dismiss')) return dismiss();
      if (button.dataset.group != null) return showGroup(Number(button.dataset.group));
      if (button.dataset.tone || button.hasAttribute('data-background')) {
        if (button.dataset.tone) specialTone = button.dataset.tone;
        else background = !background;
        for (const item of dialog.querySelectorAll('.theme-option')) {
          item.querySelector('svg').replaceWith(themePreview(item.dataset.choice, specialTone, background));
        }
        return preview(current);
      }
      if (button.dataset.choice) return preview(button.dataset.choice);
      if (button.hasAttribute('data-save')) {
        committed = { id: current, tone: specialTone, background };
        try {
          sessionOnly = false;
          localStorage.setItem(key, current);
          localStorage.setItem(optionsKey, JSON.stringify({ tone: specialTone, background }));
        }
        catch { sessionOnly = true; }
        updateTriggerTitle();
        dialog.close();
      }
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      const btn = event.target.closest('[data-choice], [data-group], [data-tone]');
      if (!btn) return;
      const selector = btn.hasAttribute('data-group') ? '[data-group]' : btn.dataset.tone ? '[data-tone]' : '[data-choice]';
      const offset = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }[event.key];
      if (!offset) return;
      event.preventDefault();
      const options = [...dialog.querySelectorAll(selector)];
      const next = options[options.indexOf(btn) + offset];
      next?.focus();
      next?.click();
    });
  }

  function restore() {
    specialTone = committed.tone;
    background = committed.background;
    groupIndex = choices.get(committed.id).group ?? 0;
    preview(committed.id);
  }

  function dismiss() {
    restore();
    dialog.close();
  }

  function open() {
    if (!dialog) build();
    if (dialog.open) return;
    showGroup(groupIndex);
    syncControls();
    dialog.showModal();
    const selected = dialog.querySelector('.theme-option[aria-pressed=true], .theme-auto[aria-pressed=true]');
    (selected || dialog.querySelector('.theme-tabs [aria-pressed=true]')).focus();
  }

  trigger.addEventListener('click', open);
  system.addEventListener('change', () => { if (current === 'auto') preview(current); });
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== optionsKey && event.key !== null) return;
    committed = readAppearance();
    if (!dialog?.open) restore();
  });
  preview(current);
  return { open };
}
