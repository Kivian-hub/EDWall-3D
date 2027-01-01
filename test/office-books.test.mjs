import test from 'node:test';
import assert from 'node:assert/strict';
import { pairRegister } from '../server/office-books.mjs';
const a='0'.repeat(22),b='1'.repeat(22);
const item={id:'CL-1',ids:[a,b],module:'M01',discipline:'CV',due:'2026-10-11',revisions:['A','B']};
const line=(rev)=>['CL-1','M01','VA / CV','X','Y',a,b,'2026-10-01',rev,0,1,2];
const decisions=[['CL-1','A','R01-CV','2026-10-11']];
test('Merge only identical model pairs and preserve both original reports',()=>{
  assert.deepEqual(pairRegister([[line('A')],[line('B')]],decisions),[item]);
  for(const [index,value] of [[5,b],[6,a],[0,'CL-2'],[1,'M03'],[2,'VA / ME'],[8,'A']]){
    const row=line('B');row[index]=value;
    assert.throws(()=>pairRegister([[line('A')],[row]],decisions));
  }
  assert.throws(()=>pairRegister([[line('A')],[line('B')]],[]));
});
