import { check,exchangeTables,unsupportedExport } from '../core/soma/soma-contract.mjs';
import { textT as t } from './text-i18n.js';

export function somaCsv(text,name){
  const rows=[];
  let row=[],field='',quoted=false,closed=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){
      if(ch!=='"')field+=ch;
      else if(text[i+1]==='"'){field+='"';i++;}
      else {quoted=false;closed=true;}
    }else if(ch===','||ch==='\r'||ch==='\n'){
      row.push(field);field='';closed=false;
      if(ch!==','){
        if(ch==='\r'&&text[i+1]==='\n')i++;
        rows.push(row);row=[];
      }
    }else if(ch==='"'&&!field&&!closed) quoted=true;
    else{
      if(ch==='"'||closed)check(false,t('somaInput.csvQuotesRow', { name, row: rows.length + 1 }));
      field+=ch;
    }
  }
  check(!quoted,t('somaInput.csvQuotesUnclosed', { name }));
  if(row.length||field||closed)rows.push([...row,field]);
  return rows;
}
const elements=(node,name)=>[...node.getElementsByTagNameNS('*',name)];
function children(node,name){
  return [...node.children].filter(child=>child.localName===name&&child.namespaceURI===node.namespaceURI);
}
function hasLooseText(node){
  return [...node.childNodes].some(part=>(part.nodeType===3||part.nodeType===4)&&part.textContent.trim());
}
function excelString(node,label){
  const fail=()=>t('somaInput.textCellExpected',{label});
  const plain=children(node,'t'),runs=children(node,'r');
  // Text in phonetic annotations is pronunciation metadata, never part of an identifier.
  const annotations=children(node,'rPh').length+children(node,'phoneticPr').length;
  check(!hasLooseText(node)&&plain.length+runs.length+annotations===node.children.length &&
    (plain.length===1&&!runs.length || !plain.length&&runs.length>0 || !node.children.length),fail());
  const parts=plain.length?plain:runs.map(run=>{
    const text=children(run,'t'),styles=children(run,'rPr');
    check(!hasLooseText(run)&&text.length===1&&styles.length<=1&&run.children.length===1+styles.length,fail());
    return text[0];
  });
  return parts.map(part=>{
    check(!part.children.length,fail());
    return part.textContent.replace(/_x([a-f\d]{4})_/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
  }).join('');
}
const limit=32*1024*1024;
// One text cell can require several XML elements. Cap each part as well as
// the whole workbook, including shared strings. Count bytes during inflation.
export function checkXmlSize(partBytes, totalBytes) {
  check(partBytes <= limit && totalBytes <= 2 * limit, t('somaInput.unzippedTooLarge'));
}
function decode(bytes,file) {
  try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
  catch { check(false,t('somaInput.readFailed',{file})); }
}
// Read one unambiguous manifest first. Newer profiles include extra tables
// which may sort before the manifest in a folder or workbook.
async function readTables(entries,load,filename){
  const raw=Object.create(null);
  const manifests=entries.filter(entry=>entry.table==='Manifest');
  const duplicate=name=>t(filename?'somaInput.duplicateSheet':'somaInput.duplicateFile',{name});
  if(manifests.length){
    check(manifests.length===1,duplicate(manifests[0].name));
    raw.Manifest=await load(manifests[0]);
    const unsupported=unsupportedExport(raw.Manifest);
    if(unsupported){
      const {name}=entries.find(entry=>!exchangeTables.includes(entry.table))||manifests[0];
      const source=filename?t('somaInput.inBook',{filename,name}):name;
      check(false,source+' · '+t('somaInput.unsupportedExport',unsupported));
    }
  }
  for(const entry of entries){
    const {table,name}=entry;
    if(table==='Manifest')continue;
    check(exchangeTables.includes(table),t(filename?'somaInput.unknownSheet':'somaInput.extraFile',{name}));
    check(!raw[table],duplicate(name));
    raw[table]=await load(entry);
  }
  return raw;
}
async function workbook(bytes,filename){
  let zip;
  const { default: JSZip } = await import('jszip');
  try { zip=await JSZip.loadAsync(bytes); }
  catch { check(false,t('somaInput.readFailed',{file:filename})); }
  let total=0;
  async function xml(file){
    const entry=zip.file(file);
    check(entry,t('somaInput.missingInBook', { file }));
    const chunks=[];
    let part=0;
    await new Promise((resolve,reject)=>{
      const stream=entry.internalStream('uint8array');
      stream.on('data',chunk=>{
        total+=chunk.length;
        part+=chunk.length;
        try { checkXmlSize(part,total); }
        catch (error) { stream.pause(); reject(error); return; }
        chunks.push(chunk);
      }).on('error',()=>reject(new Error(t('somaInput.readFailed',{file})))).on('end',resolve).resume();
    });
    const text=decode(await new Blob(chunks).arrayBuffer(),file);
    check(!/<!DOCTYPE/i.test(text),t('somaInput.badXml'));
    const doc=new DOMParser().parseFromString(text,'application/xml');
    check(!elements(doc,'parsererror').length,t('somaInput.readFailed', { file }));
    return doc;
  }
  const book=await xml('xl/workbook.xml');
  const rels=elements(await xml('xl/_rels/workbook.xml.rels'),'Relationship');
  const shared=zip.file('xl/sharedStrings.xml') ? children((await xml('xl/sharedStrings.xml')).documentElement,'si'):[];
  const decoded=new Map();
  const sheets=elements(book,'sheet').map(sheet=>{
    const name=sheet.getAttribute('name');
    return {sheet,name,table:name};
  });
  return readTables(sheets,async ({sheet,name})=>{
    const target=rels.find(r=>r.getAttribute('Id')===sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id'))?.getAttribute('Target');
    check(target&&/^\/?(?:xl\/)?worksheets\/[\w.-]+\.xml$/.test(target),t('somaInput.sheetNotFound', { name }));
    const doc=await xml('xl/'+target.replace(/^\/?xl\//,''));
    return elements(doc,'row').map((row,i)=>{
      check(!row.hasAttribute('r')||+row.getAttribute('r')===i+1,t('somaInput.rowGap', { name, row: i + 1 }));
      return elements(row,'c').map((cell,j)=>{
        const ref=String.fromCharCode(65+j)+(i+1);
        const label=name+' · '+ref;
        check(!cell.hasAttribute('r')||cell.getAttribute('r')===ref,t('somaInput.cellGap', { label }));
        check(!elements(cell,'f').length,t('somaInput.formulaForbidden', { label }));
        const kind=cell.getAttribute('t');
        const message=t('somaInput.textCellExpected',{label});
        const inline=children(cell,'is'),indices=children(cell,'v');
        check(!hasLooseText(cell)&&cell.children.length===inline.length+indices.length,message);
        if(kind==='inlineStr'){
          check(!indices.length&&inline.length<=1,message);
          return inline.length?excelString(inline[0],label):'';
        }
        check(kind==='s'&&!inline.length&&indices.length===1&&!indices[0].children.length,message);
        const raw=indices[0].textContent,index=Number(raw);
        check(/^\d+$/.test(raw)&&Number.isSafeInteger(index)&&index<shared.length,message);
        if(!decoded.has(index))decoded.set(index,excelString(shared[index],label));
        return decoded.get(index);
      });
    });
  },filename);
}
export async function readSomaFiles(files){
  check(files.reduce((n,f)=>n+f.size,0)<=limit,t('somaInput.packageTooLarge'));
  if(files.length===1&&/\.xlsx$/i.test(files[0].name)){
    return {format:'XLSX',raw:await workbook(await files[0].arrayBuffer(),files[0].name)};
  }
  const entries=files.map(file=>({file,name:file.name,table:file.name.endsWith('.csv')?file.name.slice(0,-4):null}));
  const raw=await readTables(entries,async ({file,name})=>somaCsv(decode(await file.arrayBuffer(),name),name));
  return {format:'CSV',raw};
}
