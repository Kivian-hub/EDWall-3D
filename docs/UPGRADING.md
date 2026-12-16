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

## Existing project data

Do not delete a legacy data directory. Existing project files remain the source of migration; migration runs on a copy or on the first open, repeats without duplicates and leaves the previous directory untouched. Project metadata written after migration uses `Parent.*` instead of the legacy `Родитель.*` keys; old RVM and IFC data are accepted during read and normalized. Keep a backup before opening an older project with a pre-release build. Final migration details are verified as part of the 0.1-beta acceptance work.

## Windows launcher

The launcher uses `Kladis3D.exe` and the `Kladis3DAppProfile` profile. The previous autorun value may still be recognised during migration; the new launcher creates only the Kladis 3D values.
