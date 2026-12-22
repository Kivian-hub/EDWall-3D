#!/usr/bin/env bash
set -euo pipefail

image=${1:?Pass the image built from Dockerfile}
scratch=$(mktemp -d "${DOCKER_SMOKE_ROOT:-${RUNNER_TEMP:-/tmp}}/edwall-docker.XXXXXXXX")
project=$(basename "$scratch" | tr '[:upper:].' '[:lower:]-')
export EDWALL_UID=${EDWALL_UID:-$(id -u)} EDWALL_GID=${EDWALL_GID:-$(id -g)}
export TECTUM_PORT=${DOCKER_SMOKE_PORT:-18875}
export TECTUM_VIEWER_PARENT_ORIGINS= TECTUM_SNAPSHOT_ACCESS_FILE= TECTUM_MB_URL=

mkdir "$scratch/data"
if [[ $(id -u) == 0 ]]; then
  chown "$EDWALL_UID:$EDWALL_GID" "$scratch/data"
fi
cat >"$scratch/compose.yml" <<EOF
services:
  edwall-server:
    image: $image
    volumes:
      - type: bind
        source: $scratch/data
        target: /data
        bind:
          create_host_path: false
EOF
compose=(docker compose --project-name "$project" -f docker-compose.example.yml -f "$scratch/compose.yml")
cleanup() {
  status=$?
  if (( status != 0 )); then
    "${compose[@]}" logs --no-color
  fi
  "${compose[@]}" down
  echo "Smoke test data: $scratch"
}
trap cleanup EXIT

docker compose -f docker-compose.example.yml config --quiet
[[ $(docker image inspect --format '{{.Config.User}}' "$image") == node ]]
"${compose[@]}" up -d --no-build --wait --wait-timeout 80
id=$("${compose[@]}" ps -q edwall-server)
[[ $(docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "$id") == true ]]
"${compose[@]}" exec -T edwall-server node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

assert.notEqual(process.getuid(), 0);
const status = readFileSync('/proc/self/status', 'utf8');
assert.match(status, /^CapEff:\s+0+$/m);
assert.match(status, /^NoNewPrivs:\s+1$/m);
assert.ok(!existsSync('/app/data/docker-private-canary.txt'));
const origin = 'http://127.0.0.1:' + process.env.TECTUM_PORT;
const page = await fetch(origin);
assert.equal(page.status, 200);
assert.match(await page.text(), /EDWall-3D/);
const created = await fetch(origin + '/api/projects', {
  method: 'POST',
  headers: { Origin: origin, 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'Docker smoke project' }),
});
assert.equal(created.status, 201, await created.clone().text());
const { path } = await created.json();
const backup = await fetch(origin + path + '/api/backup.zip');
assert.equal(backup.status, 200);
assert.ok(Buffer.from(await backup.arrayBuffer()).subarray(0, 2).equals(Buffer.from('PK')));
console.log('Non-root server created a project and returned its ZIP backup.');
JS

"${compose[@]}" up -d --no-build --force-recreate --wait --wait-timeout 80
"${compose[@]}" exec -T edwall-server node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
const response = await fetch('http://127.0.0.1:' + process.env.TECTUM_PORT + '/api/projects');
assert.equal(response.status, 200);
const { projects } = await response.json();
assert.ok(projects.some(({ name }) => name === 'Docker smoke project'));
console.log('Replacement container is healthy on the configured port and retained the project.');
JS
