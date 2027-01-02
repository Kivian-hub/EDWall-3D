import test from 'node:test';
import assert from 'node:assert/strict';
import { fillReviewCells, collisionStatus, hasPairReview } from '../server/office-recheck.mjs';
test('Preserve populated and unrelated template cells, limit changes to blank designated cells',()=>{
  const xml='<x:row r="2"><x:c r="A2"><x:v>ID</x:v></x:c><x:c r="E2" s="13" /><x:c r="F2" s="13" /><x:c r="G2" s="13" /></x:row>';
  const result=fillReviewCells(xml,'EFG',[['<x>','a & b','ok']]);
  assert.ok(result.startsWith('<x:row r="2"><x:c r="A2"><x:v>ID</x:v></x:c><x:c r="E2" s="13"'));
  assert.ok(result.includes('a &amp; b')&&result.includes('&lt;x&gt;'));
  assert.throws(()=>fillReviewCells(result,'EFG',[['updated','updated','updated']]));
  assert.throws(()=>fillReviewCells(xml,'GHI',[['wrong','wrong','wrong']]));
});
test('Compare measured geometry including pairs omitted in a later report',()=>{
  assert.equal(collisionStatus(true,true,true),'repeated');
  assert.equal(collisionStatus(true,false,false),'resolved');
  assert.equal(collisionStatus(false,true,true),'new');
  assert.equal(collisionStatus(false,false,true),'false-positive');
  assert.equal(collisionStatus(false,false,false),'clear');
});

test('An independently verified pair is reportable even when still unresolved',()=>{
  const target={revision:'B',sha256:'2'.repeat(64)};
  for(const action of ['verify_issues','review_progress']){
    const event={action,observation:'pair',target,result:{pass:false}};
    assert.ok(hasPairReview([event],'pair',target));
    assert.ok(!hasPairReview([event],'other',target));
    assert.ok(!hasPairReview([event],'pair',{...target,revision:'C'}));
    assert.ok(!hasPairReview([event],'pair',{...target,sha256:'3'.repeat(64)}));
    for(const change of [{result:null},{action:'reply_issues'},{action:'receive_issues'},{action:'record_decision'}]){
      assert.ok(!hasPairReview([{...event,...change}],'pair',target));
    }
  }
});
