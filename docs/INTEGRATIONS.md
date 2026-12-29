[Documentation](README.md) · [Русский](#русский)

# Dashboard integrations

Choose how the user reaches the scene, then decide who can read the revision. The table describes checks on earlier builds with the listed software versions. Install each BI application separately.

| Tested product | What ran | Boundary |
| --- | --- | --- |
| [Metabase OSS](METABASE.md) 0.66.1.2 | Two embedded views. A table selection changed the tag without reloading the dashboard. | Configure Viewer origins, session verification and revision grants. |
| [Apache Superset](SUPERSET.md) 6.0.0 | Two embedded views in Markdown and links opening a separate view. | One trusted local owner. No per-user Superset identity mapping or verified native dynamic filter. |
| [Apache Airflow](../bi/README.md#airflow) 2.10.5 | Linux scheduler published R1, repeated R1 unchanged, added R2 and rejected a corrupted input. | Runs the publication workflow. Does not render a 3D scene. |
| [Grafana OSS](../bi/README.md#grafana-oss) 12.4.0 | A table data link opened each revision and selected its tag. | Browser link. Requires a reachable Viewer. |
| [Power BI Desktop](../bi/README.md#power-bi-desktop) 2.161.851.0 | Local table with Web URL links opened both scenes in a browser. | Desktop only. No native 3D visual or Power BI Service validation. |

## Reproduce a local example

1. [Try the offline example](VIEWER-QUICKSTART.md). For dashboard links, open the pump demo in Portable. Publish two hosted exports in the same project. Confirm a shared ID, revisions 1 and 2, and two separate archives.
2. Use a fresh staging folder. Keep full backups private. Review the [shared data and deployment instructions](SNAPSHOT-REPORT.md). For the [pipeline example](../bi/README.md), pass the common series directory and tags `V3_NE_HI V3_NE_LO` to the generator for the pump demo. The default EL201 and EL202 are for a different fixture.
3. Configure [revision access](SNAPSHOT-CONTRACT.md#hosted-access-guard-schema-1-policy) and the exact embedding origin. Check the tag, highlighted geometry and cube on each revision. Revoke the first grant. Confirm denied access on R1 and continued access on R2.

A local-owner grant applies to the Viewer independently of dashboard roles. Keep that arrangement on a single-user stand. Test the full host application offline too. Third-party shells can try external resources even when the Viewer stays local.

## Русский

В таблице приведены результаты проверок предыдущих сборок с указанными версиями программ. Сами BI-системы устанавливаются отдельно.

| Продукт и версия | Проверенный сценарий | Граница применимости |
| --- | --- | --- |
| [Metabase OSS](METABASE.ru.md) 0.66.1.2 | Две встроенные сцены, смена тега из таблицы без перезагрузки дашборда | Требуются проверка сессии, разрешённый адрес и права на ревизии |
| [Apache Superset](SUPERSET.md) 6.0.0 | Две вставки в Markdown и открытие по ссылке | Один доверенный пользователь. Динамический фильтр и разграничение по пользователям Superset не подтверждены |
| [Apache Airflow](../bi/README.md#airflow) 2.10.5 | Планировщик опубликовал R1, повторил её без изменений, добавил R2 и отклонил повреждённый вход | Выполняет публикацию, просмотр идёт в Viewer |
| [Grafana OSS](../bi/README.md#grafana-oss) 12.4.0 | Переход из таблицы к точному тегу в каждой ревизии | Ссылка в браузере, нужен доступ к Viewer |
| [Power BI Desktop](../bi/README.md#power-bi-desktop) 2.161.851.0 | Переход по Web URL из таблицы к обеим сценам | Внешний браузер. Встроенный визуальный элемент и Power BI Service не проверялись |

Начните с [автономного примера](VIEWER-QUICKSTART.md#русский). Для сервера создайте два отчёта Hosted в одном проекте Portable. Сверьте общий идентификатор и номера ревизий. При подготовке примера на насосной станции укажите теги `V3_NE_HI V3_NE_LO`. Сохраните полные резервные копии отдельно.

Проверьте выделение объекта в обеих ревизиях, отзовите доступ к первой и убедитесь, что вторая по-прежнему доступна. Права локального владельца действуют независимо от роли дашборда. Используйте этот вариант только для одного доверенного пользователя. Проверяйте сетевые обращения всей BI-системы.
