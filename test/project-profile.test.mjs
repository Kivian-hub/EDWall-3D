import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readModelStandard} from '../core/exchange/model-release.mjs';

const bytes = value => Buffer.from(JSON.stringify(value));
const hash = input => createHash('sha256').update(input).digest('hex');
function packet(version, change=()=>{}) {
  const manifest = {purpose:'E04', producer:'edwall-standard', kind:'standard', completeness:'complete',
    schemaVersion:'0.1.0', synthetic:true, profileVersion:version, payloadVersion:version,
    projectId:'one', scope:'area', revision:'R1', packageId:'record'};
  const data = {stageId:'design', recipient:'Handover', sourcePackageId:'a'.repeat(64), nativeVersion:'1.1.0',
    format:'csv', publicationSha256:'b'.repeat(64), classes:[{classId:'pump',role:'tag'}],
    documents:[],relations:[],geometry:[{classId:'pump',state:'required',reason:'placement'}],
    completeness:['data','geometry','relations','documents','criticalFindings'].map(category=>
      ({category,state:'required',reason:'baseline'}))};
  // Unit test of the recipient metadata boundary. The native file is opaque here.
  const files = {'data/native.zip':Buffer.from('pinned native bytes')};
  const pair = {sourceId:'a',sourceRevision:'01',targetId:'b',targetRevision:'02'};
  const pairs = {id:'expected',version:'1',projectId:'one',scopeId:'area',ruleId:'rule',pairs:[pair]};
  const rule = {id:'rule',typeId:'installation',direction:'source-to-target',mandatory:true,
    applicability:{state:'applicable',basisRef:'requirement'},requirementRef:null,
    sourceRole:'tag',targetClassId:'pump',counting:{mode:'per-expected-link'}};
  const profile = {id:'profile',version:'1',state:'approved',projectId:'one',stage:'design',
    recipientId:'Handover',scopeId:'area',approvedBy:'reviewer',decisionRef:'decision',
    standardPublicationRef:{packageId:data.sourcePackageId,revision:'R1',sha256:data.publicationSha256}};
  const body = {templateVersion:'1.0.0',profile,relationRules:[rule],
    criteria:['data','documents','relations','geometry','critical-findings'].map(category=>
      ({category,mandatory:true,criterionRef:null,evidenceRef:null})),
    assessment:{unknownMandatory:'requires-clarification',zeroApplicable:'not-applicable',pinProfileInBaseline:true}};
  change({data,manifest,body,profile,rule,pairs,files});
  if(version==='0.3.0'){
    if(rule.counting.mode==='per-expected-link'){
      const raw=files['data/expected-pairs/expected.json']=bytes(pairs);
      rule.counting.expectedSetRef={id:'expected',version:'1',sha256:hash(raw)};
    }
    const raw=files['data/project-profile.json']=bytes(body);
    data.projectProfile={id:'profile',version:'1',sha256:hash(raw)};
  }
  files['data/payload.json']=bytes(data);
  manifest.files=Object.entries(files).map(([path,raw])=>({path,bytes:raw.length,sha256:hash(raw)}));
  return {manifest:bytes(manifest),files};
}

test('E04 preserves exact manifest identity for legacy and approved project profiles',()=>{
  for(const v of ['0.2.0','0.3.0']){
    const input=packet(v);
    assert.equal(readModelStandard(input).ref.manifestSha256,hash(input.manifest));
  }
  readModelStandard(packet('0.3.0',({rule})=>{rule.counting={mode:'per-source-object',minimumConfirmed:1};}));
});
test('No version substitution, mixed, undeclared or incomplete attachment sets',()=>{
  assert.throws(()=>readModelStandard(packet('0.4.0')));
  assert.throws(()=>readModelStandard(packet('0.2.0',({data})=>{data.projectProfile={};})));
  const input=packet('0.3.0');
  input.files['data/project-profile.json']=bytes({});
  assert.throws(()=>readModelStandard(input));
});
test('Release refuses unapproved, misaddressed, ambiguous or inconsistent rules even if the file pins match',()=>{
  for(const change of [
    ({manifest})=>{manifest.payloadVersion='0.2.0';},
    ({profile})=>{profile.state='draft';}, ({profile})=>{profile.scopeId='another';},
    ({profile})=>{profile.stage='later';}, ({profile})=>{profile.projectId='two';},
    ({profile})=>{profile.recipientId='Hub';}, ({profile})=>{profile.standardPublicationRef.revision='R2';},
    ({pairs})=>{pairs.pairs.push(pairs.pairs[0]);}, ({pairs})=>{pairs.ruleId='different';},
    ({rule})=>{rule.counting={mode:'per-source-object',minimumConfirmed:0};},
    ({rule})=>{rule.mandatory=null;}, ({rule})=>{rule.applicability.state='undetermined';},
    ({rule})=>{rule.targetRole='equipment';}, ({body})=>{body.criteria.pop();},
    ({body})=>{body.criteria[0].mandatory=null;}, ({body})=>{body.assessment.pinProfileInBaseline=false;},
    ({files})=>{files['data/other.json']=bytes({});}
  ]) assert.throws(()=>readModelStandard(packet('0.3.0',change)),/MODEL_RELEASE_REFUSED/);
});
