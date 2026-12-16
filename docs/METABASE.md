**English** · [Русский](METABASE.ru.md)

# 3D Viewer for Metabase Dashboards

The [metabase/](../metabase/) directory contains a compact HTTP service (`model-server.mjs`), selection routes (`model-selections.mjs`), and a sample environment file (`viewer.env.example`) for Node.js 24+. After running `npm run build:report`, the service serves the embedded viewer page (`dist-report/report-model.html`) and the expandable full Kladis 3D workspace (`dist-report/full/index.html`). The Metabase dashboard passes the selected equipment tag code via the URL hash fragment.

Outgoing HTTP(S) URLs must use a numeric local-network IPv4 address, `localhost`, or an internal corporate hostname explicitly allowlisted in `KLADIS_ALLOWED_LAN_HOSTS`. Every outgoing request, including every redirect hop, resolves the hostname again and rejects the request unless **all** DNS answers are private IPv4 or loopback (`::1` is accepted as loopback; IPv4 is preferred and used for `localhost`). The connection is pinned to the validated address and keeps the original hostname for TLS SNI. Redirects are followed manually only after the new URL passes the same allowlist, DNS and address checks; a public or non-allowlisted redirect target is blocked before a request is made. The viewer listens on `127.0.0.1` by default; set `KLADIS_VIEWER_HOST` explicitly to `0.0.0.0`, `::1` or a private IPv4 address when another listener is required. `X-Forwarded-For` and `Forwarded` are accepted only when the socket peer is explicitly listed in `KLADIS_TRUSTED_PROXY_CIDRS` (comma- or space-separated IPv4/IPv6 addresses or CIDR prefixes; empty by default). A loopback, Docker or other private peer is **not** trusted merely because of its address: forwarding headers from any unlisted client are rejected. For a trusted proxy every hop must be a valid local address, and malformed, ambiguous or conflicting chains are rejected; a direct client is identified only by its socket address. IPv4-mapped IPv6 addresses are normalized to IPv4. Both the 3D model and the register must reside on local storage. `KLADIS_MB_AUTH_CACHE_SEC` (default `15`, `0` disables) caches successful (`200`) Metabase session checks per hashed session cookie and deduplicates parallel bursts without ever caching `401`/`403`/`503`.

## Isolated project access

The Metabase integration is currently **experimental (beta)**. Run a dedicated viewer process, a private collection, and a dedicated restricted Metabase question for each project. Access to that question authorizes reading the entire configured 3D model and register. For user groups with different row-level permissions, prepare separate filtered exports. Never connect a full working project to a shared general question.

When serving the viewer on a LAN address, **HTTPS** and a numeric question ID in `KLADIS_MB_ACCESS_CARD_ID` are mandatory. Before every request (except `/health`), the service checks the user's session cookie and access to that question via the local Metabase API. Your reverse proxy must enforce access on all routes, forward the Metabase session cookie only to the trusted viewer service, and preserve the `Host` header. Sharing the same host with Metabase is required for the session cookie. Running without `KLADIS_MB_ACCESS_CARD_ID` is allowed only on `127.0.0.1` for local development without a proxy. Never reverse-proxy your personal Desktop server as a read endpoint.

For SQLite data marts in Metabase, configure read-only access (`read-only?` in the API). Point `MB_READABLE_PATHS` to a separate data-mart folder and keep `MB_WRITABLE_PATHS=NONE`. `KLADIS_PUBLIC_URL` sets only the link base and grants no permissions on the owner's PC. Following a deep link back to a working row requires an already authorized local session; `127.0.0.1` on another user's machine points to that user's own computer.

## Quick setup

1. Build the report viewer bundle:
   ```sh
   npm run build:report
   ```
2. Copy `metabase/viewer.env.example` to `metabase/viewer.env` and set your local paths and addresses:
   ```dotenv
   KLADIS_VIEWER_DIST=./dist-report
   KLADIS_NWD_FILE=D:/Project/Models/plant.nwd
   KLADIS_REGISTRY_DB=D:/Project/Data/tags.sqlite
   KLADIS_VIEWER_PORT=8776
   KLADIS_VIEWER_ORIGIN=https://192.168.1.20:8443
   KLADIS_METABASE_ORIGINS=https://192.168.1.20
   KLADIS_MB_URL=http://127.0.0.1:3000
   KLADIS_MB_ACCESS_CARD_ID=42
   KLADIS_MB_NWD_DB_ID=2
   KLADIS_MB_IFC_DB_ID=1
   ```
3. Start the service from the repository root:
   ```sh
   node --env-file=metabase/viewer.env metabase/model-server.mjs
   ```

