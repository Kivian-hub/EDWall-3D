import JSZip from 'jszip';

const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

async function extractDocx(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const entry = zip.file('word/document.xml');
  if (!entry) throw new Error('В DOCX отсутствует основной текст.');
  const xml = await entry.async('text');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.querySelector('parsererror')) throw new Error('Не удалось прочитать текст DOCX.');
  const paragraphs = Array.from(document.getElementsByTagNameNS(namespace, 'p'));
  if (paragraphs.length > 5000) throw new Error('В одном DOCX допускается до 5 000 абзацев.');
  return paragraphs.map((paragraph, index) => ({
    label: 'Абзац ' + (index + 1),
    text: Array.from(paragraph.getElementsByTagNameNS(namespace, 't'), part => part.textContent).join('')
  }));
}

async function extractPdf(bytes) {
  const { default: PdfWorker } = await import('./document-pdf-worker.js?worker&inline');
  return new Promise((resolve, reject) => {
    const worker = new PdfWorker();
    const timer = setTimeout(() => finish(null, 'Превышено время чтения PDF.'), 60_000);
    function finish(locations, error) {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(new Error(error));
      else resolve(locations);
    }
    worker.onmessage = ({ data }) => {
      if (Array.isArray(data?.locations) || data?.error) finish(data.locations, data.error);
    };
    worker.onerror = () => finish(null, 'Не удалось прочитать PDF.');
    worker.postMessage(bytes);
  });
}

function encode(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary);
}

export function setupDocumentWorkspace({ read, write, apiFetch, onSaveSet }) {
  const get = id => document.getElementById(id);
  const dialog = get('documents-dialog'), fileInput = get('documents-file');
  const list = get('documents-list'), status = get('documents-status');
  async function openFile(item) {
    const response = await apiFetch('/api/documents/' + item.id + '/file');
    if (!response.ok) throw new Error('Документ недоступен.');
    const objectUrl = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = item.name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  }
  function tagList(item, expanded) {
    const details = document.createElement('details');
    details.className = 'document-tags';
    const summary = document.createElement('summary');
    summary.textContent = 'Найденные теги';
    details.append(summary);
    details.ontoggle = async () => {
      if (!details.open || details.childElementCount > 1) return;
      const count = document.createElement('p');
      count.textContent = 'Загружаем теги…';
      details.append(count);
      try {
        const { tags } = await read('/api/documents/' + item.id + '/tags');
        const input = document.createElement('input');
        input.type = 'search';
        input.placeholder = 'Фильтр по коду тега';
        input.setAttribute('aria-label', input.placeholder);
        const list = document.createElement('ul');
        const more = document.createElement('button');
        const save = document.createElement('button');
        more.type = save.type = 'button';
        more.className = 'secondary-action';
        save.className = 'detail-action';
        more.textContent = 'Показать ещё';
        save.textContent = 'Сохранить в набор';
        details.append(input, list, more, save);
        let filtered;
        more.onclick = () => {
          for (const {code, occurrences} of filtered.slice(list.children.length, list.children.length + 100)) {
            const li = document.createElement('li'), n = document.createElement('span');
            n.textContent = '× ' + occurrences;
            li.append(code, n);
            list.append(li);
          }
          more.hidden = list.children.length >= filtered.length;
        };
        input.oninput = () => {
          const q = input.value.trim().toLocaleLowerCase('ru');
          filtered = tags.filter(t => t.code.toLocaleLowerCase('ru').includes(q));
          count.textContent = 'Тегов — ' + filtered.length + ' из ' + tags.length;
          list.replaceChildren();
          more.onclick();
          save.disabled = !filtered.length;
        };
        save.onclick = () => onSaveSet({ codes:filtered.map(t => t.code), name:item.name + ' · версия ' + item.revision });
        input.oninput();
      } catch (error) { count.textContent = error.message; }
    };
    details.open = expanded;
    return details;
  }
  function row(item, expanded) {
    const article = document.createElement('article');
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'secondary-action';
    title.textContent = item.name + ' · версия ' + item.revision;
    title.onclick = () => void openFile(item).catch(error => { status.textContent = error.message; });
    const description = document.createElement('p');
    description.textContent = item.location ? item.location + ' · ' + item.excerpt :
      item.hasText ? 'Найдено упоминаний: ' + item.mentions : 'Текст недоступен. Для скана требуется распознавание.';
    article.append(title, description);
    if (!item.location && item.mentions) article.append(tagList(item, expanded));
    return article;
  }
  async function refresh(code, openedId) {
    const { documents, mentions } = await read('/api/documents' + (code ? '?tag=' + encodeURIComponent(code) : ''));
    const entries = code ? mentions : documents;
    list.replaceChildren(...entries.map(item => row(item, item.id === openedId)));
    if (!entries.length) list.textContent = code ? 'Упоминания этого тега в актуальных документах не найдены.' : 'Документы ещё не добавлены.';
  }
  async function show(code) {
    get('documents-title').textContent = code ? 'Упоминания ' + code : 'Документы проекта';
    get('documents-upload').hidden = Boolean(code);
    status.textContent = '';
    list.replaceChildren();
    dialog.showModal();
    try { await refresh(code); } catch (error) { status.textContent = error.message; }
  }
  get('documents-open').onclick = () => void show();
  get('documents-close').onclick = () => dialog.close();
  get('documents-upload').onsubmit = async event => {
    event.preventDefault();
    const file = fileInput.files?.[0];
    if (!file) return;
    if (file.size > 10_000_000) { status.textContent = 'Размер файла должен быть до 10 МБ.'; return; }
    if (!/\.(pdf|docx)$/i.test(file.name)) { status.textContent = 'Выберите PDF или DOCX.'; return; }
    const submit = get('documents-submit');
    submit.disabled = true;
    try {
      status.textContent = 'Ищем упоминания тегов…';
      const bytes = new Uint8Array(await file.arrayBuffer());
      const locations = await (/\.pdf$/i.test(file.name) ? extractPdf(bytes) : extractDocx(bytes));
      const outcome = await write('/api/documents', 'POST', { name: file.name, content: encode(bytes), locations });
      await refresh(null, outcome.id);
      status.textContent = outcome.duplicate ? 'Этот файл уже добавлен.' : 'Сохранена версия ' + outcome.revision + '.';
      fileInput.value = '';
    } catch (error) { status.textContent = error.message; }
    finally { submit.disabled = false; }
  };
  return { show };
}
