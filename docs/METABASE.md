**English** · [Русский](METABASE.ru.md)

# 3D Viewer for Metabase Dashboards

The [metabase/](../metabase/) directory contains a compact HTTP service (`model-server.mjs`), selection routes (`model-selections.mjs`), and a sample environment file (`viewer.env.example`) for Node.js 24+. After running `npm run build:report`, the service serves the embedded viewer page (`dist-report/report-model.html`) and the expandable full CadLink workspace (`dist-report/full/index.html`). The Metabase dashboard passes the selected equipment tag code via the URL hash fragment.

All HTTP(S) endpoints must use a numeric local-network IPv4 address or `127.0.0.1` by default, or an internal corporate hostname explicitly allowlisted in `CADLINK_ALLOWED_LAN_HOSTS` (verified to resolve exclusively to private IPv4 before TCP connect). Redirects are disabled. Both the 3D model and the register must reside on local storage. `CADLINK_MB_AUTH_CACHE_SEC` (default `15`, `0` disables) caches successful (`200`) Metabase session checks per hashed session cookie and deduplicates parallel bursts without ever caching `401`/`403`/`503`.

## Isolated project access

The Metabase integration is currently **experimental (beta)**. Run a dedicated viewer process, a private collection, and a dedicated restricted Metabase question for each project. Access to that question authorizes reading the entire configured 3D model and register. For user groups with different row-level permissions, prepare separate filtered exports. Never connect a full working project to a shared general question.

When serving the viewer on a LAN address, **HTTPS** and a numeric question ID in `CADLINK_MB_ACCESS_CARD_ID` are mandatory. Before every request (except `/health`), the service checks the user's session cookie and access to that question via the local Metabase API. Your reverse proxy must enforce access on all routes, forward the Metabase session cookie only to the trusted viewer service, and preserve the `Host` header. Sharing the same host with Metabase is required for the session cookie. Running without `CADLINK_MB_ACCESS_CARD_ID` is allowed only on `127.0.0.1` for local development without a proxy. Never reverse-proxy your personal Desktop server as a read endpoint.

For SQLite data marts in Metabase, configure read-only access (`read-only?` in the API). Point `MB_READABLE_PATHS` to a separate data-mart folder and keep `MB_WRITABLE_PATHS=NONE`. `CADLINK_PUBLIC_URL` sets only the link base and grants no permissions on the owner's PC. Following a deep link back to a working row requires an already authorized local session; `127.0.0.1` on another user's machine points to that user's own computer.

## Quick setup

1. Build the report viewer bundle:
   ```sh
   npm run build:report
   ```
2. Copy `metabase/viewer.env.example` to `metabase/viewer.env` and set your local paths and addresses:
   ```dotenv
   CADLINK_VIEWER_DIST=./dist-report
   CADLINK_NWD_FILE=D:/Project/Models/plant.nwd
   CADLINK_REGISTRY_DB=D:/Project/Data/tags.sqlite
   CADLINK_VIEWER_PORT=8776
   CADLINK_VIEWER_ORIGIN=https://192.168.1.20:8443
   CADLINK_METABASE_ORIGINS=https://192.168.1.20
   CADLINK_MB_URL=http://127.0.0.1:3000
   CADLINK_MB_ACCESS_CARD_ID=42
   CADLINK_MB_NWD_DB_ID=2
   CADLINK_MB_IFC_DB_ID=1
   ```
3. Start the service from the repository root:
   ```sh
   node --env-file=metabase/viewer.env metabase/model-server.mjs
   ```

The service listens on loopback (`127.0.0.1`). Check `http://127.0.0.1:8776/health` locally. Keep deployment strictly inside your local infrastructure — never publish to the public internet. Access over LAN is supported through an internal HTTPS reverse proxy at `CADLINK_VIEWER_ORIGIN`, preserving the original `Host` or `127.0.0.1:8776`.

### Docker Compose example (beta)

