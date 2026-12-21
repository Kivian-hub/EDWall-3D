import { t } from './i18n.js';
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
  cubeWrap.setAttribute('aria-label', t('viewer.cameraOrientation'));

  // Interactive 3D CSS ViewCube
  const cubeStage = document.createElement('div');
  cubeStage.className = 'view-cube-stage';
  const cube3d = document.createElement('div');
  cube3d.className = 'view-cube-3d';
  const faces = [
    ['front', t('viewer.faceFrontShort'), t('viewer.faceFront')],
    ['back', t('viewer.faceBackShort'), t('viewer.faceBack')],
    ['right', t('viewer.faceRightShort'), t('viewer.faceRight')],
    ['left', t('viewer.faceLeftShort'), t('viewer.faceLeft')],
    ['top', t('viewer.faceTopShort'), t('viewer.faceTop')],
    ['bottom', t('viewer.faceBottomShort'), t('viewer.faceBottom')]
  ];
  for (const [id, text, label] of faces) {
    const face = document.createElement('button');
    face.type = 'button';
    face.tabIndex = -1;
    face.className = 'vc-face vc-' + id;
    face.textContent = text;
    face.title = label;
    face.setAttribute('aria-label', label);
    face.addEventListener('click', () => onPreset?.(id));
    cube3d.append(face);
  }
  cubeStage.append(cube3d);

  const presets = [
    ['iso', t('viewer.presetIsoShort'), t('viewer.presetIso')],
    ['top', t('viewer.presetTopShort'), t('viewer.presetTop')],
    ['front', t('viewer.presetFrontShort'), t('viewer.presetFront')],
    ['right', t('viewer.presetRightShort'), t('viewer.presetRight')]
  ];
  const presetBar = document.createElement('div');
  presetBar.className = 'view-presets';
  for (const [id, short, label] of presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'view-preset-btn';
    btn.textContent = short;
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.addEventListener('click', () => onPreset?.(id));
    presetBar.append(btn);
  }
  let mobilePresetIdx = 0;
  const mobilePresetBtn = document.createElement('button');
  mobilePresetBtn.type = 'button';
  mobilePresetBtn.className = 'view-cube-mobile-btn';
  mobilePresetBtn.textContent = presets[0][1];
  mobilePresetBtn.title = t('viewer.switchCamera');
  mobilePresetBtn.setAttribute('aria-label', t('viewer.switchCameraAria', { label: presets[0][2] }));
  mobilePresetBtn.addEventListener('click', () => {
    mobilePresetIdx = (mobilePresetIdx + 1) % presets.length;
    const [id, short, label] = presets[mobilePresetIdx];
    mobilePresetBtn.textContent = short;
    mobilePresetBtn.setAttribute('aria-label', t('viewer.switchCameraAria', { label }));
    onPreset?.(id);
  });
  cubeWrap.append(cubeStage, presetBar, mobilePresetBtn);

  const menu = document.createElement('div');
  menu.className = 'viewer-context-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  hud.append(measureOverlay, cubeWrap, tooltip);
  container.append(hud);
  document.body.append(menu);

  let previousFocus = null;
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
      document.removeEventListener('pointerdown', onDocClick);
      document.removeEventListener('keydown', onDocKey);
      hud.remove();
      menu.remove();
    }
  };
}
