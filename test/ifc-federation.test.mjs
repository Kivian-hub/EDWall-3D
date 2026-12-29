import assert from 'node:assert/strict';
import test from 'node:test';
import { IfcAPI } from 'web-ifc';
import { readIfcModel, ifcGeometrySettings } from '../core/ifc/ifc-model.mjs';
import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshLambertMaterial, Vector3 } from 'three';
import { computeCoordinationAlignment } from '../src/mesh-loader.js';
import { buildIfcBatches } from '../src/ifc-render-batches.js';

function makeBoxIfc({ guid, name, x, y, z }) {
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('${name}.ifc','2026-01-01T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC2X3'));
ENDSEC;
DATA;
#1=IFCPROJECT('0000000000000000000001',#2,'P',$,$,$,$,(#10),#7);
#2=IFCOWNERHISTORY(#3,#6,$,.NOCHANGE.,$,$,$,0);
#3=IFCPERSONANDORGANIZATION(#4,#5,$);
#4=IFCPERSON($,'U',$,$,$,$,$,$);
#5=IFCORGANIZATION($,'O',$,$,$);
#6=IFCAPPLICATION(#5,'1','A','A');
#7=IFCUNITASSIGNMENT((#8,#9));
#8=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#9=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#10=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#11,$);
#11=IFCAXIS2PLACEMENT3D(#12,$,$);
#12=IFCCARTESIANPOINT((0.,0.,0.));
#19=IFCCARTESIANPOINT((${x},${y},${z}));
#20=IFCAXIS2PLACEMENT3D(#19,$,$);
#21=IFCLOCALPLACEMENT($,#20);
#22=IFCSITE('0000000000000000000002',#2,'S',$,$,#21,$,$,.ELEMENT.,$,$,$,$,$);
#23=IFCRELAGGREGATES('0000000000000000000003',#2,$,$,#1,(#22));
#30=IFCRECTANGLEPROFILEDEF(.AREA.,$,#31,2.,2.);
#31=IFCAXIS2PLACEMENT2D(#32,$);
#32=IFCCARTESIANPOINT((0.,0.));
#33=IFCDIRECTION((0.,0.,1.));
#34=IFCEXTRUDEDAREASOLID(#30,#11,#33,2.);
#35=IFCSHAPEREPRESENTATION(#10,'Body','SweptSolid',(#34));
#36=IFCPRODUCTDEFINITIONSHAPE($,$,(#35));
#37=IFCBUILDINGELEMENTPROXY('${guid}',#2,'${name}',$,$,#21,#36,$);
#38=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000004',#2,$,$,(#37),#22);
ENDSEC;
END-ISO-10303-21;`;
}

test('IFC import retains a hollow profile, type properties, zeroes, repeated keys and line-only objects', async () => {
  const guid = '0000000000000000000011';
  const text = makeBoxIfc({ guid, name: 'test', x: 0, y: 0, z: 0 })
    .replace('IFC2X3', 'IFC4')
    .replace('IFCRECTANGLEPROFILEDEF(.AREA.,$,#31,2.,2.)', 'IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,$,$,2.,2.,0.1,$,$)')
    .replace('#38=', `#40=IFCPROPERTYSINGLEVALUE('Count',$,IFCINTEGER(0),$);
