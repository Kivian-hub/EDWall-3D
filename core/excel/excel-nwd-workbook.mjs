export const nwdObjectHeaders = ['Файл NWD', 'ID узла', 'Объект', 'Класс NWD', 'Путь в дереве', 'GUID в NWD', 'Цвета в NWD'];
export const nwdPropertyHeaders = ['Файл NWD', 'ID узла', 'Объект', 'Вкладка', 'Свойство', 'Значение', 'Родительский узел'];
export const nwdObjectHeadersEn = ['NWD File', 'Node ID', 'Object', 'NWD Class', 'Tree Path', 'NWD GUID', 'NWD Colors'];
export const nwdPropertyHeadersEn = ['NWD File', 'Node ID', 'Object', 'Tab', 'Property', 'Value', 'Parent Node'];

export function nwdSheetKind(name, headers) {
  const matches = (expected) => expected.every((value, index) => headers?.[index] === value);
  if (/^(?:Объекты NWD|NWD Objects)(?: \d+)?$/.test(name) && (matches(nwdObjectHeaders) || matches(nwdObjectHeadersEn))) return 'objects';
  if (/^(?:Свойства NWD|NWD Properties)(?: \d+)?$/.test(name) && (matches(nwdPropertyHeaders) || matches(nwdPropertyHeadersEn))) return 'properties';
}

export function nwdWorkbookSheets(workbook) {
  return workbook.flatMap(({ sheet, data }) => {
    const index = data.slice(0, 20).findIndex((headers) => nwdSheetKind(sheet, headers));
    if (index < 0) return [];
    return [{ sheet, headers: data[index], headerRow: index + 1, rows: data.slice(index + 1) }];
  });
}

export function modelsForNwdRow(file, models) {
  const normalize = (value) => String(value ?? '').replaceAll('\\', '/').toLowerCase();
  const wanted = normalize(file);
  if (!wanted) return [];
  const names = (model) => [model.name, model.filename, model.url].filter(Boolean).map(normalize);
  const exact = models.filter(model => names(model).includes(wanted));
  if (exact.length) return exact;
  const base = wanted.split('/').at(-1);
  return models.filter(model => names(model).some(name => name.split('/').at(-1) === base));
}

export function matchesExportedNode(kind, values, node) {
  const [, id, name, fourth, fifth, sixth, seventh] = values;
  if (!node || !Number.isSafeInteger(id) || id < 1 || node.id !== id || node.name !== (name ?? '')) return false;
  if (kind === 'objects') {
    return node.cls === (fourth ?? '') && node.path === fifth && (node.nativeGuid || '') === (sixth ?? '');
  }
  return kind === 'properties' && (node.parent || '') === (seventh ?? '') &&
    node.groups.some(group => group.name === fourth && group.properties.some(property =>
      property.name === fifth && (property.value ?? '') === (sixth ?? '')));
}
