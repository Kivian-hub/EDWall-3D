import {
  decodePackedJson,
  formatTranslation,
  LANGUAGE_STORAGE_KEY,
  readStoredLanguage
} from './locale-core.js';
import { legacyWords as packedLegacyWords } from './locales/packed.js';
import './language.css';
import { launchOption } from './portable-launch.js';

const words = decodePackedJson(packedLegacyWords);

// Key-based translations use src/locales/{en,ru}.json via t(key, vars) / data-i18n.
// Legacy text-node translation handles static RU HTML and older modules without rewriting data values.
const key = LANGUAGE_STORAGE_KEY;
const labels = ['title','aria-label','placeholder','alt','data-caption','data-rail-caption','data-mobile-label','data-short-label','data-compact-label','aria-description','data-query'];
const exclude = 'script,style,template,svg,textarea,code,pre,kbd:not([data-i18n]),[contenteditable=true],[translate=no],.tag-row>button,.set-button,.nwd-label button,#tag-card h2,#tag-card h3,#tag-card .ifc-name,#tag-card dd:not([data-i18n]),#excel-sheet option,#excel-tag-column option:not([value=""]),#excel-sheet-table thead th:not(:first-child),[data-sheet-tag],.sheet-nwd-object,.attribute-value,#model-name:not([data-i18n]),.excel-grid tbody td,.excel-grid thead th,#active-project option[translate=no]';
const original = new WeakMap();
const languageListeners = new Set();
let language = launchOption('lang', ['en', 'ru']) ?? readStoredLanguage();
function read() { return readStoredLanguage(); }
export function currentLanguage() { return language; }

export function t(translationKey, vars) {
  return formatTranslation(translationKey, language, vars);
}

export function onLanguageChange(listener) {
  languageListeners.add(listener);
  return () => languageListeners.delete(listener);
}

function setNodeI18nAttr(el, attrName, translationKey, vars) {
  el.setAttribute('data-i18n-' + attrName, translationKey);
  if (vars) el.setAttribute('data-i18n-' + attrName + '-vars', JSON.stringify(vars));
  else el.removeAttribute('data-i18n-' + attrName + '-vars');
  el.setAttribute(attrName, t(translationKey, vars));
  return el;
}

export function setI18nText(el, translationKey, vars) {
  el.setAttribute('data-i18n', translationKey);
  if (vars) el.setAttribute('data-i18n-vars', JSON.stringify(vars));
  else el.removeAttribute('data-i18n-vars');
  el.textContent = t(translationKey, vars);
  return el;
}

export function setI18nTitle(el, translationKey, vars) {
  return setNodeI18nAttr(el, 'title', translationKey, vars);
}

export function setI18nAriaLabel(el, translationKey, vars) {
  return setNodeI18nAttr(el, 'aria-label', translationKey, vars);
}

export function setI18nPlaceholder(el, translationKey, vars) {
  return setNodeI18nAttr(el, 'placeholder', translationKey, vars);
}

function parseVars(raw) {
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { return undefined; }
}

function applyDeclarativeKeys(root) {
  if (!root || root.nodeType !== 1) return;
  const applyElement = (el) => {
    const keyName = el.getAttribute('data-i18n');
    if (keyName && keyName !== 'exact') {
      const next = t(keyName, parseVars(el.getAttribute('data-i18n-vars')));
      if (el.textContent !== next) el.textContent = next;
    }
    for (const attrName of ['title', 'aria-label', 'placeholder']) {
      const attrKey = el.getAttribute('data-i18n-' + attrName);
      if (!attrKey) continue;
      const next = t(attrKey, parseVars(el.getAttribute('data-i18n-' + attrName + '-vars')));
      if (el.getAttribute(attrName) !== next) el.setAttribute(attrName, next);
    }
  };
  applyElement(root);
  root.querySelectorAll?.('[data-i18n], [data-i18n-title], [data-i18n-aria-label], [data-i18n-placeholder]').forEach(applyElement);
}
const phrases = new Map();
for(const phrase of Object.keys(words).sort((a,b)=>b.length-a.length)){
  if(!/^[А-ЯЁа-яё]/.test(phrase) || phrase.length<2) continue;
  const bucket=phrases.get(phrase[0])||[];
  bucket.push(phrase);
  phrases.set(phrase[0],bucket);
}
const navisworksHintPhrases = Object.keys(words)
  .filter((phrase) => phrase.startsWith('Встроенный парсер не смог прочитать эту модель Navisworks'))
  .sort((a, b) => b.length - a.length);
