[EDWall-3D](../README.md) / Documentation · [Русский](README.ru.md)

# What are you trying to do?

| Start here | Next step |
| --- | --- |
| [Open Portable and check a valve](QUICKSTART.md) | [Practice with IFC, CSV, NWD and RVM](../examples/README.md) |
| [Start the Windows server](QUICKSTART.md#server-on-windows-x64) | [Review workstation requirements](../SECURITY.md#workstation-evaluation) |
| [Bring in an EDWall-Standard package](SOMA.md) | [Check supported versions and limitations](LIMITS.md) |
| [Share a frozen 3D view](SNAPSHOT-REPORT.md) | [Open the Viewer example](VIEWER-QUICKSTART.md) |
| [Choose a dashboard integration](INTEGRATIONS.md) | [Configure Metabase](METABASE.md) · [Superset](SUPERSET.md) · [Airflow, Grafana and Power BI Desktop](../bi/README.md) |
| [Move or restore a project](PORTABLE-PROJECT-ARCHIVE.md) | [Update or roll back Desktop](UPGRADING.md) |
| [Build from source](DEVELOPMENT.md) | [NWD/NWC API](../packages/nwd-parser/README.md) · [RVM/ATT API](../packages/rvm-parser/README.md) |

## Troubleshooting

| Symptom | First check |
| --- | --- |
| A row has no 3D selection | Verify the exact property and tag column, including spaces and leading zeros. With NWD, load the branch. A row can exist without geometry. |
| The wrong model opens in a report | Compare the snapshot ID and revision in the link with the [manifest](SNAPSHOT-CONTRACT.md). Changing a tag never changes revisions. |
| The viewer cannot load its registry | For the Viewer built from source, try `Demo.html` from disk. `report-model.html` needs a [model service](METABASE.md). For a snapshot, check its [access policy](SNAPSHOT-CONTRACT.md#hosted-access-guard-schema-1-policy). |
| Folder permissions are unavailable | Use memory mode and export a project archive before closing the tab. |
| A scan has no PDF matches | Check that the page contains selectable text. Review the document and link it manually if necessary. |

For further help, [report a reproducible problem](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) using a synthetic example. [Security and privacy](../SECURITY.md) explains how to handle sensitive reports.

## Operations and design

- [Network modes](NETWORK-MODES.md) · [Phone and local network](LOCAL_NETWORK.md) · [Linux server](SERVER.md)
- [Product architecture](CONCEPT.md) · [Design principles](DESIGN_PRINCIPLES.md) · [NWD branch adoption](NWD-BRANCH-ADOPT.md) · [Geometry page cache](GEOMETRY-PAGE-CACHE.md)
- [Benchmarks](BENCHMARK.md) · [Components and licenses](COMPONENTS.md) · [Release notes](RELEASE-NOTES.md) · [Changelog](../CHANGELOG.md)
- [Contributor guide](../CONTRIBUTING.md) · [Code of conduct](../CODE_OF_CONDUCT.md) · [Apache-2.0 license](../LICENSE)

[Working with a team](COLLABORATION-ACCESS.md)
