// Restrict only this project's own manifest. Third-party package metadata,
// licence notices and the source manifest used by Node and npm stay intact.
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };

const source = fileURLToPath(new URL('../package.json', import.meta.url)).replaceAll('\\', '/');
const { name, version, type, license, engines } = pkg;
export const runtimeManifest = JSON.stringify({ name, version, type, license, engines, private: true }, null, 2) + '\n';

export function runtimeManifestPlugin() {
  return {
    name: 'runtime-manifest',
    enforce: 'pre',
    load(id) {
      if (id.replaceAll('\\', '/') === source) return runtimeManifest;
    }
  };
}