const patterns=[
  [/^В кадре ([\d\s]+) объект(?:а|ов)?$/, n=>n.trim()+' objects in view'],
  [/^Подсвечено (.+?) из (.+)$/, (a,b)=>'Highlighted '+a+' of '+b],
  [/^Выбрать тег (.+)$/, code=>'Select tag '+code],
  [/^Выбрать группу (.+)$/, name=>'Select group '+(words[name]||name)],
  [/^Найдено (.+?) · на модели (.+)$/, (a,b)=>'Found '+a+' · in model '+b],
  [/^Продолжить работу с «(.+)»$/, name=>'Resume “'+name+'”'],
  [/^Папка · (.+)$/, name=>'Folder · '+name],
  [/^Поле для (.+)$/, name=>'Field for '+name],
  [/^Опубликовать снимок «(.+)» №(\d+)\?$/, (name, rev)=>'Publish snapshot “'+name+'” #'+rev+'?'],
  [/^Столбцы — (.+)$/, cols=>'Columns — '+cols],
  [/^(\d+) м$/, n=>n+' m'],
  [/^Расстояние: ([\d\s.,]+) м$/, n=>'Distance: '+n.replace(',','.')+' m'],
  [/^QR-бирка · (.+)$/, code=>'QR label · '+code],
  [/^Узлы NWD · (.+)$/, rest=>'NWD nodes · '+english(rest)],
  [/^Узлы и свойства NWD · (.+)$/, rest=>'NWD nodes and properties · '+english(rest)],
  [/^Не удалось открыть EDWall-3D · (.+)$/, msg=>'Could not open EDWall-3D · '+english(msg)],
  [/^Сохранено в Metabase · (.+)$/, name=>'Saved to Metabase · '+name],
  [/^Выгружено в Excel: (\d+) узлов NWD$/, n=>'Exported to Excel: '+n+' NWD nodes'],
  [/^Выгружено в Excel: (\d+)$/, n=>'Exported to Excel: '+n],
  [/^Включено (\d+) из (\d+)$/, (a,b)=>'Enabled '+a+' of '+b],
  [/^Элементы (.+)$/, rest=>rest.replace(' и ',' and ')+' elements'],
  [/^Связать с (.+)$/, rest=>'Link to '+(rest==='моделью'?'model':rest.replace(' и ',' and '))],
  [/^Подготовка геометрии на компьютере… (\d+) с$/, n=>'Preparing geometry locally… '+n+' s'],
  [/^Сменить ракурс камеры: (.+)$/, v=>'Switch camera view: '+english(v)],
  [/^([\d.,]+)\s*(Б|КБ|МБ|ГБ)$/, (n,u)=>n+' '+({ 'Б':'B', 'КБ':'KB', 'МБ':'MB', 'ГБ':'GB' }[u]||u)],
  [/^Показать на модели (.+)$/, code=>'Show '+code+' on model'],
  [/^Открыть карточку (.+)$/, code=>'Open card '+code],
  [/^Отметить тег (.+) для окраски$/, code=>'Select tag '+code+' for coloring'],
  [/^Столбец ([A-Z]+)$/, col=>'Column '+col],
  [/^Фильтр столбца (.+)$/, col=>'Column filter: '+col],
  [/^·\s*напр\.\s*(.+)$/, s=>'· e.g. '+s],
  [/^(.+?) \((\d+%)\s*·\s*напр\.\s*(.+)\)$/, (label,pct,ex)=>english(label)+' ('+pct+' · e.g. '+ex+')'],
  [/^В реестре: (\d+) тегов · В загруженной 3D-модели: (\d+) элементов с метаданными\.$/, (a,b)=>`In register: ${a} tags · In loaded 3D model: ${b} elements with metadata.`],
  [/^Теги без привязки к 3D \((\d+)\)$/, n=>`Tags without 3D link (${n})`],
  [/^Сеть \((\d+)\): Wi-Fi QR-коды и резервная копия$/, n=>`Network (${n}): Wi-Fi QR codes and backup`],
  [/^Элементов в A — (\d+), в B — (\d+)\. Тегов с сохранёнными связями — (\d+), к проверке — (\d+)\.$/, (a,b,r,d)=>`Elements in A — ${a}, in B — ${b}. Tags with saved links — ${r}, to review — ${d}.`],
  [/^Элементов в A — (\d+), в B — (\d+)$/, (a,b)=>`Elements in A — ${a}, in B — ${b}`],
  [/^Текущая модель\. Тегов с геометрией — (\d+), без геометрии — (\d+)\.$/, (l,m)=>`Current model. Tags with geometry — ${l}, without geometry — ${m}.`],
  [/^3D без тега \((.+)\)$/, cls=>`3D without tag (${cls})`],
  [/^Копия не создана\.\s*(.+)$/, m=>'Backup not created. '+english(m)],
  [/^Сохранено прежнее состояние\.\s*(.*)$/, r=>'Previous state preserved.'+(r?' '+english(r):'')],
  [/^Не удалось открыть адрес ([^ ]+)\. Проверьте подключение к сети\.$/, addr=>`Failed to open address ${addr}. Check your network connection.`],
  [/^Удалить файл «(.+)» и его листы \((\d+)\)\?$/, (name,n)=>`Delete file “${name}” and its sheets (${n})?`],
  [/^Ошибка открытия базы:\s*(.+)$/, m=>'Failed to open database: '+english(m)],
  [/^Модель Navisworks слишком крупная для EDWall-3D: ≈(\d+) млн треугольников и ([\d\s,]+) записей геометрии \(лимит — (\d+) млн треугольников\)\.(.*)$/, (t,r,l,rest)=>`Navisworks model is too large for EDWall-3D: ~${t}M triangles and ${r.replace(/\s/g,',')} geometry records (limit: ${l}M triangles).`+english(rest)],
  [/^Не удалось запустить конвертер NwcIO:\s*(.+)$/, m=>'Failed to start NwcIO converter: '+english(m)],
  [/^Конвертер NwcIO превысил лимит времени \((\d+) мин\) и был остановлен\.$/, m=>`NwcIO converter timed out (${m} min) and was stopped.`],
  [/^Конвертер NwcIO:\s*(.+)$/, m=>'NwcIO converter: '+english(m)],
  [/^(.+?) · строка 1\. Ожидаются поля (.+)$/, (t,f)=>`${t} · row 1. Expected columns: ${f}`],
  [/^(.+?) · package_id — ожидался (.+)$/, (t,v)=>`${t} · package_id — expected ${v}`],
  [/^Перезаписать привязки GlobalId для (\d+) тегов по ревизии B\?$/, n=>`Overwrite GlobalId links for ${n} tags from revision B?`],
  [/^Не удалось открыть модель: (.+)$/, m=>'Failed to open model: '+english(m)],
  [/^Не удалось открыть NWD\. (.+)$/, m=>'Failed to open NWD. '+english(m)],
  [/^Не удалось разобрать модель Navisworks: (.+)$/, m=>`Failed to parse Navisworks model: ${english(m)}`],
  [/^Автопривязка к 3D: связано тегов — (\d+) \((\d+) объектов\)$/, (a,b)=>`Auto-linked to 3D: ${a} tags (${b} objects)`],
  [/^Импорт завершён: автопривязано к 3D — (\d+) из (\d+)$/, (a,b)=>`Import complete: auto-linked to 3D — ${a} of ${b}`],
  [/^Удалить модель «(.+)» с диска\? Восстановить файл после удаления нельзя\.$/, n=>`Delete model “${n}” from disk? This cannot be undone.`],
  [/^Привязка атрибутов (.+) к (.+)…$/, (a,b)=>`Linking attributes ${a} to ${b}…`],
  [/^Атрибуты ATT привязаны к «(.+)»$/, n=>`ATT attributes linked to “${n}”`],
  [/^Не найдена RVM-модель с именем «(.+)»\. Нажмите «\+ ATT» на нужном слое\.$/, n=>`No RVM model named “${n}” found. Click “+ ATT” on the target layer.`],
  [/^Текущий выбор · тегов (\d+) · узлов NWD (\d+)$/, (a,b)=>`Current selection · ${a} tags · ${b} NWD nodes`],
  [/^Диск: модели (.+) · кэш (.+)$/, (a,b)=>`Disk: models ${english(a)} · cache ${english(b)}`],
  [/^Восстановить последний снимок \(«(.+)»\)$/, n=>`Restore latest snapshot (“${n}”)`],
  [/^Новый проект · (.+)$/, rest=>`New project · ${english(rest)}`],
  [/^Свойства модели (IFC|NWD|RVM) \((\d+)\)$/, (fmt,n)=>`${fmt} model properties (${n})`],
  [/^\+ ещё (\d+)$/, n=>`+${n} more`],
  [/^Строки без привязки к тегу и 3D · (.+)$/, rest=>`Unlinked rows · ${rest}`],
  [/^Теги · (\d+) · с 3D (\d+) · без 3D (\d+) · связь не проверена (\d+)(.*)$/, (t,l,m,u,rest)=>`Tags · ${t} · linked to 3D: ${l} · without 3D: ${m} · unverified: ${u}`+(rest?' · '+english(rest.replace(/^\s*·\s*/,'')):'')],
  [/^Строки без привязки к тегу и 3D$/, ()=>'Rows not linked to a tag or 3D'],
  [/^(\d+(?:[.,]\d+)?)\s*с$/, n=>n.replace(',','.')+' s']
];
export function translateText(value){
  return language==='en'?english(String(value)):String(value);
}
export function english(value){
  value=String(value);
  if(!/[А-Яа-яЁё]/.test(value)) return value;
  // A worker error can embed the complete NwcIO guidance in a larger sentence.
  // Translate that known sentence before applying the surrounding error pattern.
  for (const phrase of navisworksHintPhrases) {
    if (value.includes(phrase)) value=value.split(phrase).join(words[phrase]);
  }
  if(!/[А-Яа-яЁё]/.test(value)) return value;
  const text=value.trim().replace(/\s+/g,' ');
  let output=Object.hasOwn(words,text)?words[text]:null;
  if(!output) for(const [re,format] of patterns){
    const match=text.match(re);
    if(match){output=format(...match.slice(1));break}
  }
  if(!output && text.includes(' · '))output=text.split(' · ').map(english).join(' · ');
  if(!output){
    // Localize phrases around counters, preserving quoted filenames and identifiers.
    output=text.replace(/«[^»]*»|[А-ЯЁа-яё]+(?:[ -]+[А-ЯЁа-яё]+)*/g,part=>{
      if(part.startsWith('«')) return part;
      let i=0, result='';
      while(i<part.length){
        const k=phrases.get(part[i])?.find(p=>part.startsWith(p,i) && !/[А-ЯЁа-яё]/.test(part[i+p.length]||''));
        if(k){result+=words[k];i+=k.length}
        else {
          const token=part.slice(i).match(/^[А-ЯЁа-яё]+|^./)[0];
          result+=Object.hasOwn(words,token)?words[token]:token;
          i+=token.length;
        }
      }
      return result;
    });
  }
  return value.replace(value.trim(),()=>output);
}
function render(node,attr){
  if(!attr && node.parentElement?.hasAttribute('data-i18n') && node.parentElement.getAttribute('data-i18n')!=='exact') return;
  if(attr && node.hasAttribute?.('data-i18n-'+attr)) return;
  const text=attr?node.getAttribute(attr):node.data;
  if(text==null) return;
  const record=original.get(node);
  const previous=record?.[attr];
  const source=previous?.output===text?previous.source:text;
  const exactOnly=!attr && node.parentElement?.getAttribute('data-i18n')==='exact';
  const output=language==='en'?(exactOnly?(Object.hasOwn(words,source.trim())?words[source.trim()]:source):english(source)):source;
  if(output===text) return;
  const saved=record||Object.create(null);
  saved[attr]={source,output};
  original.set(node,saved);
  if(attr)node.setAttribute(attr,output);
  else node.data=output;
}
const attrOnly = [
  ['#excel-sheet-table thead th:not(:first-child)', ['title']],
  ['.excel-filter-button', ['aria-label']],
  ['[data-sheet-tag]', ['title', 'aria-label']],
  ['.tag-row>button', ['aria-label']]
];
function renderAttrOnly(node){
  for (const [sel, attrs] of attrOnly) {
    if (node.matches(sel)) {
      for (const a of attrs) if (node.hasAttribute(a)) render(node, a);
    }
  }
  if (node.matches('#excel-sheet-table thead th:not(:first-child)')) {
    const btn = node.querySelector('.excel-filter-button');
    if (btn && btn.hasAttribute('aria-label')) render(btn, 'aria-label');
  }
}
function visit(node){
  if(node.nodeType===3){
    if(language==='en' && node.parentElement?.tagName==='OPTION' && !node.parentElement.hasAttribute('value'))
      // eslint-disable-next-line no-self-assign
      node.parentElement.value=node.parentElement.value;
    render(node,'');
    return;
  }
  if(node.nodeType!==1)return;
  if(node.matches(exclude)){renderAttrOnly(node);return;}
  applyDeclarativeKeys(node);
  for (const attr of labels) if(node.hasAttribute(attr))render(node,attr);
  for(let child=node.firstChild;child;child=child.nextSibling)visit(child);
}
const observer = typeof MutationObserver === 'function' ? new MutationObserver(records=>{
  const roots=new Set();
  for(const m of records){
    if(m.type==='childList'){
      for(const node of m.addedNodes)roots.add(node);
    }else if(m.type==='characterData')roots.add(m.target);
    else if(!m.target.closest(exclude))render(m.target,m.attributeName);
    else renderAttrOnly(m.target);
  }
  for(const node of roots)if(node.isConnected && !node.parentElement?.closest(exclude))visit(node);
}) : null;
function apply(next){
  observer?.disconnect();
  language=next;
  if (typeof document !== 'undefined') {
    document.documentElement.lang=language;
    for(const button of document.querySelectorAll('.language-switch')){
      button.textContent=language==='ru'?'EN':'RU';
      const switchLabel=t('common.language.switch');
      button.title=switchLabel;
      button.setAttribute('aria-label',switchLabel);
    }
    applyDeclarativeKeys(document.body);
    visit(document.body);
    visit(document.querySelector('title'));
    if(language==='en')observer?.observe(document.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:labels});
  }
  for (const listener of languageListeners) {
    try { listener(language); } catch {}
  }
}
export function setLanguage(next) {
  if (next !== 'en' && next !== 'ru') return;
  try { localStorage.setItem(key, next); } catch { /* Session-only preference. */ }
  apply(next);
}

