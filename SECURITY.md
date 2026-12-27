# Security and Privacy / Безопасность и конфиденциальность

## English

Use trusted project files only and keep a separate backup before opening an older project. Run Desktop (`EDWall-3D.exe`) or the single-file Portable build (`EDWall-3D.html`) locally on your own machine. Never expose a live Desktop server to the public internet. Enable phone Wi-Fi access only on trusted private networks: the session key grants owner access over local HTTP — disable it after use and never share QR codes or connection links.

- **Multi-user hosts (Windows RDS / Citrix / shared VDI):** The Desktop server trusts `127.0.0.1` without authentication. On shared terminal servers, `127.0.0.1` is shared across OS user sessions, so another user on the same host could access your running Desktop project. On multi-user machines, use **Portable HTML (`EDWall-3D.html`)** only.
- **Metabase deployment:** Isolate each project with a dedicated viewer process, a local HTTPS reverse proxy, a restricted project-specific access question (`TECTUM_MB_ACCESS_CARD_ID`), and a read-only SQLite database. Never reverse-proxy the personal Desktop service. See [Metabase deployment details](docs/METABASE.md) and [Local network policy](docs/LOCAL_NETWORK.md).
- **Reporting vulnerabilities:** Use the repository's **Security → Report a vulnerability** option if enabled. Otherwise open a minimal issue requesting a private contact channel without disclosing technical details. Never post real project files, personal paths, passwords, cookies, tokens, server logs, or customer data. Include version, OS, mode, and a synthetic reproducer in your private report.

## Русский

Работайте только с проверенными файлами проектов и делайте отдельную копию перед обновлением старой базы. Не публикуйте рабочий сервер Desktop в интернет и не передавайте QR-коды, ссылки с ключами сессии, журналы и рабочие БД.

- **Многопользовательские Windows-серверы (RDS / Citrix / общий VDI):** адрес `127.0.0.1` является общим для всех сессий пользователей ОС — на таких машинах используйте **только Portable HTML (`EDWall-3D.html`)**, а не серверный режим `EDWall-3D.exe`.
- **Подключение к Metabase:** изолируйте каждый проект отдельным процессом просмотрщика за локальным HTTPS-прокси, отдельным ограниченным вопросом (`TECTUM_MB_ACCESS_CARD_ID`) и SQLite только на чтение. Подробнее: [docs/METABASE.ru.md](docs/METABASE.ru.md) и [docs/LOCAL_NETWORK.ru.md](docs/LOCAL_NETWORK.ru.md).
- **Сообщение об уязвимостях:** используйте **Security → Report a vulnerability** в репозитории; если канал недоступен, создайте обращение с просьбой о закрытом контакте без раскрытия технических деталей и без реальных данных.

## Workstation evaluation

Use an IT-approved local folder, individual test accounts and synthetic records. Keep monitoring and endpoint protection enabled. When blocked, preserve the rejection time and redacted message for IT. Never request broad exclusions. Compare the exact file and SHA-256 with an independently approved release record before use. Windows application builds are unsigned.

The separate public Alpha 15 launcher uses %LOCALAPPDATA%\EDWall-3D-Alpha\data and an isolated browser profile. Its installer runs per user without automatic launch. Do not reuse the legacy data folder for this trial. The earlier Desktop and development builds have different storage, migration and startup behavior. Preserve the old project independently. Validate this boundary on every rebuild, including with old environment variables set. Check that only loopback is active after restart. Treat a phone link as an owner credential. A view may include the entire model.

For recovery, keep an untouched backup. Restore a separate copy, verify the original version, a known record and access rights, then obtain approval before switching. Review downloaded reports, browser storage and remaining files with the data owner. Follow retention rules even after uninstall.

## Проверка на рабочем месте

Используйте согласованную с ИТ локальную папку и учебные данные. Проверьте имя файла, версию и SHA-256 по одобренному перечню. Программы EDWall для Windows без подписи. При блокировке сообщите в ИТ время и обезличенный текст ошибки. Не отключайте защиту или мониторинг. Храните резервную копию отдельно. Перед заменой проверьте восстановление на копии, контрольную запись и права. Согласуйте сроки хранения выгрузок, журналов и данных браузера с владельцем данных.

### Rebuild the public Alpha profile

Run **python -B scripts/prepare-alpha.py build-inputs** with a fresh destination outside the checkout and overlay the generated launcher and server sources only on an isolated source staging tree. Keep the generated marker for the installed desktop payload only. Before compiling the launcher and bundling the server, set matching Alpha application and assembly versions. After bytecode generation, insert the contents of installer/alpha-environment.mjs in the server loader following its imports, before reading the cache. The loader must already import fs from node:fs. Do this on Windows and Linux. Exclude migration scripts from the public packages. Use installer/alpha.iss with the prepared payload, a reviewed bilingual alpha-before.txt, the desktop marker, the bundled runtime, an inventory and notices. The regular installer targets the original channel.

Compare every extracted file with the staged payload. Test a clean start and a restart with an unrelated data path and a previously enabled network preference. Require a separate Alpha database, no changes in the old folder, no extra listener and a successful shutdown. Check the compiled application version, UI and container separately. A payload extraction cannot verify OS installation or uninstall.
