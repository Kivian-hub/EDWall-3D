import JSZip from 'jszip';
import { check,exchangeTables } from '../core/soma/soma-contract.mjs';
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
const excelString=n=>elements(n,'t').map(t=>t.textContent).join('').replace(/_x([a-f\d]{4})_/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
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
async function workbook(bytes,filename){
  let zip;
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
  const shared=zip.file('xl/sharedStrings.xml') ? elements(await xml('xl/sharedStrings.xml'),'si').map(excelString):[];
  const sheets=elements(book,'sheet');
  const raw=Object.create(null);
  for(const sheet of sheets){
    const name=sheet.getAttribute('name');
    check(exchangeTables.includes(name)&&!raw[name],t('somaInput.unknownSheet', { name }));
    const target=rels.find(r=>r.getAttribute('Id')===sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id'))?.getAttribute('Target');
    check(target&&/^\/?(?:xl\/)?worksheets\/[\w.-]+\.xml$/.test(target),t('somaInput.sheetNotFound', { name }));
    const doc=await xml('xl/'+target.replace(/^\/?xl\//,''));
    raw[name]=elements(doc,'row').map((row,i)=>{
      check(!row.hasAttribute('r')||+row.getAttribute('r')===i+1,t('somaInput.rowGap', { name, row: i + 1 }));
      return elements(row,'c').map((cell,j)=>{
        const ref=String.fromCharCode(65+j)+(i+1);
        const label=name+' · '+ref;
        check(!cell.hasAttribute('r')||cell.getAttribute('r')===ref,t('somaInput.cellGap', { label }));
        check(!elements(cell,'f').length,t('somaInput.formulaForbidden', { label }));
        const kind=cell.getAttribute('t');
        if(kind==='inlineStr')return excelString(cell);
        const value=elements(cell,'v')[0]?.textContent;
        check(kind==='s'&&/^\d+$/.test(value)&&shared[value]!=null,t('somaInput.textCellExpected', { label }));
        return shared[value];
      });
    });
  }
  return raw;
}
export async function readSomaFiles(files){
  check(files.reduce((n,f)=>n+f.size,0)<=limit,t('somaInput.packageTooLarge'));
  if(files.length===1&&/\.xlsx$/i.test(files[0].name)){
    return {format:'XLSX',raw:await workbook(await files[0].arrayBuffer(),files[0].name)};
  }
  const raw=Object.create(null);
  for(const f of files){
    const name=f.name.replace(/\.csv$/,'');
    check(f.name===name+'.csv'&&exchangeTables.includes(name)&&!raw[name],t('somaInput.extraFile', { name: f.name }));
    raw[name]=somaCsv(decode(await f.arrayBuffer(),f.name),name);
  }
  return {format:'CSV',raw};
}