#41=IFCPROPERTYSINGLEVALUE('Count',$,IFCINTEGER(2),$);
#42=IFCPROPERTYSET('0000000000000000000012',#2,'Test',$,(#40,#41));
#43=IFCRELDEFINESBYPROPERTIES('0000000000000000000013',#2,$,$,(#37),#42);
#44=IFCBUILDINGELEMENTPROXYTYPE('0000000000000000000014',#2,'Assembly',$,$,(#42),$,$,$,.NOTDEFINED.);
#45=IFCRELDEFINESBYTYPE('0000000000000000000015',#2,$,$,(#37),#44);
#46=IFCCARTESIANPOINT((1.,0.,0.));
#47=IFCPOLYLINE((#12,#46,#12));
#48=IFCSHAPEREPRESENTATION(#10,'Axis','Curve3D',(#47));
#49=IFCPRODUCTDEFINITIONSHAPE($,$,(#48));
#50=IFCANNOTATION('0000000000000000000016',#2,'Axis',$,$,#21,#49);
#38=`);
  const api = new IfcAPI();
  await api.Init();
  const bytes = new TextEncoder().encode(text);
  const id = api.OpenModel(bytes, ifcGeometrySettings(bytes, 16, true));
  try {
    const data = readIfcModel(api, id);
    assert.equal(data.repairs.placements, 1);
    assert.ok(data.geometries.every(g => g.verts.every(Number.isFinite)));
    assert.ok(data.parts.every(p => p.matrix.every(Number.isFinite)));
    assert.equal(data.geometries.find(g => g.mode === 'lines')?.inds.length, 4);
    const values = data.extraMeta[guid].psets;
    assert.equal(values['Test.Count'], '0');
    assert.equal(values['Test.Count [2]'], '2');
    assert.equal(values['Тип.Test.Count'], '0');
    assert.equal(values['Тип.Name'], 'Assembly');
  } finally { api.CloseModel(id); }
});

function parseSingleBox(api, ifcText) {
  const modelId = api.OpenModel(new Uint8Array(Buffer.from(ifcText)), { COORDINATE_TO_ORIGIN: true });
  assert.ok(modelId >= 0, 'model should open');
  try {
    let center = null;
    api.StreamAllMeshes(modelId, (flat) => {
      for (let i = 0; i < flat.geometries.size(); i++) {
        const g = flat.geometries.get(i);
        if (g.geomType !== 0) continue;
        const raw = api.GetGeometry(modelId, g.geometryExpressID);
        try {
          const verts = api.GetVertexArray(raw.GetVertexData(), raw.GetVertexDataSize());
          const mat = new Matrix4().fromArray(g.flatTransformation);
          const sum = new Vector3();
          const count = Math.floor(verts.length / 6);
          const v = new Vector3();
          for (let k = 0; k < count; k++) {
            v.set(verts[k * 6], verts[k * 6 + 1], verts[k * 6 + 2]).applyMatrix4(mat);
            sum.add(v);
          }
          center = sum.divideScalar(count);
        } finally {
          raw.delete();
        }
      }
    });
    const coordinationMatrix = Array.from(api.GetCoordinationMatrix(modelId));
    return { center, coordinationMatrix };
  } finally {
    api.CloseModel(modelId);
  }
}

test('computeCoordinationAlignment preserves exact world-space offset between federated IFC models with large coordinates', async () => {
  const api = new IfcAPI();
  await api.Init();
  const modelA = parseSingleBox(api, makeBoxIfc({ guid: '100000000000000000000A', name: 'A', x: 500000.125, y: 6000000.5, z: 100.25 }));
  const modelB = parseSingleBox(api, makeBoxIfc({ guid: '100000000000000000000B', name: 'B', x: 500012.625, y: 6000004.25, z: 105.0 }));

  // Without alignment, COORDINATE_TO_ORIGIN places both boxes at nearly the same origin.
  assert.ok(modelA.center.distanceTo(modelB.center) < 0.01, 'COORDINATE_TO_ORIGIN shifts each model individually');

  // With alignment from modelA -> modelB, world offset (dx=12.5, dy=3.75, dz=4.75 in IFC Z-up => Y-up in Three/web-ifc) is restored exactly.
  const align = computeCoordinationAlignment(modelA.coordinationMatrix, modelB.coordinationMatrix);
  assert.ok(align, 'alignment matrix should be non-null for offset models');
  const alignedCenterB = modelB.center.clone().applyMatrix4(align);
  const delta = alignedCenterB.sub(modelA.center);
  // web-ifc converts IFC (X, Y, Z) -> Three.js Y-up (X, Z, -Y)
  assert.ok(Math.abs(delta.x - 12.5) < 1e-4, `Expected delta.x=12.5, got ${delta.x}`);
  assert.ok(Math.abs(delta.y - 4.75) < 1e-4, `Expected delta.y=4.75, got ${delta.y}`);
  assert.ok(Math.abs(delta.z - (-3.75)) < 1e-4, `Expected delta.z=-3.75, got ${delta.z}`);
});

