import MaskWorker from './soma-worker.js?worker&inline';
export function evaluate(expression,codes){
  return new Promise(resolve=>{
    const worker=new MaskWorker();
    const finish=result=>{clearTimeout(timer);worker.terminate();resolve(result);};
    const timer=setTimeout(()=>finish([]),1500);
    worker.onmessage=e=>finish(e.data);
    worker.onerror=()=>finish([]);
    worker.postMessage({expression,codes});
  });
}
