import {readFileSync as read,writeFileSync as write,existsSync} from 'node:fs';
import {join} from 'node:path';
import {checkModelReturn} from '../core/exchange/model-return.mjs';
import {parseTransferFile} from '../core/exchange/packet-review.mjs';

// Read only fixed paths. The host supplies the pin file separately.
const [folder,local,model,pinFile,out]=process.argv.slice(2);
function packet(dir,names){
  return {manifest:read(join(dir,'manifest.json')),
    files:Object.fromEntries(names.map(n=>['data/'+n,read(join(dir,'files/data',n))]))};
}
const receipt=checkModelReturn({finding:packet(folder,['payload.json','detail.json']),
  release:packet(join(local,'E17'),['payload.json']),evidence:read(join(local,'evidence.json')),
  snapshot:read(join(local,'snapshot.json')),ifc:read(model),pins:parseTransferFile(read(pinFile))});
const value=JSON.stringify(receipt,null,2)+'\n';
const duplicate=existsSync(out);
if(duplicate){
  if(read(out,'utf8')!==value)throw Error('IDENTITY_CONFLICT');
}else write(out,value,{flag:'wx'});
console.log(JSON.stringify({duplicate,receipt}));