import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';

const BOX_IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('box.ifc','2026-01-01T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('0000000000000000000001',#2,'P',$,$,$,$,(#10),#7);
#2=IFCOWNERHISTORY(#3,#6,$,.NOCHANGE.,$,$,$,0);
#3=IFCPERSONANDORGANIZATION(#4,#5,$);
#4=IFCPERSON($,'U',$,$,$,$,$);
#5=IFCORGANIZATION($,'O',$,$,$);
#6=IFCAPPLICATION(#5,'1','A','A');
#7=IFCUNITASSIGNMENT((#8,#9));
#8=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#9=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#10=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#11,$);
#11=IFCAXIS2PLACEMENT3D(#12,$,$);
#12=IFCCARTESIANPOINT((0.,0.,0.));
#19=IFCCARTESIANPOINT((1.,2.,3.));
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
#37=IFCBUILDINGELEMENTPROXY('0000000000000000000005',#2,'Box-01',$,$,#21,#36,$);
#38=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000004',#2,$,$,(#37),#22);
ENDSEC;
END-ISO-10303-21;`;

const FAKE_OK = `
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
writeFileSync(args[args.length - 3], ${JSON.stringify(BOX_IFC)});
`;

const FAKE_FAIL = `
process.stderr.write('InvalidDataException: broken container\\n');
process.exit(3);
`;

async function makeFixture(t, scriptBody) {
  const dir = await mkdtemp(join(tmpdir(), 'nwcio-worker-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fakeScript = join(dir, 'fake-nwcio.mjs');
  await writeFile(fakeScript, scriptBody, 'utf8');
  const inputPath = join(dir, 'model.nwd');
  await writeFile(inputPath, '#LcUStream-V1.1 binary double release C lichunk-008\n');
  const outputPath = join(dir, 'model.mesh.gz');
  return { dir, fakeScript, inputPath, outputPath };
}

function runWorker(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../core/ifc/ifc-preprocess-worker.mjs', import.meta.url), { workerData });
    worker.on('message', resolve);
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code !== 0) reject(new Error('worker exit ' + code));
    });
  });
}

test('препроцессинг NWD конвертирует в IFC и строит P3DM-кэш', async (t) => {
  const { fakeScript, inputPath, outputPath } = await makeFixture(t, FAKE_OK);
  const prev = process.env.NWCIO_PATH;
  process.env.NWCIO_PATH = fakeScript;
  t.after(() => {
    if (prev === undefined) delete process.env.NWCIO_PATH;
    else process.env.NWCIO_PATH = prev;
  });
  const msg = await runWorker({ inputPath, attPath: '', outputPath, coordinateToOrigin: true });
  assert.equal(msg.ok, true, msg.error);
  assert.equal(msg.stats.elements, 1);
  assert.ok(msg.stats.triangles > 0);
  const raw = gunzipSync(await readFile(outputPath));
  assert.equal(raw.subarray(0, 4).toString('ascii'), 'P3DM');
});

test('препроцессинг NWD передаёт ошибку конвертера', async (t) => {
  const { fakeScript, inputPath, outputPath } = await makeFixture(t, FAKE_FAIL);
  const prev = process.env.NWCIO_PATH;
  process.env.NWCIO_PATH = fakeScript;
  t.after(() => {
    if (prev === undefined) delete process.env.NWCIO_PATH;
    else process.env.NWCIO_PATH = prev;
  });
  const msg = await runWorker({ inputPath, attPath: '', outputPath, coordinateToOrigin: true });
  assert.equal(msg.ok, false);
  assert.ok(msg.error.includes('NwcIO'));
  assert.ok(msg.error.includes('broken container'));
});