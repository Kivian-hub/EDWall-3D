[English](README.md) · **Русский**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/brand/edwall-dark.svg">
  <img src="src/brand/edwall-light.svg" alt="EDWall-3D" width="285">
</picture>

# От тега оборудования до модели и исходной записи


> **Приватный пререлиз / учебно-структурный кандидат (25.12.2026).** Унифицирован под **Apache License 2.0** с темой **Atlas Light** по умолчанию (поддерживаются Dark и авторежим ОС), светлым листом печати, `prefers-reduced-motion` и `prefers-reduced-transparency`. Публикующие GitHub workflows заморожены, репозитории пока остаются приватными. См. [docs/EW07-GITHUB-PREP.md](docs/EW07-GITHUB-PREP.md) *(EN)*.

EDWall-3D связывает модели IFC, Navisworks и AVEVA с реестрами Excel и CSV, документами и дашбордами. Выберите тег, чтобы увидеть объект в 3D, сравнить значения в исходных ячейках и открыть нужную страницу паспорта. Для автономной работы достаточно одного HTML-файла или приложения для Windows.

**[Открыть демо](https://kivian-hub.github.io/EDWall-3D/)** · **[Скачать Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.11/EDWall-3D-1.3.0-rc.11-Portable.zip)** · **[Все файлы](https://github.com/Kivian-hub/EDWall-3D/releases/tag/v1.3.0-rc.11)** · [Быстрый старт](docs/QUICKSTART.md) · [Документация](docs/README.ru.md) · [Разработчикам](#разработчикам)

[![CI on main](https://github.com/Kivian-hub/EDWall-3D/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/Kivian-hub/EDWall-3D/actions/workflows/check.yml)
[![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-236872)](LICENSE)
[![1.3.0-rc.11](https://img.shields.io/badge/1.3.0--rc.11-release%20candidate-9a5b14)](docs/RELEASE-NOTES.md)

![Клапан V3_NE_HI и разные значения статуса в ячейке A3 Excel и ячейках B2 и B3 CSV](docs/images/valve-ru.png)

## Готов ли клапан?

В реестре стоит **Ready**, а в отчёте с площадки — **In progress**. Как проверить, откуда взялось каждое значение?

1. В демо выберите **RU → Показать конфликт значений**. В Portable откройте **Демо → Поиск** и выберите `V3_NE_HI`.
2. В карточке клапана раскройте **Источники значений**. Перейдите к `register-en.xlsx` (лист Register, A3) и `site-update.csv` (B2 и B3). После выбора значения обе версии остаются доступны.
3. Откройте паспорт клапана на странице 2. Затем найдите `NEW-007`. Оборудование без геометрии сохраняется в реестре.

![Демонстрация RC11: поиск V3_NE_HI, подсветка на модели, сравнение источников статуса и переход к строке Excel](docs/images/demo-walkthrough-ru.gif)

[Насосная станция](docs/images/overview-ru.png) · [Спорные связи](docs/images/linking-review-en.png) · [Паспорт PDF](docs/images/passport-pdf-en.png) · [Сечение](docs/images/tools-dark-en.png) · [Окружение объекта](docs/images/dashboard-viewer-ru.png)

## Выбор редакции

Скачайте нужный файл из таблицы и сверьте его SHA-256 с [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.11/SHA256SUMS.txt). Файлы закреплены за [тегом исходников RC11](https://github.com/Kivian-hub/EDWall-3D/tree/v1.3.0-rc.11). Демо собирается из ветки main.

| Задача | Файл для 1.3.0 RC11 | Первый шаг |
| --- | --- | --- |
| Работать автономно без установки | [EDWall-3D-1.3.0-rc.11-Portable.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.11/EDWall-3D-1.3.0-rc.11-Portable.zip) | Распакуйте и откройте `EDWall-3D.html` в Edge или Chrome. |
| Установить Desktop на Windows x64 | [EDWall-3D-1.3.0-rc.11-Setup.exe](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.11/EDWall-3D-1.3.0-rc.11-Setup.exe) | По умолчанию для текущего пользователя. Подписи нет. [Резервирование перед обновлением](docs/UPGRADING.md). |
| Запустить Desktop из папки | [EDWall-3D-1.3.0-rc.11-Windows-x64.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.11/EDWall-3D-1.3.0-rc.11-Windows-x64.zip) | Распакуйте в новую папку с правом записи и запустите `EDWall-3D.exe`. |
| Посмотреть снимок или подключить дашборд | [EDWall-3D-1.3.0-rc.11-Dashboard-Viewer.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.11/EDWall-3D-1.3.0-rc.11-Dashboard-Viewer.zip) | Откройте `Demo.html` без сети. Для своего дашборда [настройте сервер](docs/VIEWER-QUICKSTART.md). |

| Возможность | Portable | Desktop | Dashboard 3D Viewer | Linux Docker Server |
| --- | --- | --- | --- | --- |
| Импорт моделей, реестров и документов | Да | Да | Просмотр подготовленных данных | Да |
| Сопоставление тегов, проверка конфликтов, правка проекта | Да | Да | Просмотр снимка | Да |
| Хранение | Папка, хранилище браузера или память | Локальная SQLite | Автономный отчёт или ревизия на сервере | Том `/data` (SQLite) |
| PostgreSQL и доступ с телефона по локальной сети | — | Да | — | Да (локальная сеть / host) |
| Совместная работа и роли (обучение EW-05/06) | Однопользовательский | Локальная сессия | Выдача только на чтение | Сессии по имени, ACL проекта, контроль конфликтов |
| Подготовка снимка для передачи | Да | Откройте проект в Portable | Просмотр готовой ревизии | Хостинг проверенных снимков `/r/` |

## Почему EDWall-3D?

- **Точные теги и происхождение значений.** Сохраняются регистр, пробелы, разделители и ведущие нули; расхождения между Excel, CSV и БД видны рядом со ссылками на исходные ячейки без тихой перезаписи.
- **Собственные парсеры без зависимостей.** Чистые JS/ESM-парсеры Navisworks `.nwd`/`.nwc` и AVEVA `.rvm`/`.att` наряду с IFC2x3/IFC4 — без лицензий CAD и загрузки в облако.
- **Автономность и прозрачность.** Portable HTML работает без бэкенда, а Docker-сервер запускается без root с read-only ФС и строгим loopback по умолчанию.

## Экосистема EDWall

> Все репозитории ниже сейчас являются **приватными пререлизными / учебно-структурными кандидатами** в `Kivian-hub`.

| Репозиторий | Назначение |
| --- | --- |
| [EDWall-System](https://github.com/Kivian-hub/EDWall-System) | Архитектура системы, координация интеграций и межпродуктовые спецификации |
| [EDWall-Standard](https://github.com/Kivian-hub/EDWall-Standard) | Стандарт данных оборудования, схемы, классы и маски обозначений |
| [EDWall-Audit](https://github.com/Kivian-hub/EDWall-Audit) | Аудит качества данных, правила валидации и проверка доказательств |
| [EDWall-3D](https://github.com/Kivian-hub/EDWall-3D) | Автономная 3D-среда, парсеры и Dashboard 3D Viewer (этот репозиторий) |
| [EDWall-Handover](https://github.com/Kivian-hub/EDWall-Handover) | Пакеты передачи, досье и процессы приёмки |
| [EDWall-Hub](https://github.com/Kivian-hub/EDWall-Hub) | Общие сервисы хаба и оркестрация |
| [EDWall-Contracts](https://github.com/Kivian-hub/EDWall-Contracts) | Общие контракты обмена и сетевые схемы |

## Возможности

- **Модели.** IFC2x3/IFC4, Navisworks NWD/NWC DbCache и AVEVA RVM с атрибутами ATT. Изучайте свойства, изолируйте и скрывайте объекты, измеряйте расстояния, делайте сечения и сохраняйте виды. Для NWF с внешними ссылками сначала экспортируйте самостоятельную модель. [Ограничения форматов и примеры](examples/README.md)
- **Данные.** При точном сопоставлении важны регистр, разделители, пробелы и ведущие нули. Проверяйте спорные связи, сохраняйте строки без модели и переходите к исходным ячейкам. Ищите теги в PDF, DOCX и XLSX. Загружайте CSV как таблицу. [Принципы работы](docs/CONCEPT.ru.md)
- **EDWall-Standard.** Импортируйте опубликованный стандарт EDWall-3D 1.1.0 из полного комплекта 23 CSV или одной книги XLSX. История хранит полный снимок редакции, а проверка тега учитывает все действующие маски. Поддерживаются и неизменённые пакеты Synapse 1.0.0. [Обмен и история редакций](docs/SOMA.ru.md)
- **Дашборды.** Встраивание в Metabase и локальный однопользовательский Superset. Ссылки на сцену из Grafana и Power BI Desktop. Публикация ревизий через Airflow. [Матрица интеграций и условия доступа](docs/INTEGRATIONS.md)
- **Автономная работа.** Загруженное приложение запускается в режиме **Только локально**. Для загрузки веб-демо нужен доступ к сайту. См. [настройку сетевых режимов](docs/NETWORK-MODES.ru.md).

> **Перед передачей отчёта** Даже если виден один клапан, внутри может быть вся модель. Храните резервные копии отдельно и проверьте [состав отчёта](docs/SNAPSHOT-REPORT.md). На общих терминальных серверах Windows используйте Portable.

## Разработчикам

Самостоятельные ESM-библиотеки [@edwall-3d/nwd-parser](packages/nwd-parser/README.md) *(EN)* и [@edwall-3d/rvm-parser](packages/rvm-parser/README.md) *(EN)* содержат объявления типов TypeScript и работают без внешних зависимостей. [Сборка и установка из исходников](docs/DEVELOPMENT.md#standalone-parsers) *(EN)* доступны без публикации пакетов в npm. · [Доступ при совместной работе](docs/COLLABORATION-ACCESS.md) *(EN)* · [Заметки кандидата EW-07](docs/EW07-RELEASE-NOTES.md) *(EN)*

Для сборки из чистой копии Git нужны Node.js 24+ и npm.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify:public
npm run test:base
npm run build:all
```

[Карта проекта, сборка и тесты](docs/DEVELOPMENT.md) · [Измерения](docs/BENCHMARK.md) · [Описание выпуска](docs/RELEASE-NOTES.md) · [История изменений](CHANGELOG.md)

## Помощь и участие

Начните с [решения частых проблем](docs/README.ru.md#частые-проблемы) или [создайте обращение](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) с синтетическим примером. Для конфиденциальных сообщений используйте [правила безопасности](SECURITY.md). Участники EDWall-3D развивают проект под [лицензией Apache 2.0](LICENSE). У сторонних компонентов [собственные лицензии](docs/COMPONENTS.ru.md).

[Участие в разработке](CONTRIBUTING.md) · [Правила общения](CODE_OF_CONDUCT.md) · [Поддержка](SUPPORT.md) · [Уведомления](NOTICE) · [Известные ограничения](docs/LIMITS.md)

EDWall-3D — независимый проект без аффилированности с Autodesk, AVEVA, Microsoft или поставщиками BI-систем.
