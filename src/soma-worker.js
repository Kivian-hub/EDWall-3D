import {fullPattern} from '../core/soma/soma-model.mjs';
self.onmessage=({data:{expression,codes}})=>{
  const re=fullPattern(expression);
  self.postMessage(codes.map(code=>code.length>4096?null:re.test(code)));
};
