# Contributing / Участие в разработке

## English

Use a separate writable workspace and **Node.js 24+**. Follow [the build instructions](README.md) and review the [architecture overview](docs/CONCEPT.md). Keep all runtime traffic strictly local and Portable HTML completely network-free — never add CDN scripts, remote fonts, automatic downloads, or telemetry.

- Include a small synthetic fixture and regression test with every fix or feature. Verify exact tag identity, ambiguity handling, input row counts, value provenance, and totals on **both** SQLite adapters (`node:sqlite` and `sql.js`).
- Keep user project data separate from UI labels. Update `src/locales/{en,ru}.json` whenever adding or changing UI text, run `npm run pack:locales` to regenerate `src/locales/packed.js`, and verify `EN ↔ RU` switching, narrow mobile viewports, and the offline Portable HTML build.
- Run `npm run verify:public`, `npm run demo` (confirm clean `git diff`), `npm test`, `npm run test:local`, `npm run test:browser`, and `npm run test:portable`. Document any skipped optional tests (`NwcIO`), and keep private models or operational data out of commits.
- Before publishing a snapshot, run `npm run publish:snapshot -- --force` (or pass a target directory) from a clean commit. It rebuilds the publication copy from tracked `HEAD` files and verifies every SHA-256 hash before replacing the previous copy.
- **Publication workflows are frozen in this EW-07 candidate.** `.github/workflows/release.yml`, `deploy-demo.yml`, and `verify-published.yml` are inert `workflow_dispatch` stubs with no write permissions and are not authorized for publication. Do not re-enable them, push a release tag, or dispatch them without explicit lead approval. `check.yml` remains read-only. Original workflow definitions are preserved in EW-07 evidence. This candidate is local-only and not a hosted release.
- The static GitHub Pages demo is built with `npm run build:demo`. Its data test runs in `npm test`; `test/demo-browser.test.mjs` runs in `npm run test:browser` after the demo build.
- Report security issues privately via [SECURITY.md](SECURITY.md).

## Русский

Работайте в отдельной доступной для записи папке с **Node.js 24+**, следуйте [инструкции сборки](README.ru.md) и [Конституции EDWall-3D](docs/CONCEPT.ru.md). Приложению запрещены любые запросы в интернет — не добавляйте CDN, внешние шрифты, автозагрузки и телеметрию.

- Прикладывайте к правкам минимальный синтетический пример и автотест. Проверяйте точную идентификацию тегов, спорные связи, число строк, происхождение значений и итоги на обоих адаптерах SQLite (`node:sqlite` и `sql.js`).
- Не смешивайте пользовательские значения с подписями интерфейса. Обновляйте `src/locales/{en,ru}.json` при добавлении или правке строк UI, запускайте `npm run pack:locales` для обновления `src/locales/packed.js` и проверяйте переключение `RU ↔ EN`, узкий экран и автономный Portable HTML.
- Перед PR прогоняйте `npm run verify:public`, `npm run demo` (без лишних изменений в `git diff`), `npm test`, `npm run test:local`, `npm run test:browser` и `npm run test:portable`. Используйте только синтетические данные — без реальных ведомостей и закрытых моделей.
- Перед публикацией снимка выполните `npm run publish:snapshot -- --force` (или укажите каталог) из чистого коммита. Скрипт заново собирает публикационную копию из отслеживаемых файлов `HEAD` и проверяет SHA-256 каждого файла до замены предыдущей копии.
- **Публикующие workflow заморожены в этом EW-07 кандидате.** `.github/workflows/release.yml`, `deploy-demo.yml` и `verify-published.yml` — неактивные `workflow_dispatch` заглушки без write-разрешений; публикация не разрешена. Не включайте их, не отправляйте релизный тег и не запускайте workflow без явного разрешения lead. `check.yml` остаётся read-only. Исходные определения workflow сохранены в EW-07 evidence. Это локальный кандидат, не hosted release.
- Статическое демо для GitHub Pages собирается командой `npm run build:demo`. Проверка его данных входит в `npm test`; `test/demo-browser.test.mjs` запускается в `npm run test:browser` после сборки демо.
- Уязвимости отправляйте по правилам [SECURITY.md](SECURITY.md).
