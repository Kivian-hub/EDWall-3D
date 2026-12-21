import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateDataset,datasetDate} from '../core/dataset/dataset-engine.mjs';

function sheet(tableId,rows,labels=['Тег','Дисциплина','Срок','Объём']) {
  return {tableId,source:tableId+'.xlsx',sheet:'Реестр',importedAt:'2026-10-01',
    columns:labels.map((label,i)=>({label,letter:String.fromCharCode(65+i),isTag:i===0})),
    rows:rows.map((values,i)=>({rowNumber:i+7,code:values[0] || null,values}))};
}
const primary=sheet(1,[
  ['P–01','КИП','01.12.2026','1 200,50'],['P-02','КИП','2026-12-11',0],
  ['P-03','ТХ','09.12.2026',35],['',null,'31.02.2026','не число'],['P-04','ТХ','05.12.2026',-20]
]);
const secondary=sheet(2,[['P-01',null],['P-02','2026-12-11'],['P-03','2026-10-01'],['P-03','2026-10-01']],
  ['Тег','Завершение']);
const recipe={leftTableId:1,rightTableId:2,grain:'row',join:{left:'L:A',right:'R:A'},
  fields:[{ref:'L:C',type:'date'},{ref:'L:D',type:'number'},{ref:'R:B',type:'date'}],
  calculation:{kind:'overdue',field:'L:C',asOf:'2026-12-11',completedField:'R:B'},
  groupBy:'L:B',metric:{op:'sum',field:'L:D'}};

test('strict tag joins do not fold dash variants or letter case', () => {
  const report = evaluateDataset({ ...recipe, join: { ...recipe.join, mode: 'exact-tag' } }, [primary, secondary]);
  assert.equal(report.rows[0].joinStatus, 'unmatched');
  assert.equal(report.rows[1].joinStatus, 'matched');
});

test('exact tag joins preserve leading and trailing spaces in keys and projected codes', () => {
  const codes=['A-1',' A-1','A-1 ','a-1'];
  const left=sheet(1,codes.map(code=>[code]),['Tag']);
  const right=sheet(2,[[' A-1',42],['A-1 ',21]],['Tag','Value']);
  const report=evaluateDataset({leftTableId:1,rightTableId:2,join:{left:'L:A',right:'R:A',mode:'exact-tag'}},[left,right]);
  assert.deepEqual(report.rows.map(row=>row.values['L:A']),codes);
  assert.deepEqual(report.rows.map(row=>row.values['R:B']),[null,42,21,null]);
});

test('deadline and open overdue calculations describe different metrics', () => {
  const report = evaluateDataset(recipe, [primary, secondary]);
  assert.equal(report.columns.find(c => c.ref === 'calc:overdue').label, 'Открытая просрочка на дату');
  const due = evaluateDataset({ ...recipe, calculation: { ...recipe.calculation, completedField: undefined } }, [primary, secondary]);
  assert.equal(due.columns.find(c => c.ref === 'calc:overdue').label, 'Плановый срок прошёл');
});

test('completion after the deadline only counts as late when it occurred by the snapshot date', () => {
  const source = sheet(8, [
    ['T-1','2026-12-01','2026-12-10'], ['T-2','2026-12-01','2026-12-13'], ['T-3','2026-12-01',null]
  ], ['Тег','План','Факт']);
  const result = evaluateDataset({ leftTableId:8, calculation:{ kind:'overdue', rule:'late-completion',
    field:'L:B', completedField:'L:C', asOf:'2026-12-12' } }, [source]);
  assert.deepEqual(result.rows.map(row => row.values['calc:overdue']), [true, false, false]);
});

test('an explicit work key must identify one row on the measured side', () => {
  const works = sheet(8, [['T-1','001',35], ['T-1','002',35]], ['Тег','Позиция','Цена']);
  const recipe = { leftTableId:8, metric:{ op:'sum', field:'L:C', factKey:'L:B' },
    fields:[{ ref:'L:B', type:'text' }] };
  assert.equal(evaluateDataset(recipe, [works]).totals.value, 70);
  assert.throws(() => evaluateDataset({ ...recipe, metric:{ ...recipe.metric, factKey:'L:A' } }, [works]),
    /Ключ записи пуст или повторяется/);
});

