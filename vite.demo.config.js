import { runtimeManifestPlugin } from './scripts/runtime-manifest.mjs';
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { notices } from './scripts/notices.mjs';

const icon = readFileSync(new URL('./public/icon-192.png', import.meta.url)).toString('base64');
const policy = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self' blob: data:",
  "connect-src 'self' blob: data:",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  "manifest-src 'self'",
  "frame-src 'self' blob:"
].join('; ');

function demoHtmlPlugin() {
  return {
    name: 'tectum-demo-html',
    transformIndexHtml(html) {
      return html
        .replace('</body>', () => '<template id="component-notices">'+notices().replaceAll('&','&amp;').replaceAll('<','&lt;')+'</template></body>')
        .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta http-equiv="x-dns-prefetch-control" content="off">')
        .replace(/<link[^>]+rel="(?:manifest|apple-touch-icon|icon)"[^>]*>\s*/gi, '')
        .replace('</head>', `<link rel="icon" href="data:image/png;base64,${icon}">
<script>window.__PORTABLE_MODE__ = true; window.__TECTUM_DEMO__ = true;</script>
</head>`);
    }
  };
}

export default defineConfig({
  publicDir: 'demo-build',
  base: './',
  worker: { format: 'iife' },
  plugins: [runtimeManifestPlugin(), demoHtmlPlugin()],
  build: {
    outDir: 'dist-demo',
    emptyOutDir: true,
    rollupOptions: { input: 'index.html' }
  }
});