test('buildIfcBatches merges unique pipe-like geometries with Uint32 batches and prioritizes small parts under tight budget', async () => {
  const material = new MeshLambertMaterial({ color: '#68b5bf' });
  const group = new Group();
  const makeGeo = (verts) => {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(verts * 3), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(verts * 3), 3));
    const idx = new Uint16Array(verts);
    for (let i = 0; i < verts; i++) idx[i] = i;
    geo.setIndex(new BufferAttribute(idx, 1));
    return geo;
  };

  // Mix of 20 large parts (15,000 verts each) and 1,000 small unique pipe fittings (120 verts each)
  const entries = [];
  for (let i = 0; i < 20; i++) {
    const mesh = new Mesh(makeGeo(15000), material);
    mesh.matrix.makeTranslation(i, 0, 0);
    entries.push({ parts: [mesh] });
  }
  for (let i = 0; i < 1000; i++) {
    const mesh = new Mesh(makeGeo(120), material);
    mesh.matrix.makeTranslation(0, i, 0);
    entries.push({ parts: [mesh] });
  }

  // Tight budget (6 MB): small parts (120k verts -> ~3.36 MB) must ALL be batched first instead of letting large parts starve them!
  const tightGroup = new Group();
  const tight = await buildIfcBatches(entries, tightGroup, 6 * 1024 * 1024, async () => {});
  assert.ok(tight.batched.size >= 1000, `Expected at least all 1000 small parts batched, got ${tight.batched.size}`);
  assert.ok(tight.batches.length <= 4, `Expected <= 4 batches, got ${tight.batches.length}`);

  // Generous budget: ALL 1020 unique parts (420k verts) merge into just 2 Uint32 batches!
  const full = await buildIfcBatches(entries, group, 64 * 1024 * 1024, async () => {});
  assert.equal(full.batched.size, 1020, 'All 1020 unique parts should be batched');
  assert.ok(full.batches.length <= 3, `Expected <= 3 Uint32 batches for 420k verts, got ${full.batches.length}`);
  assert.ok(full.batches.some((b) => b.index.array instanceof Uint32Array), 'Large batch should use Uint32Array indices');
});

test('two objects with the same source GlobalId remain independently selectable', async () => {
  const guid = '0000000000000000000011';
  const text = makeBoxIfc({guid, name:'A', x:0, y:0, z:0}).replace('#38=',
    `#40=IFCBUILDINGELEMENTPROXY('${guid}',#2,'B',$,$,#21,#36,$);
#38=`);
  const api = new IfcAPI();
  await api.Init();
  const id = api.OpenModel(new TextEncoder().encode(text));
  try {
    const {elements,extraMeta,parts} = readIfcModel(api,id);
    assert.equal(new Set(elements.map(([key]) => key)).size, 2);
    assert.equal(new Set(parts.map(p => p.elemIdx)).size, 2);
    assert.ok(!extraMeta[guid], 'no silent reassignment of an ambiguous link');
    assert.deepEqual(Object.values(extraMeta).map(m => m.name).sort(), ['A','B']);
    for (const [key] of elements) {
      assert.match(key, /^[0-9A-Za-z_$]{22}$/);
      assert.equal(extraMeta[key].psets['IFC.GlobalId'], guid);
    }
  } finally { api.CloseModel(id); }
});
async function placedBox(placement, changes = text => text) {
  const text = makeBoxIfc({ guid:'0000000000000000000011', name:'Work', x:10, y:20, z:0 })
    .replace('IFC2X3','IFC4X3_RC2').replace('#38=', placement + '\n#38=')
    .replace('#21,#36', '#40,#36').replace('#31,2.,2.', '$,2.,2.');
  const api = new IfcAPI();
  await api.Init();
  const id = api.OpenModel(new TextEncoder().encode(changes(text)), {COORDINATE_TO_ORIGIN:false});
  try { return readIfcModel(api,id); } finally { api.CloseModel(id); }
}

