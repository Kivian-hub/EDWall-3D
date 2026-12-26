[Русский](DESIGN_PRINCIPLES.ru.md) · **English**

# Design principles

EDWall-3D links 3D models with tags and attributes from several sources so an engineer can select equipment, inspect its details, and trace every value back to its origin. These principles explain the engineering choices behind the product. The full product overview is in [CONCEPT.md](CONCEPT.md).

## 1. Three editions, one result

- **Desktop** for one engineer who assembles a project on a PC.
- **Portable HTML** for a locked-down PC with only a browser.
- **Dashboard 3D Viewer** for reading a model next to dashboards and database records.
- **Linux Docker Server** for self-hosted local/team deployments with mounted `/data` storage and optional EW-05/06 multi-actor collaboration (training-structural candidate).

Given identical data and settings, tag membership, link decisions, counts and totals must match across editions. Limits are visible before an operation runs, and an unsupported file is never shown as an empty model.

## 2. A short, reversible path

A user opens a model and a register, points to the tag column, and immediately sees **Linked**, **Needs review**, and **No 3D** groups with concrete rows. From a 3D object the user reaches every source record, and from a row the user returns to the same model object. A missing 3D link never hides a record from the table.

## 3. Accuracy before match rate

Codes are compared exactly by default. Case, leading zeros, punctuation, and spelling are significant. Similar spellings can appear in search but never merge records. Ambiguous matches are shown with their basis and wait for a human decision. Confirmed assemblies and unconfirmed candidates remain distinct.

## 4. Every value keeps its source

A card value links back to a model property, spreadsheet cell, database row, or document excerpt. Manual edits and calculated fields are marked separately. When two sources disagree, both values remain visible and the user chooses priority; import order never settles a conflict. Empty cells, zero, and missing records mean different things.

## 5. Totals are explainable

Every number states what it counts. Joins with geometry or other tables must not inflate sums silently. Unlinked rows stay in source totals. Published snapshots carry their revision and date; old links open the requested revision or report it unavailable instead of substituting live data.

## 6. Local control

EDWall-3D does not make internet requests. Desktop binds to loopback by default, Portable and the Live Demo need no backend, and Metabase or PostgreSQL connections stay on local infrastructure. Corporate hostnames require an explicit allowlist and must resolve only to private IPv4 addresses. Passwords and connection strings are never written into portable projects or exports.

## 7. Simple by default, detailed on demand

The model, search, table, and object card stay in focus. Source setup, complex queries, and publishing open when needed. Long operations report progress, partial results are marked, and dangerous actions show their impact before running. Tag work defaults to single-user local ownership; multi-actor sessions and role-policy controls exist in the Server EW-05/06 training-structural candidate, while shared analytics belong to BI dashboards.

## 8. Verification with control cases

Features are judged on reproducible fixtures: an exact match and an ambiguous match, two conflicting register values, two work orders totaling 300 for one tag with three model objects, unlinked records that keep their totals, and a published snapshot that still opens its original revision. The checks live in [test/](../test) and run in CI on Windows and Linux.

See [CONCEPT.md](CONCEPT.md) for the normative text and [METABASE.md](METABASE.md), [LOCAL_NETWORK.md](LOCAL_NETWORK.md), and [SOMA.md](SOMA.md) for edition-specific details.