test('left join preserves physical rows, ambiguous links, amounts, tags and source coordinates',()=>{
  const report=evaluateDataset({...recipe,join:{...recipe.join,mode:'text'}},[primary,secondary]);
  assert.deepEqual(report.rows.map(r=>r.joinStatus),['matched','matched','ambiguous','missingKey','unmatched']);
  assert.deepEqual(report.rows.map(r=>r.values['calc:overdue']),[true,false,null,null,null]);
  assert.deepEqual(report.rows[0].origins.map(x=>[x.tableId,x.rowNumber,x.role]),[[1,7,'L'],[2,7,'R']]);
  assert.equal(report.rows[2].joinCandidateCount,2);
  assert.deepEqual(report.rows[2].joinCandidateOrigins.map(x=>x.rowNumber),[9,10]);
  assert.equal(report.rows[2].values['R:B'],null);
  assert.equal(report.rows[0].values['L:D'],1200.5);
  assert.equal(report.totals.value,1215.5);
  assert.deepEqual(report.groups.map(g=>[g.label,g.value,g.rowCount]),[['КИП',1200.5,2],['ТХ',15,2],['(Пусто)',null,1]]);
  assert.equal(report.rows[0].groupKey,report.groups[0].key);
  assert.ok(report.warnings.some(w=>w.code==='ambiguousRight' && w.count===1));
  assert.ok(report.warnings.some(w=>w.code==='invalidValue' && w.count===2));
  const filtered=evaluateDataset({...recipe,join:{...recipe.join,mode:'text'},filters:[{field:'calc:overdue',op:'eq',value:true}]},[primary,secondary]);
  assert.equal(filtered.totals.filteredRows,1);
  assert.equal(filtered.totals.value,1200.5);
  assert.deepEqual(filtered.rows[0].tags,['P–01','P-01']);
});

test('right measures shared by multiple left rows have exact totals; unallocated groups are visible',()=>{
  const left=sheet(1,[['X','A'],['X','A'],['Y','B'],['Y','C']]);
  const right=sheet(2,[['X',4],['Y',6]],['Тег','Тонны']);
  const r={leftTableId:1,rightTableId:2,join:{left:'L:A',right:'R:A'},groupBy:'L:B',metric:{op:'sum',field:'R:B'}};
  const report=evaluateDataset(r,[left,right]);
  assert.deepEqual(report.groups.map(g=>g.value),[4,null,null]);
  assert.equal(report.totals.value,10);
  assert.equal(report.totals.unallocatedValue,6);
  assert.ok(report.warnings.some(w=>w.code==='conflictingMeasureGroups' && w.count===1 && /6/.test(w.message)));
  const all=evaluateDataset({...r,groupBy:null},[left,right]);
  assert.equal(all.totals.value,10);
  assert.equal(all.totals.unallocatedValue,null);
  assert.ok(all.rows.every(r=>r.groupKey===null));
});

test('civil dates, Excel calendars, comparison and null filters retain zero and false',()=>{
  assert.equal(datasetDate(1),'1900-01-01');
  assert.equal(datasetDate(59),'1900-02-28');
  assert.equal(datasetDate(60),null);
  assert.equal(datasetDate(61.5),'1900-03-01');
  assert.equal(datasetDate(0,{date1904:true}),'1904-01-01');
  assert.equal(datasetDate('29.02.2025'),null);
  assert.equal(datasetDate('2024-02-29T23:10:00.000Z'),'2024-02-29');
  const source=sheet(9,[['00',0,2],['01',false,null],['02',2,1]],['Тег','Факт','План']);
  const r={leftTableId:9,fields:[{ref:'L:B',type:'number'},{ref:'L:C',type:'number'}],
    calculation:{kind:'compare',left:'L:B',op:'gt',right:'L:C'},filters:[{field:'calc:compare',op:'eq',value:false}],metric:{op:'count'}};
  const result=evaluateDataset(r,[source]);
  assert.equal(result.totals.value,1);
  assert.equal(result.rows[0].values['L:B'],0);
  assert.equal(result.rows[0].values['L:A'],'00');
  assert.equal(result.rows[0].values['calc:compare'],false);
  assert.equal(evaluateDataset({...r,filters:[{field:'calc:compare',op:'empty'}]},[source]).rows[0].values['L:A'],'01');
  assert.throws(()=>evaluateDataset({...r,filters:[{field:'L:Z',op:'eq',value:0}]},[source]),/поле/i);
  assert.throws(()=>evaluateDataset({...r,metric:{op:'sum',field:'L:A'}},[source]),/числ/i);
});

test('a filtered overdue result keeps the original missing date in its legend and evidence',()=>{
  const withoutDeadline=sheet(1,[['P1','КИП','01.12.2026',10],['P2','КИП',null,20],
    [null,'Без подрядчика','01.12.2026',30],['P3','ТХ','31.02.2026',15]]);
  const result=evaluateDataset({leftTableId:1,calculation:{kind:'overdue',asOf:'2026-12-11',field:'L:C'},
    filters:[{field:'calc:overdue',op:'eq',value:true}],groupBy:'L:B'},[withoutDeadline]);
  assert.equal(result.totals.filteredRows,2);
  assert.equal(result.totals.missingDueRows,2);
  assert.equal(result.totals.untaggedRows,1);
  assert.deepEqual(result.groups.map(g=>g.untaggedRows),[0,1]);
  const missing=result.warnings.find(w=>w.code==='missingDue');
  assert.equal(missing.count,2);
  assert.deepEqual(missing.examples.map(e=>[e.tableId,e.rowNumber,e.letter]),[[1,8,'C'],[1,10,'C']]);
});
