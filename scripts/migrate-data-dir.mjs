import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUBLIC_VERSION } from './release-identity.mjs';
import { createInterface } from 'node:readline/promises';
import { legacyDataDirectoryCandidates, migrateLegacyDataDirectory, resolveDataDirectory, upgradeInstalledData } from '../server/data-directory.mjs';

const portalRoot = fileURLToPath(new URL('../', import.meta.url));
const dataDirectory = resolveDataDirectory({ portalRoot });
const args = process.argv.slice(2);
if (args.includes('--installed-upgrade')) {
  try {
    const installed = upgradeInstalledData({ portalRoot, version: PUBLIC_VERSION });
    if (installed) console.log('Previous installation backup: ' + installed.backup);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  process.exit(0);
}
const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const candidates = legacyDataDirectoryCandidates({ portalRoot, dataDirectory });
const from = option('--from') || (candidates.length === 1 ? candidates[0] : undefined);
if (args.includes('--list')) { for (const item of candidates) console.log(item); process.exit(0); }
if (!from) {
  console.error('No single legacy data directory was found. Pass --from <path>. Candidates:');
  for (const item of candidates) console.error('  ' + item);
  process.exit(2);
}
if (!args.includes('--yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('Copy ' + path.resolve(from) + ' to ' + dataDirectory + ' with a backup? [y/N] ');
  rl.close();
  if (!/^(?:y|yes|д|да)$/i.test(answer.trim())) { console.log('Cancelled. Nothing was changed.'); process.exit(1); }
}
const result = migrateLegacyDataDirectory({ from, to: dataDirectory, installed: true });
console.log('Copied legacy data to ' + result.to);
console.log('Backup: ' + result.backup);
console.log('The source directory was not changed.');
