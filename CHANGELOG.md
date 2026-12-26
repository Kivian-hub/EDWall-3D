# Changelog

All notable user-facing changes to EDWall-3D are documented in this file.

## 1.3.0-rc.14 · 2026-12-27

- Open a folder, create a temporary project or restore SQLite and ZIP backups from the Portable start screen. Run EW-03 on a temporary copy without writing training changes to project settings.
- Check NWD assembly bindings with an indexed code lookup. Use consistent hide, restore and isolate actions in the scene. Moving the transparency slider now updates the scene at most once per animation frame.
- Send the full register to Audit 0.1.0rc8 in the Portable Suite.

## 1.3.0-rc.13 · 2026-12-26

- Choose Atlas or EIMS in Themes. Preview either workspace in system, light or dark mode without losing model selections, sections or saved views.
- Use larger touch controls on the Portable start screen and choose any of seven camera views on touch screens. Change interfaces in Desktop, Server, Portable and the Dashboard Viewer.
- Carry EIMS from Standard through 3D to Audit in the Portable Suite.

## 1.3.0-rc.12 · 2026-12-26

- Receive a published Standard 1.1 workbook directly into the Portable preview. Check project, revision and digest before enabling Apply.
- Send the complete tag register to Audit in a separate local tab. The receipt confirms reconciliation of the exact workbook. File imports and exports remain available.

## 1.3.0-rc.11 · 2026-12-26

- Open large Standard workbooks when XML overhead exceeds the size of the original package. Keep the 32 MiB package and 100,000 row limits. Expansion is bounded at 32 MiB per XML part and 64 MiB overall.
- Honor a temporary English or Russian language and light or dark theme when started from Hub Portable. The launch link does not change saved preferences.

## 1.3.0-rc.10 · 2026-12-26

- Search by tag code or property, inspect similar matches and save manual filters. The local generative search option and its model files are no longer required or used.
- The catalog tree, project search, selection, object card and session now have separate controllers. The search panel has one heading.
- Improve keyboard focus, narrow-screen controls and printing of the current model view.
- Back up project folders before upgrading. Use a copy for evaluation. The Windows installer is unsigned.

## EW-07 local production-candidate (not published)

- Local GitHub-preparation candidate on top of the current training worktree; not product acceptance and not a hosted release. Publication-capable workflows are frozen.
- Adds the EW-03 scene review API/UI, EW-05 role-policy collaboration primitives (conflict control, durable jobs, in-flight revoke), backup role-policy/generation preservation, EW-06 named login sessions and project-scoped ACL, role-specific publication/export checks, and AU8 wire acceptance fixtures/tests. Portable/Server evidence and detailed limits are recorded in the local EW-07 evidence, outside this tracked tree.
- Replaced the earlier blue palette and 16 legacy themes with **Atlas Light** (default), **Dark**, and **System (Auto)** appearance modes, unified contrast tokens across editor/HUD/Viewer/Snapshot Report, print stylesheets, and `prefers-reduced-motion` / `prefers-reduced-transparency` support.
- Training-structural only: sessions are in-memory TTL 8h, no SSO/password reset/durable session store/per-object ACL; the accepted Windows rc9 baseline does not include these later source changes. The accepted EW-06 release archive is unchanged.

## 1.3.0-rc.9

- Run the Linux Docker server with an unprivileged UID, a read-only root filesystem in Compose, and a healthcheck that uses the configured port.
- Pin the Node 24 base image and keep local project data out of Docker's build context.
- Save standalone tables when a background refresh changes model links after the preview.

## 1.3.0-rc.8

- Test published EDWall-3D standards 1.1.0 through the Desktop and Portable UI in CI. Preserve consecutive manual class assignments when switching tags.
- Return the correct download type for indexed XLSX documents and reject oversized requests as soon as the configured limit is reached.
- Verify the current download tables and update the English and Russian import documentation.

## 1.3.0-rc.7

- Import 23-table EDWall-3D 1.1.0 published standards from XLSX or CSV with package and snapshot checksums. Retain the full publication in local revision history.
- Evaluate ordered alternatives and inherited masks on object cards, in the register and in BI snapshots. Preserve existing Synapse 1.0.0 exchange.

## 1.3.0-rc.6

- Aligned the workspace and Viewer with the EDWall-Standard blue palette and simplified the toolbar surfaces.

- Added direct model and table import, a complete Portable backup shortcut and a mobile overview control.
- Kept language selection available on the Portable start screen and exposed the Viewer tag selector above the 3D tools.
- Unified IFC, RVM and NWD hierarchy browsing with attribute filters, first-match expansion and NWD partial-load feedback.

## 1.3.0-rc.5

- Introduce EDWall-3D, its document wall icon, and the EDWall-Standard entry in the Advanced menu. Existing Portable project archives can be opened directly. New exports use .edwall.zip.
- Compress the built-in example, isolate browser caches and fetch live register data on each request.
- Use the current document filter when adding tags to a saved set, including immediately after clearing a search.

- Open `Demo.html` from the Dashboard Viewer ZIP for an offline example. Portable and Windows include practice models for NWD and RVM/ATT. See the [guide](docs/README.md) and [integration matrix](docs/INTEGRATIONS.md).
- Preserve previously imported Synapse 1.0.0 revisions on identical re-import. Keep literal tag spelling, including spaces, throughout linking, editing and dashboard selection. Report import errors in the selected language.
- Hosted Viewer exports now include checksums for both viewer files and only the required model files. Re-export old reports before sharing. Existing full snapshot archives remain private backups.
- Require an explicit access policy even on loopback. Prevent persistent caching of protected reports, retain earlier dashboard selection messages and support revocation on reload.
- Bundle the offline Airflow publisher with the DAG. Prepare the BI sample directly from two exported Hosted reports.
- Refresh Standard import notifications, workbook controls and accessible names on language changes and clarify the number of matches in the PDF text layer.
- Show the loaded Navisworks geometry state for selected register tags. Label missing previous requirements in English and Russian.
- Preserve existing desktop shortcuts on silent Windows upgrades and retire only unmodified, superseded RC4 assets.
- Restore compatibility with earlier Windows data and browser preferences. See [Upgrading](docs/UPGRADING.md) for backup, migration and rollback steps.
- Correct parser tarball names and isolated installation. Check candidate prerelease state and uploaded file digests in the release workflow.

## 1.3.0-rc.4

### Highlights
- **Unified Tectum 3D branding** across the web UI, logos, Windows installer, Desktop launcher, Portable HTML (`Tectum3D.html`), Dashboard Viewer, documentation, and parser packages (`@tectum-3d/nwd-parser`, `@tectum-3d/rvm-parser`).
- **Compact Live Demo toolbar** that keeps the 3D scene front and center across desktop and mobile viewports (hiding verbose description text unless a startup error occurs).
- **Live EN/RU localization** across search headings, facet labels, coverage summaries, geometry badges, and selection actions without losing selection or focus.
- **Responsive mobile header & navigation** preventing overlap and clipping on narrow viewports (down to 390 px).
- **Localized custom file pickers** replacing native browser `<input type="file">` controls in Excel, Documents, and Audit dialogs, plus clearer visual distinction for destructive actions.
- **Built-in equipment passport PDF** (`pump-station-valve-passport.pdf`, page 2) bundled with the synthetic pump-station demo alongside Excel and CSV value sources.
- **Dashboard integrations & snapshot viewer** for pinned, read-only revisions in Metabase, Superset, Airflow, Grafana, and Power BI Desktop.
