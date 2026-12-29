# Update or restore an earlier EDWall-3D installation

These Desktop steps apply to existing installations with `EDWall-3D.exe`. For a new setup, choose [Portable or Server for Windows](../README.md#downloads).

Before opening a project in a new build, export your work and keep a copy of the previous installer. Stop Desktop from its tray icon and close any separate servers. Copy a complete data directory, including SQLite sidecars and attachments. Copying only a database file can lose recent edits.

## Windows Desktop

For an existing Desktop deployment, use the matching installer from your administrator. The default installation is per user under `%LOCALAPPDATA%\Programs\EDWall-3D`. The wizard also offers an all-users installation. Choose a separate directory from Kladis. The program and its data have independent locations.

Setup asks before stopping the EDWall-3D or legacy tray launcher. It signals the launcher's own stop event and waits for it to exit. Silent setup requests the same stop automatically. If a launcher fails to exit, stop it from the notification area and try again. The new launcher only shuts down the server it started.

Setup creates Start menu shortcuts and offers a Desktop shortcut. It removes recognized Kladis shortcuts in the selected installation scope and carries forward the standard per-user startup command. The old installation remains registered so you can roll back.

### First launch

Launch `EDWall-3D.exe` under the Windows account that owns the projects. Silent setup does not launch Desktop. Allow enough free space for a backup and, for an import, a second copy of the data.

| Starting point | What Desktop does before opening the server |
| --- | --- |
| Public Tectum RC4 | Makes a verified backup of the existing `%LOCALAPPDATA%\Tectum3D\data` directory and continues using that directory. Existing Tectum data takes priority if Kladis data also exists. |
| Kladis RC3 | Checks `%LOCALAPPDATA%\Kladis3D\data`, the previous installation's `data` folder and the standard per-user program folder. Copies a single source into an empty data directory. The original stays intact. |
| Older custom installation | Setup identifies the new installation even in a custom folder. A previous in-program `data` directory with a database is also eligible for import. |
| Explicit data directory or extracted ZIP | Uses the specified directory or the ZIP's `EDWall-3D\data` directory. Automatic installed migration and its backup do not run. Make your own backup first. |

Imports include `tags.sqlite`, its WAL and sidecars, nested `projects`, documents, custom models, settings and caches. Desktop compares the file contents, checks SQLite integrity on a staged copy and switches directories only after verification. Imports start in **Local only** mode with automatic LAN discovery disabled. Review LAN settings before re-enabling access. An existing Tectum installation keeps its settings.

Look for `.tectum-installed-1.3.0-rc.14.json` in the active data directory. Its `backup` field points to a snapshot under `%LOCALAPPDATA%\Tectum3D\data-backups` or is `null` on a fresh installation. A repeated launch keeps the original backup. Open a known project, check recent changes and attachments, save a change and reopen it before retiring any previous installation.

### Selecting another source

If more than one older directory contains databases, a destination has conflicting files or a copy fails validation, Desktop stops before starting the server. Leave all source directories intact. For an explicit import, choose an **empty** destination, exit all launchers and run the bundled command in PowerShell. Adjust the program path for a custom installation.

```powershell
$app = Join-Path $env:LOCALAPPDATA 'Programs\EDWall-3D'
$env:TECTUM_DATA_DIR = Join-Path $env:LOCALAPPDATA 'Tectum3D\recovered'
& "$app\runtime\node.exe" "$app\scripts\migrate-data-dir.mjs" --list
& "$app\runtime\node.exe" "$app\scripts\migrate-data-dir.mjs" --from '<old data directory>'
if ($LASTEXITCODE -eq 0) { & "$app\EDWall-3D.exe" }
```

Replace the placeholder with the selected directory. The command asks for confirmation unless you supply `--yes`. It creates a verified backup beside the destination in `data-backups` and records `.tectum-data-migration.json` in the imported directory. It never merges into a non-empty directory. The example sets an override for this PowerShell session only. To keep using this directory from shortcuts, set the same user environment variable in Windows.

### Rollback and uninstall

1. Exit Desktop and preserve any edits made in the newer version in a separate copy. A rollback snapshot only contains data from before the upgrade.
2. For Kladis, start the original `Kladis3D.exe` from its installation folder. For RC4, keep the newer directory aside, restore a **copy** of the entire pre-upgrade snapshot to the original data path, then reinstall the previous program before opening the project. Leave the backup itself untouched.
3. Uninstall keeps local data by default. Answer **No** to the data deletion prompt. Silent uninstall also keeps it. **Yes** deletes the Tectum user data root, including its backups. Preserve another copy outside this root before choosing that option. Uninstalling EDWall-3D leaves the Kladis installation and its own data root in place.

## Environment variables

Use `TECTUM_*` for new configuration. The current names take priority. Earlier `KLADIS_DATA_DIR`, `KLADIS_ARTIFACTS_DIR`, `KLADIS_BACKUPS_DIR` and `KLADIS_SCRATCH_DIR` remain path overrides. Selected older `CADLINK_*` names also work as fallbacks. See [the environment aliases](../server/env-compat.mjs). Warnings identify variable names without printing their values.

## Browser storage and language

The Desktop app window prefers `Tectum3DAppProfile`. If it is absent, an existing `Kladis3DAppProfile` is reused. Within the same browser profile and origin, Portable checks the current OPFS project first and then the earlier `kladis-3d-project` database. The earlier project opens in place. Export it before making changes. For a different origin or browser profile, export and import a project archive. Local HTML files opened via `file:` use folder or archive storage.

The interface uses the first valid language preference in `tectum.language`, `kladis.language`, `cadlink.language` and `synapse.language`, in that order. English is the default. Russian is available in Settings. The choice belongs to the browser profile and leaves project data unchanged.

## LAN login and report bridge

The primary LAN cookie is `tectum_lan` and the primary request header is `x-tectum-lan-token`. The previous `cadlink_lan` cookie and `x-portal-lan-token` header remain accepted during the transition. New sessions issue the current names. The primary report bridge is `window.tectumReportBridge`, with `window.reportPortal` kept as an alias.

Cache keys that include `x-tectum-model-revision` use the new name; the old `x-portal-model-revision` response header can still be read after an upgrade. The standalone geometry stream uses `application/x-tectum-page`.

## Standard packages

Existing projects and unchanged 1.0.0 packages using the earlier `Synapse`, `Kladis` or `CadLink` profile remain supported. Repeating an identical import preserves its digest, original metadata and history. A changed payload with the same import identity is rejected. Keep the original package and review conflicting revisions before proceeding.

## EDWall-3D compatibility

The installer keeps the existing application ID. An upgrade can retain the previous program directory. Use the path shown in Setup when following the recovery example. The per-user data directory, environment variables, browser storage, exchange profiles, report messages and Airflow DAG ID retain their previous identifiers. Do not rename them. Portable opens existing `.tectum.zip` files through **Open project** and exports new copies as `.edwall.zip`. Keep the original until you have checked the new copy.

## Project metadata

Newly written project metadata uses `Parent.*` keys. Existing RVM and IFC data with `Родитель.*` keys remain readable.
