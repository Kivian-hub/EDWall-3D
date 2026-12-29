[Documentation](README.md) · [Русский](#русский)

[Optional Navisworks converter checks for developers](CONVERTER-VERIFICATION.md). The Portable and Windows Server downloads do not include the converter.

# Build and test EDWall-3D

## Source map

| Area | Responsibility |
| --- | --- |
| [src](../src/) · [core](../core/) | Browser interface, model workers and shared rules for tags, values, documents and snapshots |
| [server](../server/) · [launcher](../launcher/) · [installer](../installer/) | Local API, Windows tray launcher and Setup |
| [packages](../packages/) | Standalone NWD/NWC and RVM/ATT readers |
| [metabase](../metabase/) · [superset](../superset/) · [bi](../bi/README.md) | Model service, dashboard examples and snapshot publisher |
| [examples](../examples/README.md) · [test](../test/) · [scripts](../scripts/) | Synthetic data, tests and distribution tools |

## Clean checkout

Use a separate writable Git checkout, Node.js 24+, npm and Edge or Chrome. Set `IFC_BROWSER=chrome` for Chrome. The dependency installation requires access to the locked npm packages or a populated offline cache. Use `npm ci --offline --ignore-scripts --no-audit --no-fund` with such a cache. Avoid using personal projects as test fixtures.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify:public
npm run verify:network
npm run lint
npm run build:all
npm run build:demo
npm run verify:budget
npm run test:base
npm run test:packages
npm run typecheck:packages
npm run test:portable
npm run test:browser
npm run test:local
```

Open `release/EDWall-3D-Portable/EDWall-3D.html` or run `npm start` for the local server. The web demo is in `dist-demo/`. `npm run verify:docs` checks the Git index's public paths, anchors, navigation and release references offline. Stage new documentation for this check. The optional extended suite needs [separate assets](COMPONENTS.md).

## Standalone parsers

From the repository root, pack both workspaces without installing any CAD software.

```sh
npm pack ./packages/nwd-parser --offline --ignore-scripts
npm pack ./packages/rvm-parser --offline --ignore-scripts
```

Copy both tarballs into your own Node.js application directory and run the following command there.

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./edwall-3d-nwd-parser-1.3.0-rc.14.tgz ./edwall-3d-rvm-parser-1.3.0-rc.14.tgz
```

Save this as `inspect.mjs` and run `node inspect.mjs path/to/valve.nwd` with the example from the Portable ZIP.

```js
import { readFileSync } from 'node:fs';
import { parseNwd } from '@edwall-3d/nwd-parser';

const model = parseNwd(readFileSync(process.argv[2]));
console.log(model.stats);
```

See the [Navisworks API](../packages/nwd-parser/README.md) and [AVEVA API](../packages/rvm-parser/README.md) for reader limits, streams and attribute pairing.

## Windows packaging

Run on Windows x64 after the clean build. Keep the source tree clean. Install Inno Setup 6 or set `ISCC_EXE` to its compiler. Set `NODE_DISTRIBUTION_LICENSE` to the matching Node.js distribution license. A fresh headless browser exports the Viewer example from the synthetic Portable project.

```powershell
npm run build:exe
npm run release:windows
```

Use the output directory printed by the last command with `node scripts/verify-release-assets.mjs <directory>`. Test the installer only on a disposable Windows machine. Local packaging does not publish files. The manual [release workflow](../.github/workflows/release.yml) is disabled. For the two ready-to-use archives, see [Downloads](../README.md#downloads).

### Earlier Desktop installations

Use a separate staging directory when rebuilding a Desktop launcher with an isolated profile. Generate the launcher, server sources and desktop marker with the preparation script in [scripts](../scripts/). Use the corresponding profile-specific installer, runtime and bilingual installation notice from [installer](../installer/). Keep the application and assembly versions in sync. The marker belongs only in the staged Desktop build. Apply the environment setup after the server loader imports and before it reads the bytecode cache. The loader needs `fs` from `node:fs`. Keep migration scripts out of the distributed files.

Check the inventory, licenses and extracted files against the staged payload. Start and restart with a different data path and an existing network preference. Verify the original data directory is unchanged, the new database is separate, and only the intended listener is active. Check shutdown, installation and removal separately.

## Русский

Для сборки нужна отдельная копия Git, Node.js 24+, npm и Edge или Chrome. [Команды проверки](#clean-checkout) выполняются из корня исходников. Для автономной установки подготовьте кэш npm. Результат Portable открывается из `release/EDWall-3D-Portable/EDWall-3D.html`. Для сервера выполните `npm start`.

[Парсеры](#standalone-parsers) можно собрать без публикации в npm. Выполните команды `npm pack` в корне исходников, перенесите оба архива в папку своего приложения и запустите там команду `npm install`. Для [сборки Windows](#windows-packaging) нужны Inno Setup 6, браузер и лицензия используемой версии Node.js.
