import { runtimeManifestPlugin } from './scripts/runtime-manifest.mjs';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [runtimeManifestPlugin()],
  worker: { format: 'iife' }
});
