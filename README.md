**English** · [Русский](README.ru.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/brand/edwall-dark.svg">
  <img src="src/brand/edwall-light.svg" alt="EDWall-3D" width="285">
</picture>

# Find the equipment. Check the evidence.


> **Private pre-release / training-structural candidate (25.12.2026).** Unified under **Apache License 2.0** with **Atlas Light** default appearance (Dark and OS Auto supported), print stylesheet, and `prefers-reduced-motion` / `prefers-reduced-transparency` support. GitHub publication workflows remain frozen and the repositories remain private for now. See [docs/EW07-GITHUB-PREP.md](docs/EW07-GITHUB-PREP.md).

EDWall-3D connects IFC, Navisworks and AVEVA models to Excel and CSV registers, engineering documents and dashboards. Select a tag to see the object in 3D, compare source cells and open the relevant PDF page. Work offline with a single HTML file or use the Windows desktop app.

**[Try the live demo](https://kivian-hub.github.io/EDWall-3D/)** · **[Download Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.12/EDWall-3D-1.3.0-rc.12-Portable.zip)** · **[All downloads](https://github.com/Kivian-hub/EDWall-3D/releases/tag/v1.3.0-rc.12)** · [Quick start](docs/QUICKSTART.md) · [Documentation](docs/README.md) · [For developers](#for-developers)

[![CI on main](https://github.com/Kivian-hub/EDWall-3D/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/Kivian-hub/EDWall-3D/actions/workflows/check.yml)
[![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-236872)](LICENSE)
[![1.3.0-rc.12](https://img.shields.io/badge/1.3.0--rc.12-release%20candidate-9a5b14)](docs/RELEASE-NOTES.md)

![Valve V3_NE_HI and its conflicting status in Excel cell A3 and CSV cells B2 and B3](docs/images/valve-en.png)

## Choose your edition

Choose a file below and verify its SHA-256 against [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.12/SHA256SUMS.txt). These downloads are pinned to [the RC12 source tag](https://github.com/Kivian-hub/EDWall-3D/tree/v1.3.0-rc.12). The live demo follows the main branch.

| I want to… | File for 1.3.0 RC12 | First step |
| --- | --- | --- |
| Work offline without installing software | [EDWall-3D-1.3.0-rc.12-Portable.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.12/EDWall-3D-1.3.0-rc.12-Portable.zip) | Extract and open `EDWall-3D.html` in Edge or Chrome. |
| Install Desktop on Windows x64 | [EDWall-3D-1.3.0-rc.12-Setup.exe](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.12/EDWall-3D-1.3.0-rc.12-Setup.exe) | Per-user installation by default. Unsigned. [Back up before upgrading](docs/UPGRADING.md). |
| Run Desktop from a folder | [EDWall-3D-1.3.0-rc.12-Windows-x64.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.12/EDWall-3D-1.3.0-rc.12-Windows-x64.zip) | Extract to a new writable folder and run `EDWall-3D.exe`. |
| Review a snapshot or integrate a dashboard | [EDWall-3D-1.3.0-rc.12-Dashboard-Viewer.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.12/EDWall-3D-1.3.0-rc.12-Dashboard-Viewer.zip) | Open `Demo.html` offline. [Connect a server](docs/VIEWER-QUICKSTART.md) for your own dashboard. |

| Capability | Portable | Desktop | Dashboard 3D Viewer | Linux Docker Server |
| --- | --- | --- | --- | --- |
| Import models, registers and documents | Yes | Yes | View prepared data | Yes |
| Match tags, inspect conflicts, edit the project | Yes | Yes | Read-only snapshot | Yes |
| Storage | Folder, browser storage or memory | Local SQLite | Standalone report or pinned server revision | Mounted `/data` SQLite |
| PostgreSQL and optional phone access over LAN | — | Yes | — | Yes (local/host network) |
| Multi-actor collaboration & role policy (EW-05/06 training) | Single-user | Local session | Read-only grant | Named sessions, project ACL, conflict control |
| Create a snapshot for distribution | Yes | Open the project in Portable | Open an existing revision | Host verified `/r/` snapshots |

## Is the valve ready?

The register says **Ready**. The site team reports **In progress**. Which entry would you use?

1. In the demo, click **Show value conflict**. In Portable, open **Demo → Search** and select `V3_NE_HI`.
2. Expand **Value sources** on the valve card. Follow the links to `register-en.xlsx` (Register, A3) and `site-update.csv` (B2 and B3). Both records remain available when you choose a value.
3. Open the valve passport on page 2. Search for `NEW-007` to see how the register keeps equipment without geometry.

![RC12 walkthrough: find V3_NE_HI, highlight it in the model, compare status sources and open the Excel row](docs/images/demo-walkthrough.gif)

[Pump station](docs/images/overview-en.png) · [Review ambiguous links](docs/images/linking-review-en.png) · [PDF passport](docs/images/passport-pdf-en.png) · [Section box](docs/images/tools-dark-en.png) · [3D context](docs/images/dashboard-viewer-en.png)

## Why EDWall-3D?

- **Exact tag identity & provenance.** Preserves case, spaces, punctuation and leading zeros; conflicting spreadsheet/CSV/DB values stay side-by-side with direct cell links instead of silently overwriting each other.
- **Zero-dependency native parsers.** Pure JS/ESM readers for Navisworks `.nwd`/`.nwc` and AVEVA `.rvm`/`.att` alongside IFC2x3/IFC4 — no CAD seats or cloud upload required.
- **Offline-first & inspectable.** Single-file Portable HTML runs with zero backend, and Docker Server runs unprivileged with a read-only root filesystem and strict loopback defaults.

## EDWall ecosystem

[Repository map and cross-module responsibilities](https://github.com/Kivian-hub/EDWall-System#edwall-ecosystem) · Access requires membership while private.

## What you can check

- **Models.** IFC2x3/IFC4, Navisworks NWD/NWC DbCache and AVEVA RVM with optional ATT. Inspect properties, isolate or hide equipment, measure, cut sections and save views. Export NWF references to a self-contained model first. [Format limits and sample files](examples/README.md)
- **Records.** Compare exact tag codes including case, separators, spaces and leading zeros. Review ambiguous matches, keep unlinked rows and trace values to sources. Find tag mentions in PDF, DOCX and XLSX. Import CSV as a table. [Data and storage](docs/CONCEPT.md)
- **EDWall-Standard.** Import a published EDWall-3D 1.1.0 standard from all 23 CSV tables or one XLSX workbook. Revision history stores the complete snapshot, and tag checks use all effective masks. Unchanged Synapse 1.0.0 packages are also supported. [Exchange and revision history](docs/SOMA.md)
- **Dashboards.** Embed a revision in Metabase or a trusted single-user Superset setup. Open scene links from Grafana or Power BI Desktop. Airflow publishes revisions. [Integration matrix and access boundaries](docs/INTEGRATIONS.md)
- **Local operation.** The downloaded app defaults to **Local only**. The web demo needs its website to load. See [network access](docs/NETWORK-MODES.md) for setup.

> **Before sharing** A small view around one valve can still carry the entire model. Keep project backups private and review [report contents](docs/SNAPSHOT-REPORT.md). Use Portable on shared Windows hosts.

## For developers

The standalone ESM readers [@edwall-3d/nwd-parser](packages/nwd-parser/README.md) and [@edwall-3d/rvm-parser](packages/rvm-parser/README.md) include TypeScript definitions and have no runtime dependencies. [Pack and use them locally](docs/DEVELOPMENT.md#standalone-parsers) without a public npm package. · [Collaboration access](docs/COLLABORATION-ACCESS.md) · [EW-07 candidate notes](docs/EW07-RELEASE-NOTES.md)

From a clean Git checkout with Node.js 24+ and npm, use the locked dependencies.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify:public
npm run test:base
npm run build:all
```

[Source map, builds and tests](docs/DEVELOPMENT.md) · [Benchmarks](docs/BENCHMARK.md) · [Release notes](docs/RELEASE-NOTES.md) · [Changelog](CHANGELOG.md)

## Help and contributions

Start with [troubleshooting](docs/README.md#troubleshooting) or [open an issue](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) with synthetic data. For sensitive reports, follow the [security policy](SECURITY.md). EDWall-3D contributors maintain the project under the [Apache License 2.0](LICENSE). Dependencies retain their [own licenses](docs/COMPONENTS.md).

[Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md) · [Notice](NOTICE) · [Known limits](docs/LIMITS.md)

EDWall-3D is independent of Autodesk, AVEVA, Microsoft and the dashboard vendors.
