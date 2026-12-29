# Security and Privacy / Безопасность и конфиденциальность

## English

Use trusted project files only and keep a separate backup before opening an older project. Open Portable (`EDWall-3D.html`) or use [Server for Windows](docs/QUICKSTART.md#server-on-windows-x64) on a dedicated workstation. Keep the server off the public internet. Enable phone Wi-Fi access only on trusted private networks: the session key grants owner access over local HTTP — disable it after use and never share QR codes or connection links.

- **Multi-user hosts (Windows RDS / Citrix / shared VDI):** The local server can trust `127.0.0.1` without authentication in single-user mode. On shared terminal servers, `127.0.0.1` is shared across OS user sessions, so another user on the same host could access your running project. On multi-user machines, use **Portable HTML (`EDWall-3D.html`)** only.
- **Metabase deployment:** Isolate each project with a dedicated viewer process, a local HTTPS reverse proxy, a restricted project-specific access question (`TECTUM_MB_ACCESS_CARD_ID`), and a read-only SQLite database. Never reverse-proxy the personal Desktop service. See [Metabase deployment details](docs/METABASE.md) and [Local network policy](docs/LOCAL_NETWORK.md).
- **Reporting vulnerabilities:** Use the repository's **Security → Report a vulnerability** option if enabled. Otherwise open a minimal issue requesting a private contact channel without disclosing technical details. Never post real project files, personal paths, passwords, cookies, tokens, server logs, or customer data. Include version, OS, mode, and a synthetic reproducer in your private report.

## Русский

Работайте только с проверенными файлами проектов и делайте отдельную копию перед обновлением старой базы. Не открывайте локальный сервер для доступа из интернета и не передавайте QR-коды, ссылки с ключами сессии, журналы и рабочие БД.

- **Многопользовательские Windows-серверы (RDS / Citrix / общий VDI):** адрес `127.0.0.1` является общим для всех сессий пользователей ОС — на таких машинах используйте **только Portable HTML (`EDWall-3D.html`)**.
- **Подключение к Metabase:** изолируйте каждый проект отдельным процессом просмотрщика за локальным HTTPS-прокси, отдельным ограниченным вопросом (`TECTUM_MB_ACCESS_CARD_ID`) и SQLite только на чтение. Подробнее: [docs/METABASE.ru.md](docs/METABASE.ru.md) и [docs/LOCAL_NETWORK.ru.md](docs/LOCAL_NETWORK.ru.md).
- **Сообщение об уязвимостях:** используйте **Security → Report a vulnerability** в репозитории; если канал недоступен, создайте обращение с просьбой о закрытом контакте без раскрытия технических деталей и без реальных данных.

## Workstation evaluation

Use an IT-approved local folder, individual test accounts and synthetic records. Keep monitoring and endpoint protection enabled. When blocked, preserve the rejection time and redacted message for IT. Never request broad exclusions. Compare the exact file and SHA-256 with an independently approved release record before use. Windows application builds are unsigned.

For [earlier Desktop installations](docs/UPGRADING.md), preserve the original project and confirm which data directory the launcher uses before making changes. Check that only loopback access is active after a restart. Treat a phone link as an owner credential. A view may include the entire model.

For recovery, keep an untouched backup. Restore a separate copy, verify the original version, a known record and access rights, then obtain approval before switching. Review downloaded reports, browser storage and remaining files with the data owner. Follow retention rules even after uninstall.

## Проверка на рабочем месте

Используйте согласованную с ИТ локальную папку и учебные данные. Проверьте имя файла, версию и SHA-256 по одобренному перечню. Программы EDWall для Windows без подписи. При блокировке сообщите в ИТ время и обезличенный текст ошибки. Не отключайте защиту или мониторинг. Храните резервную копию отдельно. Перед заменой проверьте восстановление на копии, контрольную запись и права. Согласуйте сроки хранения выгрузок, журналов и данных браузера с владельцем данных.
