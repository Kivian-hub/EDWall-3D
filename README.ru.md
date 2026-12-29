[English](README.md) · **Русский**

# EDWall-3D

**Ранняя альфа-версия продукта, протестированная на синтетических данных.**

[Общий комплект EDWall Portable](https://github.com/Kivian-hub/EDWall-Hub/releases/latest/download/EDWall-Portable.zip) · [Проверка ИТ](SECURITY.md)

В реестре клапан числится готовым, а в отчёте с площадки работы ещё идут. Найдите клапан по тегу, выберите его в модели и откройте обе исходные записи. Ссылки на ячейки сохранятся после выбора значения.

**[Скачать Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip)** · **[Все файлы](https://github.com/Kivian-hub/EDWall-3D/releases/latest)** · [Быстрый старт](docs/QUICKSTART.md) · [Документация](docs/README.ru.md) · [Разработчикам](#разработчикам)

![Тёмный EIMS · Клапан V3_NE_HI и разные значения статуса в ячейке A3 Excel и ячейках B2 и B3 CSV](docs/images/valve-ru.png)

## Готов ли клапан?

В учебной модели сравните статусы **Ready** и **In progress**.

1. В Portable выберите **RU**, затем откройте **Демо → Поиск** и выберите `V3_NE_HI`.
2. В карточке клапана раскройте **Источники значений**. Перейдите к `register-en.xlsx` (лист Register, A3) и `site-update.csv` (B2 и B3). После выбора значения обе версии остаются доступны.
3. Откройте паспорт клапана на странице 2. Затем найдите `NEW-007`. Оборудование без геометрии сохраняется в реестре.

![Переход из Atlas в EIMS. Поиск V3_NE_HI, сравнение источников статуса и переход к строке Excel.](docs/images/demo-walkthrough-ru.gif)

[Светлый Atlas](docs/images/overview-ru.png) · [Выбор интерфейса](docs/images/chooser-ru.png) · [Светлый EIMS](docs/images/conflict-origins-en.png) · [Спорные связи](docs/images/linking-review-en.png) · [Паспорт PDF](docs/images/passport-pdf-en.png) · [Сечение](docs/images/tools-dark-en.png) · [Окружение объекта](docs/images/dashboard-viewer-ru.png)

## Выбор редакции

В меню **Темы → Интерфейс** выберите Atlas или EIMS. Нажмите **Применить**, чтобы сохранить выбор, или **Esc**, чтобы отменить изменения.

Скачайте нужный файл из таблицы и сверьте его SHA-256 с [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt).

| Задача | Скачать | Первый шаг |
| --- | --- | --- |
| Работать автономно в браузере | [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) | Распакуйте архив и откройте `EDWall-3D.html` в Edge или Chrome. |
| Хранить проекты на локальном сервере Windows x64 | [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip) | Распакуйте архив в новую папку с правом записи и откройте `START.html`. Сервер без подписи работает по адресу `127.0.0.1`. |

В Portable можно хранить проект в папке, хранилище браузера или памяти. Перед закрытием проекта в памяти скачайте резервную копию. Чтобы скопировать папку `data` сервера Windows, сначала остановите сервер. Ограничьте доступ к резервным копиям.

[Прежние установки Desktop](docs/UPGRADING.md) · [Интеграция с дашбордами](docs/VIEWER-QUICKSTART.md)

## Возможности

- **Модели.** IFC2x3/IFC4, Navisworks NWD/NWC DbCache и AVEVA RVM с атрибутами ATT. Изучайте свойства, изолируйте и скрывайте объекты, измеряйте расстояния, делайте сечения и сохраняйте виды. Для NWF с внешними ссылками сначала экспортируйте самостоятельную модель. [Ограничения форматов и примеры](examples/README.md)
- **Данные.** При точном сопоставлении важны регистр, разделители, пробелы и ведущие нули. Проверяйте спорные связи, сохраняйте строки без модели и переходите к исходным ячейкам. Ищите теги в PDF, DOCX и XLSX. Загружайте CSV как таблицу. [Принципы работы](docs/CONCEPT.ru.md)
- **EDWall-Standard.** Импортируйте опубликованный стандарт EDWall-3D 1.1.0 из полного комплекта 23 CSV или одной книги XLSX. История хранит полный снимок редакции, а проверка тега учитывает все действующие маски. Поддерживаются и неизменённые пакеты Synapse 1.0.0. [Обмен и история редакций](docs/SOMA.ru.md)
- **Дашборды.** Встраивание в Metabase и локальный однопользовательский Superset. Ссылки на сцену из Grafana и Power BI Desktop. Публикация ревизий через Airflow. [Матрица интеграций и условия доступа](docs/INTEGRATIONS.md)
- **Автономная работа.** Загруженное приложение запускается в режиме **Только локально**. Для загрузки веб-демо нужен доступ к сайту. См. [настройку сетевых режимов](docs/NETWORK-MODES.ru.md).

> **Перед передачей отчёта** Даже если виден один клапан, внутри может быть вся модель. Храните резервные копии отдельно и проверьте [состав отчёта](docs/SNAPSHOT-REPORT.md). На общих терминальных серверах Windows используйте Portable.

## Разработчикам

[Карта проекта, сборка и тесты](docs/DEVELOPMENT.md) · [Измерения](docs/BENCHMARK.md) · [Описание выпуска](docs/RELEASE-NOTES.md) · [История изменений](CHANGELOG.md)

## Помощь и участие

Начните с [решения частых проблем](docs/README.ru.md#частые-проблемы) или [создайте обращение](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) с синтетическим примером. Для конфиденциальных сообщений используйте [правила безопасности](SECURITY.md). Участники EDWall-3D развивают проект под [лицензией Apache 2.0](LICENSE). У сторонних компонентов [собственные лицензии](docs/COMPONENTS.ru.md).

[Участие в разработке](CONTRIBUTING.md) · [Правила общения](CODE_OF_CONDUCT.md) · [Поддержка](SUPPORT.md) · [Уведомления](NOTICE) · [Известные ограничения](docs/LIMITS.md)

EDWall-3D — независимый проект без аффилированности с Autodesk, AVEVA, Microsoft или поставщиками BI-систем.
