import { textT as t } from './text-i18n.js';
import {getDocument, Util} from "pdfjs-dist/legacy/build/pdf.mjs";
import * as engine from "pdfjs-dist/legacy/build/pdf.worker.mjs";
globalThis.pdfjsWorker = engine;
class CanvasFactory {
  getNoAlphaContext(canvas) { return canvas.getContext('2d'); }
  create(width,height) {
    if (width*height > 24000000) throw new Error("limit");
    const canvas = new OffscreenCanvas(width,height);
    return {canvas,context:canvas.getContext("2d")};
  }
  reset(obj,width,height) {obj.canvas.width=width;obj.canvas.height=height;}
  destroy(obj) {obj.canvas.width=obj.canvas.height=0; obj.canvas=obj.context=null;}
}
async function extract(data) {
  const task = getDocument({data:data.bytes, useSystemFonts:false, useWasm:false, isEvalSupported:false,
    disableFontFace:true, useWorkerFetch:false, CanvasFactory, maxImageSize:24000000, stopAtErrors:true});
  try {
    const doc = await task.promise;
    if (doc.numPages > 500 || data.page > doc.numPages) throw Error(t("documentPdf.tooManyPages"));
    const locations = [];
    let length = 0;
    for (let n=data.page || 1;n<=(data.page || doc.numPages);n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = "";
      const chunks=[];
      for (const item of content.items) {
        if (text || chunks.length) text+=" ";
        chunks.push({at:text.length,item});
        text+=item.str || "";
      }
      length+=text.length;
      if (length>2000000) throw Error(t("documentPdf.textTooLong"));
      if (!data.page) {
        locations.push({page:n,text,label:t("documentPdf.page",{page:n})});
        self.postMessage({progress:{done:n,total:doc.numPages}});
        page.cleanup();
        continue;
      }
      const original=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(5,3200/Math.max(original.width,original.height))});
      const canvas = new OffscreenCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
      const context = canvas.getContext("2d");
      await page.render({canvasContext:context,viewport}).promise;
      const marks=[];
      for (const {at,item} of chunks) {
        if (!item.str || !item.width) continue;
        const tx=Util.transform(viewport.transform,item.transform);
        const angle=Math.atan2(tx[1],tx[0]);
        const height=Math.max(2,Math.hypot(tx[2],tx[3]));
        const width=Math.abs(item.width)*viewport.scale;
        const ascent=content.styles[item.fontName]?.ascent || 0.83;
        marks.push({at,length:item.str.length,x:tx[4],y:tx[5],angle,width,height,ascent});
      }
      const image=canvas.transferToImageBitmap();
      self.postMessage({result:{image,marks,text}},[image]);
      return;
    }
    self.postMessage({result:locations});
  } finally {await task.destroy();}
}
self.onmessage = ({data}) => extract(data).catch(error => {
  if (error.name === 'PasswordException') self.postMessage({code:'ENCRYPTED'});
  else {
    const known = ['documentPdf.tooManyPages','documentPdf.textTooLong'].map(key => t(key));
    self.postMessage({error:known.includes(error.message) ? error.message : t('documents.pdfReadError')});
  }
});
