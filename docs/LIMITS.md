[Documentation](README.md) · [Русский](#русский)

# Compatibility and limits

## English

- **Models.** IFC2x3 and IFC4 use web-ifc. NWD/NWC support targets DbCache. Referenced NWF assemblies need a self-contained export. The [Navisworks reader](../packages/nwd-parser/README.md) and [AVEVA reader](../packages/rvm-parser/README.md) document record, encoding and geometry coverage. Test a representative model before rollout. The [benchmarks](BENCHMARK.md) use synthetic inputs.
- **Data.** Exact linking respects case, separators, leading zeros and surrounding spaces. Search suggestions can be broader. A code already converted to a number in a spreadsheet may have lost zeros. [Standard import](SOMA.md) requires all 23 tables for the EDWall-3D 1.1.0 profile or all 22 for Basic format 1.0.0. Schema 2.0.0 is outside the supported import scope.
- **Documents.** Indexing uses text from PDF, DOCX and XLSX. Image-only scans need a text layer or a manual link. CSV is a table source.
- **Storage.** Prefer Edge or Chrome. File access depends on browser policy. Save memory projects before closing. OPFS depends on the browser profile and origin. Clearing site data can remove projects. Keep an independent [backup](PORTABLE-PROJECT-ARCHIVE.md).
- **Distribution.** [Portable and Server for Windows](../README.md#downloads) are ZIP archives. The Windows x64 server is unsigned and runs on the same computer. For shared Windows sessions, use Portable. The narrow layout was checked at 390 CSS pixels.
- **Sharing.** [Offline reports](SNAPSHOT-REPORT.md) have a 24 MiB limit. Restrict access to the full model and review old hosted exports before sharing. See the [integration matrix](INTEGRATIONS.md) for role and platform limits.
- **Optional tools.** The native NwcIO test requires the separate converter. See [components](COMPONENTS.md).

## Русский

- **Модели.** IFC2x3 и IFC4 обрабатывает web-ifc. Для NWD/NWC поддерживается DbCache. Сборки NWF со ссылками экспортируйте в самостоятельный файл. До внедрения проверьте характерную модель. [Измерения](BENCHMARK.md) выполнены на синтетических данных.
- **Данные.** При точной привязке значимы регистр, разделители, ведущие нули и пробелы по краям. Поисковые подсказки могут быть шире. Храните коды как текст. [Импорт стандарта](SOMA.ru.md) требует все 23 таблицы профиля EDWall-3D 1.1.0 или все 22 таблицы базового формата 1.0.0. Схема 2.0.0 вне области поддерживаемого импорта.
- **Документы.** Для поиска по PDF, DOCX и XLSX нужен текст. Для сканов добавьте текстовый слой или свяжите документ вручную. CSV загружается как таблица.
- **Хранение.** В Edge и Chrome доступ к папке зависит от политик браузера. Проект в памяти сохраняйте до закрытия. Хранилище OPFS зависит от профиля и адреса сайта. Держите отдельную [резервную копию](PORTABLE-PROJECT-ARCHIVE.md).
- **Поставка.** [Portable и Server for Windows](../README.ru.md#что-скачать) распространяются в ZIP. Сервер для Windows x64 без цифровой подписи работает на том же компьютере. На общем терминальном сервере Windows используйте Portable. Узкий интерфейс проверялся при ширине 390 CSS-пикселей.
- **Передача.** Предел автономного HTML-отчёта — 24 МиБ. Учитывайте доступ ко всей модели. Старые архивы Hosted проверяйте отдельно. [Ограничения интеграций](INTEGRATIONS.md#русский).
- **Дополнительные компоненты.** Для нативного теста требуется отдельный конвертер NwcIO. [Состав поставки](COMPONENTS.ru.md).
