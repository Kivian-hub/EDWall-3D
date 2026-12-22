[Documentation](README.md) · [Русский](#русский)

# Compatibility and limits

## English

- **Models.** IFC2x3 and IFC4 use web-ifc. NWD/NWC support targets DbCache. Referenced NWF assemblies need a self-contained export. The [Navisworks reader](../packages/nwd-parser/README.md) and [AVEVA reader](../packages/rvm-parser/README.md) document record, encoding and geometry coverage. Test a representative model before rollout. The [benchmarks](BENCHMARK.md) use synthetic inputs.
- **Data.** Exact linking respects case, separators, leading zeros and surrounding spaces. Search suggestions can be broader. A code already converted to a number in a spreadsheet may have lost zeros. [Standard import](SOMA.md) requires all 23 tables for the EDWall-3D 1.1.0 profile or all 22 for Synapse 1.0.0. Schema 2.0.0 is outside the supported import scope.
- **Documents.** Indexing uses text from PDF, DOCX and XLSX. Image-only scans need a text layer or a manual link. CSV is a table source.
- **Storage.** Prefer Edge or Chrome. File access depends on browser policy. Save memory projects before closing. OPFS depends on the browser profile and origin. Clearing site data can remove projects. Keep an independent [backup](PORTABLE-PROJECT-ARCHIVE.md).
- **Distribution.** Windows x64 Setup is unsigned. RC5 upgrade and rollback tests used silent per-user installation. The [RC7 release smoke test](https://github.com/Kivian-hub/EDWall-3D/actions/runs/51059976124) checked the published installer and archives on a disposable Windows runner. The interactive all-users wizard, physical phones and customer deployments are outside this test scope. The narrow layout was tested at 390 CSS pixels.
- **Sharing.** [Offline reports](SNAPSHOT-REPORT.md) have a 24 MiB limit. Restrict access to the full model and review old hosted exports before sharing. See the [integration matrix](INTEGRATIONS.md) for role and platform limits.
- **Optional tools.** NwcIO and local AI weights are separate. The base acceptance run excludes the real converter and model inference. See [components](COMPONENTS.md).

## Русский

- **Модели.** IFC2x3 и IFC4 обрабатывает web-ifc. Для NWD/NWC поддерживается DbCache. Сборки NWF со ссылками экспортируйте в самостоятельный файл. До внедрения проверьте характерную модель. [Измерения](BENCHMARK.md) выполнены на синтетических данных.
- **Данные.** При точной привязке значимы регистр, разделители, ведущие нули и пробелы по краям. Поисковые подсказки могут быть шире. Храните коды как текст. [Импорт стандарта](SOMA.ru.md) требует все 23 таблицы профиля EDWall-3D 1.1.0 или все 22 таблицы Synapse 1.0.0. Схема 2.0.0 вне области поддерживаемого импорта.
- **Документы.** Для поиска по PDF, DOCX и XLSX нужен текст. Для сканов добавьте текстовый слой или свяжите документ вручную. CSV загружается как таблица.
- **Хранение.** В Edge и Chrome доступ к папке зависит от политик браузера. Проект в памяти сохраняйте до закрытия. Хранилище OPFS зависит от профиля и адреса сайта. Держите отдельную [резервную копию](PORTABLE-PROJECT-ARCHIVE.md).
- **Поставка.** Установщик Windows x64 без подписи. Обновление и откат проверялись на RC5 при тихой установке для текущего пользователя. [Проверка RC7](https://github.com/Kivian-hub/EDWall-3D/actions/runs/51059976124) охватывает опубликованный установщик и архивы на отдельном Windows-раннере. Интерактивная установка для всех пользователей, физический телефон и внедрение у заказчика не проверялись. Узкий интерфейс проверялся при ширине 390 CSS-пикселей.
- **Передача.** Предел автономного HTML-отчёта — 24 МиБ. Учитывайте доступ ко всей модели. Старые архивы Hosted проверяйте отдельно. [Ограничения интеграций](INTEGRATIONS.md#русский).
- **Дополнительные компоненты.** Реальный конвертер NwcIO и генерация с локальной ИИ-моделью исключены из базовой приёмки. [Состав поставки](COMPONENTS.ru.md).
