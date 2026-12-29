# EDWall-3D Server — minimal Docker hosting

Official server platform: Linux x86-64. The image uses Node.js 24 and binds loopback (`127.0.0.1`); the Compose file uses `network_mode: host` so the server's strict Host/local-address check keeps working while port 8775 is reachable on the Linux host. Do not expose it to the public internet; put access control and TLS in front of it if needed.

## Run

1. Copy `docker-compose.example.yml` to `docker-compose.yml`. For a new deployment, create the private data directory with the service account's UID and GID. The example defaults to `1000:1000`.

   ~~~sh
   sudo install -d -m 0750 -o 1000 -g 1000 ./data
   ~~~

   For a different non-root service account, set `EDWALL_UID` and `EDWALL_GID` in Compose's environment. The chosen account needs read and write access to existing database files, journals, and their directories. When using a named Docker volume directly with the image, keep the default image user or prepare the volume for the chosen account.
2. `docker compose up -d --build` (the image is tagged `edwall-server:local`).
3. Open `http://127.0.0.1:8775/`; `/api/health` answers JSON.
4. Data survives container removal in the bind mount `./data:/data` (`TECTUM_DATA_DIR=/data`).

The Dockerfile pins the Node 24 base by digest and disables dependency lifecycle scripts during install and prune. The application runs as the unprivileged `node` user by default. Compose drops all Linux capabilities, prohibits privilege escalation, mounts the image filesystem read-only, and provides writable `/data` and temporary `/tmp`. Only the tracked fixture files in `data/` enter the build context.

### Upgrade an existing Compose deployment

Stop the old stack from its original directory and make a backup of its bind-mounted `./data` before replacing the Compose file. Preserve your environment overrides, including the port. Check the ownership of `./data` and its contents. If the old root container created files that the new service account cannot write, change ownership within that deployment's data directory to the selected non-root UID and GID. Start the new stack, check `docker compose ps` and reopen a known project. This keeps the same data path and database.

## Health, data and recovery

- Healthcheck: `GET /api/health` on loopback inside the container. Set `TECTUM_PORT` in the Compose environment to change both the listening port and healthcheck target. The route is reachable without LAN auth.
- Download a project backup from the host computer in single-user mode. With project roles enabled, only an approver with access to that project may use `GET /api/backup.zip`. The archive includes project data and excludes server credentials. Store the archive and the administrator's access settings separately.
- Stop the stack and run `node scripts/restore-project.mjs <backup.zip> <target-folder>` from the image or host. Choose a new folder under a private directory. A failed verification can be retried at the same destination. After an abrupt power loss, keep any unfinished recovery folder private and start a new recovery. Never restore over a running volume.
- For a protected project, configure `TECTUM_ROLE_POLICY_FILE` separately with the grants for the restored project. Verify the target project's identity and permitted users before starting it. Reissue credentials, including any found in older archives. Keep the complete restored folder together. Check the project, a document and a restricted user's permissions after sign-in.
- On a port conflict the server stops before creating the project. Stop the other instance or select a free port before retrying.
- The live workspace follows the single-owner boundary. Restrict any reverse proxy to the routes that its audience needs.
- For hosted reports install only the verified [report bundle](SNAPSHOT-REPORT.md) in `./data/snapshots/<id>/<revision>/`. Every request under `/r/` requires a valid policy at `./data/snapshot-access.json` or `TECTUM_SNAPSHOT_ACCESS_FILE` and an exact [grant](SNAPSHOT-CONTRACT.md). A missing policy returns 503, including on first startup. A proxy must pass the authenticated session and respect `Cache-Control: private, no-store`. Keep backup files and the policy outside the web root.
- Optional iframe allowlist: set `TECTUM_VIEWER_PARENT_ORIGINS` to exact dashboard origins (comma-separated). `/r/<snapshot>/<revision>/viewer.html` then gets CSP `frame-ancestors 'self' <list>` and the same list injected for `tectum:select`; wildcards are rejected.

## Limits

- `network_mode: host` is the supported Linux deployment. Docker Desktop on Windows/macOS is not the official target for this minimum (use the native Windows server/Desktop path).
- No Caddy/TLS terminator is bundled for this server minimum; `metabase/` is the separate Metabase example stack.
- Import of documents beyond the existing per-file limits, larger-model Desktop and scheduled connectors remain outside 0.2 server minimum.
## Запуск и обновление Linux-сервера

Скопируйте `docker-compose.example.yml` в `docker-compose.yml`. Для новой установки создайте `./data` командой `sudo install -d -m 0750 -o 1000 -g 1000 ./data`. Запустите `docker compose up -d --build` и откройте `http://127.0.0.1:8775/`. При изменении `TECTUM_PORT` проверка состояния также переключается на новый порт.

При обновлении остановите старый стек из его каталога и сохраните копию `./data`. Перенесите настройки в новый Compose-файл. Контейнер теперь работает с UID/GID `1000:1000` по умолчанию. Если файлы созданы прежним контейнером от root, выдайте выбранному непривилегированному пользователю права на каталог данных и его содержимое. Для другой учётной записи задайте `EDWALL_UID` и `EDWALL_GID`. После запуска проверьте `docker compose ps` и откройте существующий проект.

## Historical verification (2026-12-18)

- `docker build -t edwall-server:local -f Dockerfile .` builds cleanly with BuildKit.
- A container with a mounted data directory responds `200` on `/api/health` and `/`, reports `healthy`, and preserves state across restarts.
- `docker compose -f docker-compose.example.yml config --quiet` exited 0. The temporary test container and data were removed afterwards; the image remains locally available.
- `test/server-docker.test.mjs` guards the Dockerfile/compose/docs contract; base suite was 363 tests at that date (451 tests as of 2026-12-26).

### AC-07 smoke on the D6 snapshot volume (rebuilt image `410a8110b462`, HEAD `5f4efd7`)

- Container with host networking and `-v .planning/d6-data:/data`: `/api/health` 200; `/` 200; `/r/demo-pump-station-ba294b/1/viewer.html` 200 (11,775,431 B) with CSP `frame-ancestors 'self' http://127.0.0.1:31777` and injected parent allowlist; `/r/.../viewer-data.json` 200 (22,954 B).
- `/api/backup.zip` 200 (431,046 B), ZIP entries `tags.sqlite`, `plant-room.ifc`, `backup-info.json`.
- Image healthcheck reached `healthy`; `docker restart` returned to `healthy` and viewer still 200. Removing the container and starting a new one with the same data volume still served health, viewer and data. The test containers were then removed; the data volume stayed.
- Restore was exercised after the rebuild: `restore-project.mjs` verified `tags.sqlite` and `plant-room.ifc` from the downloaded `/api/backup.zip`, restored them into a fresh folder inside the image, and the result booted with health 200, 130 tags and root 200. The restore now removes SQLite `-wal`/`-shm` sidecar files before renaming the database (previously it left `incomplete.sqlite-shm/-wal`).
- The actual example Compose file was then started unchanged (`docker compose -f docker-compose.example.yml up -d`) with the D6 snapshot data staged under `./data`: `docker compose ps` reported `edwall-server running healthy`; `/api/health` 200, `/` 200, `/api/tags` 130 tags (first EL201), `/r/demo-pump-station-ba294b/1/viewer.html` 200 (11,775,345 B), `viewer-data.json` 200, and the Docker healthcheck reached `healthy`. `docker compose down` stopped and removed the container; copied data was removed and `./data` returned to its four tracked seed files.
- AC-07 compose-up path is now exercised end-to-end; the only remaining server-adjacent gap in the plan is the separate D6 compose/Caddy + restricted-question path.