The service listens on loopback (`127.0.0.1`) by default; `KLADIS_VIEWER_HOST` selects another local listener only when set explicitly. Check `http://127.0.0.1:8776/health` locally. Keep deployment strictly inside your local infrastructure — never publish to the public internet. Access over LAN is supported through an internal HTTPS reverse proxy at `KLADIS_VIEWER_ORIGIN`, preserving the original `Host` or `127.0.0.1:8776`. That proxy must be listed in `KLADIS_TRUSTED_PROXY_CIDRS` and must replace (not extend) client-supplied forwarding headers.

### Docker Compose example (beta)

[metabase/docker-compose.example.yml](../metabase/docker-compose.example.yml) starts Metabase, the 3D viewer and a local Caddy TLS proxy. It expects `npm run build:report` to have produced `dist-report/` and two files in `metabase/data/`: `tags.sqlite` and `plant.nwd`.

1. Build the viewer bundle: `npm run build:report`.
2. Create `metabase/data/` and copy `tags.sqlite` and `plant.nwd` into it.
3. Copy `metabase/compose.env.example` to `metabase/.env` and set `KLADIS_MB_ACCESS_CARD_ID` to a restricted question ID from your Metabase instance.
4. From the `metabase/` directory, start the stack: `docker compose -f docker-compose.example.yml up -d`.
5. Trust Caddy's local root certificate once. Export it with
   `docker compose -f docker-compose.example.yml cp proxy:/data/caddy/pki/authorities/local/root.crt caddy-root.crt`
   and import it into your operating system's trusted root store. Browsers reject Caddy's private CA until you do.
6. Open `https://localhost:8443` for Metabase and `https://localhost:8444/report-model.html?model=nwd#V3_NE_HI` for the viewer.
   The dashboard iframe URL is:
   ```html
   <iframe allow="fullscreen" src="https://localhost:8444/report-model.html?model=nwd#{{tag}}"></iframe>
   ```

The viewer reaches Metabase over the Docker network (`http://metabase:3000`; `metabase` is in `KLADIS_ALLOWED_LAN_HOSTS`), while both browser endpoints use the same `localhost` host so the Metabase session cookie is sent to the viewer. `KLADIS_IFC_ORIGIN` points to host port 8775 for optional IFC projects. `KLADIS_VIEWER_HOST=0.0.0.0` is set explicitly for the container so Caddy can reach `viewer:8776`. All published ports are bound to `127.0.0.1` only. The bundled Compose network uses `172.28.0.0/24`; only the proxy has the fixed `172.28.0.10` address trusted by `KLADIS_TRUSTED_PROXY_CIDRS=172.28.0.10/32`. If you change that subnet, change both the proxy address and the trusted CIDR. Caddy strips client-supplied forwarding headers and then adds the real peer as `X-Forwarded-For`; the viewer validates every hop. This example is for local use only — never expose these ports to the internet.

## Connecting a register

For SQLite, the service reads the Kladis 3D `tags` table directly (read-only). For another schema or database, provide a server-side UTF-8 JSON export via `KLADIS_REGISTRY_JSON=D:/Project/Data/model-tags.json` (takes precedence over SQLite):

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

For IFC models, connect the viewer to a local Kladis 3D server via `KLADIS_IFC_ORIGIN` (e.g. `http://127.0.0.1:8775`).

## Configuring a Metabase dashboard

1. Add the viewer origin under **Admin → Settings → General / Domains → Allowed iframe domains** (if required by your Metabase version).
2. Place a SQL table card and an **Iframe** card side by side on the dashboard. Insert the HTML below (use `model=ifc` for IFC):
   ```html
   <iframe allow="fullscreen" src="https://192.168.1.20:8443/report-model.html?model=nwd#{{tag}}"></iframe>
   ```
3. Add a single-value text dashboard filter and wire it to the `tag` variable of the Iframe card. Configure click behavior on the table's tag column to update this filter with the clicked row's value.
4. Click two different tags, then clear the filter — the 3D card updates the highlight and context cube without reloading, and returns to overview when cleared.

## Expanding 3D and saving Metabase selections

- **Expand 3D** opens the loaded scene inside the full Kladis 3D interface with the model tree, properties card, search, measurements, and section box. **Back to report** or `Esc` returns to the selected tag.
- **Metabase selections:** check tags, objects, or NWD branches, enter a name, and click **Save to Metabase** — a native SQL table question is created in the user's personal collection (or `KLADIS_MB_COLLECTION_ID`), supporting both SQLite and PostgreSQL. Publish the viewer on the same host as Metabase so the browser sends the Metabase session cookie.
- **Context cube:** choose 10, 20, or 40 m cubes around the target (default 20 m) with adjustable neighbor transparency and streaming load capped at 500,000 triangles and 2,500 objects.
