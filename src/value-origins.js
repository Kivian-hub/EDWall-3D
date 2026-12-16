const format = value => value == null || value === '' ? '—' :
  typeof value === 'boolean' ? (value ? 'Да' : 'Нет') : String(value);

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function renderField(field, openRow, choose) {
  const section = node('section', undefined, 'value-origin-field');
  section.append(node('h5', field.label));
  const distinct = new Set(field.cells.map(cell => JSON.stringify(cell.value)));
  if (distinct.size > 1) section.append(node('strong', 'Разные значения', 'origin-conflict'));
  const method = { conflict:'Нужно выбрать источник', preferred:'Выбрано пользователем', sheet: 'Из ведомости', manual: 'Изменено вручную', batch: 'Изменено массовой правкой',
    unknown: field.key === 'code' ? 'Код в реестре' : 'Источник текущего значения не подтверждён' };
  section.append(node('p', 'В карточке: ' + format(field.current) + ' · ' + method[field.origin]));
  const list = node('ul');
  section.append(list);
  let position = 0;
  const more = node('button', '', 'secondary-action');
  more.type = 'button';
  function next() {
    for (const cell of field.cells.slice(position, position + 10)) {
      const item = node('li');
      const link = node('button', cell.file + ' · ' + cell.sheet + ' · ' + cell.column + cell.row, 'origin-cell');
      link.type = 'button';
      link.title = 'Открыть исходную строку';
      link.onclick = () => openRow(cell.tableId, cell.row);
      const note = [cell.heading, cell.module && 'модуль ' + cell.module, cell.at,
        cell.applied && 'взято для карточки', cell.legacy && 'сопоставление столбца не записано'].filter(Boolean);
      item.append(node('b', format(cell.value)), link, node('small', note.join(' · ')));
      if (field.key !== 'code' && !cell.legacy && cell.value != null && (distinct.size>1 || field.origin==='conflict')) {
        const button=node('button','Выбрать '+cell.file+' · '+cell.column+cell.row,'secondary-action');
        button.type='button';
        button.onclick=async()=>{
          button.disabled=true;
          try {await choose({key:field.key,tableId:cell.tableId,row:cell.row});}
          catch(error){button.disabled=false;item.append(node('small',error.message));}
        };
        item.append(button);
      }
      list.append(item);
    }
    position = list.children.length;
    more.hidden = position >= field.cells.length;
    more.textContent = 'Ещё записей: ' + (field.cells.length - position);
  }
  more.onclick = next;
  section.append(more);
  next();
  return section;
}

export function valueOriginsPanel(code, read, openRow, choose) {
  const details = node('details', undefined, 'card-extra-details value-origins');
  const summary = node('summary', 'Источники значений');
  const content = node('div');
  details.append(summary, content);
  let loaded = false;
  details.ontoggle = async () => {
    if (!details.open || loaded) return;
    loaded = true;
    content.textContent = 'Загрузка источников…';
    try {
      const { fields, review=[] } = await read('/api/tags/' + encodeURIComponent(code) + '/value-origins');
      if (!fields.length && !review.length) {
        content.textContent = 'У этого тега нет сохранённых сведений об исходных ячейках.';
        return;
      }
      content.replaceChildren(...review.map(item=>{
        const button=node('button','Проверить код «'+item.sourceCode+'» · '+item.file+' · '+item.sheet+' · строка '+item.row,'origin-cell');
        button.type='button';
        button.onclick=()=>openRow(item.tableId,item.row);
        return button;
      }), ...fields.map(f => renderField(f, openRow, choose)));
    } catch (error) {
      loaded = false;
      content.textContent = error.message;
    }
  };
  return details;
}
