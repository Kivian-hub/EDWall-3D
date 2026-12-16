# Changelog / История изменений

## 2.2.0-beta.1 · First public beta / Первая публичная бета

### English
- **Bilingual EN / RU support** across Desktop, Portable HTML, the Metabase 3D viewer, Excel exports, rule-based search, `Ctrl+K` command palette, and the Windows tray launcher (English default with one-click persisted `EN ↔ RU` switching).
- **Reproducible synthetic demo & exercises:** 130-element IFC4 pump station, bilingual Excel register (`Register` / `Реестр`), multi-source status conflict & works-totals sample (`site-update.csv`), and exact/ambiguous matching exercise (`Examples/review.ifc` + `review.csv`).
- **Offline-first & local-only security:** zero internet requests in all modes (`CSP default-src 'none'` in Portable, loopback-only Desktop default with opt-in session-key LAN QR for the owner's phone, explicit RDS/Citrix guidance).
- **Schema 24 & Soma standard:** local Soma 1.0.0 standard revisions and mapping provenance stored inside the project database. Back up existing projects before migrating from schema 23.
- **Metabase 3D viewer (experimental):** publication URLs no longer grant LAN access; LAN deployment requires a restricted per-project Metabase question (`CADLINK_MB_ACCESS_CARD_ID`) and a local HTTPS reverse proxy. `CADLINK_REGISTRY_JSON` accepts both English (`Exact`/`Partial`) and Russian (`Точное`/`Частичное`) kinds.
- **Distribution & verification:** single-file offline `Portable.zip`, self-contained `Windows-x64.zip` with bundled Node.js 24, complete third-party license inventory (`THIRD-PARTY-NOTICES.txt`), SHA-256 manifests, and automated CI checks on Windows and Linux.

### Русский
- **Полная двуязычность RU / EN** в Desktop, Portable HTML, просмотрщике Metabase, выгрузках Excel, поиске по правилам, палитре команд `Ctrl+K` и Windows-лаунчере (английский по умолчанию с мгновенным сохраняемым переключением `EN ↔ RU`).
- **Воспроизводимое демо и упражнения:** синтетическая насосная станция IFC4 на 130 элементов, двуязычная книга Excel (`Register` / `Реестр`), пример конфликта источников и итогов (`site-update.csv`), упражнение точного и спорного сопоставления (`Examples/review.ifc` + `review.csv`).
- **Автономность и локальная безопасность:** ноль запросов в интернет во всех режимах (`CSP default-src 'none'` в Portable, Desktop только на `127.0.0.1` по умолчанию с ручным LAN-доступом по QR-ключу сессии, явное предупреждение для RDS/Citrix).
- **Схема 24 и стандарт Soma:** локальный импорт ревизий стандарта Soma 1.0.0 и прослеживаемость сопоставлений в базе проекта. Перед миграцией со схемы 23 сохраните отдельную копию проекта.
- **3D-просмотрщик Metabase (экспериментально):** адреса публикаций не дают доступ по LAN; для LAN обязательны ограниченный вопрос проекта (`CADLINK_MB_ACCESS_CARD_ID`) и локальный HTTPS-прокси. `CADLINK_REGISTRY_JSON` принимает `Exact`/`Partial` и `Точное`/`Частичное`.
- **Поставка и проверки:** автономный `Portable.zip`, пакет `Windows-x64.zip` со встроенным Node.js 24, полный свод лицензий (`THIRD-PARTY-NOTICES.txt`), контрольные суммы SHA-256 и CI-проверки на Windows и Linux.

*This public repository starts from the reviewed 2.2.0-beta.1 snapshot; private development history is excluded.*