test('IFC grid location includes grid origin and both axes', async () => {
  const data = await placedBox(`#40=IFCGRIDPLACEMENT(#41,$);
#41=IFCVIRTUALGRIDINTERSECTION((#42,#43),(0.,0.,0.));
#42=IFCGRIDAXIS('X',#44,.T.);
#43=IFCGRIDAXIS('Y',#45,.T.);
#44=IFCPOLYLINE((#46,#47));
#45=IFCPOLYLINE((#48,#49));
#46=IFCCARTESIANPOINT((3.,0.));
#47=IFCCARTESIANPOINT((3.,10.));
#48=IFCCARTESIANPOINT((0.,4.));
#49=IFCCARTESIANPOINT((10.,4.));
#50=IFCGRID('0000000000000000000100',#2,$,$,$,#21,$,(#42),(#43),$,$);`, t => t.replace('IFC4X3_RC2','IFC4'));
  assert.deepEqual([...data.parts[0].matrix.slice(12,15)], [13,1,-24]);
  assert.equal(data.repairs.placements, 2);
});

test('IFC draft station uses signed arc curvature and lateral offset', async () => {
  const data = await placedBox(`#40=IFCLINEARPLACEMENT($,#41,#42,$,$);
#41=IFCALIGNMENTCURVE(#43,$,$);
#42=IFCDISTANCEEXPRESSION(7.853981633974483,-1.,0.,0.,.T.);
#43=IFCALIGNMENT2DHORIZONTAL($,(#44));
#44=IFCALIGNMENT2DHORIZONTALSEGMENT($,$,$,#45);
#45=IFCCIRCULARARCSEGMENT2D(#32,1.5707963267948966,10.,5.,.F.);`);
  const m = data.parts[0].matrix;
  assert.ok(Math.abs(m[12]-5)<1e-5 && Math.abs(m[14]+4)<1e-5);
});

test('IFC draft stratum retains class, attributes and excludes invisible triangles', async () => {
  const data = await placedBox(`#40=IFCLOCALPLACEMENT($,#11);
#41=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1.,0.,0.),(0.,1.,0.),(1.,1.,0.)));
#42=IFCTRIANGULATEDIRREGULARNETWORK(#41,$,.F.,((1,2,3),(3,2,4)),$,(0,-1));`,
    t=>t.replace('IFCBUILDINGELEMENTPROXY','IFCSOLIDSTRATUM').replace("'SweptSolid',(#34)","'Tessellation',(#42)"));
  assert.equal(data.totalTriangles,1);
  assert.equal(data.elements[0][1],'IfcSolidStratum');
  assert.equal(data.extraMeta[data.elements[0][0]].name,'Work');
});

test('IFC fully cut body keeps its source axis, without fabricating a solid', async () => {
  const data = await placedBox(`#40=IFCLOCALPLACEMENT($,#11);
#41=IFCOPENINGELEMENT('0000000000000000000032',#2,'Hole',$,$,#40,#42,$,$);
#42=IFCPRODUCTDEFINITIONSHAPE($,$,(#35));
#43=IFCRELVOIDSELEMENT('0000000000000000000033',#2,$,$,#37,#41);
#44=IFCCARTESIANPOINT((2.,0.));
#45=IFCPOLYLINE((#32,#44));
#46=IFCSHAPEREPRESENTATION(#10,'Axis','Curve2D',(#45));`,
    text=>text.replace('#36=IFCPRODUCTDEFINITIONSHAPE($,$,(#35))','#36=IFCPRODUCTDEFINITIONSHAPE($,$,(#35,#46))'));
  assert.equal(data.totalTriangles,0);
  assert.equal(data.geometries[data.parts[0].gIdx].mode,'lines');
  assert.equal(data.extraMeta[data.elements[0][0]].name,'Work');
});

