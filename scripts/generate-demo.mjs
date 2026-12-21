// Original parametric IFC4 example. No input files, survey data or external model.
import { writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { buildWorkbookBytes } from '../core/excel/excel-export.mjs';
const emit = (path, data) => writeFileSync(new URL('../'+path, import.meta.url), data);
const lines=[], products=[], props={}, csv=['tag,ifc_name,ifc_class,global_id,storey'];
let seq=0, gid=100;
const guid = n => '2Demo'+String(n ?? ++gid).padStart(17,'0');
function ref(s, id=++seq) {
  if (id===4102 && !s.startsWith('IFCVALVE')) throw Error('Reserved STEP id');
  lines.push('#'+id+'='+s+';'); return '#'+id;
}
const fmt = x => Number(x).toFixed(4);
const vec = (a) => '('+a.map(fmt).join(',')+')';
const pt = a => ref('IFCCARTESIANPOINT('+vec(a)+')');
const dir = v => ref('IFCDIRECTION('+vec(v)+')');
const [x,y,z] = [[1,0,0],[0,1,0],[0,0,1]].map(dir);
const axis = (p,d=z) => ref('IFCAXIS2PLACEMENT3D('+pt(p)+','+d+','+(d===x?y:x)+')');
const origin=axis([0,0,0]);
const pos=ref('IFCLOCALPLACEMENT($,'+origin+')');
const context=ref("IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,"+origin+",$)");
const units=ref('IFCUNITASSIGNMENT(('+ref('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')+'))');
const project=ref("IFCPROJECT('"+guid()+"',$,'Tectum 3D Lab',$,$,$,$,("+context+"),"+units+")");
const storey=ref("IFCBUILDINGSTOREY('"+guid()+"',$,'Plant level',$,$,"+pos+",$,$,.ELEMENT.,0.)");
ref("IFCRELAGGREGATES('"+guid()+"',$,$,$,"+project+",("+storey+"))");
const colors=new Map();
function style(key) {
  if (!colors.has(key)) {
    const rgb=ref('IFCCOLOURRGB($,'+key.match(/../g).map(s=>fmt(parseInt(s,16)/255)).join(',')+')');
    const shade=ref('IFCSURFACESTYLESHADING('+rgb+',0.)');
    colors.set(key,ref('IFCSURFACESTYLE($,.BOTH.,('+shade+'))'));
  }
  return colors.get(key);
}
function item(code, cls, color, profile, p, length, d=z, label='unit', type='equipment') {
  const solid=ref('IFCEXTRUDEDAREASOLID('+profile+','+axis(p,d)+','+z+','+fmt(length)+')');
  ref('IFCSTYLEDITEM('+solid+',('+style(color)+'),$)');
  const shape=ref("IFCSHAPEREPRESENTATION("+context+",'Body','SweptSolid',("+solid+"))");
  const def=ref('IFCPRODUCTDEFINITIONSHAPE($,$,('+shape+'))');
  const id=guid(code==='V3_NW_LO'?1:code==='V3_NE_HI'?3:undefined);
  const name=code+' '+label;
  const product=ref(cls.toUpperCase()+"('"+id+"',$,'"+name+"',$,$,"+pos+","+def+","+(code==='V3_NW_LO'?"$":"'"+code+"'")+",.NOTDEFINED.)",code==='V3_NE_HI'?4102:undefined);
  products.push(product);
  csv.push([code,name,cls,id,'Plant level'].join(','));
  props[id]={ScanType:type,Origin:'Synthetic demo'};
  if (code==='W03') {
    const value=ref("IFCPROPERTYSINGLEVALUE('ElementId',$,IFCLABEL('W03'),$)");
    const set=ref("IFCPROPERTYSET('"+guid()+"',$,'Pset_ScanToBIM',$,("+value+"))");
    ref("IFCRELDEFINESBYPROPERTIES('"+guid()+"',$,$,$,("+product+"),"+set+")");
  }
}
const box=(code,cls,c,p,a,b,h,label)=>item(code,cls,c,ref('IFCRECTANGLEPROFILEDEF(.AREA.,$,$,'+fmt(a)+','+fmt(b)+')'),p,h,z,label);
const tube=(code,cls,c,p,r,len,d,label,type)=>item(code,cls,c,ref('IFCCIRCLEPROFILEDEF(.AREA.,$,$,'+fmt(r)+')'),p,len,d,label,type);
const pipe='IfcPipeSegment', fitting='IfcPipeFitting', base='IfcFooting', equipment='IfcBuildingElementProxy';
const steel='49576B', teal='168D9D', orange='E89435', blue='3073B4', grey='ABBCCA';
box('FLOOR','IfcSlab','BBC8D1',[0,0,-.2],12,8,.2,'floor');
box('W03','IfcWall',grey,[0,3.87,0],12,.15,.42,'perimeter');
for (const side of [-1,1]) {
  const k=side===1?'A':'B';
  tube('H-'+k,pipe,side===1?teal:blue,[-5.5,side*2.4,1.35],.25,11,x,'header','pipe');
  for (let i=0;i<5;i++) box('R-'+k+i,'IfcMember',steel,[-5+i*2.5,side*2.4,0],.22,.39,1.15,'rack');
  box(side===1?'EL201':'EL202','IfcElectricDistributionBoard','55809B',[-5.25,side*1.35,0],.6,.85,1.9,'electrical panel');
}
for (let i=0;i<4;i++) {
  const u=-3.6+2.4*i, name='S'+(i+1), zone=['NW','SW','SE','NE'][i];
  box(name+'-BASE',base,steel,[u,0,0],1.75,2.1,.18,'foundation');
  tube(name+'-BODY',equipment,teal,[u,0,.18],.49,1.65,z,'housing');
  tube(name+'-CAP',equipment,steel,[u,0,1.83],.54,.14,z,'flange');
  tube(name+'-DRIVE',equipment,blue,[u,0,1.97],.36,.72,z,'drive');
  tube(name+'-TOP',equipment,steel,[u,0,2.69],.37,.09,z,'lid');
  for (let j=0;j<8;j++) {
    const a=j*Math.PI/4;
    tube(name+'-FIN'+j,'IfcMember','438FC3',[u+.36*Math.cos(a),.36*Math.sin(a),2],.039,.64,z,'fin');
  }
  for (const side of [-1,1]) {
    const k=side===1?'HI':'LO', prefix=name+'-'+k, v=side*1.38;
    tube(prefix+'-LINE',pipe,side===1?teal:blue,[u,side===1?0:-2.4,1.35],.125,2.4,y,'branch','pipe');
    tube('V3_'+zone+'_'+k,'IfcValve',orange,[u,v-.22,1.35],.24,.44,y,'valve','valve');
    tube(prefix+'-STEM',fitting,steel,[u,v,1.45],.055,.38,z,'stem');
    tube(prefix+'-HAND',fitting,'D45336',[u,v,1.82],.21,.065,z,'handle');
    for (let j=0;j<2;j++) tube(prefix+'-F'+j,fitting,steel,[u,v-.31+.54*j,1.35],.25,.08,y,'flange');
    tube(prefix+'-END',fitting,steel,[u,2.4*side-.18,1.35],.275,.36,y,'junction');
  }
}
box('EQ4_RISER',equipment,steel,[5.15,0,0],.75,1.35,2.2,'service riser cabinet');
for (let j=0;j<5;j++) box('EQ4-P'+j,'IfcMember',grey,[5.15,-.68,.5+j*.28],.62,.04,.09,'grille');
assert.equal(products.length,130);
ref("IFCRELCONTAINEDINSPATIALSTRUCTURE('"+guid()+"',$,$,$,("+products.join(',')+"),"+storey+")");
const ifc="ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');\nFILE_NAME('plant-room.ifc','2026-12-15T00:00:00',('Tectum 3D'),('Demo'),'Tectum 3D','Tectum 3D','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n"+lines.join('\n')+'\nENDSEC;\nEND-ISO-10303-21;\n';
emit('data/plant-room.ifc',ifc);
emit('data/tags.csv',csv.join('\n')+'\n');
emit('data/scan-properties.json',JSON.stringify(props,null,2)+'\n');
emit('test/fixtures/registry.xlsx', await buildWorkbookBytes([
  { sheetName: 'Памятка', rawRows: true, rows: [['Текст']] },
  { sheetName: 'Реестр', rawRows: true, rows: [
    ['Тестовый реестр для показа'],
    ['Статус','Позиция','Зона','Вес','Отметка','Наименование'],
    ['Готов','V3_NE_HI','Участок А',0,false,'Клапан отсечной'],
    ['В работе','NEW-007','Участок Б',10.25,true,'Запасной насос']
  ] }
], { deterministic: true }));

emit('examples/register-en.xlsx', await buildWorkbookBytes([
  { sheetName: 'Register', rawRows: true, rows: [
    ['Synthetic pump station equipment register'],
    ['Status','Tag','Zone','Weight','Checked','Name'],
    ['Ready','V3_NE_HI','Zone A',42.5,true,'Discharge isolation valve NE'],
    ['Ready','V3_NE_LO','Zone A',41.0,true,'Suction isolation valve NE'],
    ['In progress','V3_NW_HI','Zone A',42.5,false,'Discharge isolation valve NW'],
    ['Ready','V3_NW_LO','Zone A',41.0,true,'Suction isolation valve NW'],
    ['Ready','V3_SE_HI','Zone B',42.5,true,'Discharge isolation valve SE'],
    ['Not ready','V3_SE_LO','Zone B',41.0,false,'Suction isolation valve SE'],
    ['In progress','V3_SW_HI','Zone B',42.5,false,'Discharge isolation valve SW'],
    ['Ready','V3_SW_LO','Zone B',41.0,true,'Suction isolation valve SW'],
    ['Ready','EL201','Zone A',185.0,true,'Main electrical distribution panel'],
    ['In progress','NEW-007','Zone B',310.5,false,'Spare booster pump (not in 3D)']
  ] }
], { deterministic: true }));

// A second fixture intentionally has two different valves with the same name.
const review=ifc.replaceAll("'V3_NW_HI valve'","'REVIEW-01'").replaceAll("'V3_SW_HI valve'","'REVIEW-01'")
  .replaceAll("'V3_NW_HI'","'REVIEW-01'").replaceAll("'V3_SW_HI'","'REVIEW-01'")
  .replaceAll("'V3_NE_HI valve'","'MATCH-01'").replaceAll("'V3_NE_HI'","'MATCH-01'");
emit('examples/review.ifc',review);
emit('examples/review.csv','Tag,Status\nMATCH-01,Ready\nREVIEW-01,Pending\nmatch-01,Unknown\n');
emit('examples/site-update.csv',[
  'Tag,Status,WorkOrder,Cost,Note',
  'V3_NE_HI,In progress,WO-101,100,Pressure test pending (conflicts with Ready in register-en.xlsx)',
  'V3_NE_HI,In progress,WO-102,200,Actuator calibration',
  'V3_NW_HI,Ready,WO-103,150,Commissioned on site',
  'V3_SE_LO,In progress,WO-104,180,Flange bolts tightened',
  'NEW-007,In progress,WO-105,420,Spare pump delivery (unlinked to 3D)'
].join('\n')+'\n');
