# EDWall-3D 1.3.0-rc.13 · Dashboard 3D Viewer

## English

Verify [EDWall-3D-1.3.0-rc.13-Dashboard-Viewer.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/EDWall-3D-1.3.0-rc.13-Dashboard-Viewer.zip) against [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/SHA256SUMS.txt) and its extracted files against `SHA256.json`.

### Open the example offline

Open **Demo.html** in Edge or Chrome. In the tag field next to the revision, select **V3_NE_HI**. One valve should be highlighted in a 20 m context cube. Open **Scene tools** to change the cube side to **10 m** or **40 m**. This synthetic, read-only report works from disk without a server. It is separate from the dashboard client.

![RC13 Dashboard 3D Viewer: valve V3_NE_HI highlighted in its 20 m context](images/dashboard-viewer-en.png)

### Choose a route for your own data

| Goal | How to start |
| --- | --- |
| Send a single read-only file | In Portable open **Reports → Publish snapshot**. Keep the first download (full backup) private. Select **Download 3D report (.html)**. The limit is 24 MiB. |
| Pin a dashboard to a revision | Select **Download hosted report bundle (.zip)**. Use the EDWall-3D server and follow the [deployment guide](SNAPSHOT-REPORT.md#install-a-hosted-report-bundle). Open the revision's `viewer.html` URL. |
| Integrate the model client | Serve `report-model.html` with `assets/` and `full/` from the configured model service origin. For IFC it needs `/api/tags` and `/model.ifc`. For NWD use `report-model.html?model=nwd` with `/nwd/registry` and `/nwd/plant.nwd`. The ZIP contains the client only. A static file server cannot supply those APIs. See `docs/METABASE.md` in the source tree for the service and configuration. |

For a hosted snapshot grant the intended identity access to the exact revision in `snapshot-access.json`. Without a policy the EDWall-3D snapshot server returns 503, including on loopback. Check both permitted and denied requests. [Contract and policy example](SNAPSHOT-CONTRACT.md#hosted-access-guard-schema-1-policy)

**Before sharing**, review the entire model, tag list and document references. The cube controls visibility only. Re-export older hosted bundles. To roll back, restore the previous client separately from the snapshots and grants, then verify a known revision.

## Русский

Сверьте [EDWall-3D-1.3.0-rc.13-Dashboard-Viewer.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/EDWall-3D-1.3.0-rc.13-Dashboard-Viewer.zip) с [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/SHA256SUMS.txt), затем распакованные файлы с `SHA256.json`.

### Откройте пример без сети

Откройте **Demo.html** в Edge или Chrome. В поле тега рядом с ревизией выберите **V3_NE_HI**. В кубе со стороной 20 м подсветится один клапан. Размер **10 м** или **40 м** можно выбрать в панели **Инструменты 3D**. Синтетический отчёт открывается с диска в режиме просмотра без сервера.

![RC13 Dashboard 3D Viewer: клапан V3_NE_HI подсвечен в кубе со стороной 20 м](images/dashboard-viewer-ru.png)

### Выберите способ работы со своими данными

| Задача | Как начать |
| --- | --- |
| Передать отчёт одним файлом | В Portable выберите **Отчёты → Опубликовать снимок**. Первую загрузку с полной копией оставьте у себя. Скачайте 3D-отчёт HTML. Предел размера — 24 МиБ. |
| Закрепить ревизию за дашбордом | Скачайте ZIP для размещения отчёта на сервере EDWall-3D. Выполните [шаги установки](SNAPSHOT-REPORT.md#install-a-hosted-report-bundle) и откройте ссылку на `viewer.html` конкретной ревизии. |
| Подключить клиент к сервису модели | Разместите `report-model.html`, `assets/` и `full/` на том же адресе, что и настроенный сервис. Для IFC нужны `/api/tags` и `/model.ifc`. Для NWD откройте `report-model.html?model=nwd`. Ему нужны `/nwd/registry` и `/nwd/plant.nwd`. В архив входит только клиент. Обычной раздачи файлов недостаточно. Настройка сервиса описана в `docs/METABASE.md` в исходниках. |

Для серверного снимка в `snapshot-access.json` выдайте конкретному получателю доступ к нужной ревизии. Без политики сервер снимков EDWall-3D вернёт 503 даже на локальном компьютере. Проверьте разрешённый и запрещённый доступ. [Контракт и пример политики](SNAPSHOT-CONTRACT.md#hosted-access-guard-schema-1-policy)

**Перед передачей** проверьте всю модель, список тегов и ссылки на документы. Куб ограничивает только видимость. Прежние архивы Hosted экспортируйте заново. Для отката восстановите предыдущий клиент отдельно от снимков и прав, затем проверьте знакомую ревизию.
