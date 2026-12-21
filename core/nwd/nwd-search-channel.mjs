// The builder releases the parser after each model. Lookup has its own worker
// so completed models remain searchable while a separate revision is building.
export function createSearchChannel(start,lifetime) {
  let worker,seq=0,timer;
  const pending=new Map();
  function close(error=new Error('Проект закрыт.')) {
    clearTimeout(timer);
    const old=worker;worker=null;
    old?.terminate();
    for(const task of pending.values()) task.reject(error);
    pending.clear();
  }
  const call=(message,progress)=>{
    clearTimeout(timer);
    if(!worker) {
      const instance=start();
      worker=instance;
      const onMessage=({id,result,error,progress})=>{
        const task=pending.get(id);
        if(!task) return;
        if(progress!==undefined) {task.progress?.(progress);return;}
        pending.delete(id);
        if(error) task.reject(new Error(error));else task.resolve(result);
        if(!pending.size && !lifetime) close();
        else if(!pending.size) {
          timer=setTimeout(close,lifetime);
          timer.unref?.();
          instance.unref?.();
        }
      };
      const fail=e=>{if(worker===instance) close(new Error(e.message || 'Рабочий процесс поиска NWD завершён.'));};
      if(instance.on) {
        instance.on('message',onMessage);instance.on('error',fail);instance.on('exit',()=>fail({}));
      } else {
        instance.onmessage=e=>onMessage(e.data);
        instance.onerror=fail;
      }
    }
    return new Promise((resolve,reject)=>{
      const id=++seq;
      pending.set(id,{resolve,reject,progress});
      worker.ref?.();
      worker.postMessage({...message,id});
    });
  };
  return {call,close};
}
