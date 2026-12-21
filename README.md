**English** · [Русский](README.ru.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/brand/tectum-dark.svg">
  <img src="src/brand/tectum-light.svg" alt="Tectum 3D" width="300">
</picture>

# Tectum 3D

**Offline-first 3D BIM/CAD (IFC, Navisworks NWD/NWC, AVEVA RVM+ATT) ↔ equipment register & PDF linker with cell-level provenance, plus zero-dependency JS parsers.**

[Live Demo](https://Kivian-hub.github.io/tectum-3d/) · [Releases](https://github.com/Kivian-hub/tectum-3d/releases) · [Quick Start](docs/QUICKSTART.md) · [Standalone Parsers](#standalone-javascript-parsers) · [Architecture](docs/CONCEPT.md)

[![CI](https://github.com/Kivian-hub/tectum-3d/actions/workflows/check.yml/badge.svg)](https://github.com/Kivian-hub/tectum-3d/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >=24](https://img.shields.io/badge/node-%3E%3D24-339933)](#build-from-source)
[![Offline first](https://img.shields.io/badge/network-local%20only-10232c)](docs/LOCAL_NETWORK.md)
[![Version: 1.3.0-rc.5](https://img.shields.io/badge/release-1.3.0--rc.5-1f883d)](CHANGELOG.md)

![Tectum 3D — pump station model linked to equipment register and passport PDF](docs/images/overview-en.png)

Tectum 3D combines two tools in one MIT-licensed codebase:

- **Standalone JavaScript parsers.** [`@tectum-3d/nwd-parser`](packages/nwd-parser/README.md) reads Navisworks `.nwd`/`.nwc` DbCache files and [`@tectum-3d/rvm-parser`](packages/rvm-parser/README.md) reads AVEVA PDMS/E3D `.rvm` + `.att`. Zero runtime dependencies, TypeScript declarations included, ready for Node.js 24+ and Web Workers without CAD software or cloud conversion.
- **Auditable 3D ↔ spreadsheet & document linking.** Exact tag matching, **Linked / Needs review / No 3D** import previews, cell-level provenance, visible conflicts instead of silent overwrite, and direct jumps to PDF pages — running offline in a single HTML file, a Windows desktop app, or a read-only Dashboard Viewer.

## Downloads

| Edition | File | Notes |
| --- | --- | --- |
| **Portable HTML** | `Tectum-3D-1.3.0-rc.5-Portable.zip` | Zero install. Extract and open `Tectum3D.html` in Edge or Chrome. Includes the demo pump station, Excel/CSV registers, and valve passport PDF. |
| **Windows Installer** | `Tectum-3D-1.3.0-rc.5-Setup.exe` | Per-user Windows x64 install (no admin rights). Bundles Node.js 24 and preserves projects on upgrade. Unsigned pre-release. |
| **Windows Portable ZIP** | `Tectum-3D-1.3.0-rc.5-Windows-x64.zip` | Same desktop app without an installer. Extract to a writable folder and launch `Tectum3D.exe`. |
| **Dashboard Viewer** | `Tectum-3D-1.3.0-rc.5-Dashboard-Viewer.zip` | Read-only 3D context viewer for published revisions in Metabase, Superset, Airflow, Grafana, and Power BI. See [Viewer Quick Start](docs/VIEWER-QUICKSTART.md). |

Verify checksums against `SHA256SUMS.txt` from the same release before launching.

**Try it in under a minute:**
1. Open `Tectum3D.html` and click **Demo**.
2. Open **Search** and select `V3_NE_HI` to highlight the valve in 3D.
3. Open **Value sources** to compare Excel and CSV entries, or jump to page 2 of the linked valve passport PDF.

See [Quick Start](docs/QUICKSTART.md) for importing your own IFC, NWD, or RVM model and exporting backups.

## Visual tour

![Tectum 3D walkthrough — overview, search, value conflicts, passport PDF, Excel preview, and section box](docs/images/demo-walkthrough.gif)

| Import preview (Linked / Needs review / No 3D) | Multi-source value origins & conflicts |
| :---: | :---: |
| ![Excel and CSV import preview](docs/images/linking-review-en.png) | ![Object card with conflicting sources](docs/images/conflict-origins-en.png) |
| **Linked equipment passport (PDF page 2)** | **Dark theme & Section Box** |
| ![Linked valve passport PDF](docs/images/passport-pdf-en.png) | ![Dark theme with Section Box cutaway](docs/images/tools-dark-en.png) |
| **Read-only Dashboard Viewer (20 m context cube)** | **Russian interface (live EN/RU switch)** |
| ![Dashboard Viewer highlighting V3_NE_HI](docs/images/metabase-viewer-en.png) | ![Russian interface](docs/images/overview-ru.png) |

## Standalone JavaScript parsers

Pack the workspace from the RC5 source root. Install the resulting local files in your application. This does not require a public npm registry entry.

```sh
npm pack ./packages/nwd-parser --offline --ignore-scripts
npm pack ./packages/rvm-parser --offline --ignore-scripts

# Copy the generated .tgz files to your application and run there
npm install --offline --ignore-scripts --no-audit --no-fund ./tectum-3d-nwd-parser-1.3.0-rc.5.tgz ./tectum-3d-rvm-parser-1.3.0-rc.5.tgz
```

```js
import { readFileSync } from 'node:fs';
import { parseNwd } from '@tectum-3d/nwd-parser';

const model = parseNwd(readFileSync('plant.nwd'));
console.log(model.stats); // { elements, geometries, parts, triangles, skippedNonTriangles }
```

- [`@tectum-3d/nwd-parser`](packages/nwd-parser/README.md) — strict Navisworks `.nwd`/`.nwc` DbCache reader (hierarchy, GUIDs, transforms, geometry, materials, streaming `ModelSource`).
- [`@tectum-3d/rvm-parser`](packages/rvm-parser/README.md) — AVEVA PDMS/E3D `.rvm` (binary and ASCII) plus `.att` attributes across all 11 primitive kinds.

## Features & documentation

- **Formats:** IFC2x3/IFC4 (`web-ifc` WASM), Navisworks `.nwd`/`.nwc` DbCache, and AVEVA `.rvm` + `.att`. Strict validation rejects malformed inputs loudly instead of returning empty scenes.
- **Data & provenance:** exact tag identity, review queue for ambiguous matches, immutable cell-level origins, SQLite `.tectum.zip` backups, PDF/DOCX/XLSX tag indexing, and **Local only** networking by default.
- **3D & UX:** sets, Section Box, ruler, Isolate/Hide, saved views, `Ctrl+K` command palette, 16 themes, and instant EN/RU switching.
- **Guides:** [Architecture](docs/CONCEPT.md) · [Design principles](docs/DESIGN_PRINCIPLES.md) · [Local network](docs/LOCAL_NETWORK.md) · [Dashboard integration](docs/METABASE.md) · [Superset](docs/SUPERSET.md) · [Benchmarks](docs/BENCHMARK.md) · [Upgrading](docs/UPGRADING.md) · [Components & licenses](docs/COMPONENTS.md).

## Build from source

Requires Node.js 24+, npm, and Edge or Chrome (plus Inno Setup 6 and the bundled Node.js `LICENSE` for Windows packaging).

```sh
npm ci --ignore-scripts
npm run verify:public
npm run test:base
npm run build:all
npm run build:demo
```

To package Windows installers and archives:

```sh
npm run build:exe
npm run release:windows
```

## License

Released under the [MIT License](LICENSE). Packaged builds include third-party components under their own licenses — notably `web-ifc` (**MPL-2.0**) and Node.js 24 in Windows packages. See `THIRD-PARTY-NOTICES.txt` and [docs/COMPONENTS.md](docs/COMPONENTS.md).

Tectum 3D is independent open-source software and is not affiliated with Autodesk (Navisworks), AVEVA (PDMS/E3D), Microsoft (Excel, Windows), or Metabase.

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md)
