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
  const editionFields=["document","revision","sha256","publication","at","author","number"];
  const editionKey=e=>JSON.stringify([e.document,e.revision,e.sha256,e.publication]);
  const canonical=e=>({...Object.fromEntries(editionFields.map(k=>[k,e[k]])),...("sequence" in e?{sequence:e.sequence}:{})});
  const packet = (project,events,editions=[]) => ({schema,project,events,...(editions.length?{editions}: {})});
  function editionIndex(list){
    check(Array.isArray(list)&&list.length<=limit);
    const map=new Map();
    for(const entry of list){
      exact(entry,"sequence" in entry?[...editionFields,"sequence"]:editionFields);
      if("sequence" in entry)check(typeof entry.sequence==="string"&&/^[1-9][0-9]{0,8}$/.test(entry.sequence));
      for(const key of editionFields)text(entry[key],512,key==="revision");
      check(/^[a-f0-9]{64}$/.test(entry.sha256)&&Number.isFinite(Date.parse(entry.at)));
      const id=editionKey(entry),prior=map.get(id);
      check(!prior||entry.sequence===prior.sequence&&editionFields.every(k=>prior[k]===entry[k]),"duplicate");
      map.set(id,entry);
    }
    return map;
  }
  // Review decisions only change their own link. Editions with zero matches
  // are recorded separately, so no link has to be fabricated or removed.
  // A bracketed project code survives display-name changes. Legacy
  // projects retain their exact name as a separate, non-interchangeable key.
  function projectIdentity(name){
    const match=/^\[([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\] +\S/u.exec(text(name));
    return match ? "["+match[1]+"]" : name;
  }
  function sameProject(a,b){
    if(a===b)return true;
    return /^\[[^\]]+\] +\S/.test(a)&&/^\[[^\]]+\] +\S/.test(b)&&projectIdentity(a)===projectIdentity(b);
  }
  const revisionCode=e=>e.revision===e.sha256?.slice(0,12)?"":e.revision;
  const numberOrder={compare(a,b){
    const parts=s=>s.toLowerCase().match(/[0-9]+|[^0-9]+/g)||[];
    const left=parts(a),right=parts(b);
    for(let i=0;i<Math.min(left.length,right.length);i++){
      const x=left[i],y=right[i];
      if(x===y)continue;
      const n=/^[0-9]/.test(x),m=/^[0-9]/.test(y);
      if(n!==m)return n?-1:1;
      if(!n)return x<y?-1:1;
      const p=x.replace(/^0+/,""),q=y.replace(/^0+/,"");
      if(p!==q)return p.length-q.length||(p<q?-1:1);
    }
    return left.length-right.length;
  }};
  function compareEditions(a,b,byDate=false){
    const order=Number(a.sequence||0)-Number(b.sequence||0);
    if(order)return order;
    if(!byDate){
      const result=numberOrder.compare(revisionCode(a)||"",revisionCode(b)||"");
      if(result)return result;
    }
    const elapsed=(Date.parse(a.at)||0)-(Date.parse(b.at)||0);
    if(elapsed)return elapsed;
    const left=editionKey(a),right=editionKey(b);
    return left===right?0:left<right?-1:1;
  }
  function chronology(state){
    const editions=editionIndex(state.editions||[]), current=new Map(), byId=new Map();
    for(const e of state.events){
      if(e.parent){byId.set(e.id,byId.get(e.parent));continue;}
      if(e.module!=="Audit"||!e.id.startsWith("review-pdf:"))continue;
      let publication;
      try {publication=JSON.parse(e.id.slice(11))[4];}catch{continue;}
      const id=editionKey({...e,publication});
      if(!editions.has(id))editions.set(id,{...e,publication,number:e.document});
      byId.set(e.id,id);
    }
    // Choose one ordering policy per document, even for mixed numbering.
    const dated=new Set(),issues=new Map(),warnings=new Set();
    for(const e of editions.values()){
      if(!revisionCode(e))dated.add(e.number);
      const list=issues.get(e.number)||[];
      list.push(e);
      issues.set(e.number,list);
    }
    for(const [number,list] of issues){
      const byDate=dated.has(number);
      list.sort((a,b)=>compareEditions(b,a,byDate));
      const first=list[0],second=list[1];
      if(second&&first.sequence===second.sequence&&
         (byDate||!!first.sequence||!numberOrder.compare(revisionCode(first),revisionCode(second))))
        warnings.add(number);
      current.set(number,editionKey(first));
    }
    return {editions,byId,current,warnings};
  }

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
    exact(state,["schema","project","events",...("editions" in state?["editions"]:[])]);
    if("editions" in state)check(editionIndex(state.editions).size===state.editions.length);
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
    return packet(state.project,result,state.editions);
  }
  function merge(a,b) {
    validate(b);
    check(sameProject(a.project,b.project),"project");
    const result=append(a,b.events);
    const combined=editionIndex([...(a.editions||[]),...(b.editions||[])]);
    return packet(a.project,result.events,[...combined.values()]);
  }
  function select(state,allowed) {
    validate(state);
    check(typeof allowed !== "string");
    const tags = new Set(allowed);
    return packet(state.project,state.events.filter(row => tags.has(row.tag)),state.editions);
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
  // PDF offsets are anchors for reopening marks, including hand-drawn boxes.
  // Keep typed references such as grid coordinates visible.
  const displayLocator=row=>row.origin==="mention"&&row.page&&/^\d+$/.test(row.locator)&&
    /^(?:checked:)?(?:review-)?pdf:/.test(row.id)?"":row.locator;
  const displayRevision=e=>e.revision===e.sha256?.slice(0,12)?"":e.revision;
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
    const {editions,current,byId}=chronology(state);
    return Array.from(tips.values(),row=>{
      const id=byId.get(row.id),issue=editions.get(id);
      const historic=issue&&current.get(issue.number)!==id;
      return {...row,...(historic?{historic:true}:{}),conflict:count.get(roots.get(row.id))>1};
    });
  }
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
    }),state.editions);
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
    const registry = packet(validate(state).project,state.events.map(e => ({...e})),state.editions?.map(e=>({...e})));
    return {registry,sha256:await digest(registry)};
  }
  async function open(value) {
    exact(value,["registry","sha256"]);
    const result = await seal(value.registry);
    check(result.sha256 === value.sha256,"digest");
    return result.registry;
  }
  // Reversible tables for direct, disconnected exchange. Hash the ordered
  // business fields, including ancestry, before allowing an import preview.
  const columns=["tag","document","revision","page","locator","fragment","action","note","author","at","module","origin","sha256","id","parent"];
  const enHead=["Project","Tag","Document","Revision","Page","Location","Excerpt","Decision","Comment","Author","Time","Application","Source","Document SHA-256","Record ID","Previous record ID","Register SHA-256"];
  const ruHead=["Проект","Тег","Документ","Редакция","Страница","Место","Фрагмент","Решение","Комментарий","Автор","Время","Приложение","Источник","SHA-256 документа","Идентификатор записи","Предыдущая запись","SHA-256 реестра"];
  const labels={
    found:["Found","Найдено"],linked:["Linked","Связано"],confirm:["Confirmed","Подтверждено"],
    reject:["Rejected","Отклонено"],remove:["Removed","Удалено"],manual:["Manual","Вручную"],mention:["Mention","Упоминание"]
  };
  const labelFor=(k,ru)=>labels[k][ru?1:0];
  function csvRows(text) {
    const separator=text.startsWith('"Проект";')?";":",";
    const data=[];let row=[],i=0;
    while(i<text.length) {
      check(text[i++]==='"');
      let cell="";
      for(;;){
        const end=text.indexOf('"',i);
        check(end>=i);
        cell+=text.slice(i,end);i=end+1;
        if(text[i]!=='"')break;
        cell+='"';i++;
      }
      row.push(cell.startsWith("'")?cell.slice(1):cell);
      check(row.length<=enHead.length+3&&cell.length<=8193);
      if(text[i]===separator){i++;continue;}
      if(i<text.length){
        if(text[i]==="\r")i++;
        check(text[i++]==="\n");
      }
      data.push(row);row=[];
      check(data.length<=2*limit+1,"limit");
    }
    check(!row.length);return data;
  }
  const maxTableSize=64*1024*1024;
  function readZip(bytes){
    const decoder=new TextDecoder("utf-8",{fatal:true}),limit=maxTableSize;
        const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const short = offset => data.getUint16(offset, true);
        const long = offset => data.getUint32(offset, true);
        let end = bytes.length - 22;
        while (end >= Math.max(0, bytes.length - 65557) &&
               (long(end) !== 0x06054b50 || end + 22 + short(end + 20) !== bytes.length)) end--;
        if (end < 0 || end < bytes.length - 65557 || short(end + 4) || short(end + 6)) {
            throw new Error("INVALID_XLSX");
        }
        const entries = new Map();
        let offset = long(end + 16);
        for (let index = 0; index < short(end + 10); index++) {
            if (offset + 46 > end || long(offset) !== 0x02014b50) throw new Error("INVALID_XLSX");
            const length = short(offset + 28);
            const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + length));
            if (entries.has(name)) throw new Error("INVALID_XLSX");
            entries.set(name, {method: short(offset + 10), flags: short(offset + 8),
                               compressed: long(offset + 20), size: long(offset + 24),
                               local: long(offset + 42)});
            offset += 46 + length + short(offset + 30) + short(offset + 32);
        }
        async function readMember(name, consume) {
            const entry = entries.get(name);
            const max = consume && /^xl\/worksheets\/sheet[1-9][0-9]*\.xml$/.test(name) ? limit : limit;
            if (!entry || entry.size > max || entry.flags & 1 ||
                entry.local + 30 > bytes.length || long(entry.local) !== 0x04034b50) {
                throw new Error("INVALID_XLSX");
            }
            const start = entry.local + 30 + short(entry.local + 26) + short(entry.local + 28);
            if (start + entry.compressed > bytes.length) throw new Error("INVALID_XLSX");
            const payload = bytes.subarray(start, start + entry.compressed);
            if (entry.method === 0 && payload.length === entry.size) {
                if (!consume) return payload;
                for (let i = 0; i < payload.length; i += 65536) consume(payload.subarray(i, i + 65536));
                return;
            }
            if (entry.method !== 8) throw new Error("INVALID_XLSX");
            const reader = new Blob([payload]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
            const output = consume ? null : new Uint8Array(entry.size);
            let position = 0;
            try {
                while (true) {
                    const {value, done} = await reader.read();
                    if (done) break;
                    if (position + value.length > entry.size) throw new Error("INVALID_XLSX");
                    if (consume) consume(value);
                    else output.set(value, position);
                    position += value.length;
                }
            } finally {
                await reader.cancel();
            }
            if (position !== entry.size) throw new Error("INVALID_XLSX");
            return output;
        }
        readMember.size = name => entries.get(name)?.size;
        readMember.names=[...entries.keys()];
        return readMember;
    }

  async function openProject(bytes){
    check(bytes.byteLength<=maxTableSize,"limit");
    const read=readZip(bytes),decoder=new TextDecoder("utf-8",{fatal:true});
    const names=["manifest.json","register.json","tags.json","properties.json","standard.json"];
    check(read.names.length===names.length&&names.every(n=>read.names.includes(n)));
    check(names.reduce((sum,k)=>sum+read.size(k),0)<=maxTableSize,"limit");
    const parse=async name=>JSON.parse(decoder.decode(await read(name)));
    const manifest=await parse(names[0]);
    exact(manifest,["schema","project","checksums"]);
    check(manifest.schema==="edwall.project.v1");
    exact(manifest.checksums,names.slice(1));
    const data=[];
    for(const name of names.slice(1)){
      const value=await parse(name);
      check(await digest(value)===manifest.checksums[name],"digest");
      data.push(value);
    }
    const [sealed,tags,properties,standard]=data;
    const registry=await open(sealed);
    check(registry.project===manifest.project&&registry.events.every(e=>e.module!=="3D"),"project");
    const known=new Set(registry.events.map(e=>e.tag));
    check(Array.isArray(tags)&&tags.length===known.size&&tags.every(tag=>known.delete(tag)));
    check(Array.isArray(properties)&&properties.every(p=>p.project===registry.project)&&
      Array.isArray(standard)&&standard.every(p=>p.project===registry.project),"project");
    check(JSON.stringify(standard)===JSON.stringify(standardHistory(registry)),"digest");
    check(JSON.stringify(properties)===JSON.stringify(propertyHistory(registry)),"digest");
    return sealed;
  }
  const standardHistory=registry=>(registry.editions||[]).map(e=>({project:registry.project,
    document:e.document,revision:e.revision,publication:e.publication}));
  const propertyHistory=registry=>registry.events.filter(e=>!e.parent).map(e=>({
    project:registry.project,tag:e.tag,document:e.document,revision:e.revision,page:e.page,reference:e.locator,rule:e.note}));
  async function excelRows(bytes){
    const decoder=new TextDecoder("utf-8",{fatal:true});
    const limit=maxTableSize;
    const read=readZip(bytes);
    const xml=decoder.decode(await read("xl/worksheets/sheet1.xml"));
    check(!/<!DOCTYPE|<!ENTITY/i.test(xml));
    const doc=new DOMParser().parseFromString(xml,"application/xml");
    check(!doc.querySelector("parsererror")&&doc.documentElement.localName==="worksheet");
    const grid=doc.getElementsByTagNameNS("*","sheetData");
    check(grid.length===1);
    const records=[];
    for(const row of grid[0].children){
      check(row.localName==="row"&&Number(row.getAttribute("r"))===records.length+1);
      const cells=[];
      for(const cell of row.children){
        check(cell.localName==="c"&&cell.getAttribute("t")==="inlineStr"&&cell.children.length===1&&
          cell.firstElementChild?.localName==="is"&&cell.getAttribute("r")===String.fromCharCode(65+cells.length)+(records.length+1));
        const inline=cell.firstElementChild;
        check(inline.children.length===1&&inline.firstElementChild.localName==="t"&&!inline.firstElementChild.children.length);
        cells.push(inline.textContent.replace(/_x005F_(?=x[0-9a-f]{4}_)/gi,"_"));
      }
      records.push(cells);
    }
    return records;
  }
  function exchangeHead(ru){
    const header=ru?ruHead:enHead;
    return [...header.slice(0,-1),...(ru?["Код проекта","Версия формата","Порядок выпуска"]:["Project ID","Format version","Issue order"]),header.at(-1)];
  }
  async function readTransfer(file) {
    const bytes=new Uint8Array(await file.arrayBuffer());
    const text=()=>new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    if(/\.zip$/i.test(file.name))return openProject(bytes);
    if(!/\.(csv|xlsx)$/i.test(file.name))return JSON.parse(text());
    check(bytes.length<=maxTableSize,"limit");
    const rows=/\.xlsx$/i.test(file.name)?await excelRows(bytes):csvRows(text());
    check(rows.length>=2&&rows.length<=2*limit+1);
    const header=rows.shift(),ru=header[0]===ruHead[0];
    const modern=header.length===enHead.length+3;
    check(JSON.stringify(header)===JSON.stringify(modern?exchangeHead(ru):ru?ruHead:enHead));
    const project=rows[0][0],checksum=rows[0].at(-1);
    const editions=[];
    const events=rows.map(row=>{
      if(modern){
        check(row[16]===projectIdentity(project)&&row[17]==="2","project");
        check(!row[18]||row[7]===(ru?"Редакция":"Revision"));
      }
      if(row[7]===(ru?"Редакция":"Revision")){
        check(row.length===header.length&&row[0]===project&&row.at(-1)===checksum&&row[11]==="Audit"&&
          [1,4,6,8,12,15].every(i=>row[i]===""));
        editions.push({document:row[2],revision:row[3],sha256:row[13],publication:row[14],at:row[10],author:row[9],number:row[5],...(modern&&row[18]?{sequence:row[18]}:{})});
        return null;
      }
      check(row.length===header.length&&row[0]===project&&row.at(-1)===checksum);
      const event={};
      columns.forEach((key,i)=>{
        let value=row[i+1];
        if(key==="page"){check(value===""||/^[1-9][0-9]*$/.test(value));value=value===""?null:Number(value);}
        if(key==="action"||key==="origin")value=Object.keys(labels).find(k=>labelFor(k,ru)===value);
        event[key]=value;
      });
      return event;
    }).filter(Boolean);
    const result=packet(project,events,editions);
    check(events.every(e=>e.module!=="3D"));
    check(await digest(result)===checksum,"digest");
    return {registry:result,sha256:checksum};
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
  function projectPicker(host,name,connection,ru){
    const select=document.createElement("select"),label=document.createElement("label");
    label.textContent=ru?"Проект ":"Project ";
    const current=connection?.id||"";
    select.append(new Option([name,connection?.scope].filter(Boolean).join(" · "),current));
    const targets=new Map();
    for(const entry of connection?.projects||[]){
      if(entry.id===current)continue;
      const url=new URL(entry.url);
      if(url.protocol!=="https:"&&!(url.protocol==="http:"&&url.hostname==="127.0.0.1"))continue;
      targets.set(entry.id,url.href);
      select.append(new Option(entry.project+" · "+entry.scope,entry.id));
    }
    select.onchange=()=>{
      const target=targets.get(select.value);
      select.value=current;
      if(target)location.assign(target);
    };
    label.append(select);host.append(label);
    return select;
  }
  function makeDossiers(){
  const field=(v,limit)=>typeof v==="string"&&v.length>0&&v.length<=limit;
  function compile(rule) {
    const expr=rule.expression;
    if (!field(expr,240) || expr[0]!=="^" || !expr.endsWith("$") || (rule.limitation && rule.limitation!=="\\N") ||
        (rule.dialect && rule.dialect!=="ECMAScript") || (rule.match_mode && rule.match_mode!=="full")) return null;
    const insensitive=[false,"false",0].includes(rule.case_sensitive);
    const sequence=[];
    let source=expr.slice(1,-1),min=0;
    while(source) {
      const atom=/^(\[[\p{L}\p{N}_\-.\/:]+\]|\\[dws.\-\/:_]|[\p{L}\p{N}_\-/:])(\?|\+|\*|\{(\d{1,3})(?:,(\d{0,3}))?\})?/u.exec(source);
      if (!atom) return null;
      const lower=["?","*"].includes(atom[2])?0:Number(atom[3]||1);
      const upper=atom[4]==="" || ["+","*"].includes(atom[2])?128:Number(atom[4]||atom[3]||1);
      if (upper<lower || upper>128 || !upper || sequence.length+upper>512) return null;
      let re;
      // The token above is exactly one literal, escape or flat character class.
      try {re=new RegExp("^(?:"+atom[1]+")$",insensitive?"iu":"u");} catch {return null;}
      for(let j=0;j<upper;j++) sequence.push({re,optional:j>=lower});
      min+=lower;
      source=source.slice(atom[0].length);
    }
    if(!min || min>128) return null;
    return {min,max:sequence.length,sequence};
  }
  function distance(word,rule,cap) {
    if(word.length<rule.min-cap || word.length>rule.max+cap) return cap+1;
    let a=new Uint16Array(word.length+1),b=new Uint16Array(a.length);
    for(let i=0;i<a.length;i++)a[i]=i;
    for(const {re,optional} of rule.sequence) {
      const cost=optional?0:1;
      b[0]=a[0]+cost;
      let best=b[0];
      for(let i=1;i<a.length;i++) {
        b[i]=Math.min(a[i]+cost,b[i-1]+1,a[i-1]+Number(!re.test(word[i-1])));
        if(b[i]<best)best=b[i];
      }
      if(best>cap)return best;
      [a,b]=[b,a];
    }
    return a[word.length];
  }
  // This is a read-only projection. No proof or decision is copied to another
  // document or revision. Absent sources stay unknown until a snapshot arrives.
  function dossier(state,sources={}){
    const map=new Map(),byObject=new Map();
    function get(tag){
      if(!map.has(tag))map.set(tag,{tag,links:[],history:[],attributes:[],issues:[],rules:[],required:[],missing:[],aliases:[]});
      return map.get(tag);
    }
    const std=sources.Standard?.data,model=sources["3D"]?.data,delivery=sources.Handover?.data;
    const rules=std?.rules;
    const timeline=chronology(state);
    for(const e of state.events)get(e.tag).history.push(e);
    for(const row of rows(state)){
      const p=get(row.tag),edition=timeline.editions.get(timeline.byId.get(row.id));
      p.links.push({...row,number:edition?.number||row.document,publication:edition?.publication});
    }
    for(const asset of model?.records||[]){
      const p=get(asset.tag);
      p.model=asset;
      p.attributes.push(...(asset.properties||[]).map(a=>({...a,source:"3D"})));
      for(const id of asset.ids){
        if(!byObject.has(id))byObject.set(id,new Set());
        byObject.get(id).add(p.tag);
      }
    }
    for(const tag of delivery?.tags||[])get(tag).delivery=true;
    for(const entry of delivery?.entries||[]){
      const p=get(entry.tag);
      p.classId=entry.classId;p.retired=entry.retired;
      p.attributes.push(...entry.properties.map(a=>({...a,source:"Handover"})));
    }
    const classes=new Map((rules?.classes||[]).map(c=>[c.id,c]));
    const requirements=new Map();
    for(const att of rules?.required||[]){
      if(!requirements.has(att.classId))requirements.set(att.classId,[]);
      requirements.get(att.classId).push(att);
    }
    const masks=(rules?.masks||[]).map(m=>({...m,rule:compile(m)})).filter(m=>m.rule);
    for(const p of map.values()){
      const add=(en,ru)=>p.issues.push([en,ru]);
      const active=p.links.filter(e=>!e.historic&&e.action!=="remove"&&e.module!=="3D");
      const approved=active.filter(e=>!e.conflict&&e.action==="confirm");
      if(active.length&&model&&!p.model)add("Missing from model","Нет в модели");
      if(p.model&&delivery&&!p.delivery)add("Missing from delivery register","Нет в реестре передачи");
      if(p.model&&p.model.ids.length>1)add("Several model objects","Несколько объектов модели");
      if(p.model)for(const id of p.model.ids)for(const code of byObject.get(id))
        if(code!==p.tag&&!p.aliases.includes(code))p.aliases.push(code);
      if(p.aliases.length)add("Object has other tags","У объекта есть другие обозначения");
      if(p.retired&&active.length)add("Document refers to a retired asset","Ссылка на выведенное оборудование");
      if(active.some(r=>r.conflict))add("Conflicting decisions","Противоречивые решения");
      if(active.some(r=>r.action==="reject"))add("Review remarks","Есть замечания");
      if((p.model||p.delivery)&&!approved.length)add("No current approved link","Нет подтверждённой связи в действующей редакции");
      if(rules&&active.some(e=>e.publication&&e.publication!==rules.publication))
        add("Recheck after Standard change","Перепроверить после изменения Standard");
      p.standard=std?.revision;
      p.deliveryRevision=delivery?.revision;
      p.className=classes.get(p.classId)?.name||p.classId;
      if(p.tag.length<=128)for(const m of masks){
        if(p.tag.length<m.rule.min||p.tag.length>m.rule.max||distance(p.tag,m.rule,0))continue;
        p.rules.push({code:classes.get(m.classId)?.code||m.classId,expression:m.expression,classId:m.classId});
      }
      if(p.classId&&p.rules.length&&!p.rules.some(m=>m.classId===p.classId))
        add("Matches another class","Соответствует маске другого класса");
      const values=new Map();
      const norm=v=>String(v).trim().toLowerCase();
      for(const att of p.attributes){
        if(!String(att.value??"").trim())continue;
        const key=norm(att.attributeId);
        if(!values.has(key))values.set(key,new Set());
        values.get(key).add(norm(att.value)+" "+norm(att.unit||""));
      }
      if([...values.values()].some(v=>v.size>1))add("Inconsistent values or units","Расхождение значений или единиц");
      const ids=p.classId?[p.classId]:[...new Set(p.rules.map(m=>m.classId))];
      if(ids.length===1)p.required=requirements.get(ids[0])||[];
      p.missing=p.required.filter(a=>!values.has(norm(a.id))&&!values.has(norm(a.name)));
      if(p.missing.length)add("Missing required properties","Не заполнены обязательные характеристики");
      p.ready=!!p.delivery&&!!approved.length&&!p.issues.length&&!!rules&&!!p.model;
    }
    return map;
  }
  function showDossier(target,p,ru,go={}){
    const tr=(en,local)=>ru?local:en;
    target.replaceChildren();
    const line=(title,values)=>{
      const div=document.createElement("p"),b=document.createElement("strong");
      b.textContent=title+"  ";div.append(b,values.filter(x=>x!==null&&x!==undefined&&x!=="").join(" · ")||"—");
      target.append(div);return div;
    };
    const action=(node,text,fn)=>{
      const b=document.createElement("button");b.type="button";b.textContent=text;b.onclick=fn;node.append(" ",b);
    };
    const a=p.model;
    const head=line(p.tag,[a?.name,p.className,a?.class,a?.system,a?.storey]);
    if(a&&go.model)action(head,tr("Show in 3D","Показать в 3D"),()=>go.model(p.tag));
    line("3D",[...(a?.ids||[]),...p.aliases]);
    line("Standard",[p.standard,...p.rules.map(r=>r.code+" "+r.expression)]);
    if(p.required.length)line(tr("Required","Обязательные"),p.required.map(r=>r.name+(r.stage?" · "+r.stage:"")));
    for(const v of p.attributes)line(v.attributeId,[v.value,v.unit,v.source]);
    if(p.missing.length)line(tr("Missing","Не заполнено"),p.missing.map(r=>r.name));
    line("Handover",[p.deliveryRevision,p.ready?tr("Checks passed","Сверка пройдена"):
      p.delivery?tr("Check readiness","Проверьте готовность"):tr("No delivery record","Нет записи о передаче")]);
    for(const reason of p.issues)line("⚠",[reason[Number(ru)]]);
    for(const e of p.links){
      const node=line(e.number,[displayRevision(e)||tr("Unnumbered revision","Редакция без номера"),e.number!==e.document?e.document:"",e.page?tr("p. ","стр. ")+e.page:"",
        e.historic?tr("Earlier revision","Предыдущая ревизия"):"",e.note]);
      if(go.pdf&&e.page)action(node,tr("Open page","Открыть страницу"),()=>go.pdf(e));
    }
    const actions={confirm:["Accepted","Принято"],reject:["Rejected","Отклонено"],remove:["Removed","Удалено"],
      found:["Found","Найдено"],linked:["Linked","Связано"]};
    const history=document.createElement("details"),summary=document.createElement("summary");
    summary.textContent=tr("Decision history","История решений")+" · "+p.history.length;
    history.append(summary);
    for(const e of p.history){
      const row=document.createElement("p");
      row.textContent=[e.document,displayRevision(e),e.module,e.at,e.author,actions[e.action]?.[Number(ru)],e.note].filter(Boolean).join(" · ");
      history.append(row);
    }
    target.append(history);
  }
  function catalogPanel(parent,load,ru,go={}){
    const panel=document.createElement("details"),summary=document.createElement("summary");
    const tr=(en,local)=>ru?local:en;
    summary.textContent=tr("Tag passports and checks","Паспорта тегов и сверка");
    panel.append(summary);parent.append(panel);
    panel.ontoggle=()=>{
      if(!panel.open)return;
      const map=load(),search=document.createElement("input"),toggle=document.createElement("input");
      const filter=document.createElement("label"),list=document.createElement("div"),detail=document.createElement("div");
      search.placeholder=tr("Search by tag","Поиск по тегу");search.type="search";search.setAttribute("aria-label",search.placeholder);
      toggle.type="checkbox";filter.append(toggle,tr(" With issues"," С замечаниями"));
      const entries=Array.from(map.values());
      summary.textContent=tr("Tag passports and checks","Паспорта тегов и сверка")+" · "+entries.length+" · ⚠ "+entries.filter(p=>p.issues.length).length;
      const render=()=>{
        list.replaceChildren();detail.replaceChildren();
        for(const p of entries.filter(p=>(!toggle.checked||p.issues.length)&&p.tag.toLowerCase().includes(search.value.trim().toLowerCase())).slice(0,50)){
          const b=document.createElement("button");b.type="button";b.textContent=p.tag+(p.issues.length?" ⚠ "+p.issues.length:"");
          b.onclick=()=>showDossier(detail,p,ru,go);list.append(b," ");
        }
        if(!list.childElementCount)list.textContent=tr("No matches","Совпадений нет");
      };
      search.oninput=toggle.onchange=render;render();
      panel.replaceChildren(summary,search,filter,list,detail);
    };
  }

    return {dossier,showDossier,catalogPanel};
  }
  const passports=makeDossiers();
  function mount(options) {
    let cached;
    const getPassports=()=>cached??=passports.dossier(state||empty("Project"),options.sources?.()||{});
    const localLanguage=()=>options.language?.()==="ru";
    const go={model:options.model?tag=>{dialog.close();options.model(tag);}:null,
      pdf:options.pdf?row=>{dialog.close();options.pdf(row);}:null};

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
    let issueFilter="";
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
      const passport=el("details"),summary=el("summary",localLanguage()?"Паспорт тега":"Tag passport"),body=el("div");
      passport.append(summary,body);
      passport.ontoggle=()=>{if(passport.open)passports.showDossier(body,getPassports().get(row.tag),localLanguage(),go);};
      item.append(passport);
      const meta = [displayRevision(row) ? t("revision") + " " + displayRevision(row) : "",row.page ? t("page") + " " + row.page : "",
        displayLocator(row),row.module,row.author].filter(Boolean);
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
        body = await readTransfer(file);
      } catch { throw new Error("invalid"); }
      const incoming = await open(body);
      check(incoming.events.every(event => event.module === "Audit"),"invalid");
      fresh(token);
      const next = state ? merge(state,incoming) : incoming;
      const targetProject=state?.project;
      const legacy=projectIdentity(incoming.project)===incoming.project;
      if (next.events.length === state?.events.length&&next.editions?.length===state?.editions?.length) return announce("same");
      top(t("importLabel"));
      content.append(el("p",t("review")));
      if(legacy)content.append(el("p",localLanguage()?
        "У файла нет отдельного кода проекта. Проверьте полное название и подтвердите привязку перед загрузкой.":
        "This file uses the project name only. Verify the full name and confirm the destination before importing.","warn"));
      const added=next.events.length-(state?.events.length||0);
      const revisions=(next.editions?.length||0)-(state?.editions?.length||0);
      const preview=localLanguage()?["Новые записи","Новые ревизии","Конфликты"]:["New records","New revisions","Conflicts"];
      content.append(el("p",preview[0]+" · "+added+"    "+preview[1]+" · "+revisions+"    "+preview[2]+" · "+
        rows(next).filter(r=>r.conflict).length));
      info(content,[["project",incoming.project],["events",incoming.events.length],["SHA-256",body.sha256]]);
      content.append(group(button(t("load"),() => run(tk => {check(targetProject===get()?.project,"changed");return update(next,tk);}),"primary"),button(t("cancel"),list)));
    }
    function list() {
      announce("");
      content.replaceChildren();
      dialog.scrollTop = 0;
      const toolbar = group();
      if (!ro()) {
        const file = field("file");
        file.accept = ".json,.xlsx,.csv,.zip,application/json";
        file.hidden = true;
        file.onchange = () => {
          const selected = file.files[0];
          file.value = "";
          if (selected) run(token => upload(selected,token));
        };
        toolbar.append(button(t("load"),() => file.click()),file);
      }
      const hub=options.hub?.();
      if(!hub&&!ro()&&options.exportModel){
        const ru=options.language?.()==="ru";
        for(const ext of ["xlsx","csv"]){
          const label=(ru?"Теги модели для Audit · ":"Model tags for Audit · ")+(ext==="csv"?"CSV":"Excel");
          toolbar.append(button(label,()=>run(()=>options.exportModel(ext))));
        }
      }
      if(hub){
        const ru=options.language?.()==="ru";
        content.append(el("p",hub.online?(ru?"Связи из Audit через Hub":"Audit links via Hub"):
            (ru?"Hub недоступен. Показаны сохранённые связи.":"Hub offline. Showing saved links.")));
      }else content.append(el("p",options.language?.() === "ru"
        ? "Документы и связи остаются в этом проекте 3D. Для нормоконтроля загрузите оригинал в Audit. Здесь можно открыть реестр из Audit."
        : "Documents and links stay in this 3D project. Start document review in Audit with the original file. You can load its register here."));
      if (state) content.append(el("strong",t("project") + " · " + state.project));
      if(!options.connected){
        const ru=localLanguage();
        const hint=el("details");
        hint.append(el("summary",ru?"Код проекта для обмена":"Project ID for exchange"),
          el("p",ru?"Задайте одинаковый уникальный код в начале названия во всех приложениях, например [N-01] Станция. При переименовании сохраняйте код. Без кода сверяется полное название, используйте уникальные названия.":"Start the project name with the same unique code in all applications, for example [N-01] Station. Keep the code when renaming. Without a code use a unique exact name."));
        content.append(hint);
      }
      content.append(toolbar);
      if(state&&options.hub?.())projectPicker(content,state.project,options.hub(),localLanguage());
      cached=null;
      if(state)passports.catalogPanel(content,getPassports,localLanguage(),go);
      if (!state?.editions?.length && !state?.events.length && !auditTag) {
        content.append(el("p",t("empty")));
        return;
      }
      // Only show histories that started in Audit, never a local attachment
      // or an older 3D mention with a later decision from a different module.
      const timeline=chronology(state);
      if(timeline.editions.size){
        const ru=options.language?.()==="ru",pick=el("select");
        pick.append(new Option(ru?"Последние редакции":"Latest revisions",""),new Option(ru?"Все редакции":"All revisions","*"));
        pick.setAttribute("aria-label",ru?"Редакция документа":"Document revision");
        if(timeline.warnings.size){
          content.append(el("p",(ru?"Проверьте порядок выпуска в Audit. При неоднозначной нумерации учитывается дата. ":"Check issue order in Audit. Ambiguous revision numbers use the date. ")+[...timeline.warnings].join(", "),"warn"));
        }
        const titles=new Map();
        for(const [id,e] of timeline.editions){
          const title=[e.number,e.sequence?(ru?"Выпуск ":"Issue ")+e.sequence:"",displayRevision(e)||(ru?"Без номера":"Unnumbered"),e.document!==e.number?e.document:"",
            new Date(e.at).toLocaleString(ru?"ru-RU":"en-GB")].filter(Boolean).join(" · ");
          const num=(titles.get(title)||0)+1;
          titles.set(title,num);
          pick.append(new Option(num===1?title:title+(ru?" · Вариант ":" · Variant ")+num,id));
        }
        if(issueFilter!=="*"&&!timeline.editions.has(issueFilter))issueFilter="";
        pick.value=issueFilter;
        pick.onchange=()=>{issueFilter=pick.value;offset=0;list();};
        content.append(label(ru?"Редакция документа":"Document revision",pick));
      }else issueFilter="";
      const allRows = rows(state).reverse().filter(row=>issueFilter==="*"||
        (issueFilter?timeline.byId.get(row.id)===issueFilter:!row.historic));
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
    dialog.addEventListener("close",() => {
      if (!dialog.open) {
        clear();
        options.onVisibilityChange?.(false);
      }
    });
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
      if (!dialog.open) {
        dialog.showModal();
        options.onVisibilityChange?.(true);
      }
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
    return {show,refresh,destroy,isOpen:()=>dialog.open};
  }
  global.EDWallLinks = Object.freeze({...passports,projectPicker,compareEditions,projectIdentity,sameProject,empty,validate,merge,select,forHandover,rows,add,addMany,decide,history,seal,open,readTransfer,mount});
})(globalThis);
