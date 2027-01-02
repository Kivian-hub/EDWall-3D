// Page rendering and text lookup stay in this browser. No upload or transport.
export function localDrawings({root,add,input,group,btn,t,valid,references}){
  const {window}=globalThis;
  const docs=add(root,'details');
  add(docs,'summary',()=>t('Local drawings by record','Местные чертежи по записям'),'localDocs');
  const choices=group(docs);
  const files=input(choices,()=>t('Choose source PDFs','Выбрать исходные PDF'),'drawingFiles','','file');
  files.accept='.pdf';files.multiple=true;
  const message=add(docs,'output','','drawingCount');
  const area=add(docs,'div',undefined,'drawingRows');
  const preview=add(docs,'div',undefined,'drawingPreview');
  let generation=0;
  function reset(){generation++;message.textContent='';area.replaceChildren();preview.replaceChildren();}
  files.onchange=reset;
  btn(choices,()=>t('Check the listed pages','Проверить указанные страницы'),'indexDrawings',async()=>{
    reset();
    const current=generation;
    const alive=()=>valid() && current===generation;
    const reader=await import('/review/pdf.min.mjs');
    reader.GlobalWorkerOptions.workerSrc='/review/pdf.worker.min.mjs';
    const selected=new Map([...files.files].map(file=>[file.name,file]));
    if(!selected.size||selected.size!==files.files.length)throw Error();
    const matches=new Map();
    const controls=[...references.controls,...references.links];
    const local=async(file,action)=>{
      if(file.size>128*1024*1024)throw Error();
      const readerJob=reader.getDocument({data:new Uint8Array(await file.arrayBuffer()),
        isEvalSupported:false,useWorkerFetch:false,disableAutoFetch:true,disableFontFace:true});
      try{await action(await readerJob.promise);}finally{await readerJob.destroy();}
    };
    const list=new Map();
    for(const item of controls){
      const document=item.document.split('/').at(-1);
      if(!selected.has(document))continue;
      const pages=list.get(document)||new Map();
      pages.set(+item.page,[...(pages.get(+item.page)||[]),item]);
      list.set(document,pages);
    }
    if(!list.size)throw Error();
    for(const [name,pages] of list){
      if(!alive())return;
      await local(selected.get(name),async pdf=>{
        for(const [num,items] of pages){
          if(!alive())return;
          const page=await pdf.getPage(num);
          const text=(await page.getTextContent()).items.map(i=>i.str||'').join('\n');
          const tokens=new Set(text.match(/[A-Za-z0-9_./-]+/g));
          for(const item of items){
            const exact=tokens.has(item.tag)||tokens.has(item.record);
            matches.set(item,exact?'match':text.trim()?'check':'image');
          }
          page.cleanup();
        }
      });
      message.textContent=name+' · '+matches.size;
    }
    if(!alive())return;
    for(const [i,item]of controls.entries()){
      const result=matches.get(item)||'absent';
      const row=add(area,'article');
      row.dataset.state=result;row.dataset.record=item.record;
      add(row,'span',[item.record,item.tag,item.id,item.document,item.page].join(' · '));
      add(row,'strong',()=>({match:t('Exact text','Точный текст'),check:t('Check manually','Сверить вручную'),
        image:t('Image','Изображение'),absent:t('No matching file','Нет соответствующего файла')})[result]);
      if(matches.has(item))btn(row,()=>t('View page','Показать страницу'),'viewDrawing'+i,async()=>{
        preview.replaceChildren();
        const file=selected.get(item.document.split('/').at(-1));
        await local(file,async pdf=>{
          const page=await pdf.getPage(+item.page);
          if(!alive())return;
          const unit=page.getViewport({scale:1});
          const viewport=page.getViewport({scale:Math.min(2,2000/Math.max(unit.width,unit.height))});
          add(preview,'h3',[file.name,item.page,item.tag,item.record].join(' · '));
          const canvas=add(preview,'canvas');canvas.width=viewport.width;canvas.height=viewport.height;
          await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
          if(!alive())return;
          canvas.tabIndex=0;canvas.id='drawingPage';canvas.focus();
        });
      });
    }
    message.textContent=t('Checked','Проверено')+' · '+matches.size+' / '+controls.length;
    message.dataset.ready='yes';
  });
}
