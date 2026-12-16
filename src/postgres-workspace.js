export function setupPostgresWorkspace({ read, write, onImported }) {
  const get = id => document.getElementById(id);
  const dialog = get('postgres-dialog'), chooser = get('postgres-source'), status = get('postgres-status');
  const preview = get('postgres-preview'), submit = get('postgres-import');
  const tag = get('postgres-tag-column'), key = get('postgres-key-column');
  let selected, request = 0;
  function clear() {
    selected = undefined;
    submit.disabled = true;
    status.textContent = '';
    preview.replaceChildren();
    tag.replaceChildren(new Option('Без столбца с тегом', ''));
    key.replaceChildren(new Option('Без обязательного ключа', ''));
  }
  chooser.onchange = () => { request++; clear(); };
  get('postgres-open').onclick = async () => {
    clear();
    dialog.showModal();
    try {
      const { sources } = await read('/api/postgres-sources');
      chooser.replaceChildren(...sources.map(s => new Option(s.name + ' · ' + s.schema + '.' + s.relation, s.id)));
      if (!sources.length) status.textContent = 'Источники PostgreSQL для проекта ещё не настроены.';
      get('postgres-load').disabled = !sources.length;
    } catch (error) { status.textContent = error.message; }
  };
  get('postgres-close').onclick = () => { request++; dialog.close(); };
  get('postgres-load').onclick = async () => {
    clear();
    const ticket = ++request, id = chooser.value;
    status.textContent = 'Читаем представление…';
    try {
      const { headers, rows, overflow } = await write('/api/postgres-sources/' + id + '/preview', 'POST', {});
      if (ticket !== request) return;
      for (const [index, name] of headers.entries()) {
        tag.append(new Option(name, String(index)));
        key.append(new Option(name, String(index)));
      }
      const guessed = headers.findIndex(name => /^(tag|тег|tag_code|equipment_tag)$/i.test(name));
      if (guessed >= 0) tag.value = String(guessed);
      const table = document.createElement('table');
      table.setAttribute('aria-label', 'Предпросмотр данных PostgreSQL');
      for (const values of [headers, ...rows]) {
        const tr = table.insertRow();
        for (const value of values) {
          const cell = document.createElement(values === headers ? 'th' : 'td');
          cell.textContent = value ?? '—';
          tr.append(cell);
        }
      }
      preview.replaceChildren(table);
      status.textContent = 'Строк в предпросмотре · ' + rows.length + (overflow ? ' · Есть другие строки' : '');
      selected = { id, expectedHeaders: headers };
      submit.disabled = !rows.length;
    } catch (error) { if (ticket === request) status.textContent = error.message; }
  };
  submit.onclick = async () => {
    if (!selected) return;
    const { id, expectedHeaders } = selected;
    submit.disabled = true;
    try {
      const result = await write('/api/postgres-sources/' + id + '/import', 'POST', { expectedHeaders,
        ...(tag.value !== '' && { tagColumn: Number(tag.value) }),
        ...(key.value !== '' && { keyColumn: Number(key.value) }) });
      dialog.close();
      await onImported(result);
    } catch (error) { status.textContent = error.message; submit.disabled = false; }
  };
}
