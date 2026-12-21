import { textT as t } from './text-i18n.js';
import { groupNwdColors, nwdModelKey, recolorNwd } from '../core/ifc/model-colors.mjs';
import { nwdRangeAt } from './nwd-checked-ranges.js';

const standardColors = new Map([
  ['\u0413\u043e\u0442\u043e\u0432', '#28ae85'], ['\u0412 \u0440\u0430\u0431\u043e\u0442\u0435', '#e2a035'], ['\u041d\u0435 \u0433\u043e\u0442\u043e\u0432', '#e36559'], ['\u0411\u0435\u0437 \u0441\u0442\u0430\u0442\u0443\u0441\u0430', '#8b9eac']
]);
const otherColors = ['#ab83e1', '#4fafdb', '#dc83b3', '#90b752', '#d4855a', '#667dde'];
const mapColors = (entries) => new Map(entries.map(({ code, color }) => [code, color]));
const statusOf = (tag) => tag.status || '\u0411\u0435\u0437 \u0441\u0442\u0430\u0442\u0443\u0441\u0430';
const statusColor = (status) => standardColors.get(status) ?? otherColors[
  Array.from(status).reduce((hash, character) => (hash * 31 + character.codePointAt(0)) >>> 0, 0) % otherColors.length
];

export function setupModelColors({ request, write, onChange, onNotify }) {
  const get = (id) => document.getElementById(id);
  const toggle = get('presentation-color-toggle');
  const legend = get('status-legend');
  const dialog = get('paint-dialog');
  const picker = get('paint-color');
  const reset = get('paint-reset');
  const cancel = get('paint-cancel');
  const submit = get('paint-submit');
  const error = get('paint-error');
  let stored = new Map();
  let storedNwd = [];
  let snapshot;
  let snapshotNwd;
  let mode = false;
  let emphasis;
  let target;
  let saving = false;
  let lastColor = picker.value;

  function active() {
    return snapshot ?? stored;
  }

  function changeMode(enabled) {
    mode = enabled;
    emphasis = undefined;
    toggle.setAttribute('aria-pressed', String(mode));
  }

  function renderLegend(groups) {
    legend.hidden = !mode || !groups.size;
    const focused = legend.contains(document.activeElement) ? document.activeElement?.dataset.status : undefined;
    const items = [...groups].map(([status, count]) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.dataset.status = status;
      item.setAttribute('aria-pressed', String(emphasis === status));
      item.setAttribute('aria-label', status + ' ' + count);
      const mark = document.createElement('span');
      mark.className = 'status-swatch';
      mark.style.backgroundColor = statusColor(status);
      item.append(mark, document.createTextNode(status + ' ' + count));
      item.addEventListener('click', () => {
        emphasis = emphasis === status ? undefined : status;
        onChange();
      });
      return item;
    });
    legend.replaceChildren(...items);
    if (focused) items.find((item) => item.dataset.status === focused)?.focus({ preventScroll: true });
  }

  async function paint(color) {
    if (!target || saving) return;
    saving = true;
    reset.disabled = cancel.disabled = submit.disabled = true;
    error.hidden = true;
    try {
      const prevMap = new Map(stored);
      const result = await write('/api/model-colors', 'POST', { ...target, color });
      stored = mapColors(result.colors);
      storedNwd = result.nwdColors ?? [];
      if (snapshot) {
        for (const changed of result.changed) {
          if (changed.color) snapshot.set(changed.code, changed.color);
          else snapshot.delete(changed.code);
        }
      }
      if (snapshotNwd && target.nwdRanges?.length) {
        snapshotNwd = recolorNwd(snapshotNwd, target.nwdRanges, color);
      }
      if (color) {
        lastColor = color;
        onNotify?.(t('modelColors.applied'));
      } else {
        const prevEntries = (result.changed || [])
          .map(({ code }) => ({ code, prev: prevMap.get(code) }))
          .filter((entry) => entry.prev);
        onNotify?.(t('modelColors.manualCleared'), prevEntries.length ? {
          onUndo: async () => {
            const byColor = new Map();
            for (const { code, prev } of prevEntries) {
              if (!byColor.has(prev)) byColor.set(prev, []);
              byColor.get(prev).push(code);
            }
            for (const [prevColor, codes] of byColor) {
              const restored = await write('/api/model-colors', 'POST', { codes, color: prevColor });
              stored = mapColors(restored.colors);
              storedNwd = restored.nwdColors ?? [];
            }
            onChange();
          }
        } : undefined);
      }
      dialog.close();
      onChange();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      saving = false;
      reset.disabled = cancel.disabled = submit.disabled = false;
    }
  }

  toggle.addEventListener('click', () => {
    changeMode(!mode);
    onChange();
  });
  cancel.addEventListener('click', () => dialog.close());
  reset.addEventListener('click', () => { void paint(null); });
  dialog.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
  get('paint-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void paint(picker.value);
  });

  return {
    async load() {
      try {
        const data = await request('/api/model-colors');
        stored = mapColors(data.colors);
        storedNwd = data.nwdColors ?? [];
        onChange();
      } catch (failure) {
        get('selection-status').textContent = failure.message;
      }
    },
    start() { toggle.disabled = false; },
    open(scope, label) {
      target = scope;
      get('paint-target').textContent = label;
      error.hidden = true;
      const code = scope.codes?.length === 1 ? scope.codes[0] : undefined;
      picker.value = active().get(code) ?? lastColor;
      dialog.showModal();
      picker.focus();
    },
    capture() {
      const nwdColors = snapshotNwd ?? storedNwd;
      return { statusMode: mode, colors: [...active()].map(([code, color]) => ({ code, color })),
        ...(nwdColors.length && { nwdColors }) };
    },
    restore(style) {
      snapshot = style ? mapColors(style.colors) : undefined;
      snapshotNwd = style ? style.nwdColors ?? [] : undefined;
      changeMode(style?.statusMode ?? false);
    },
    visuals(tags, scope, nwdViews) {
      const colors = new Map();
      const scoped = new Set(scope.map(({ code }) => code));
      const groups = new Map();
      const activeColors = active();
      const matches = new Set();
      for (const tag of tags) {
        if (!tag.geometryIds.length) continue;
        const status = statusOf(tag);
        const within = scoped.has(tag.code);
        if (mode && within) groups.set(status, (groups.get(status) ?? 0) + 1);
        const color = activeColors.get(tag.code) ?? (mode && within ? statusColor(status) : undefined);
        for (const id of tag.geometryIds) {
          if (color) colors.set(id, color);
          if (within && status === emphasis) matches.add(id);
        }
      }
      if (!groups.has(emphasis)) emphasis = undefined;
      renderLegend(groups);
      const palette = groupNwdColors(snapshotNwd ?? storedNwd);
      const models = new Map();
      for (const view of nwdViews) {
        const ranges = palette.get(nwdModelKey({ model: view.filename, size: view.session.size }));
        if (ranges?.length) models.set(view.session.modelKey, ranges);
      }
      const nwdColor = models.size ? (modelKey, id) => {
        const ranges = models.get(modelKey);
        const range = ranges && nwdRangeAt(ranges, id);
        return range?.start <= id ? range.color : undefined;
      } : undefined;
      return { colors, emphasize: emphasis ? matches : null, nwdColor };
    }
  };
}
