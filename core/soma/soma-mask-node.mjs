import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';
import {fullPattern} from './soma-model.mjs';
if(!isMainThread && workerData?.soma){
  const pattern=fullPattern(workerData.expression);
  parentPort.postMessage(workerData.codes.map(code=>code.length>4096?null:pattern.test(code)));
}
export function evaluateSoma(expression,codes){
  return new Promise(resolve=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{soma:true,expression,codes}});
    const finish=values=>{clearTimeout(timer);void worker.terminate();resolve(values);};
    const timer=setTimeout(()=>finish([]),1500);
    worker.once('message',finish);
    worker.once('error',()=>finish([]));
  });
}
