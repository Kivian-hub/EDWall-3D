import { runtimeManifestPlugin } from './scripts/runtime-manifest.mjs';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  plugins: [runtimeManifestPlugin()],
  worker: { format: 'iife' },
  build: { outDir: 'dist-report', rollupOptions: { input: 'report-model.html' } }
});