test('IFC rational quadratic composite segment is sampled with its weights', async () => {
  const data = await placedBox(`#40=IFCLOCALPLACEMENT($,#11);
#41=IFCCARTESIANPOINT((1.,2.));
#42=IFCCARTESIANPOINT((2.,0.));
#43=IFCRATIONALBSPLINECURVEWITHKNOTS(2,(#32,#41,#42),.UNSPECIFIED.,.F.,.U.,(3,3),(0.,1.),.UNSPECIFIED.,(1.,0.5,1.));
#44=IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#43);
#45=IFCPOLYLINE((#42,#32));
#46=IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#45);
#47=IFCCOMPOSITECURVE((#44,#46),.F.);
#48=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#47);`,
    text=>text.replace('IFCEXTRUDEDAREASOLID(#30','IFCEXTRUDEDAREASOLID(#48'));
  const y = [...data.geometries[0].verts].filter((_,i)=>i%6===1);
  assert.ok(Math.abs(Math.max(...y)-Math.min(...y)-2/3)<1e-5);
  assert.ok(data.totalTriangles > 120);
});

test('IFC revision candidates require the whole exact code and preserve ambiguity', async () => {
  const { compareRevisionLinks } = await import('../src/ifc-revision-links.js');
  const tags = [{code:'PV-001',geometryIds:['old']}];
  const before = [{id:'old',tag:'PV-001'}];
  const compare = after => compareRevisionLinks(tags,before,after).differences[0];
  const similar = [{id:'case',tag:'pv-001'},{id:'slash',tag:'/PV-001'},{id:'prefix',name:'PV-001 Assembly'}];
  assert.deepEqual(compare(similar).after,[]);
  assert.deepEqual(compare([...similar,{id:'new',name:'PV-001'}]).after,['new']);
  assert.equal(compare([{id:'a',tag:'PV-001'},{id:'b',tag:'PV-001'}]).status,'Неоднозначное совпадение');
});

test('Model evidence measures metres and millimetres at a rotated distant origin', async () => {
  const {inspectionScene} = await import('../core/ifc/inspection-scene.mjs');
  const {twoPumps} = await import('./scene-register.mjs');
  const api = new IfcAPI();
  await api.Init();
  const evidence = raw => {
    const bytes = new TextEncoder().encode(raw);
    const id = api.OpenModel(bytes,ifcGeometrySettings(bytes,16,true));
    try {
      const data = readIfcModel(api, id);
      const result = inspectionScene(data, 'G2');
      assert.throws(() => inspectionScene({...data,parts:[]},'G2'));
      return result.elements.find(r => r.sourceCode === 'P-002');
    } finally { api.CloseModel(id); }
  };
  const source = twoPumps.buffer.toString();
  const mm = source.replace('.LENGTHUNIT.,$,.METRE.', '.LENGTHUNIT.,.MILLI.,.METRE.')
    .replace('$,1.,0.5)', '$,1000.,500.)').replace('#9,1.)', '#9,1000.)')
    .replace('(2.,0.,0.)','(2000.,0.,0.)');
  const original = evidence(source), converted = evidence(mm);
  assert.equal(original.elementId,converted.elementId);
  const errors = ['min','max'].flatMap(bound =>
    original[bound].map((value, axis) => Math.abs(value - converted[bound][axis]) * 1000));
  console.log('IFC unit conversion, maximum difference (mm)',Math.max(...errors));
  assert(Math.max(...errors) < 0.001);
  const far = source.replace('#14=', '#30=IFCDIRECTION((0.,1.,0.));\n#14=')
    .replace('#14=IFCLOCALPLACEMENT($,#2);',
      '#31=IFCCARTESIANPOINT((600000.,100000.,0.));\n#32=IFCAXIS2PLACEMENT3D(#31,$,#30);\n#14=IFCLOCALPLACEMENT($,#32);')
    .replace('IFCLOCALPLACEMENT($,#17)', 'IFCLOCALPLACEMENT(#14,#17)');
  const first = evidence(far);
  assert.deepEqual(evidence(far), first);
  assert.deepEqual(evidence(source),original);
  for (const [axis, expected] of [500,1000,1000].entries()) {
    assert(Math.abs((first.max[axis]-first.min[axis])*1000 - expected) < 0.1);
  }
});

