**English** · [Русский](README.ru.md)

# EDWall-3D

**This is an early alpha version of the product, tested on synthetic data.**

[EDWall Portable Suite](https://github.com/Kivian-hub/EDWall-Hub/releases/latest/download/EDWall-Portable.zip) · [IT review](SECURITY.md)

Select a tag to find the equipment in an IFC, Navisworks or AVEVA model. The equipment card links back to the register cells, site reports and PDF pages behind each value.

**[Download Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip)** · **[All downloads](https://github.com/Kivian-hub/EDWall-3D/releases/latest)** · [Quick start](docs/QUICKSTART.md) · [Documentation](docs/README.md) · [For developers](#for-developers)

![EIMS Dark · Valve V3_NE_HI and its conflicting status in Excel cell A3 and CSV cells B2 and B3](docs/images/valve-en.png)

## Choose your edition

In **Themes → Interface**, preview Atlas or EIMS with the current model. Choose **Apply** to save or press **Esc** to cancel.

Choose a file below and verify its SHA-256 against [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt).

| I want to… | Download | First step |
| --- | --- | --- |
| Work offline in the browser | [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) | Extract and open `EDWall-3D.html` in Edge or Chrome. |
| Keep projects on a local Windows x64 server | [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip) | Extract to a new writable folder and follow `START.html`. The server is unsigned and listens on `127.0.0.1`. |

Portable can store projects in a folder, in browser storage or in memory. Download a backup before closing an in-memory project. For the Windows server, stop the server before copying its `data` folder. Keep backups private.

[Earlier Desktop installations](docs/UPGRADING.md) · [Dashboard integration](docs/VIEWER-QUICKSTART.md)

## Is the valve ready?

The register says **Ready**. The site team reports **In progress**. Which entry would you use?

1. In Portable, open **Demo → Search** and select `V3_NE_HI`.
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
