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
