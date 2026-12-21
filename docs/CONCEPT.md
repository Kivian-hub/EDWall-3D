**English** · [Русский](CONCEPT.ru.md)

# Architecture & Product Overview

Tectum 3D is an offline-first 3D layer for engineering registers, dashboards, and project documents. Select an equipment tag in a spreadsheet, dashboard, or PDF and inspect the matching object in 3D with its surrounding context, source provenance, and linked files — or select an object in 3D to jump straight back to every source record.

## Editions

All three editions share the same core linking engine, data rules, and exact-tag identity so results match everywhere.

| Edition | Purpose | Storage & Runtime |
| --- | --- | --- |
| **Portable HTML** | Single self-contained HTML file (`Tectum3D.html`) for locked-down workstations with only a browser. | Project folder (Edge/Chrome), OPFS, or memory mode with `.tectum.zip` export. Zero backend, zero network. |
| **Desktop** | Windows x64 app (`Tectum3D.exe`, installer or ZIP) for larger models, local PostgreSQL sources, and LAN phone access. | Local Node.js 24 server bound to `127.0.0.1` by default; SQLite projects in `%LOCALAPPDATA%\Tectum3D\data`. |
| **Dashboard 3D Viewer** | Read-only embedded 3D context linked from BI dashboards (Metabase, Superset, Airflow, Grafana, Power BI). | Immutable published snapshots served at `/r/<snapshotId>/<revision>/viewer.html`. |

## Core Model

- **Exact tag identity:** codes are compared literally by default — case, punctuation, leading zeros, and whitespace matter. Ambiguous matches go to a human review queue (**Linked / Needs review / No 3D**) instead of being merged automatically.
- **Cell-level provenance:** every value displayed on an object card points back to its exact model property, spreadsheet cell, database row, or PDF page. Conflicting sources stay visible until the user chooses which source to prefer.
- **Unlinked rows stay visible:** missing 3D geometry never hides records from tables or alters source totals.
- **Immutable published snapshots:** dashboard links pin both snapshot ID and revision so historical links continue to show the exact revision they were created against.
- **Strict parsers:** `@tectum-3d/nwd-parser` (Navisworks `.nwd`/`.nwc` DbCache) and `@tectum-3d/rvm-parser` (AVEVA PDMS/E3D `.rvm` + `.att`) validate structure strictly and fail with clear errors rather than returning empty models.

## Network Policy

Tectum 3D defaults to **Local only** with zero outbound internet requests, zero telemetry, and no CDN assets. Optional LAN and allowlisted corporate-hostname modes are documented in [NETWORK-MODES.md](NETWORK-MODES.md) and [LOCAL_NETWORK.md](LOCAL_NETWORK.md).

## Related Documentation

- [Design principles](DESIGN_PRINCIPLES.md)
- [Quick start](QUICKSTART.md) & [Viewer quick start](VIEWER-QUICKSTART.md)
- [Dashboard integration](METABASE.md) & [Snapshot contract](SNAPSHOT-CONTRACT.md)
- [Superset integration](SUPERSET.md)
- [Components & licenses](COMPONENTS.md)
