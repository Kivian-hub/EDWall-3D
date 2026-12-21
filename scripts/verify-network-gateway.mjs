import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const roots = ['src', 'core', 'server', 'metabase', 'packages'];
const extensions = /\.(?:js|mjs|cjs)$/;
const allowed = new Set(['public/sw.js']);
const patterns = [
  ['raw fetch', /(?<![A-Za-z0-9_$])fetch\s*\(/],
  ['XMLHttpRequest', /new\s+XMLHttpRequest\b/],
  ['WebSocket', /new\s+(?:window\.)?WebSocket\b/],
  ['EventSource', /new\s+(?:window\.)?EventSource\b/],
  ['sendBeacon', /\bsendBeacon\s*\(/],
  ['WebTransport', /new\s+WebTransport\b/],
  ['RTCPeerConnection', /new\s+RTCPeerConnection\b/],
];
const violations = [];
function walk(directory) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    const stats = statSync(path);
    if (stats.isDirectory()) { if (name !== 'node_modules' && name !== 'test') walk(path); continue; }
    if (!extensions.test(name)) continue;
    const normalized = relative(process.cwd(), path).split(sep).join('/');
    if (allowed.has(normalized)) continue;
    const lines = readFileSync(path, 'utf8').split(/\r?\n/);
    lines.forEach((text, index) => {
      const trimmed = text.trimStart();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
      for (const [label, pattern] of patterns) if (pattern.test(text)) violations.push(normalized + ':' + (index + 1) + ' [' + label + '] ' + text.trim());
    });
  }
}
for (const root of roots) walk(root);
if (violations.length) {
  console.error('Network gateway bypass found. Use netFetch instead:');
  for (const line of violations) console.error('  ' + line);
  process.exitCode = 1;
} else {
  console.log('Network gateway verified: no direct fetch/XHR/WebSocket/EventSource calls in feature code.');
}