export function bindDialogFocusReturn(dialog){
  if(!dialog||dialog.dataset.focusReturnBound)return dialog;
  dialog.dataset.focusReturnBound='1';
  let returnFocusTo=null;
  const origShowModal=dialog.showModal?.bind(dialog);
  if(origShowModal){
    dialog.showModal=function(...args){
      const active=document.activeElement;
      if(active&&active!==document.body&&!dialog.contains(active)) returnFocusTo=active;
      return origShowModal(...args);
    };
  }
  dialog.addEventListener('close',()=>{
    const target=returnFocusTo;
    returnFocusTo=null;
    if(target?.isConnected&&typeof target.focus==='function'){
      requestAnimationFrame(()=>{
        // The user may already have moved to a new field between close and paint.
        const active=document.activeElement;
        if(dialog.open || (active && active!==document.body && !dialog.contains(active))) return;
        const openDialogs=[...document.querySelectorAll('dialog[open]')];
        const topDialog=openDialogs.at(-1);
        if(target.isConnected&&(!topDialog||topDialog.contains(target))) target.focus({preventScroll:true});
      });
    }
  });
  return dialog;
}

export function languageButton(){
  const button=document.createElement('button');
  button.type='button';
  button.className='language-switch';
  button.translate=false;
  button.textContent=language==='ru'?'EN':'RU';
  const switchLabel=t('common.language.switch');
  button.title=switchLabel;
  button.setAttribute('aria-label',switchLabel);
  button.addEventListener('click',()=>{
    setLanguage(language==='ru'?'en':'ru');
  });
  return button;
}
// A visible Settings dialog is the canonical language choice; the header toggle stays as a shortcut.
export function setupSettings(selector){
  const mount=document.querySelector(selector);
  if(!mount||document.getElementById('settings-open'))return;
  const trigger=document.createElement('button');
  trigger.type='button'; trigger.id='settings-open'; trigger.className='hdr-icon-btn settings-trigger';
  trigger.setAttribute('aria-haspopup','dialog');
  setI18nAriaLabel(trigger,'settings.open');
  const glyph=document.createElement('span'); glyph.className='settings-glyph'; glyph.setAttribute('aria-hidden','true'); glyph.textContent='⚙';
  const label=document.createElement('span'); label.className='settings-label'; setI18nText(label,'settings.button');
  trigger.append(glyph,label);
  mount.append(trigger);
  const dialog=document.createElement('dialog'); dialog.id='settings-dialog'; dialog.setAttribute('aria-labelledby','settings-title');
  bindDialogFocusReturn(dialog);
  const head=document.createElement('div'); head.className='settings-head';
  const title=document.createElement('h2'); title.id='settings-title'; setI18nText(title,'settings.title');
  const close=document.createElement('button'); close.type='button'; close.className='settings-close'; close.textContent='×'; setI18nAriaLabel(close,'common.close'); close.onclick=()=>dialog.close();
  head.append(title,close);
  const field=document.createElement('label'); field.className='settings-field'; field.htmlFor='settings-language'; setI18nText(field,'settings.language');
  const select=document.createElement('select'); select.id='settings-language';
  for(const [value,text] of [['en','English'],['ru','Русский']]){ const option=document.createElement('option'); option.value=value; option.textContent=text; select.append(option); }
  select.value=language;
  select.addEventListener('change',()=>setLanguage(select.value));
  const hint=document.createElement('p'); hint.id='settings-language-hint'; hint.className='settings-hint'; setI18nText(hint,'settings.languageHint');
  dialog.append(head,field,select,hint);
  document.body.append(dialog);
  trigger.addEventListener('click',()=>{ select.value=language; dialog.showModal(); });
  onLanguageChange(next=>{ select.value=next; });
}

export function setupLanguage(selector){
  document.documentElement.lang=language;
  document.querySelector(selector)?.prepend(languageButton());
  if(language==='en')apply(language);
  window.addEventListener('storage',e=>{if(e.key===key)apply(read())});
}