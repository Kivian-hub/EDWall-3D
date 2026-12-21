# Upgrading to Tectum 3D 1.3.0-rc.4

This page lists the compatibility paths for data and settings that may have been created by earlier local builds. The source repository is new history; the compatibility layer protects existing projects and local settings.

## Environment variables

Use the `TECTUM_*` names for all new configuration. Previous `CADLINK_*` environment variables are read only as fallbacks when the corresponding `TECTUM_*` variable is unset; the new name always takes precedence, and a warning is printed without any value. Known pairs are listed in [`server/env-compat.mjs`](../server/env-compat.mjs).

## Local browser preferences

The interface language is stored under `tectum.language`. On first read, the old `cadlink.language` and `synapse.language` keys are accepted in that order. English is the default; Russian is available in Settings and through the existing language switch. The language choice belongs to the user, not to project data, and does not change links, origins, sets or totals.

## LAN login and report bridge

The primary LAN cookie is `tectum_lan` and the primary request header is `x-tectum-lan-token`. The previous `cadlink_lan` cookie and `x-portal-lan-token` header remain accepted for transition; only the new names are issued. The primary report bridge is `window.tectumReportBridge`, with `window.reportPortal` kept as an alias.

Cache keys that include `x-tectum-model-revision` use the new name; the old `x-portal-model-revision` response header can still be read after an upgrade. The standalone geometry stream uses `application/x-tectum-page`.

## Soma packages

The current Soma import profile is `Tectum`. Existing packages with the legacy `CadLink` or `Synapse` profile are still accepted by the import decoder; their accepted profile values are not advertised for new packages. Re-importing a package replaces its metadata with the new profile name. Nothing is sent over the network.

## Windows installer, update and uninstall

`Tectum-3D-1.3.0-rc.4-Setup.exe` is the recommended Desktop install. It installs for the current user by default under `%LOCALAPPDATA%\Programs\Tectum 3D` without administrator rights; an all-users install is an explicit option in the wizard. It creates a Start-menu shortcut and an optional desktop shortcut, and offers **Launch Tectum 3D** on the final page.

Program files are separate from user data. Installed builds keep mutable data in `%LOCALAPPDATA%\Tectum3D\data` (`TECTUM_DATA_DIR` overrides it); the program directory contains no `tags.sqlite`. A newer `Setup.exe` replaces program files only. If Tectum 3D or an earlier release is running, Setup asks the launcher to stop through its `--stop` path before updating; if the running copy cannot be located, the setup AppMutex prompt asks you to close it. Uninstall preserves the data directory. The uninstaller shows an explicit Yes/No question before deleting it; silent uninstall takes the safe No answer.

The installed tree carries its own runtime, so data from an older folder can be copied with the bundled Node.js:

```powershell
& "$env:LOCALAPPDATA\Programs\Tectum 3D\runtime\node.exe" "$env:LOCALAPPDATA\Programs\Tectum 3D\scripts\migrate-data-dir.mjs" --list
& "$env:LOCALAPPDATA\Programs\Tectum 3D\runtime\node.exe" "$env:LOCALAPPDATA\Programs\Tectum 3D\scripts\migrate-data-dir.mjs" --from "<old data directory>"
```

The command asks for confirmation without `--yes`, writes a backup under `data-backups` next to the new data directory, copies atomically and never modifies the old directory. Set `TECTUM_DATA_DIR` if the destination was changed.

## Data directory and existing project data

Mutable data (`tags.sqlite`, `projects/`, `home-network.json`, `custom-models/`, `mesh-cache/`, `attachments/`, backups and logs) lives in one writable data directory. Set `TECTUM_DATA_DIR` to choose it. Installed builds default to `%LOCALAPPDATA%\Tectum3D\data`; development and ZIP builds use `Portal\data`.

If the chosen directory is missing or empty and earlier data exists, the server prints a migration hint. Run [`node scripts/migrate-data-dir.mjs --from "<old data directory>"`](../scripts/migrate-data-dir.mjs) from `Portal` (use `--list` to find candidates; without `--yes` it asks for confirmation). The command writes a backup under `data-backups` beside the new data directory, copies atomically, records a migration manifest and never writes to the old directory. It refuses a non-empty destination instead of overwriting it. After copying, verify the data and start Tectum 3D against the new directory. Do not delete the old directory.

Existing project files remain the source of migration; migration repeats without duplicates and leaves the previous directory untouched. Project metadata written after migration uses `Parent.*` instead of the legacy `Родитель.*` keys; old RVM and IFC data are accepted during read and normalized. Keep a backup before opening an older project with a pre-release build.

## Windows launcher

The launcher uses `Tectum3D.exe` and the `Tectum3DAppProfile` profile. The previous autorun value may still be recognised during migration; the new launcher creates only the Tectum 3D values.
