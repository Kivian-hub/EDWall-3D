// Standalone tag / document register. Modules own their files and persistence.
// Only explicit links and their decisions cross the boundary, never file contents.
(function (global) {
  "use strict";
  const schema = "edwall.document-links.v1";
  const limit = 150000;
  const modules = ["3D", "Audit", "Handover", "Hub"];
  const fields = ["id","parent","tag","document","revision","origin","module","sha256",
    "page","fragment","locator","note","author","at","action"];
  const immutable = ["tag","document","revision","origin","sha256","page","fragment","locator"];
  const choices = ["confirm","reject","remove"];
  const check = (test, code = "invalid") => { if (!test) throw new Error(code); };
  function exact(obj, keys) {
    check(obj && typeof obj === "object" && !Array.isArray(obj) &&
      Object.keys(obj).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(obj,k)));
  }
  function text(value, max = 512, optional = false, multiline = false) {
    check(typeof value === "string" && value.length <= max && (optional || value.trim()) &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uD800-\uDFFF]/u.test(value) &&
      (multiline || !/[\r\n\t]/.test(value)));
    return value;
  }
  const packet = (project,events) => ({schema,project,events});
  const empty = project => packet(text(project),[]);
  function inspect(event, byId) {
    exact(event,fields);
    text(event.id,1024);
    text(event.parent,1024,true);
    text(event.tag);
    text(event.document);
    text(event.revision,512,true);
    text(event.locator,512,true);
    text(event.author,512,true);
    text(event.fragment,4096,true,true);
    text(event.note,4096,true,true);
    check(event.sha256 === "" || /^[a-f0-9]{64}$/.test(text(event.sha256,64)));
    check(event.page === null || (Number.isSafeInteger(event.page) && event.page > 0));
    check(event.at === "" || (/^\d{4}-\d\d-\d\dT/.test(text(event.at,64)) && Number.isFinite(Date.parse(event.at))));
    check(modules.includes(event.module) && ["mention","manual"].includes(event.origin));
    if (!event.parent) {
      check(event.action === (event.origin === "mention" ? "found" : "linked"));
    } else {
      const prior = byId.get(event.parent);
      check(prior && immutable.every(k => event[k] === prior[k]) &&
        choices.includes(event.action) && event.author.trim() && event.at);
    }
  }
  function index(state) {
    exact(state,["schema","project","events"]);
    check(state.schema === schema && text(state.project) && Array.isArray(state.events));
    check(state.events.length <= limit,"limit");
    const seen = new Map();
    for (const event of state.events) {
      inspect(event,seen);
      check(!seen.has(event.id),"duplicate");
      seen.set(event.id,event);
    }
    return seen;
  }
  function validate(state) {
    index(state);
    return state;
  }
  function append(state,events) {
    const seen = index(state);
    const result = state.events.slice();
    for (const event of events) {
      const prior = seen.get(event.id);
      if (prior) {
        check(fields.every(k => prior[k] === event[k]),"duplicate");
        continue;
      }
      inspect(event,seen);
      seen.set(event.id,event);
      result.push(event);
      check(result.length <= limit,"limit");
    }
    return packet(state.project,result);
  }
  function merge(a,b) {
    validate(b);
    check(a.project === b.project,"project");
    return append(a,b.events);
  }
  function select(state,allowed) {
    validate(state);
    check(typeof allowed !== "string");
    const tags = new Set(allowed);
    return packet(state.project,state.events.filter(row => tags.has(row.tag)));
  }
  function uid() {
    return Array.from(global.crypto.getRandomValues(new Uint8Array(16)),
      n => n.toString(16).padStart(2,"0")).join("");
  }
  function make(input) {
    return {
      id:input.id ?? uid(),parent:"",tag:input.tag,document:input.document,revision:input.revision ?? "",
      origin:input.origin,module:input.module,sha256:input.sha256 ?? "",page:input.page ?? null,
      fragment:input.fragment ?? "",locator:input.locator ?? "",note:input.note ?? "",author:input.author ?? "",
      at:input.at ?? (input.id ? "" : new Date().toISOString()),action:input.origin === "mention" ? "found" : "linked"
    };
  }
  const addMany = (state,inputs) => append(state,inputs.map(make));
  const add = (state,input) => addMany(state,[input]);
  // A concurrent decision never silently overwrites another review.
  // Keep both histories until an engineer explicitly removes a branch.
  function rows(state) {
    validate(state);
    const tips = new Map(), roots = new Map(), count = new Map();
    for (const event of state.events) {
      roots.set(event.id,event.parent ? roots.get(event.parent) : event.id);
      if (event.parent) tips.delete(event.parent);
      tips.set(event.id,event);
    }
    for (const row of tips.values()) {
      const key = roots.get(row.id);
      if (row.action !== "remove") count.set(key,(count.get(key) || 0) + 1);
    }
    return Array.from(tips.values(),row => ({...row,conflict:row.action !== "remove" && count.get(roots.get(row.id)) > 1}));
  }
  // A draft or a corrected proposal is never a delivery. Include the
  // complete ancestry only for an accepted occurrence of this revision.
  function forHandover(state) {
    const byId=index(state), keep=new Set(), roots=new Map();
    for(const event of state.events)roots.set(event.id,event.parent?roots.get(event.parent):event.id);
    for(const row of rows(state)) {
      const root=roots.get(row.id);
      if(!root.startsWith("review-pdf:")&&!root.startsWith("pdf:"))continue;
      if(row.conflict||row.action!=="confirm"||!row.id.startsWith("checked:review-pdf:"))continue;
      for(let e=row;e;e=byId.get(e.parent))keep.add(e.id);
    }
    return packet(state.project,state.events.filter(e=>{
      const root=roots.get(e.id);
      return keep.has(e.id)||(!root.startsWith("review-pdf:")&&!root.startsWith("pdf:"));
    }));
  }
  function decide(state,id,action,meta) {
    const prior = index(state).get(id);
    check(prior && choices.includes(action) && !state.events.some(e => e.parent === id),"changed");
    return append(state,[{...prior,parent:prior.id,id:uid(),action,author:meta.author,
      module:meta.module,note:meta.note ?? "",at:new Date().toISOString()}]);
  }
  function history(state,id) {
    const byId = index(state), result = [];
    check(byId.has(id));
    for (let e = byId.get(id); e; e = byId.get(e.parent)) result.push(e);
    return result.reverse();
  }
  async function digest(registry) {
    const data = new TextEncoder().encode(JSON.stringify(registry));
    const bytes = new Uint8Array(await global.crypto.subtle.digest("SHA-256",data));
    return Array.from(bytes,b => b.toString(16).padStart(2,"0")).join("");
  }
  async function seal(state) {
    const registry = packet(validate(state).project,state.events.map(e => ({...e})));
    return {registry,sha256:await digest(registry)};
  }
  async function open(value) {
    exact(value,["registry","sha256"]);
    const result = await seal(value.registry);
    check(result.sha256 === value.sha256,"digest");
    return result.registry;
  }
  const copy = {
    en:{
      auditRelated:"Documents from Audit", auditEmpty:"No other documents for this tag. Import a register from Audit for this project.",
      title:"Document links", project:"Project", tag:"Equipment tag", document:"Document",
      revision:"Revision",page:"Page",fragment:"Excerpt",locator:"Location",author:"Reviewed by",
      note:"Note", confirm:"Confirm", reject:"Reject", remove:"Unlink", linked:"Linked manually",
      found:"Mention found", confirmed:"Confirmed", rejected:"Rejected", removed:"Unlinked",
      conflict:"Different decisions — review both histories", history:"History", source:"Open source",
      byTag:"By tag", byDocument:"By document", find:"Search", exact:"Exact match", clear:"Clear",
      more:"Next",back:"Previous", save:"Save register",load:"Import register",close:"Close",
      add:"Link a document", create:"Add link",cancel:"Cancel", filter:"Status",all:"All current links",
      active:"Links",empty:"No links yet.",none:"No matching links.", updated:"Register updated.",
      digest:"The file checksum does not match.", invalid:"Cannot read this register. Check the file and fields.",
      projectError:"Different project. Open the matching project first.", duplicate:"A record with this identifier differs. No changes applied.",
      limit:"The register exceeds the size limit.",changed:"The register changed. Reopen it and try again.",
      failed:"Could not save changes. Check your access and the active project.",
      tip:"To review a document, open the original in Audit.",
      decision:"Record decision", same:"The register already contains these links.", tagList:"Equipment tags, one per line",
      file:"Choose source file for name and checksum", details:"Details",busy:"Working…",manual:"Manual link",mention:"Text match",
      importLabel:"Import links and history",review:"Check the project and the number of events before importing.",
      from:"Module",unknown:"Unspecified",missing:"Enter a project and check the required fields.",events:"Events",
      conflictFilter:"Conflicting decisions",conflictHelp:"Unlink the superseded branch to keep the other decision.",
      available:"Viewing links only.", decisionHint:"The decision applies to this link and revision only."
    },
    ru:{
      auditRelated:"Документы из Audit", auditEmpty:"Других документов для этого тега нет. Загрузите реестр из Audit для этого проекта.",
      title:"Связи с документами",project:"Проект",tag:"Тег оборудования",document:"Документ",
      revision:"Редакция",page:"Страница",fragment:"Фрагмент",locator:"Место в документе",author:"Проверяющий",
      note:"Комментарий",confirm:"Подтвердить",reject:"Отклонить",remove:"Снять связь",linked:"Привязано вручную",
      found:"Найдено упоминание",confirmed:"Подтверждено",rejected:"Отклонено",removed:"Связь снята",
      conflict:"Разные решения — проверьте обе истории",history:"История",source:"Открыть источник",
      byTag:"По тегу",byDocument:"По документу",find:"Поиск",exact:"Точное совпадение",clear:"Очистить",
      more:"Далее",back:"Назад",save:"Сохранить реестр",load:"Загрузить реестр",close:"Закрыть",
      add:"Связать с документом",create:"Добавить связь",cancel:"Отмена",filter:"Состояние",all:"Все текущие связи",
      active:"Связи",empty:"Пока нет связей.",none:"Совпадений нет.",updated:"Реестр обновлён.",
      digest:"Контрольная сумма файла не совпала.",invalid:"Не удалось прочитать реестр. Проверьте файл и поля.",
      projectError:"Другой проект. Сначала откройте соответствующий проект.",duplicate:"Запись с этим номером отличается. Изменения не внесены.",
      limit:"Реестр превышает допустимый размер.",changed:"Реестр изменился. Откройте его заново.",
      failed:"Не удалось сохранить изменения. Проверьте права и выбранный проект.",
      tip:"Для нормоконтроля откройте оригинал в Audit.",
      decision:"Записать решение",same:"Эти связи уже есть в реестре.",tagList:"Теги оборудования, по одному в строке",
      file:"Выбрать файл для имени и контрольной суммы",details:"Сведения",busy:"Обработка…",manual:"Ручная связь",mention:"Совпадение в тексте",
      importLabel:"Загрузить связи и историю",review:"Перед загрузкой проверьте проект и количество событий.",
      from:"Приложение",unknown:"Не указано",missing:"Укажите проект и проверьте обязательные поля.",events:"События",
      conflictFilter:"Противоречивые решения",conflictHelp:"Снимите устаревшую связь, чтобы оставить другое решение.",
      available:"Только просмотр связей.",decisionHint:"Решение относится только к выбранной связи и редакции."
    }
  };
  const css = `
    :host {color-scheme:light dark}
    * {box-sizing:border-box}
    dialog {
      --paper:#fbfcfa;--ink:#192b27;--quiet:#465e58;--rule:#c9d6cf;--accent:#11634c;--tint:#e9f3ee;--warn:#903b12;
      width:min(940px,96vw);max-width:96vw;max-height:92dvh;padding:0;margin:auto;overflow:auto;
      background:var(--paper);color:var(--ink);border:1px solid var(--rule);border-radius:8px;
      font:15px/1.45 system-ui,sans-serif;box-shadow:0 16px 70px #0419123b;overflow-wrap:anywhere
    }
    dialog[data-dark=true] {--paper:#14231f;--ink:#eff7f3;--quiet:#b8d1c7;--rule:#405f55;--accent:#8ad6bb;--tint:#203a31;--warn:#ffba91;color-scheme:dark}
    dialog::backdrop {background:#0c1f1bb0}
    header,section,footer {padding:14px clamp(12px,3vw,24px)}
    header,footer {background:var(--paper);border-bottom:1px solid var(--rule)}
    h2,h3,p,dl {margin:0} h2 {font-size:20px} h3 {font-size:16px} p,small,summary {color:var(--quiet)}
    .bar,.line {display:flex;flex-wrap:wrap;align-items:center;gap:8px}
    .line {justify-content:space-between} .bar {margin:10px 0}
    button,input,textarea,select {
      border:1px solid var(--rule);border-radius:5px;color:var(--ink);background:var(--paper);
      font:inherit;min-height:36px;max-width:100%;min-width:0;padding:6px 10px
    }
    input,textarea,select {width:100%} textarea {resize:vertical}
    button,summary {cursor:pointer} button {color:var(--accent);font-weight:600;overflow-wrap:anywhere;white-space:normal}
    button:hover,summary:hover {background:var(--tint)}
    button.primary {background:var(--accent);color:var(--paper);border-color:var(--accent)}
    :focus-visible {outline:3px solid var(--accent);outline-offset:2px}
    label {display:grid;gap:3px;color:var(--quiet);font-size:14px;min-width:0}
    .toggle {display:flex;align-items:center;gap:6px} input[type=checkbox] {width:17px;min-height:17px}
    .filters,.fields {display:grid;grid-template-columns:1fr 1.6fr 1fr;gap:10px;align-items:end}
    .fields {grid-template-columns:1fr 1fr;align-items:start}
    article {border-top:1px solid var(--rule);padding:14px 0}
    article:first-of-type {margin-top:8px}
    .status {padding:3px 8px;background:var(--tint);color:var(--accent);font-size:13px;font-weight:600;border-radius:3px}
    .warn {color:var(--warn)} .wide {grid-column:1/-1} strong {font-weight:650}
    dl {display:grid;grid-template-columns:minmax(85px,25%) 1fr;gap:5px 10px;padding:8px 0}
    dt {color:var(--quiet)} dd {margin:0;white-space:pre-wrap}
    [role=status] {padding:0 clamp(12px,3vw,24px);background:var(--tint);font-weight:600}
    [role=status]:not(:empty) {padding-block:8px}
    footer {font-size:13px;color:var(--quiet);border-top:1px solid var(--rule)}
    form {margin:0} summary {padding-block:6px} details {margin-block:4px}
    @media(max-width:640px){.filters,.fields {grid-template-columns:1fr} button {min-height:40px} h2 {font-size:17px}}
  `;
  function mount(options) {
    const {module,get,set,host} = options;
    check(modules.includes(module));
    const t = key => (copy[options.language?.()] || copy.en)[key];
    const ro = () => typeof options.readOnly === "function" ? options.readOnly() : !!options.readOnly;
    const el = (type, value, cls) => {
      const node = document.createElement(type);
      if (value != null) node.textContent = value;
      if (cls) node.className = cls;
      return node;
    };
    function button(label,action,cls) {
      const b = el("button",label,cls);
      b.type = "button";
      b.addEventListener("click",action);
      return b;
    }
    const shell = el("div");
    shell.setAttribute("data-document-register",module);
    const shadow = shell.attachShadow({mode:"open"});
    if (typeof CSSStyleSheet !== "undefined" && CSSStyleSheet.prototype.replaceSync && "adoptedStyleSheets" in shadow) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      shadow.adoptedStyleSheets = [sheet];
    } else shadow.append(el("style",css));
    const dialog = el("dialog"), content = el("section"), message = el("div"), header = el("header",null,"line");
    message.setAttribute("role","status");
    dialog.append(header,message,content,el("footer"));
    shadow.append(dialog);
    document.body.append(shell);
    let auditTag = "";
    let state, busy = false, generation = 0, query = "", mode = "tag", status = "all", exactMatch = false, offset = 0;
    const launcher = host ? button(t("title"),() => show()) : null;
    if (launcher) {
      launcher.dataset.openDocumentRegister = module;
      host.append(launcher);
    }
    const group = (...nodes) => {
      const div = el("div",null,"bar");
      div.append(...nodes);
      return div;
    };
    const label = (title,field) => {
      const wrap = el("label",title);
      wrap.append(field);
      return wrap;
    };
    function field(type,value="",required=false,max=512) {
      const input = el(type === "textarea" ? "textarea" : "input");
      if (type !== "textarea") input.type = type;
      input.required = required;
      input.maxLength = max;
      if (value) input.value = value;
      return input;
    }
    function selectBox(items,active) {
      const select = el("select");
      for (const [key,name] of items) {
        const option = el("option",t(name));
        option.value = key;
        select.append(option);
      }
      select.value = active;
      return select;
    }
    const actions = {found:"found",linked:"linked",confirm:"confirmed",reject:"rejected",remove:"removed"};
    function announce(key,failed=false) {
      message.className = failed ? "warn" : "";
      message.textContent = key ? t(key) : "";
      if (key) dialog.scrollTop = 0;
    }
    function fail(error) {
      const code = error?.message;
      announce(code === "project" ? "projectError" :
        ["limit","digest","invalid","duplicate","changed","missing"].includes(code) ? code : "failed",true);
    }
    function fresh(token) {
      check(token === generation && dialog.open,"changed");
      const current = get();
      check((!current && !state) || (state && current && current.project === state.project &&
        current.events.length === state.events.length && JSON.stringify(current) === JSON.stringify(state)),"changed");
    }
    async function run(fn) {
      if (busy) return;
      busy = true;
      content.inert = true;
      const token = generation;
      try {
        fresh(token);
        await fn(token);
      } catch (error) {
        if (token === generation) fail(error);
      } finally {
        busy = false;
        content.inert = false;
      }
    }
    async function update(next,token) {
      fresh(token);
      check(!ro(),"changed");
      await set(validate(next));
      if (token !== generation) return;
      state = get();
      if (state) validate(state);
      status = "all";
      query = "";
      offset = 0;
      list();
      announce("updated");
    }
    function info(node,pairs) {
      const dl = el("dl");
      for (const [key,value] of pairs) {
        if (value !== null && value !== undefined && value !== "") dl.append(el("dt",t(key) || key),el("dd",value));
      }
      node.append(dl);
    }
    function top(title) {
      announce("");
      content.replaceChildren(el("h3",title));
      dialog.scrollTop = 0;
    }
    function card(row) {
      const item = el("article");
      const line = el("div",null,"line");
      line.append(el("strong",row.tag + " → " + row.document),
        el("span",t(row.conflict ? "conflict" : actions[row.action]),row.conflict ? "warn" : "status"));
      item.append(line);
      const meta = [row.revision ? t("revision") + " " + row.revision : "",row.page ? t("page") + " " + row.page : "",
        row.locator,row.module,row.author].filter(Boolean);
      item.append(el("small",meta.join(" · ")));
      if (row.conflict) item.append(el("p",t("conflictHelp"),"warn"));
      if (row.fragment) item.append(el("p",row.fragment));
      if (row.note) item.append(el("p",row.note));
      const log = el("details");
      log.append(el("summary",t("history")));
      log.ontoggle = () => {
        if (!log.open || log.childElementCount > 1) return;
        const chain = history(state,row.id);
        if (row.sha256) info(log,[["SHA-256",row.sha256]]);
        for (const event of chain) {
          log.append(el("strong",t(actions[event.action])));
          info(log,[["from",event.module],["author",event.author],["note",event.note]]);
          if (event.at) log.append(el("small",new Date(event.at).toLocaleString(options.language?.() === "ru" ? "ru-RU" : "en-GB")));
        }
      };
      item.append(log);
      const buttons = group();
      if (options.open && options.hasSource?.(row)) buttons.append(button(t("source"),() => run(async () => {
        dialog.close();
        await options.open(row);
      })));
      if (buttons.childElementCount) item.append(buttons);
      return item;
    }
    async function upload(file,token) {
      check(file && file.size <= 256 * 1024 * 1024,"limit");
      let body;
      try {
        body = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()));
      } catch { throw new Error("invalid"); }
      const incoming = await open(body);
      check(incoming.events.every(event => event.module === "Audit"),"invalid");
      fresh(token);
      const next = state ? merge(state,incoming) : incoming;
      if (next.events.length === state?.events.length) return announce("same");
      top(t("importLabel"));
      content.append(el("p",t("review")));
      info(content,[["project",incoming.project],["events",incoming.events.length],["SHA-256",body.sha256]]);
      content.append(group(button(t("load"),() => run(tk => update(next,tk)),"primary"),button(t("cancel"),list)));
    }
    function list() {
      announce("");
      content.replaceChildren();
      dialog.scrollTop = 0;
      const toolbar = group();
      if (!ro()) {
        const file = field("file");
        file.accept = ".json,application/json";
        file.hidden = true;
        file.onchange = () => {
          const selected = file.files[0];
          file.value = "";
          if (selected) run(token => upload(selected,token));
        };
        toolbar.append(button(t("load"),() => file.click()),file);
      }
      content.append(el("p",options.language?.() === "ru"
        ? "Документы и связи остаются в этом проекте 3D. Для нормоконтроля загрузите оригинал в Audit. Здесь можно открыть реестр из Audit."
        : "Documents and links stay in this 3D project. Start document review in Audit with the original file. You can load its register here."));
      if (state) content.append(el("strong",t("project") + " · " + state.project));
      content.append(toolbar);
      if (!state?.events.length && !auditTag) {
        content.append(el("p",t("empty")));
        return;
      }
      // Only show histories that started in Audit, never a local attachment
      // or an older 3D mention with a later decision from a different module.
      const allRows = rows(state).reverse();
      if (auditTag) {
        const roots = new Map();
        for (const event of state.events)
          roots.set(event.id,event.parent ? roots.get(event.parent) : event.module);
        const matches = allRows.filter(row => row.tag === auditTag && roots.get(row.id) === "Audit" && row.action !== "remove");
        const bar = group();
        const render = () => {
          const size = 25;
          const output = el("div");
          const move = delta => {offset += delta;render();dialog.scrollTop = 0;};
          bar.replaceChildren(el("strong",matches.length
            ? t("active")+" "+(offset+1)+"–"+Math.min(offset+size,matches.length)+" / "+matches.length : t("auditEmpty")));
          if (offset) bar.append(button(t("back"),() => move(-size)));
          if (offset+size < matches.length) bar.append(button(t("more"),() => move(size)));
          output.append(...matches.slice(offset,offset+size).map(card));
          while (bar.nextSibling) bar.nextSibling.remove();
          content.append(output);
        };
        content.append(bar);
        render();
        return;
      }
      const selector = selectBox([["tag","byTag"],["document","byDocument"]],mode);
      const search = field("search",query);
      const filter = selectBox([["all","all"],["conflict","conflictFilter"],...Object.entries(actions)],status);
      const toggle = field("checkbox");
      toggle.checked = exactMatch;
      const line = el("div",null,"filters");
      line.append(label(t("find"),selector),label(t(mode),search),label(t("filter"),filter));
      const exactLabel = label(t("exact"),toggle);
      exactLabel.className = "toggle";
      const output = el("div"), nav = el("div",null,"bar");
      function render() {
        const key = query.toLowerCase();
        const matches = allRows.filter(r =>
          (status === "all" ? r.action !== "remove" : status === "conflict" ? r.conflict : r.action === status) &&
          (!query || (exactMatch ? r[mode] === query : r[mode].toLowerCase().includes(key))));
        if (offset >= matches.length) offset = 0;
        const size = 25;
        const move = step => {offset += step; render();dialog.scrollTop = 0;};
        nav.replaceChildren(el("strong",matches.length ?
          t("active") + " " + (offset+1) + "–" + Math.min(offset+size,matches.length) + " / " + matches.length : t("none")));
        if (offset) nav.append(button(t("back"),() => move(-size)));
        if (offset+size < matches.length) nav.append(button(t("more"),() => move(size)));
        output.replaceChildren(...matches.slice(offset,offset+size).map(card));
      }
      search.oninput = () => {query = search.value;offset = 0;render();};
      filter.onchange = () => {status = filter.value;offset = 0;render();};
      selector.onchange = () => {mode = selector.value;query = "";offset = 0;list();};
      toggle.onchange = () => {exactMatch = toggle.checked;offset = 0;render();};
      content.append(line,group(exactLabel,button(t("clear"),() => {
        query = "";status = "all";exactMatch = false;offset = 0;list();
      })),nav,output);
      render();
    }
    function clear() {
      generation++;
      state = null;
      content.replaceChildren();
      message.textContent = "";
    }
    dialog.addEventListener("close",() => { if (!dialog.open) clear(); });
    function show(tag,fromAudit = false) {
      auditTag = fromAudit && tag ? tag : "";
      generation++;
      const theme = document.documentElement;
      const dark = theme.dataset.theme === "dark" || theme.dataset.mode === "dark" ||
        theme.classList.contains("dark") || (!theme.dataset.theme && global.matchMedia?.("(prefers-color-scheme: dark)").matches);
      dialog.dataset.dark = String(!!dark);
      dialog.lang = options.language?.() === "ru" ? "ru" : "en";
      const title = auditTag ? t("auditRelated")+" · "+auditTag : t("title");
      dialog.setAttribute("aria-label",title);
      header.replaceChildren(el("h2",title),button(t("close"),() => dialog.close()));
      shadow.querySelector("footer").textContent = t(ro() ? "available" : "tip");
      mode = "tag"; query = typeof tag === "string" ? tag : ""; exactMatch = !!query; offset = 0; status = "all";
      if (!dialog.open) dialog.showModal();
      try {
        state = get();
        if (state) validate(state);
        list();
      } catch (error) {
        clear();
        fail(error);
      }
    }
    function refresh() {
      if (launcher) launcher.textContent = t("title");
      if (dialog.open) show(auditTag || query,!!auditTag);
    }
    function destroy() {
      if (dialog.open) dialog.close();
      clear();
      launcher?.remove();
      shell.remove();
    }
    return {show,refresh,destroy};
  }
  global.EDWallLinks = Object.freeze({empty,validate,merge,select,forHandover,rows,add,addMany,decide,history,seal,open,mount});
})(globalThis);
