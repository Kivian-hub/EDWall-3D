import { t } from './i18n.js';
export function setupTagMetrics(onTag) {
  const get = (id) => document.getElementById(id);
  const bar = get('tag-metrics');
  const dialog = get('metric-dialog');
  const list = get('metric-list');
  get('metric-close').addEventListener('click', () => dialog.close());

  function show(title, tags) {
    get('metric-title').textContent = title;
    const buttons = tags.map((tag) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'set-button metric-tag';
      const name = tag.displayName || tag.ifcName;
      button.textContent = name ? tag.code + ' · ' + name : tag.code;
      button.addEventListener('click', () => {
        dialog.close();
        onTag(tag.code);
      });
      return button;
    });
    list.replaceChildren(...buttons);
    dialog.showModal();
    get('metric-close').focus();
  }

  return {
    render({ chosen, linked, missing, enabled }) {
      const showBar = Boolean(enabled) && (chosen.length > 1 || missing.length > 0);
      bar.hidden = !showBar;
      if (!showBar) return;
      const focused = bar.contains(document.activeElement) ? document.activeElement?.dataset.metric : undefined;
      const metrics = [
        [t('tagMetrics.inSelection'), t('tagMetrics.inSelectionTitle'), chosen],
        [t('tagMetrics.inModel'), t('tagMetrics.inModelTitle'), linked],
        [t('tagMetrics.no3d'), t('tagMetrics.no3dTitle'), missing]
      ];
      const buttons = metrics.map(([label, title, tags]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.metric = label;
        button.textContent = label + ' ' + tags.length;
        button.disabled = !tags.length;
        button.addEventListener('click', () => show(title, tags));
        return button;
      });
      bar.replaceChildren(...buttons);
      if (focused) buttons.find((button) => button.dataset.metric === focused)?.focus({ preventScroll: true });
    }
  };
}
