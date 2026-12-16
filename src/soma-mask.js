export async function evaluate(expression,codes){
  const {default:MaskWorker}=await import('./soma-worker.js?worker&inline');
  return new Promise(resolve=>{
    const worker=new MaskWorker();
    const finish=result=>{clearTimeout(timer);worker.terminate();resolve(result);};
    const timer=setTimeout(()=>finish([]),1500);
    worker.onmessage=e=>finish(e.data);
    worker.onerror=()=>finish([]);
    worker.postMessage({expression,codes});
  });
}
