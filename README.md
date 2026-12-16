**English** · [Русский](README.ru.md)

# Kladis 3D

**Open-source offline 3D BIM/CAD (IFC, Navisworks NWD/NWC, AVEVA RVM+ATT) ↔ equipment-register (Excel, CSV, SQLite, SQL, PDF/DOCX) linker with cell-level provenance and standalone JavaScript parsers.**

[**▶ Try the Live Demo**](https://kladis-eng.github.io/kladis-3d/) · [Quick start](docs/QUICKSTART.md) · [Metabase 3D Viewer](docs/METABASE.md) · [Standalone parsers](#standalone-javascript-parsers) · [Design principles](docs/DESIGN_PRINCIPLES.md)

[![CI](https://github.com/kladis-eng/kladis-3d/actions/workflows/check.yml/badge.svg)](https://github.com/kladis-eng/kladis-3d/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >=24](https://img.shields.io/badge/node-%3E%3D24-339933)](#build-from-source)
[![Network: zero internet](https://img.shields.io/badge/network-zero%20internet-10232c)](docs/LOCAL_NETWORK.md)

![Kladis 3D pump station — full-color 3D model with standalone parsers, live demo and versioned data](docs/images/overview-en.png)

The Live Demo opens on a full-color pump station. Click **Show value conflict** to compare conflicting `Status` values from `register-en.xlsx` and `site-update.csv`, or **Try the review case** for two candidate 3D objects on one tag. It is a static GitHub Pages build: 100% client-side, no backend, and no requests after page load.

![Kladis 3D walkthrough — search tag, 3D highlight, multi-source card, and 3D tools](docs/images/demo-walkthrough.gif)

## Why Kladis 3D

- **Closed 3D formats without a licence.** Native zero-dependency parsers read Navisworks NWD/NWC and AVEVA RVM+ATT in the browser or Node.js. No cloud conversion, no Navisworks install, no upload.
- **Spreadsheet conflicts that stay visible.** Exact tag identity, three import buckets (Linked / Needs review / No 3D), cell-level sources, and row links back to the workbook. Import order never silently overwrites a value.
- **Works inside a closed network.** Desktop binds to `127.0.0.1`, Portable HTML is one file on `file://`, and the Live Demo has no server. Optional Metabase and PostgreSQL links stay on local infrastructure.

## Try it now

| Path | What you get |
| --- | --- |
| **[Live Demo](https://kladis-eng.github.io/kladis-3d/)** | Zero setup. Pump station preloaded, conflict and review case ready. |
| **Portable HTML** · `Kladis-3D-0.1-beta-Portable.zip` | One `Kladis3D.html` (~12 MB) for Edge/Chrome, no install or network. Download from Releases and open `Demo-Project`. |
| **Standalone parsers** | `npm install @kladis/nwd-parser @kladis/rvm-parser` — see below. |
| **Desktop installer** · `Kladis-3D-0.1-beta-Setup.exe` | Recommended. Per-user Windows x64 setup, no admin rights; Start-menu shortcut; data stays in `%LOCALAPPDATA%\Kladis3D\data` across updates and uninstall. Unsigned beta. |
| **Desktop ZIP** · `Kladis-3D-0.1-beta-Windows-x64.zip` | Portable Windows x64 bundle with Node.js 24 for IT deployment or air-gapped use. Verify `SHA256SUMS.txt` first. |
| **Metabase + viewer** | [Docker Compose example](metabase/docker-compose.example.yml) plus [setup guide](docs/METABASE.md). Build locally with `npm run build:report`. |

On the included synthetic demo, open `Demo-Project/registry/register-en.xlsx` (sheet **Register**, header row 2, tag column **Tag**), then `site-update.csv`. Open **V3_NE_HI → Value sources** to compare `Ready` and `In progress`; two work orders total **100 + 200 = 300**. In a separate empty project, `examples/review.ifc` + `examples/review.csv` show the exact and ambiguous match cases.

## Standalone JavaScript parsers

The two parsers are published as MIT-licensed npm workspace packages with TypeScript declarations, zero runtime dependencies, and Three.js examples.

```sh
npm install @kladis/nwd-parser
npm install @kladis/rvm-parser
```

```js
import { readFileSync } from 'node:fs';
import { parseNwd } from '@kladis/nwd-parser';

const model = parseNwd(readFileSync('plant.nwd'));
console.log(model.stats); // { elements, geometries, parts, triangles, skippedNonTriangles }
```

- [@kladis/nwd-parser](packages/nwd-parser/README.md) — Navisworks 2016–2026 `.nwd`/`.nwc` DbCache: hierarchy, GUIDs, transforms, geometry, properties, streaming ModelSource.
- [@kladis/rvm-parser](packages/rvm-parser/README.md) — AVEVA PDMS/E3D `.rvm` binary/ASCII plus `.att` attributes, tessellation of all 11 primitive types.

## Visual tour

| Import preview (Linked / Needs review / No 3D) | Multi-source value origins & conflict resolution |
| :---: | :---: |
| ![Excel import preview with three match buckets](docs/images/linking-review-en.png) | ![Object card showing conflicting sources and origin links](docs/images/conflict-origins-en.png) |
| **Metabase 3D Viewer (20 m context cube)** | **Dark theme & 3D tools (Section Box, Ruler)** |
| ![Metabase 3D report viewer highlighting a tag with context cube](docs/images/metabase-viewer-en.png) | ![Dark theme with Section Box and 3D tools](docs/images/tools-dark-en.png) |

## Capabilities

- **IFC2x3/IFC4** via `web-ifc` (WASM) with federated layers, properties, revision audit, and a gzipped P3DM geometry cache.
- **Navisworks NWD/NWC** with hierarchy, transforms, properties, confirmed tag bindings, and on-demand branch streaming (up to 10M triangles per manual branch load).
- **AVEVA RVM+ATT** with deterministic GUIDs and companion attribute import.
- **Exact tag identity** (case, punctuation, and leading zeros are significant), human review for ambiguous candidates, and immutable value origins with “prefer this source” choices.
- **Static sets, 3D tools, and documents**: Save to set, Section Box, ruler, box select, Isolate/Hide, Saved Views, PNG screenshots, 16 themes, PDF/DOCX indexing by tag code, fuzzy search, `Ctrl+K`, and rule-based EN/RU queries.
- **Metabase**: per-project question authorization, session-cookie checks, read-only data marts with verifiable totals, versioned snapshots, and 3D iframe deep links.
- **Optional local AI**: [rule-based search works without any model](docs/LOCAL_AI.md); a local Qwen3-0.6B ONNX worker can be installed separately.

## Design principles and editions

Kladis 3D has two purposes — single-user local work (**Desktop**, **Portable HTML**) and **Metabase** integration — as described in [Design principles](docs/DESIGN_PRINCIPLES.md) and the full [project constitution](docs/CONCEPT.md). The default Desktop listener is `127.0.0.1`; LAN access and the phone QR are opt-in. Portable and the Live Demo need no server. [Local network](docs/LOCAL_NETWORK.md) covers the corporate DNS allowlist and TLS verification.

## Known beta limitations

- **Unsigned Windows installer and binaries:** verify `SHA256SUMS.txt`; SmartScreen may warn, or use the Portable HTML.
- **Schema 25:** back up a schema 1–24 project before opening it; older builds cannot open schema 25.
- **Portable browsers:** folder read/write needs Edge or Chrome. Firefox/Safari without the folder picker use persistent browser storage (OPFS) when the browser allows it; otherwise they fall back to memory mode — export a ZIP backup before closing.
- **Multi-user hosts (RDS/Citrix/VDI):** use Portable HTML only; `127.0.0.1` is shared across sessions.
- **Metabase integration is beta:** use a dedicated per-project question and a local HTTPS reverse proxy. Never expose the viewer or Desktop to the public internet.
- **Navisworks NWF** with external references must first be exported to self-contained NWD or IFC.

## Build from source

Node.js 24+, npm, and Edge or Chrome (plus `csc.exe` on Windows only when rebuilding `Kladis3D.exe`).

```sh
npm ci --ignore-scripts
npm run build:all
npm start
```

Open `http://127.0.0.1:8775/`. Portable HTML is written to `release/Kladis3D-Portable/Kladis3D.html`. Mutable Desktop data lives in `Portal/data` by default; set `KLADIS_DATA_DIR` to use another directory. Installed builds default to `%LOCALAPPDATA%\Kladis3D\data`. See [data migration](docs/UPGRADING.md) for copying an older data directory.

```sh
npm run verify:public
npm run lint
npm test
npm run test:local
npm run test:browser
npm run test:portable
npm run build:demo      # static demo for GitHub Pages -> dist-demo/
```

- Run browser tests in Chrome with `IFC_BROWSER=chrome`.
- Package Windows releases: `npm run build:exe`, set `NODE_DISTRIBUTION_LICENSE` to the `LICENSE` file from the exact Node.js build, then run `npm run release:windows` on a clean Git checkout. It needs Inno Setup 6 (ISCC.exe on PATH, in its default install directory, or named by `ISCC_EXE`) and writes `Kladis-3D-0.1-beta-Setup.exe`, the Portable and Windows-x64 ZIPs plus `SHA256SUMS.txt` to one printed directory below `release/artifacts/`. `npm run build:installer` recompiles only Setup.exe from the staged tree in `.local/installer-stage`. Releases are produced and published only by the tag-driven workflow described in [CONTRIBUTING.md](CONTRIBUTING.md).
- Optional fixtures (Qwen3-0.6B weights, NwcIO converter) and the third-party inventory: [docs/COMPONENTS.md](docs/COMPONENTS.md). Backups and large-folder transfer: [docs/QUICKSTART.md](docs/QUICKSTART.md).

## Licensing & Trademarks

- **Source license:** Kladis 3D is licensed under the [MIT License](LICENSE).
- **Bundled releases:** `Kladis3D.html` and `Windows-x64.zip` include third-party components under their own licences — notably `web-ifc` (**MPL-2.0**, [corresponding source](https://github.com/ThatOpen/engine_web-ifc/tree/43189a7d65cd6e471d3fb674939dd1844ee46ac6)) and the bundled Node.js runtime in the Windows archive. Complete notices ship in `THIRD-PARTY-NOTICES.txt`.
- **Trademarks:** Kladis 3D is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Autodesk (Navisworks), AVEVA (PDMS/E3D), Microsoft (Excel, Windows), or Metabase.

[Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [License](LICENSE) · [Design principles](docs/DESIGN_PRINCIPLES.md) · [Constitution](docs/CONCEPT.md)
