import { setI18nAriaLabel, setI18nText } from './i18n.js';
import { initWorkspaceTheme } from './workspace-theme.js';

export function initTheme(mount) {
  const trigger = document.createElement('button');
  trigger.className = 'hdr-icon-btn theme-trigger';
  trigger.id = 'theme-open';
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'dialog');
  setI18nAriaLabel(trigger, 'themes.ariaLabel');
  const label = document.createElement('span');
  setI18nText(label, 'themes.button');

  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('width', '18');
  icon.setAttribute('height', '18');
  icon.setAttribute('aria-hidden', 'true');
  const ring = document.createElementNS(ns, 'circle');
  ring.setAttribute('cx', '12');
  ring.setAttribute('cy', '12');
  ring.setAttribute('r', '8');
  ring.setAttribute('fill', 'none');
  ring.setAttribute('stroke', 'currentColor');
  ring.setAttribute('stroke-width', '1.7');
  const half = document.createElementNS(ns, 'path');
  half.setAttribute('d', 'M12 4a8 8 0 0 0 0 16Z');
  half.setAttribute('fill', 'currentColor');
  icon.append(ring, half);
  trigger.append(icon, label);
  mount.append(trigger);
  return initWorkspaceTheme(trigger, matchMedia('(prefers-color-scheme: dark)'));
}
