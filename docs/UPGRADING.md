# Upgrading to Kladis 3D 0.1-beta

This page lists the compatibility paths for data and settings that may have been created by earlier local builds. The source repository is new history; the compatibility layer protects existing projects and local settings.

## Environment variables

Use the `KLADIS_*` names for all new configuration. Every environment variable that previously used `CADLINK_` has a `KLADIS_` replacement. During `0.1-beta`, a legacy `CADLINK_*` value is used only when the corresponding `KLADIS_*` variable is not set; the new name wins, and a warning is printed without any value. Known pairs are listed in [`server/env-compat.mjs`](../server/env-compat.mjs). Rename your configuration before removing the legacy names. The aliases will not be removed without an owner decision in a later release.

## Local browser preferences

The interface language is stored under `kladis.language`. On first read, the old `cadlink.language` and `synapse.language` keys are accepted in that order. English is the default; Russian is available in Settings and through the existing language switch. The language choice belongs to the user, not to project data, and does not change links, origins, sets or totals.

## LAN login and report bridge

The primary LAN cookie is `kladis_lan` and the primary request header is `x-kladis-lan-token`. The old `cadlink_lan` cookie and `x-portal-lan-token` header are accepted during `0.1-beta`; only the new names are issued. The primary report bridge is `window.kladisReportBridge`. The old `window.reportPortal` name points to the same object for the transition release.

Cache keys that include `x-kladis-model-revision` use the new name; the old `x-portal-model-revision` response header can still be read after an upgrade. The standalone geometry stream uses `application/x-kladis-page`.

## Soma packages

The current Soma import profile is `Kladis`. Existing packages with the legacy `CadLink` or `Synapse` profile are still accepted by the import decoder; their accepted profile values are not advertised for new packages. Re-importing a package replaces its metadata with the new profile name. Nothing is sent over the network.

## Windows installer, update and uninstall

`Kladis-3D-<version>-Setup.exe` is the recommended Desktop install. It installs for the current user by default under `%LOCALAPPDATA%\Programs\Kladis 3D` without administrator rights; an all-users install is an explicit option in the wizard. It creates a Start-menu shortcut and an optional desktop shortcut, and offers **Launch Kladis 3D** on the final page.

Program files are separate from user data. Installed builds keep mutable data in `%LOCALAPPDATA%\Kladis3D\data` (`KLADIS_DATA_DIR` overrides it); the program directory contains no `tags.sqlite`. A newer `Setup.exe` replaces program files only. If Kladis 3D is running, Setup asks the launcher to stop through its `--stop` path before updating; if the running copy cannot be located, the setup AppMutex prompt asks you to close it. Uninstall preserves the data directory. The uninstaller shows an explicit Yes/No question before deleting it; silent uninstall takes the safe No answer.

The installed tree carries its own runtime, so data from an older folder can be copied with the bundled Node.js:

```powershell
& "$env:LOCALAPPDATA\Programs\Kladis 3D\runtime\node.exe" "$env:LOCALAPPDATA\Programs\Kladis 3D\scripts\migrate-data-dir.mjs" --list
& "$env:LOCALAPPDATA\Programs\Kladis 3D\runtime\node.exe" "$env:LOCALAPPDATA\Programs\Kladis 3D\scripts\migrate-data-dir.mjs" --from "<old data directory>"
```

The command asks for confirmation without `--yes`, writes a backup under `data-backups` next to the new data directory, copies atomically and never modifies the old directory. Set `KLADIS_DATA_DIR` if the destination was changed.

## Data directory and existing project data

Mutable data (`tags.sqlite`, `projects/`, `home-network.json`, `custom-models/`, `mesh-cache/`, `attachments/`, backups and logs) lives in one writable data directory. Set `KLADIS_DATA_DIR` to choose it. Installed builds default to `%LOCALAPPDATA%\Kladis3D\data`; development and ZIP builds use `Portal\data`.

If the chosen directory is missing or empty and earlier data exists, the server prints a migration hint. Run [`node scripts/migrate-data-dir.mjs --from "<old data directory>"`](../scripts/migrate-data-dir.mjs) from `Portal` (use `--list` to find candidates; without `--yes` it asks for confirmation). The command writes a backup under `data-backups` beside the new data directory, copies atomically, records a migration manifest and never writes to the old directory. It refuses a non-empty destination instead of overwriting it. After copying, verify the data and start Kladis 3D against the new directory. Do not delete the old directory.

Existing project files remain the source of migration; migration repeats without duplicates and leaves the previous directory untouched. Project metadata written after migration uses `Parent.*` instead of the legacy `Родитель.*` keys; old RVM and IFC data are accepted during read and normalized. Keep a backup before opening an older project with a pre-release build.

## Windows launcher

The launcher uses `Kladis3D.exe` and the `Kladis3DAppProfile` profile. The previous autorun value may still be recognised during migration; the new launcher creates only the Kladis 3D values.
