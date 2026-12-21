import { parentPort, workerData } from 'node:worker_threads';
import { withModelFile, modelHash } from '../ifc/model-file.mjs';
import { openNwdSession } from './nwd-session.mjs';
import { inspectNwdCoverage } from './nwd-coverage.mjs';
import { inspectRevision } from './nwd-revision-compare.mjs';


withModelFile(workerData.path, bytes => {
  const {task,query} = workerData;
  const sha256 = task === 'revision' || query.managed?.length || query.selected?.some(([,ref]) => ref.revision)
    ? modelHash(bytes) : null;
  if (task === 'revision' && sha256 !== query.model.sha256) throw new Error('Файл выпуска изменился.');
  const session = openNwdSession(bytes);
  parentPort.postMessage(task === 'revision' ? inspectRevision(session,query) : inspectNwdCoverage(session,query,sha256));
});