test('Revision review uses IFC graph contents across STEP renumbering', async () => {
  const { revisionReader } = await import('../core/ifc/revision-facts.mjs');
  const { compareRevisionLinks } = await import('../src/ifc-revision-links.js');
  const api = new IfcAPI();
  await api.Init();
  const guid = '0000000000000000000011';
  const file = makeBoxIfc({guid,name:'P-023',x:10,y:20,z:0}).replace('#38=', `#40=IFCPROPERTYSINGLEVALUE('Pressure',$,IFCINTEGER(0),$);
#41=IFCPROPERTYSET('0000000000000000000012',#2,'Design',$,(#40));
#42=IFCRELDEFINESBYPROPERTIES('0000000000000000000013',#2,$,$,(#37),#41);
#38=`);
  const read = revisionReader();
  const parse = content => {
    const model = api.OpenModel(new TextEncoder().encode(content));
    try { return read(api, model); } finally { api.CloseModel(model); }
  };
  const tags = [{code:'P-023',geometryIds:[guid]}], before = parse(file);
  const diff = content => compareRevisionLinks(tags,before,parse(content)).differences;
  assert.deepEqual(diff(file.replace(/#(\d+)/g, (_,id) => '#' + (Number(id)+80))),[]);
  assert.deepEqual(diff(file.replace('#33,2.', '#33,3.'))[0].changes,['shape']);
  assert.deepEqual(diff(file.replace('(10,20,0)', '(10,22,0)'))[0].changes,['position']);
  assert.deepEqual(diff(file.replace('IFCINTEGER(0)','IFCINTEGER(7)'))[0].changes,['attributes']);
  assert.deepEqual(diff(file.replace('IFCBUILDINGELEMENTPROXY','IFCWALL'))[0].changes,['classification']);
  assert.equal(diff(file.replace(guid,'0000000000000000000017'))[0].status,'Изменился GlobalId');
  const replaced = file.replace(guid,'0000000000000000000017').replace('IFCINTEGER(0)','IFCINTEGER(9)')
    .replace('(10,20,0)', '(10,22,0)').replace('#33,2.', '#33,3.');
  assert.deepEqual(diff(replaced)[0].changes,['shape','position','attributes']);
  assert.deepEqual(diff(file.replace('IFCINTEGER(0)','$'))[0].changes,['attributes']);
  assert.deepEqual(diff(file.replace("IFCSITE('0000000000000000000002'", "IFCSITE('0000000000000000000019'"))[0].changes,['attributes']);
  assert.deepEqual(diff(file.replace("#2,'S',$", "#2,'West',$"))[0].changes,['attributes']);
  assert.deepEqual(compareRevisionLinks(tags,before,[]).differences[0].after,[]);
  assert.equal(diff(file.replace('#38=',`#48=IFCWALL('${guid}',#2,'P-023',$,$,#21,#36,$);
#38=`))[0].status,'Неоднозначное совпадение');
  assert.deepEqual(diff(file.replace('#21,#36,$','#21,$,$'))[0].changes,['unverified']);
});

test('IFC early grid and later solids share the same origin after centering', async () => {
  const api = new IfcAPI();
  await api.Init();
  const text = makeBoxIfc({guid:'0000000000000000000011',name:'Box',x:10,y:20,z:0})
    .replace('IFC2X3','IFC4').replace('#30=',`#28=IFCGRID('0000000000000000000012',#2,'Grid',$,$,#21,#25,(#26),(#27),$,$);
#24=IFCSHAPEREPRESENTATION(#10,'FootPrint','GeometricCurveSet',(#29));
#25=IFCPRODUCTDEFINITIONSHAPE($,$,(#24));
#26=IFCGRIDAXIS('1',#40,.T.);
#27=IFCGRIDAXIS('2',#41,.T.);
#29=IFCGEOMETRICCURVESET((#40,#41));
#40=IFCPOLYLINE((#32,#42));
#41=IFCPOLYLINE((#32,#43));
#42=IFCCARTESIANPOINT((2.,0.));
#43=IFCCARTESIANPOINT((0.,2.));
#30=`);
  const bytes=new TextEncoder().encode(text);
  const id=api.OpenModel(bytes,ifcGeometrySettings(bytes,16,true));
  try {
    const data=readIfcModel(api,id);
    const find=cls=>data.parts.find(p=>data.elements[p.elemIdx][1]===cls).matrix;
    const grid=find('IfcGrid'), body=find('IfcBuildingElementProxy');
    assert.equal(grid[13],body[13]-1);
    assert.equal(Math.hypot(grid[12]-body[12],grid[14]-body[14]),1);
  } finally { api.CloseModel(id); }
});

test('Line batches compact hidden segments, preserve picking sources and survive partial unload', async () => {
  const { LineSegments, LineBasicMaterial } = await import('three');
  const { updateIfcBatches, pruneIfcBatches } = await import('../src/ifc-render-batches.js');
  const group = new Group(), material = new LineBasicMaterial();
  const parts = [0,2,4].map(x=>{
    const geo = new BufferGeometry();
    geo.setAttribute('position',new BufferAttribute(new Float32Array([0,0,0,1,0,0]),3));
    geo.setIndex([0,1]);
    const line = new LineSegments(geo,material);
    line.matrix.makeTranslation(x,0,0);
    return line;
  });
  const result = await buildIfcBatches([{parts}], group, 1000, async()=>{});
  assert.equal(result.batches.length,1);
  const {mesh,index} = result.batches[0];
  assert.ok(mesh.isLineSegments);
  assert.equal(mesh.geometry.attributes.position.getX(5),5);
  parts[1].visible=false;
  updateIfcBatches(result.batches,group);
  assert.deepEqual([...index.array.slice(0,4)],[0,1,4,5]);
  assert.equal(mesh.geometry.drawRange.count,4);
  parts[1].visible=true;
  parts[1].material=new LineBasicMaterial();
  updateIfcBatches(result.batches,group);
  assert.equal(parts[1].parent,group);
  assert.equal(mesh.geometry.drawRange.count,4);
  parts[1].material=material;
  updateIfcBatches(result.batches,group);
  assert.equal(parts[1].parent,null);
  assert.equal(mesh.geometry.drawRange.count,6);
  const remaining=pruneIfcBatches(result.batches,new Set([parts[0]]),group);
  assert.equal(remaining[0].mesh.geometry.drawRange.count,4);
  assert.deepEqual([...parts[1].geometry.index.array],[0,1]);
});

test('Merged solids preserve positions and winding while economizing on normals and hidden faces', async () => {
  const { updateIfcBatches } = await import('../src/ifc-render-batches.js');
  const group=new Group(),material=new MeshLambertMaterial();
  const parts=[1,-1].map(scale=>{
    const geo=new BufferGeometry();
    geo.setAttribute('position',new BufferAttribute(new Float32Array([0,0,0,1,0,0,0,1,0]),3));
    geo.setAttribute('normal',new BufferAttribute(new Float32Array([0,0,1,0,0,1,0,0,1]),3));
    geo.setIndex([0,1,2]);
    const mesh=new Mesh(geo,material);
    mesh.matrix.makeScale(scale,1,1);
    return mesh;
  });
  const result=await buildIfcBatches([{parts}],group,110,async()=>{});
  assert.equal(result.batches.length,1);
  const {mesh,index}=result.batches[0];
  assert.equal(mesh.geometry.attributes.position.getX(4),-1);
  assert.equal(mesh.geometry.attributes.normal.getZ(4),1);
  assert.deepEqual([...index.array],[0,1,2,3,5,4]);
  parts[0].visible=false;
  updateIfcBatches(result.batches,group);
  assert.equal(mesh.geometry.drawRange.count,3);
  assert.deepEqual([...index.array.slice(0,3)],[3,5,4]);
});

test('Motion detail uses real indexed surfaces, restores fine geometry and respects visibility', async () => {
  const { SphereGeometry } = await import('three');
  const { buildMotionDetail, renderMotion, disposeMotion } = await import('../src/motion-detail.js');
  const { updateIfcBatches } = await import('../src/ifc-render-batches.js');
  const group=new Group(), material=new MeshLambertMaterial();
  const shared=new SphereGeometry(1,32,24);
  const parts=[shared,shared,new SphereGeometry(1,32,24),new SphereGeometry(2,32,24)].map((geo,i)=>{
    geo.computeBoundingBox();
    const mesh=new Mesh(geo,material);
    mesh.matrix.makeTranslation(i*4,0,0);
    return mesh;
  });
  const {batches}=await buildIfcBatches([{parts}],group,1e7,async()=>{});
  assert.equal(batches.length,2);
  const exact=batches.map(b=>b.mesh.geometry);
  const budget=await buildMotionDetail(batches,1e6,async()=>{});
  assert.ok(budget>0&&budget<1e6);
  const layers=[{visible:true,batches}];
  const render=fn=>renderMotion(layers,0.1,fn);
  assert.throws(()=>render(()=>{
    batches.forEach(({mesh},i)=>{
      assert.ok(mesh.geometry.index.count>0 && mesh.geometry.index.count < exact[i].index.count);
      assert.equal(mesh.geometry.attributes.position,exact[i].attributes.position);
      assert.ok(mesh.geometry.index.array.every(n=>n<mesh.geometry.attributes.position.count));
    });
    throw Error('renderer failed');
  }),/renderer failed/);
  batches.forEach(({mesh},i)=>assert.equal(mesh.geometry,exact[i]));
  renderMotion(layers,0,()=>batches.forEach(({mesh},i)=>assert.equal(mesh.geometry,exact[i])));
  parts[2].visible=false;
  updateIfcBatches(batches,group);
  render(()=>assert.equal(batches[1].mesh.geometry,exact[1]));
  batches.forEach(disposeMotion);
  assert.equal(await buildMotionDetail(batches,0,async()=>{}),0);
});

test('P3DM keeps exact positions without retaining serialized attributes in vertex buffers', async () => {
  const { decodeP3DM } = await import('../src/mesh-loader.js');
  const meta = new TextEncoder().encode(JSON.stringify({elements:[],meta:{}}));
  const buffer = new ArrayBuffer(36+72+8+meta.length);
  const bytes = new Uint8Array(buffer);
  bytes.set(new TextEncoder().encode('P3DM'));
  new Uint32Array(buffer,4,8).set([1,1,0,0,meta.length,18,3,2]);
  const input=new Float32Array(buffer,36,18);
  input.set([1234.567,0,0,-0.6,0.8,0,1,0,0,0,0,1,0,1,0,0,1,0]);
  new Uint16Array(buffer,108,3).set([0,1,2]);
  bytes.set(meta,116);
  const geo=decodeP3DM(buffer).geometries[0];
  assert.equal(geo.attributes.position.getX(0),input[0]);
  assert.ok(Math.abs(geo.attributes.normal.getX(0)+0.6)<0.005);
  assert.ok(geo.attributes.normal.normalized);
  assert.notEqual(geo.attributes.position.array.buffer,buffer);
  assert.notEqual(geo.index.array.buffer,buffer);
  assert.deepEqual([...geo.index.array],[0,1,2]);
});
