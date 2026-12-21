import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('EDWall-3D Server Docker packaging has Node 24 build, healthcheck and persistent data', () => {
  const dockerfile = readFileSync('Dockerfile', 'utf8');
  const compose = readFileSync('docker-compose.example.yml', 'utf8');
  const docs = readFileSync('docs/SERVER.md', 'utf8');
  assert.match(dockerfile, /FROM node:24-bookworm-slim AS build/);
  assert.match(dockerfile, /RUN npm ci/);
  assert.match(dockerfile, /RUN npm run build/);
  assert.match(dockerfile, /RUN npm prune --omit=dev/);
  assert.match(dockerfile, /TECTUM_DATA_DIR=\/data/);
  assert.match(dockerfile, /VOLUME \["\/data"\]/);
  assert.match(dockerfile, /HEALTHCHECK[\s\S]*\/api\/health/);
  assert.match(compose, /image: edwall-server:0\.2-beta/);
  assert.match(compose, /network_mode: host/);
  assert.match(compose, /- \.\/data:\/data/);
  assert.match(compose, /TECTUM_VIEWER_PARENT_ORIGINS/);
  assert.doesNotMatch(compose, /:latest\b/);
  assert.match(docs, /\/api\/health/);
  assert.match(docs, /\/api\/backup\.zip/);
  assert.match(docs, /restore-project\.mjs/);
});
