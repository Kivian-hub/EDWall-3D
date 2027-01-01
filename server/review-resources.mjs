import { readFile } from 'node:fs/promises';
import { reviewPage, reviewStyles, reviewClient, reviewSupport } from './review-page.mjs';
import { coordinationPage, coordinationSupport } from './coordination-page.mjs';
import { officePage, officeSupport } from './office-page.mjs';
import { localDrawings } from './local-drawings.mjs';

export async function reviewResources(request,response,pathname,apiError){
  if (pathname.startsWith('/review/')){
    const asset=pathname.slice(8);
    const folder=['three.module.js','three.core.js'].includes(asset)?'../node_modules/three/build/':
      ['pdf.min.mjs','pdf.worker.min.mjs'].includes(asset)?'../node_modules/pdfjs-dist/build/':'../core/network/';
    const content=await readFile(new URL(folder+asset,import.meta.url));
    if(!request.tectumRevalidateActor().allowed) return apiError(response,403,'Access denied.');
    response.writeHead(200,{'Cache-Control':'no-store','Content-Type':'text/javascript; charset=utf-8'});
    return response.end(content);
  }
  const gateway="import {createNetworkRuntime} from '/review/net-fetch.mjs';"+
    "const {netFetch}=createNetworkRuntime({applicationOrigins:[location.origin],locked:'local'});";
  const helpers=[...officeSupport,...reviewSupport,...coordinationSupport].map(fn=>fn.toString()).join('\n')+'\n';
  const [type,data]=pathname==='/review.css'?['text/css',reviewStyles]:
    pathname==='/review.js'?['text/javascript',gateway+helpers+'('+reviewClient.toString()+')(netFetch,'+coordinationPage.toString()+','+officePage.toString()+','+localDrawings.toString()+')']:['text/html',reviewPage];
  response.writeHead(200,{'Cache-Control':'no-store','Content-Type':type+'; charset=utf-8',
    'Content-Security-Policy':"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"});
  return response.end(data);
}
