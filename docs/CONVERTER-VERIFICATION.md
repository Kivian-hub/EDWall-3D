# Local converter verification on Windows

Use an isolated Windows x64 development copy with the project environment active, a local Node 24 installation, preinstalled dependencies, the approved local NwcIO 0.19.0 runtime and .NET Runtime 8. Do not install packages or fetch components during this check. CI must keep network access disabled. Use synthetic fixtures only. Prepare fresh local evidence, data, scratch, backup and artifact directories under the assigned project session.

1. Run `node scripts/pack-locales.mjs`.
2. Run `node scripts/pack-portable.mjs --stage-only --json`. Retain the reported stage directory.
3. Run `node scripts/pack-portable.mjs --stage-only --with-converter --json`. Retain this second directory separately.
4. Run `node scripts/test-nwcio-profile.mjs "<first stage>" "<second stage>" "<new evidence directory>"`. The alias `npm run test:converter --` accepts these same three arguments in offline mode.
5. In separate runs, set `IFC_PORTABLE_HTML` to the extracted EDWall-3D.html in each evidence subdirectory. Set `NWCIO_EVIDENCE` to a different empty screenshot directory for each run. Run `node --test --test-name-pattern "Offline Portable exercise" test/portable.test.mjs` with installed Edge under the local offline policy. Keep both screenshots, the error texts, and raw logs. Run the complete Portable and base suites before delivery.

The profile requires real local converter bytes and the pinned synthetic sample.nwc. It checks the API without allowing the conversion test to skip. The server can also run with `NWCIO_ENABLED=0`, which disables optional converter discovery while retaining native reading. The browser never launches local software. Users can convert a model separately and open the resulting IFC.

The profile creates two local ZIPs, verifies every extracted file, checks both executable and library versions, inventories dependencies, and runs the extracted launcher. It covers an unavailable .NET command, a truncated model that the converter can export as empty IFC, missing and altered dependencies, missing arguments, an incorrect extension and an existing output. The successful fixture has one geometric object, 12 triangles and eight vertices. A geometric match does not establish preservation of tags or all engineering properties.

## Release boundaries

The observed hashes are a regression baseline. A version change requires an independent source and integrity review before altering the list in `scripts/stage-converter.mjs`. Keep the upstream license and notices byte-for-byte. The local reference is `licenses/NwcIO.txt`. The dependency graph also includes IOScene 0.1.0. Record the exact source archive, licences and supplier review separately.

A certificate directory entry alone cannot verify a publisher. A runtime signature cannot authenticate application code. The release owner must arrange clean-machine verification, independent review of rights, corresponding sources and publisher trust, and explicitly record any exceptions before distribution. This profile performs no installation, publication or approval.
