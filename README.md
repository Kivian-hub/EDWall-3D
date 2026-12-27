**English** · [Русский](README.ru.md)

# EDWall-3D

**Alpha build for testing.** This repository contains the source code and development releases. This version is not intended for production use. Use only approved synthetic data.

[Test distributions for workstations](https://github.com/Kivian-hub/EDWall-3D-Test/releases/latest) · [IT review](SECURITY.md)

Select a tag to find the equipment in an IFC, Navisworks or AVEVA model. The equipment card links back to the register cells, site reports and PDF pages behind each value.

**[Download Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Portable.zip)** · **[All downloads](https://github.com/Kivian-hub/EDWall-3D/releases/latest)** · [Quick start](docs/QUICKSTART.md) · [Documentation](docs/README.md) · [For developers](#for-developers)

![EIMS Dark · Valve V3_NE_HI and its conflicting status in Excel cell A3 and CSV cells B2 and B3](docs/images/valve-en.png)

## Choose your edition

In **Themes → Interface**, preview Atlas or EIMS with the current model. Choose **Apply** to save or press **Esc** to cancel.

Choose a file below and verify its SHA-256 against [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/SHA256SUMS.txt).

| I want to… | File for 1.3.0 Alpha 14 | First step |
| --- | --- | --- |
| Work offline without installing software | [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Portable.zip) | Extract and open `EDWall-3D.html` in Edge or Chrome. |
| Install Desktop on Windows x64 | [Windows Setup](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Setup.exe) | Per-user installation by default. Unsigned. [Back up before upgrading](docs/UPGRADING.md). |
| Run Desktop from a folder | [Windows x64 ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Windows-x64.zip) | Extract to a new writable folder and run `EDWall-3D.exe`. |
| Review a snapshot or integrate a dashboard | [Dashboard Viewer ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Dashboard-Viewer.zip) | Open `Demo.html` offline. [Connect a server](docs/VIEWER-QUICKSTART.md) for your own dashboard. |

| Capability | Portable | Desktop | Dashboard 3D Viewer | Linux Docker Server |
| --- | --- | --- | --- | --- |
| Import models, registers and documents | Yes | Yes | View prepared data | Yes |
| Match tags, inspect conflicts, edit the project | Yes | Yes | Read-only snapshot | Yes |
| Storage | Folder, browser storage or memory | Local SQLite | Standalone report or pinned server revision | Mounted `/data` SQLite |
| PostgreSQL and optional phone access over LAN | — | Yes | — | Yes (local/host network) |
| Multi-actor collaboration & role policy (training) | Single-user | Local session | Read-only grant | Named sessions, project ACL, conflict control |
| Create a snapshot for distribution | Yes | Open the project in Portable | Open an existing revision | Host verified `/r/` snapshots |

## Is the valve ready?

The register says **Ready**. The site team reports **In progress**. Which entry would you use?

1. In the demo, click **Show value conflict**. In Portable, open **Demo → Search** and select `V3_NE_HI`.
2. Expand **Value sources** on the valve card. Follow the links to `register-en.xlsx` (Register, A3) and `site-update.csv` (B2 and B3). Both records remain available when you choose a value.
3. Open the valve passport on page 2. Search for `NEW-007` to see how the register keeps equipment without geometry.

![walkthrough from Atlas to EIMS. Select V3_NE_HI, compare status sources and open the Excel row.](docs/images/demo-walkthrough.gif)

[Atlas Light](docs/images/overview-en.png) · [Choose the interface](docs/images/chooser-en.png) · [EIMS Light](docs/images/conflict-origins-en.png) · [Review ambiguous links](docs/images/linking-review-en.png) · [PDF passport](docs/images/passport-pdf-en.png) · [Section box](docs/images/tools-dark-en.png) · [3D context](docs/images/dashboard-viewer-en.png)

## What you can check

- **Models.** IFC2x3/IFC4, Navisworks NWD/NWC DbCache and AVEVA RVM with optional ATT. Inspect properties, isolate or hide equipment, measure, cut sections and save views. Export NWF references to a self-contained model first. [Format limits and sample files](examples/README.md)
- **Records.** Compare exact tag codes including case, separators, spaces and leading zeros. Review ambiguous matches, keep unlinked rows and trace values to sources. Find tag mentions in PDF, DOCX and XLSX. Import CSV as a table. [Data and storage](docs/CONCEPT.md)
- **EDWall-Standard.** Import a published EDWall-3D 1.1.0 standard from all 23 CSV tables or one XLSX workbook. Revision history stores the complete snapshot, and tag checks use all effective masks. Unchanged Synapse 1.0.0 packages are also supported. [Exchange and revision history](docs/SOMA.md)
- **Dashboards.** Embed a revision in Metabase or a trusted single-user Superset setup. Open scene links from Grafana or Power BI Desktop. Airflow publishes revisions. [Integration matrix and access boundaries](docs/INTEGRATIONS.md)
- **Local operation.** The downloaded app defaults to **Local only**. The web demo needs its website to load. See [network access](docs/NETWORK-MODES.md) for setup.

> **Before sharing** A small view around one valve can still carry the entire model. Keep project backups private and review [report contents](docs/SNAPSHOT-REPORT.md). Use Portable on shared Windows hosts.

## For developers

[Source map, builds and tests](docs/DEVELOPMENT.md) · [Benchmarks](docs/BENCHMARK.md) · [Release notes](docs/RELEASE-NOTES.md) · [Changelog](CHANGELOG.md)

## Help and contributions

Start with [troubleshooting](docs/README.md#troubleshooting) or [open an issue](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) with synthetic data. For sensitive reports, follow the [security policy](SECURITY.md). EDWall-3D contributors maintain the project under the [Apache License 2.0](LICENSE). Dependencies retain their [own licenses](docs/COMPONENTS.md).

[Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Support](SUPPORT.md) · [Notice](NOTICE) · [Known limits](docs/LIMITS.md)

EDWall-3D is independent of Autodesk, AVEVA, Microsoft and the dashboard vendors.
