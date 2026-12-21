import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  worker: { format: 'iife' },
  build: { outDir: 'dist-report', rollupOptions: { input: 'report-model.html' } }
});
