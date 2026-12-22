import { t } from '../i18n.js';
import { nwdCheckedRanges, nwdRangeAt } from '../nwd-checked-ranges.js';
import { nwdModelKey } from '../../core/ifc/model-colors.mjs';

export function element(name, value, className) {
  const node = document.createElement(name);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

export function button(value, className, click) {
  const node = element('button', value, className);
  node.type = 'button';
  node.addEventListener('click', click);
  return node;
}

export function rows(values) {
  const list = element('dl');
  for (const [name, value, exactI18n] of values) {
    if (value === undefined || value === null || value === '') continue;
    const row = element('div');
    const isBool = typeof value === 'boolean';
    const dd = element('dd', isBool ? (value ? t('valueOrigins.yes') : t('valueOrigins.no')) : String(value));
    if (isBool || exactI18n) dd.dataset.i18n = 'exact';
    row.append(element('dt', name), dd);
    list.append(row);
  }
  return list;
}

export function percent(value) {
  return Number.isFinite(value)
    ? new Intl.NumberFormat('ru', { style: 'percent', maximumFractionDigits: 1 }).format(value)
    : undefined;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function fileStem(name) {
  return String(name || '').replace(/\.[^.]+$/, '').trim().toLowerCase();
}

export function modelFormatLabel(format) {
  if (['nwd', 'nwf', 'nwc'].includes(format)) return format.toUpperCase();
  return format === 'rvm' ? 'RVM' : 'IFC';
}

export function nwdRefKey({ model, size, id }) {
  return JSON.stringify([model, size, id]);
}

export function groupNwdRanges(refs = []) {
  const groups = new Map();
  for (const ref of refs) {
    const key = nwdModelKey(ref);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ref);
  }
  return new Map([...groups].map(([key, group]) => [key, nwdCheckedRanges(group)]));
}

export function countNwdRanges(groups) {
  let count = 0;
  for (const ranges of groups.values()) {
    for (const { start, end } of ranges) count += end - start + 1;
  }
  return count;
}

export function nwdCheckState(ranges, id, end = id) {
  const range = nwdRangeAt(ranges, id);
  if (!range || range.start > end) return false;
  return range.start <= id && range.end >= end ? true : 'mixed';
}

export function nwdNodeIcon(kind) {
  const icon = element('span', undefined, 'nwd-kind nwd-kind-' + kind);
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

export function treeEyeIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const outline = document.createElementNS(ns, 'path');
  outline.setAttribute('d', 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z');
  const pupil = document.createElementNS(ns, 'circle');
  pupil.setAttribute('cx', '12');
  pupil.setAttribute('cy', '12');
  pupil.setAttribute('r', '2.3');
  const slash = document.createElementNS(ns, 'path');
  slash.setAttribute('class', 'nwd-eye-slash');
  slash.setAttribute('d', 'M4 3l16 18');
  icon.append(outline, pupil, slash);
  return icon;
}
