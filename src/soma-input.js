import JSZip from 'jszip';
import { check,tables } from '../core/soma/soma-contract.mjs';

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
      if(ch==='"'||closed)check(false,name+' · строка '+(rows.length+1)+' — проверьте кавычки CSV.');
      field+=ch;
    }
  }
  check(!quoted,name+' — не закрыты кавычки CSV.');
  if(row.length||field||closed)rows.push([...row,field]);
  return rows;
}
const elements=(node,name)=>[...node.getElementsByTagNameNS('*',name)];
const excelString=n=>elements(n,'t').map(t=>t.textContent).join('').replace(/_x([a-f\d]{4})_/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
const limit=32*1024*1024;
const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
async function workbook(bytes){
  const zip=await JSZip.loadAsync(bytes);
  let total=0;
  async function xml(file){
    const entry=zip.file(file);
    check(entry,'В книге отсутствует '+file);
    const chunks=[];
    await new Promise((resolve,reject)=>{
      const stream=entry.internalStream('uint8array');
      stream.on('data',chunk=>{
        total+=chunk.length;
        if(total>limit){stream.pause();reject(new Error('Размер распакованной книги превышает 32 МиБ.'));return;}
        chunks.push(chunk);
      }).on('error',reject).on('end',resolve).resume();
    });
    const text=decode(await new Blob(chunks).arrayBuffer());
    check(!/<!DOCTYPE/i.test(text),'Недопустимое описание XML.');
    const doc=new DOMParser().parseFromString(text,'application/xml');
    check(!elements(doc,'parsererror').length,'Ошибка чтения '+file);
    return doc;
  }
  const book=await xml('xl/workbook.xml');
  const rels=elements(await xml('xl/_rels/workbook.xml.rels'),'Relationship');
  const shared=zip.file('xl/sharedStrings.xml') ? elements(await xml('xl/sharedStrings.xml'),'si').map(excelString):[];
  const sheets=elements(book,'sheet');
  const raw=Object.create(null);
  for(const sheet of sheets){
    const name=sheet.getAttribute('name');
    check(tables.includes(name)&&!raw[name],'Неизвестный или повторный лист '+name);
    const target=rels.find(r=>r.getAttribute('Id')===sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id'))?.getAttribute('Target');
    check(target&&/^\/?(?:xl\/)?worksheets\/[\w.-]+\.xml$/.test(target),'Не найден лист '+name);
    const doc=await xml('xl/'+target.replace(/^\/?xl\//,''));
    raw[name]=elements(doc,'row').map((row,i)=>{
      check(!row.hasAttribute('r')||+row.getAttribute('r')===i+1,name+' — пропуск строки '+(i+1));
      return elements(row,'c').map((cell,j)=>{
        const ref=String.fromCharCode(65+j)+(i+1);
        const label=name+' · '+ref;
        check(!cell.hasAttribute('r')||cell.getAttribute('r')===ref,label+' — пропуск ячейки.');
        check(!elements(cell,'f').length,label+' — формула запрещена. Сохраните текст.');
        const kind=cell.getAttribute('t');
        if(kind==='inlineStr')return excelString(cell);
        const value=elements(cell,'v')[0]?.textContent;
        check(kind==='s'&&/^\d+$/.test(value)&&shared[value]!=null,label+' — ожидается текстовая ячейка.');
        return shared[value];
      });
    });
  }
  return raw;
}
export async function readSomaFiles(files){
  check(files.reduce((n,f)=>n+f.size,0)<=limit,'Пакет превышает 32 МиБ.');
  if(files.length===1&&/\.xlsx$/i.test(files[0].name)){
    return {format:'XLSX',raw:await workbook(await files[0].arrayBuffer())};
  }
  const raw=Object.create(null);
  for(const f of files){
    const name=f.name.replace(/\.csv$/,'');
    check(f.name===name+'.csv'&&tables.includes(name)&&!raw[name],'Лишний файл или повтор — '+f.name);
    raw[name]=somaCsv(decode(await f.arrayBuffer()),name);
  }
  return {format:'CSV',raw};
}
