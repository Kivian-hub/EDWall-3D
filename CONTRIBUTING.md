# Contributing / Участие в разработке

## English

Use a separate writable workspace and **Node.js 24+**. Follow [the build instructions](README.md) and review the [Kladis 3D Constitution](docs/CONCEPT.md). Keep all runtime traffic strictly local and Portable HTML completely network-free — never add CDN scripts, remote fonts, automatic downloads, or telemetry.

- Include a small synthetic fixture and regression test with every fix or feature. Verify exact tag identity, ambiguity handling, input row counts, value provenance, and totals on **both** SQLite adapters (`node:sqlite` and `sql.js`).
- Keep user project data separate from UI labels. Update `src/en.json` whenever adding or changing Russian source UI text, and verify `EN ↔ RU` switching, narrow mobile viewports, and the offline Portable HTML build.
- Run `npm run verify:public`, `npm run demo` (confirm clean `git diff`), `npm test`, `npm run test:local`, `npm run test:browser`, and `npm run test:portable`. Document any skipped optional tests (`Qwen3-0.6B`, `NwcIO`), and keep private models or operational data out of commits.
- Before publishing a snapshot, run `npm run publish:snapshot -- --force` (or pass a target directory) from a clean commit. It rebuilds the publication copy from tracked `HEAD` files and verifies every SHA-256 hash before replacing the previous copy.
- Release workflow: after the required `check.yml` run succeeds on the protected `main` commit, push the tag matching `TAG` in `scripts/release-identity.mjs` (currently `v0.1-beta`). `.github/workflows/release.yml` validates the tag, main ancestry and check run, builds once, smoke-tests the real `Setup.exe` and both ZIPs, attests the artifacts, and only then publishes the draft and npm packages. Before the first release, configure the GitHub environment `release` with required reviewers (restricted to tag deployments) and configure trusted publishers for both `@kladis` packages pointing at this repository, workflow `release.yml`, environment `release`; do not add an `NPM_TOKEN` secret. A failed release is fixed in a new prerelease version, never by moving the tag or replacing published bytes.
- The static GitHub Pages demo is built with `npm run build:demo`. Its data test runs in `npm test`; `test/demo-browser.test.mjs` runs in `npm run test:browser` after the demo build.
- Report security issues privately via [SECURITY.md](SECURITY.md).

## Русский

Работайте в отдельной доступной для записи папке с **Node.js 24+**, следуйте [инструкции сборки](README.ru.md) и [Конституции Kladis 3D](docs/CONCEPT.ru.md). Приложению запрещены любые запросы в интернет — не добавляйте CDN, внешние шрифты, автозагрузки и телеметрию.

- Прикладывайте к правкам минимальный синтетический пример и автотест. Проверяйте точную идентификацию тегов, спорные связи, число строк, происхождение значений и итоги на обоих адаптерах SQLite (`node:sqlite` и `sql.js`).
- Не смешивайте пользовательские значения с подписями интерфейса. Обновляйте `src/en.json` при добавлении или правке русских строк UI и проверяйте переключение `RU ↔ EN`, узкий экран и автономный Portable HTML.
- Перед PR прогоняйте `npm run verify:public`, `npm run demo` (без лишних изменений в `git diff`), `npm test`, `npm run test:local`, `npm run test:browser` и `npm run test:portable`. Используйте только синтетические данные — без реальных ведомостей и закрытых моделей.
- Перед публикацией снимка выполните `npm run publish:snapshot -- --force` (или укажите каталог) из чистого коммита. Скрипт заново собирает публикационную копию из отслеживаемых файлов `HEAD` и проверяет SHA-256 каждого файла до замены предыдущей копии.
- Релизный workflow: после успешного обязательного прогона `check.yml` на защищённой `main` отправьте тег, совпадающий с `TAG` из `scripts/release-identity.mjs` (сейчас `v0.1-beta`). `.github/workflows/release.yml` проверяет тег, происхождение от `main` и обязательный прогон, собирает артефакты один раз, прогоняет smoke-тест настоящего `Setup.exe` и обоих ZIP-архивов, создаёт attestation и только затем публикует draft и npm-пакеты. До первого релиза настройте GitHub Environment `release` с обязательными ревьюерами (только развёртывания по тегам) и trusted publishers для обоих пакетов `@kladis` с указанием этого репозитория, workflow `release.yml` и environment `release`; секрет `NPM_TOKEN` не добавляйте. Неудачный релиз исправляется новой prerelease-версией, а не переносом тега или заменой опубликованных байтов.
- Статическое демо для GitHub Pages собирается командой `npm run build:demo`. Проверка его данных входит в `npm test`; `test/demo-browser.test.mjs` запускается в `npm run test:browser` после сборки демо.
- Уязвимости отправляйте по правилам [SECURITY.md](SECURITY.md).
