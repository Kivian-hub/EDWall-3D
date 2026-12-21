import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { NETWORK_MODES, normalizeNetworkPolicyState } from '../core/network/policy.mjs';

export function serverNetworkPolicyPath(dataDirectory) {
  return dataDirectory.replace(/[\\/]+$/, '') + '/network-policy.json';
}

export async function loadServerNetworkPolicy(path) {
  try {
    const parsed = JSON.parse(await readFile(path, 'utf8'));
    return normalizeNetworkPolicyState(parsed);
  } catch (error) {
    if (error?.code !== 'ENOENT' && !(error instanceof SyntaxError)) {
      console.warn('Could not read the server network policy file; starting in Local only.');
    }
    return { mode: 'local', allowlist: [] };
  }
}

export async function saveServerNetworkPolicy(path, policy) {
  if (!NETWORK_MODES.includes(policy?.mode)) throw new Error('Invalid server network mode.');
  const normalized = normalizeNetworkPolicyState(policy);
  if (normalized.allowlist.length !== (Array.isArray(policy?.allowlist) ? policy.allowlist.length : 0)) {
    throw new Error('Invalid server allowlist entry.');
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
  return normalized;
}
