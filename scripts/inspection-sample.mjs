// Generate conformance evidence from a synthetic IFC. No project or local storage is opened.
import { IfcAPI } from 'web-ifc';
import { writeFileSync } from 'node:fs';
import { twoPumps } from '../test/scene-register.mjs';
import { ifcGeometrySettings, readIfcModel } from '../core/ifc/ifc-model.mjs';
import { inspectionScene } from '../core/ifc/inspection-scene.mjs';
import { buildInspectionModelRelease } from '../core/exchange/wire-acceptance.mjs';
import assert from 'node:assert/strict';

const source = twoPumps.buffer.toString().replaceAll('P-002','M-102')
  .replace("'M-102',$,'PUMP'", "'M-102',$,'MOTOR'")
  .replace('#20=', `#21=IFCCARTESIANPOINT((4.,0.,0.));
#22=IFCAXIS2PLACEMENT3D(#21,$,$);
#23=IFCLOCALPLACEMENT($,#22);
#24=IFCBUILDINGELEMENTPROXY('1Q4MXLDEH3NAlX70Ogg8w8',$,'V-003',$,'VALVE',#23,#13,'V-003',.NOTDEFINED.);
#20=`).replace('(#15,#19)', '(#15,#19,#24)');
const bytes = new TextEncoder().encode(source);
const api = new IfcAPI();
await api.Init();
const id = api.OpenModel(bytes, ifcGeometrySettings(bytes, 16, true));
try {
  const scene = inspectionScene(readIfcModel(api, id), 'G2');
  const bindings = [
    ['P-001','3ej2w7Jjd0AHhSssKyZVqE'], ['M-102','1Q4MXLDEH3NAlX70Ogg8w7'], ['V-003','1Q4MXLDEH3NAlX70Ogg8w8']
  ].map(([position, elementId], i) => ({
    objectId: 'EQ-' + (i+1), elementId, site: 'North', position, revision: 'A1', sourceCode: position,
    instance: 'SN-00' + (i+1), evidenceId: 'View-0' + i, status: 'confirmed'
  }));
  assert.throws(() => buildInspectionModelRelease(scene, bindings.slice(1)));
  assert.throws(() => buildInspectionModelRelease(scene, bindings.map(row => ({...row, status:'pending'}))));
  assert.throws(() => buildInspectionModelRelease(scene, bindings.map(row => ({...row, sourceCode:'M-102'}))));
  const release = buildInspectionModelRelease(scene,bindings);
  writeFileSync(process.argv[2], release.bytes, {flag:'wx'});
  writeFileSync(process.argv[3], JSON.stringify(release.payload), {flag:'wx'});
  console.log(scene.elements);
} finally {
  api.CloseModel(id);
}
