import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { notices } from './scripts/notices.mjs';
import { readFileSync } from 'node:fs';
import { portalCsp } from './server/local-policy.mjs';
import { runtimeManifestPlugin } from './scripts/runtime-manifest.mjs';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const icon = readFileSync(new URL('./public/icon-192.png', import.meta.url)).toString('base64');

function compressedWasmPlugin() {
  const require = createRequire(import.meta.url);
  const modules = new Set(['web-ifc/web-ifc.wasm?url', 'sql.js/dist/sql-wasm-browser.wasm?url']);
  const prefix = '\0compressed-wasm:';
  return {
    name: 'compressed-portable-wasm',
    enforce: 'pre',
    resolveId(id) {
      if (modules.has(id)) return prefix + id.slice(0,-4);
    },
    load(id) {
      if (!id.startsWith(prefix)) return;
      const file = require.resolve(id.slice(prefix.length));
      this.addWatchFile(file);
      const data = gzipSync(readFileSync(file), {level:9}).toString('base64');
      return "export default 'data:application/gzip;base64," + data + "';";
    }
  };
}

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
  plugins: [compressedWasmPlugin(), runtimeManifestPlugin(), portableHtmlPlugin(mode === 'report'), viteSingleFile({ removeViteModuleLoader: true })],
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
