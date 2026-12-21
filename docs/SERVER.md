# EDWall-3D Server — minimal Docker hosting

Official server platform: Linux x86-64. The image uses Node.js 24 and binds loopback (`127.0.0.1`); the Compose file uses `network_mode: host` so the server's strict Host/local-address check keeps working while port 8775 is reachable on the Linux host. Do not expose it to the public internet; put access control and TLS in front of it if needed.

## Run

1. Copy `docker-compose.example.yml` to `docker-compose.yml` and create `./data`.
2. `docker compose up -d --build` (the image is tagged `edwall-server:local`).
3. Open `http://127.0.0.1:8775/`; `/api/health` answers JSON.
4. Data survives container removal in the bind mount `./data:/data` (`TECTUM_DATA_DIR=/data`).

The image is built from `Dockerfile`: a Node 24 build stage runs `npm ci` and `npm run build`, prunes dev dependencies, then copies the runtime (server/core/packages/scripts/dist/data/public/launcher). It has no auto-update or telemetry.

## Health, data and recovery

- Healthcheck: `GET /api/health` from inside the container (`fetch('http://127.0.0.1:8775/api/health')`), plus the matching Compose healthcheck. The route is also reachable without LAN auth, as before.
- Backups: the existing `GET /api/backup.zip` downloads a verified project archive; `./data` is the persistent store (SQLite database, snapshots, custom models, attachments).
- Restore: stop the stack, restore an archive into a fresh folder with `node scripts/restore-project.mjs <backup.zip> <target-folder>` from the image or host, inspect the verified output, then put its contents in `./data` and start the stack again. Never restore over a running data volume.
- The live workspace follows the single-owner boundary. Restrict any reverse proxy to the routes that its audience needs.
- For hosted reports install only the verified [report bundle](SNAPSHOT-REPORT.md) in `./data/snapshots/<id>/<revision>/`. Every request under `/r/` requires a valid policy at `./data/snapshot-access.json` or `TECTUM_SNAPSHOT_ACCESS_FILE` and an exact [grant](SNAPSHOT-CONTRACT.md). A missing policy returns 503, including on first startup. A proxy must pass the authenticated session and respect `Cache-Control: private, no-store`. Keep backup files and the policy outside the web root.
- Optional iframe allowlist: set `TECTUM_VIEWER_PARENT_ORIGINS` to exact dashboard origins (comma-separated). `/r/<snapshot>/<revision>/viewer.html` then gets CSP `frame-ancestors 'self' <list>` and the same list injected for `tectum:select`; wildcards are rejected.

## Limits

- `network_mode: host` is the supported Linux deployment. Docker Desktop on Windows/macOS is not the official target for this minimum (use the native Windows server/Desktop path).
- No Caddy/TLS terminator is bundled for this server minimum; `metabase/` is the separate Metabase example stack.
- Import of documents beyond the existing per-file limits, larger-model Desktop and scheduled connectors remain outside 0.2 server minimum.
## Verification (2026-12-18)

- `docker build -t edwall-server:local -f Dockerfile .` builds cleanly with BuildKit.
- A container with a mounted data directory responds `200` on `/api/health` and `/`, reports `healthy`, and preserves state across restarts.
- `docker compose -f docker-compose.example.yml config --quiet` exited 0. The temporary test container and data were removed afterwards; the image remains locally available.
- `test/server-docker.test.mjs` guards the Dockerfile/compose/docs contract; base suite is 363 tests.

### AC-07 smoke on the D6 snapshot volume (rebuilt image `410a8110b462`, HEAD `5f4efd7`)

- Container with host networking and `-v .planning/d6-data:/data`: `/api/health` 200; `/` 200; `/r/demo-pump-station-ba294b/1/viewer.html` 200 (11,775,431 B) with CSP `frame-ancestors 'self' http://127.0.0.1:31777` and injected parent allowlist; `/r/.../viewer-data.json` 200 (22,954 B).
- `/api/backup.zip` 200 (431,046 B), ZIP entries `tags.sqlite`, `plant-room.ifc`, `backup-info.json`.
- Image healthcheck reached `healthy`; `docker restart` returned to `healthy` and viewer still 200. Removing the container and starting a new one with the same data volume still served health, viewer and data. The test containers were then removed; the data volume stayed.
- Restore was exercised after the rebuild: `restore-project.mjs` verified `tags.sqlite` and `plant-room.ifc` from the downloaded `/api/backup.zip`, restored them into a fresh folder inside the image, and the result booted with health 200, 130 tags and root 200. The restore now removes SQLite `-wal`/`-shm` sidecar files before renaming the database (previously it left `incomplete.sqlite-shm/-wal`).
- The actual example Compose file was then started unchanged (`docker compose -f docker-compose.example.yml up -d`) with the D6 snapshot data staged under `./data`: `docker compose ps` reported `edwall-server running healthy`; `/api/health` 200, `/` 200, `/api/tags` 130 tags (first EL201), `/r/demo-pump-station-ba294b/1/viewer.html` 200 (11,775,345 B), `viewer-data.json` 200, and the Docker healthcheck reached `healthy`. `docker compose down` stopped and removed the container; copied data was removed and `./data` returned to its four tracked seed files.
- AC-07 compose-up path is now exercised end-to-end; the only remaining server-adjacent gap in the plan is the separate D6 compose/Caddy + restricted-question path.