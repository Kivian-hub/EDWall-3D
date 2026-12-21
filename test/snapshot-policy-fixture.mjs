import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function grantLocalSnapshot(directory, snapshotId, revisions = [1]) {
  return writeFile(join(directory, 'snapshot-access.json'), JSON.stringify({
    version: 1, localOwner: 'allow',
    projects: { demo: [snapshotId] },
    users: { 'local-owner': { grants: [{ project: 'demo', snapshotId, revisions, expiresAt: null }] } }
  }));
}
