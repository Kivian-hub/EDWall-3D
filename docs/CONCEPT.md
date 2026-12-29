**English** · [Русский](CONCEPT.ru.md)

# Architecture & Product Overview

EDWall-3D is an offline-first 3D layer for engineering registers, dashboards, and project documents. Select an equipment tag in a spreadsheet, dashboard, or PDF and inspect the matching object in 3D with its surrounding context, source provenance, and linked files — or select an object in 3D to jump straight back to every source record.

## Editions

Portable and Server for Windows prepare and link data. The Viewer reads the geometry and tag references captured in a revision.

| Edition | Purpose | Storage & Runtime |
| --- | --- | --- |
| **Portable HTML** | Single self-contained HTML file (`EDWall-3D.html`) for locked-down workstations with only a browser. | Project folder or memory with `.edwall.zip` export. OPFS is available on supported web origins. File launch works without a backend or network. |
| **Server for Windows** | Local server for Windows x64. Follow [the startup instructions](QUICKSTART.md#server-on-windows-x64) in a new writable folder. | The bundled Node.js runtime listens on `127.0.0.1` by default. Projects are stored under `data` in the extracted folder. |
| **Desktop (earlier installations)** | Existing installations with `EDWall-3D.exe`. [Migration and rollback](UPGRADING.md) | Keep the original data directory and a separate backup before upgrading. |
| **Dashboard 3D Viewer** | Read-only snapshots embedded in Metabase or single-user Superset, linked from Grafana or Power BI Desktop. Airflow can publish them. | Offline report or immutable revision at `/r/<snapshotId>/<revision>/viewer.html`. [Integration matrix](INTEGRATIONS.md) |

## Core Model

- **Exact tag identity:** codes are compared literally by default — case, punctuation, leading zeros, and whitespace matter. Ambiguous matches go to a human review queue (**Linked / Needs review / No 3D**) instead of being merged automatically.
- **Cell-level provenance.** Follow imported register values to their source cells. Model properties and linked PDF pages retain their own references. Choosing a preferred value preserves the other sources.
- **Unlinked rows stay visible:** missing 3D geometry never hides records from tables or alters source totals.
- **Immutable published snapshots:** dashboard links pin both snapshot ID and revision so historical links continue to show the exact revision they were created against.
- **Strict parsers:** `@edwall-3d/nwd-parser` (Navisworks `.nwd`/`.nwc` DbCache) and `@edwall-3d/rvm-parser` (AVEVA PDMS/E3D `.rvm` + `.att`) validate structure strictly and fail with clear errors rather than returning empty models.

## Network Policy

EDWall-3D defaults to **Local only** with zero outbound internet requests, zero telemetry, and no CDN assets. Optional LAN and allowlisted corporate-hostname modes are documented in [NETWORK-MODES.md](NETWORK-MODES.md) and [LOCAL_NETWORK.md](LOCAL_NETWORK.md).

## Related Documentation

- [Design principles](DESIGN_PRINCIPLES.md)
- [Quick start](QUICKSTART.md) & [Viewer quick start](VIEWER-QUICKSTART.md)
- [Dashboard integration](METABASE.md) & [Snapshot contract](SNAPSHOT-CONTRACT.md)
- [Superset integration](SUPERSET.md)
- [Components & licenses](COMPONENTS.md)
