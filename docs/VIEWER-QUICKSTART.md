# Tectum 3D 1.3.0-rc.5 · Dashboard Viewer

## English

Verify `Tectum-3D-1.3.0-rc.5-Dashboard-Viewer.zip` against `SHA256SUMS.txt` and its extracted files against `SHA256.json`. Serve the directory on an approved local web server. Use `report-model.html` for dashboard integration. Use the revision-specific Viewer link issued by the Tectum 3D server to open a published read-only snapshot. `SNAPSHOT-CONTRACT.md` describes the tag, revision and authorization contract.

Provide an explicit snapshot-access.json grant on the Tectum 3D server, including on loopback. An absent policy returns HTTP 503. Re-export old Hosted reports before sharing them. Keep full snapshot archives private.

For rollback, restore the previous verified Viewer directory. Keep the snapshot store and its access policy separate from application assets. Confirm that old revision links still resolve to the same snapshots.

## Русский

Сверьте `Tectum-3D-1.3.0-rc.5-Dashboard-Viewer.zip` с `SHA256SUMS.txt` и распакованные файлы с `SHA256.json`. Разместите каталог на разрешённом локальном сервере. Для интеграции с дашбордом используйте `report-model.html`. Для просмотра опубликованного снимка используйте ссылку на конкретную ревизию от сервера Tectum 3D. Задайте права в snapshot-access.json даже на локальном сервере. Без политики сервер вернёт HTTP 503. Перед передачей заново выгрузите старые отчёты Hosted. Полные архивы снимков храните отдельно с ограниченным доступом. Контракт тега, ревизии и доступа описан в `SNAPSHOT-CONTRACT.md`.

Для отката верните проверенный каталог Viewer прежней версии. Храните снимки и права доступа отдельно от файлов приложения. Проверьте, что старые ссылки открывают те же снимки.