[metabase/docker-compose.example.yml](../metabase/docker-compose.example.yml) starts Metabase, the 3D viewer and a local Caddy TLS proxy. It expects `npm run build:report` to have produced `dist-report/` and two files in `metabase/data/`: `tags.sqlite` and `plant.nwd`.

1. Build the viewer bundle: `npm run build:report`.
2. Create `metabase/data/` and copy `tags.sqlite` and `plant.nwd` into it.
3. Copy `metabase/compose.env.example` to `metabase/.env` and set `CADLINK_MB_ACCESS_CARD_ID` to a restricted question ID from your Metabase instance.
4. Start the stack: `cd metabase && docker compose -f docker-compose.example.yml up -d`.
5. Trust Caddy's local root certificate once. Export it with
   `docker compose -f docker-compose.example.yml cp proxy:/data/caddy/pki/authorities/local/root.crt caddy-root.crt`
   and import it into your operating system's trusted root store. Browsers reject Caddy's private CA until you do.
6. Open `https://localhost:8443` for Metabase and `https://localhost:8444/report-model.html?model=nwd#V3_NE_HI` for the viewer.
   The dashboard iframe URL is:
   ```html
   <iframe allow="fullscreen" src="https://localhost:8444/report-model.html?model=nwd#{{tag}}"></iframe>
   ```

The viewer reaches Metabase over the Docker network (`http://metabase:3000`), while both browser endpoints use the same `localhost` host so the Metabase session cookie is sent to the viewer. `CADLINK_IFC_ORIGIN` points to host port 8775 for optional IFC projects. This example is for local use only — never expose these ports to the internet.

## Connecting a register

For SQLite, the service reads the CadLink `tags` table directly (read-only). For another schema or database, provide a server-side UTF-8 JSON export via `CADLINK_REGISTRY_JSON=D:/Project/Data/model-tags.json` (takes precedence over SQLite):

```json
[
  {
    "code": "1220-CV-001",
    "kind": "Partial",
    "branch": "PLANT-1220-EQU.nwd",
    "name": "1220-CV-001",
    "expected": 6
  }
]
```

- `branch` — top-level branch name inside the source NWD.
- `kind` — `"Exact"` or `"Partial"` (Russian `"Точное"` / `"Частичное"` are also accepted). For `"Exact"`, matching checks the full `name`; for `"Partial"`, `code` must match the full geometry name. Substring matches inside longer names are rejected. Case, punctuation, and leading zeros are significant.
- `expected` — expected part count (a warning is shown if actual geometry count differs).

For IFC models, connect the viewer to a local CadLink server via `CADLINK_IFC_ORIGIN` (e.g. `http://127.0.0.1:8775`).

## Configuring a Metabase dashboard

1. Add the viewer origin under **Admin → Settings → General / Domains → Allowed iframe domains** (if required by your Metabase version).
2. Place a SQL table card and an **Iframe** card side by side on the dashboard. Insert the HTML below (use `model=ifc` for IFC):
   ```html
   <iframe allow="fullscreen" src="https://192.168.1.20:8443/report-model.html?model=nwd#{{tag}}"></iframe>
   ```
3. Add a single-value text dashboard filter and wire it to the `tag` variable of the Iframe card. Configure click behavior on the table's tag column to update this filter with the clicked row's value.
4. Click two different tags, then clear the filter — the 3D card updates the highlight and context cube without reloading, and returns to overview when cleared.

## Expanding 3D and saving Metabase selections

- **Expand 3D** opens the loaded scene inside the full CadLink interface with the model tree, properties card, search, measurements, and section box. **Back to report** or `Esc` returns to the selected tag.
- **Metabase selections:** check tags, objects, or NWD branches, enter a name, and click **Save to Metabase** — a native SQL table question is created in the user's personal collection (or `CADLINK_MB_COLLECTION_ID`), supporting both SQLite and PostgreSQL. Publish the viewer on the same host as Metabase so the browser sends the Metabase session cookie.
- **Context cube:** choose 10, 20, or 40 m cubes around the target (default 20 m) with adjustable neighbor transparency and streaming load capped at 500,000 triangles and 2,500 objects.
