[EDWall-3D](../README.ru.md) / Документация · [English](README.md)

# Выберите задачу

| С чего начать | Следующий шаг |
| --- | --- |
| [Открыть модель и проверить клапан](QUICKSTART.md#русский) | [Попробовать IFC, CSV, NWD и RVM](../examples/README.md#русский) |
| [Запустить сервер Windows](QUICKSTART.md#сервер-на-windows-x64) | [Проверить требования к рабочему месту](../SECURITY.md#проверка-на-рабочем-месте) |
| [Загрузить пакет EDWall-Standard](SOMA.ru.md) | [Проверить совместимость и ограничения](LIMITS.md#русский) |
| [Передать снимок модели](VIEWER-QUICKSTART.md#русский) | [Проверить состав отчёта](SNAPSHOT-REPORT.md) |
| [Выбрать интеграцию с дашбордом](INTEGRATIONS.md#русский) | [Metabase](METABASE.ru.md) · [Superset](SUPERSET.md) · [Airflow, Grafana и Power BI Desktop](../bi/README.md) |
| [Перенести проект](PORTABLE-PROJECT-ARCHIVE.md) | [Обновить или откатить Desktop](UPGRADING.md) |
| [Собрать из исходников](DEVELOPMENT.md#русский) | [API NWD/NWC](../packages/nwd-parser/README.md) · [API RVM/ATT](../packages/rvm-parser/README.md) |

## Частые проблемы

| Ситуация | Что проверить |
| --- | --- |
| По строке ничего не выделяется | Сверьте свойство модели и столбец тегов, включая пробелы и ведущие нули. В NWD загрузите ветку. У позиции может отсутствовать геометрия. |
| В отчёте другая модель | Сверьте идентификатор и ревизию ссылки с [описью снимка](SNAPSHOT-CONTRACT.md). Смена тега сохраняет ревизию. |
| Viewer не загружает реестр | Если вы собрали Viewer из исходников, откройте `Demo.html` с диска. Для `report-model.html` нужен [сервис модели](METABASE.ru.md). Для снимка проверьте [права доступа](SNAPSHOT-CONTRACT.md#hosted-access-guard-schema-1-policy). |
| Браузер запрещает доступ к папке | Работайте в памяти и сохраните архив проекта до закрытия вкладки. |
| В скане PDF нет совпадений | Сверьте результат распознавания с оригиналом. Обведите пропущенные теги при проверке в Audit. |

Если проблема осталась, [создайте обращение](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) с синтетическим примером. Для чувствительных сведений используйте [правила безопасности](../SECURITY.md#русский).

## Настройка и устройство проекта

- [Сетевые режимы](NETWORK-MODES.ru.md) · [Телефон и локальная сеть](LOCAL_NETWORK.ru.md) · [Сервер Linux](SERVER.md)
- [Архитектура](CONCEPT.ru.md) · [Принципы проектирования](DESIGN_PRINCIPLES.ru.md) · [Ветки NWD](NWD-BRANCH-ADOPT.md) · [Кэш геометрии](GEOMETRY-PAGE-CACHE.md)
- [Измерения](BENCHMARK.md) · [Компоненты и лицензии](COMPONENTS.ru.md) · [Описание выпуска](RELEASE-NOTES.md#русский) · [История изменений](../CHANGELOG.md)
- [Участие в разработке](../CONTRIBUTING.md) · [Правила общения](../CODE_OF_CONDUCT.md) · [Лицензия Apache-2.0](../LICENSE)

[Совместная работа и права доступа](COLLABORATION-ACCESS.md)

Подробные технические спецификации и справочники API доступны на английском языке.
