import { notices } from './scripts/notices.mjs';
import { readFileSync } from 'node:fs';
import { portalCsp } from './server/local-policy.mjs';
import { runtimeManifestPlugin } from './scripts/runtime-manifest.mjs';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const icon = readFileSync(new URL('./public/icon-192.png', import.meta.url)).toString('base64');

function portableHtmlPlugin(report) {
  return {
    name: 'portable-html-cleanup',
    transformIndexHtml(html) {
      const policy = portalCsp({ portable: !report, embedded: report, pdfPreview: !report });
      return html
        .replace('</body>', () => '<template id="component-notices">'+notices().replaceAll('&','&amp;').replaceAll('<','&lt;')+'</template></body>')
        .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta http-equiv="x-dns-prefetch-control" content="off">')
        .replace(/<link[^>]+rel="(?:manifest|apple-touch-icon|icon)"[^>]*>\s*/gi, '')
        .replace(
          '</head>',
          `<link rel="icon" href="data:image/png;base64,${icon}">
<script>window.__PORTABLE_MODE__ = true;</script>
</head>`
        );
    }
  };
}

export default defineConfig(({ mode }) => ({
  publicDir: mode === 'report' ? false : 'public',
  base: './',
  worker: { format: 'iife' },
  plugins: [runtimeManifestPlugin(), portableHtmlPlugin(mode === 'report'), viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: 'dist-portable',
    emptyOutDir: true,
    assetsInlineLimit: 100 * 1024 * 1024,
    cssCodeSplit: false,
    rollupOptions: {
      input: 'index.html'
    }
  }
}));
