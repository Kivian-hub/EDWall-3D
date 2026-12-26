import { onLanguageChange, t } from './i18n.js';
export function createViewerHud(container, { onPreset }) {
  const hud = document.createElement('div');
  hud.className = 'viewer-hud';

  const tooltip = document.createElement('div');
  tooltip.className = 'viewer-tooltip';
  tooltip.hidden = true;

  const measureOverlay = document.createElement('div');
  measureOverlay.className = 'viewer-measure-overlay';

  const cubeWrap = document.createElement('div');
  cubeWrap.className = 'view-cube-wrap';

  // Interactive 3D CSS ViewCube
  const cubeStage = document.createElement('div');
  cubeStage.className = 'view-cube-stage';
  const cube3d = document.createElement('div');
  cube3d.className = 'view-cube-3d';
  const faceDefs = [
    ['front', 'viewer.faceFrontShort', 'viewer.faceFront'],
    ['back', 'viewer.faceBackShort', 'viewer.faceBack'],
    ['right', 'viewer.faceRightShort', 'viewer.faceRight'],
    ['left', 'viewer.faceLeftShort', 'viewer.faceLeft'],
    ['top', 'viewer.faceTopShort', 'viewer.faceTop'],
    ['bottom', 'viewer.faceBottomShort', 'viewer.faceBottom']
  ];
  const faceButtons = [];
  for (const [id, shortKey, labelKey] of faceDefs) {
    const face = document.createElement('button');
    face.type = 'button';
    face.tabIndex = 0;
    face.className = 'vc-face vc-' + id;
    face.addEventListener('click', () => onPreset?.(id));
    cube3d.append(face);
    faceButtons.push({ face, shortKey, labelKey });
  }
  cubeStage.append(cube3d);

  const presetDefs = [
    ['iso', 'viewer.presetIsoShort', 'viewer.presetIso'],
    ['top', 'viewer.presetTopShort', 'viewer.presetTop'],
    ['front', 'viewer.presetFrontShort', 'viewer.presetFront'],
    ['right', 'viewer.presetRightShort', 'viewer.presetRight']
  ];
  const presetBar = document.createElement('div');
  presetBar.className = 'view-presets';
  const presetButtons = [];
  for (const [id, shortKey, labelKey] of presetDefs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'view-preset-btn';
    btn.addEventListener('click', () => onPreset?.(id));
    presetBar.append(btn);
    presetButtons.push({ btn, id, shortKey, labelKey });
  }
  // A native menu exposes every orientation without asking touch users to hit a rotated face.
  const mobilePresets = document.createElement('select');
  mobilePresets.className = 'view-cube-mobile-btn';
  const mobileOptions = [
    ['', 'viewer.viewMenu'],
    ...presetDefs.map(([id, , key]) => [id, key]),
    ['back', 'viewer.presetBack'],
    ['left', 'viewer.presetLeft'],
    ['bottom', 'viewer.presetBottom']
  ].map(([id, key]) => {
    const option = document.createElement('option');
    option.value = id;
    option.disabled = !id;
    mobilePresets.append(option);
    return { option, key };
  });
  mobilePresets.value = '';

  function updateHudLabels() {
    cubeWrap.setAttribute('aria-label', t('viewer.cameraOrientation'));
    for (const { face, shortKey, labelKey } of faceButtons) {
      const label = t(labelKey);
      face.textContent = t(shortKey);
      face.title = label;
      face.setAttribute('aria-label', label);
    }
    for (const { btn, shortKey, labelKey } of presetButtons) {
      const label = t(labelKey);
      btn.textContent = t(shortKey);
      btn.title = label;
      btn.setAttribute('aria-label', label);
    }
    mobilePresets.setAttribute('aria-label', t('viewer.cameraOrientation'));
    for (const { option, key } of mobileOptions) option.textContent = t(key);
  }

  mobilePresets.addEventListener('change', () => {
    const id = mobilePresets.value;
    if (id) onPreset?.(id);
    // Keep the same view selectable after manual camera movement.
    mobilePresets.value = '';
  });
  updateHudLabels();
  const stopLang = onLanguageChange(updateHudLabels);
  cubeWrap.append(cubeStage, presetBar, mobilePresets);

  const menu = document.createElement('div');
  menu.className = 'viewer-context-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  hud.append(measureOverlay, cubeWrap, tooltip);
  container.append(hud);
  document.body.append(menu);

  let previousFocus = null;
  let lastMeasureSig = '';
  function closeMenu({ restoreFocus = false } = {}) {
    if (menu.hidden) return;
    menu.hidden = true;
    menu.replaceChildren();
    if (restoreFocus && previousFocus?.focus) {
      previousFocus.focus({ preventScroll: true });
    }
    previousFocus = null;
  }
  const onDocClick = (event) => {
    if (!menu.hidden && !menu.contains(event.target)) closeMenu();
  };
  const onDocKey = (event) => {
    if (menu.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu({ restoreFocus: true });
      return;
    }
    const items = [...menu.querySelectorAll('button[role="menuitem"]:not(:disabled)')];
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(idx + 1) % items.length].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(idx - 1 + items.length) % items.length].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1].focus();
    }
  };
  document.addEventListener('pointerdown', onDocClick);
  document.addEventListener('keydown', onDocKey);

  return {
    showTooltip(info) {
      if (!info) {
        tooltip.hidden = true;
        return;
      }
      tooltip.replaceChildren();
      const title = document.createElement('strong');
      title.textContent = info.code;
      tooltip.append(title);
      if (info.subtitle) {
        const sub = document.createElement('span');
        sub.textContent = info.subtitle;
        tooltip.append(sub);
      }
      if (info.badge) {
        const b = document.createElement('em');
        b.textContent = info.badge;
        tooltip.append(b);
      }
      tooltip.hidden = false;
      const pad = 12;
      const maxX = Math.max(pad, container.clientWidth - tooltip.offsetWidth - pad);
      const maxY = Math.max(pad, container.clientHeight - tooltip.offsetHeight - pad);
      tooltip.style.left = Math.max(pad, Math.min(info.x + 14, maxX)) + 'px';
      tooltip.style.top = Math.max(pad, Math.min(info.y - 10, maxY)) + 'px';
    },
    showContextMenu({ clientX, clientY, header, items }) {
      if (!items?.length) return closeMenu();
      menu.replaceChildren();
      if (header) {
        const h = document.createElement('div');
        h.className = 'viewer-context-head';
        h.textContent = header;
        menu.append(h);
      }
      for (const item of items) {
        if (item.separator) {
          menu.append(document.createElement('hr'));
          continue;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'menuitem');
        btn.textContent = item.label;
        if (item.disabled) btn.disabled = true;
        btn.addEventListener('click', () => {
          closeMenu();
          item.action?.();
        });
        menu.append(btn);
      }
      previousFocus = document.activeElement;
      menu.hidden = false;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const mw = menu.offsetWidth || 190;
      const mh = menu.offsetHeight || 180;
      menu.style.left = Math.max(8, Math.min(clientX, vw - mw - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(clientY, vh - mh - 8)) + 'px';
      menu.querySelector('button[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    },
    closeMenu,
    updateCamera(viewer) {
      if (!viewer) return;
      const { azimuth, polar } = viewer.getCameraAngles();
      const rotX = Math.round(polar - 90);
      const rotY = Math.round(-azimuth);
      cube3d.style.transform = `rotateX(${rotX}deg) rotateY(${rotY}deg)`;
      const list = viewer.getMeasurements();
      if (!list.length) {
        if (lastMeasureSig) {
          measureOverlay.replaceChildren();
          lastMeasureSig = '';
        }
        return;
      }
      const sig = list.map(m => m.screen.visible ? `${m.distance.toFixed(2)}@${Math.round(m.screen.x)},${Math.round(m.screen.y)}` : 'h').join('|');
      if (sig === lastMeasureSig) return;
      lastMeasureSig = sig;
      measureOverlay.replaceChildren();
      for (const m of list) {
        if (!m.screen.visible) continue;
        const tag = document.createElement('span');
        tag.className = 'measure-pill';
        tag.textContent = t('viewer.distance', { value: m.distance.toFixed(2) });
        tag.title = t('viewer.measureTitle', { dx: m.dx.toFixed(2), dy: m.dy.toFixed(2), dz: m.dz.toFixed(2) });
        tag.style.left = m.screen.x + 'px';
        tag.style.top = m.screen.y + 'px';
        measureOverlay.append(tag);
      }
    },
    dispose() {
      stopLang?.();
      document.removeEventListener('pointerdown', onDocClick);
      document.removeEventListener('keydown', onDocKey);
      hud.remove();
      menu.remove();
    }
  };
}
