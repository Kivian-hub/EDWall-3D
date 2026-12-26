# EDWall-3D 1.3.0-rc.14

Portable groups the built-in examples below the project and recovery options. **EW-03 training scene** opens a temporary exercise. From an open project it starts from a copy of any previously saved EW-03 state. Closing the exercise discards changes. NWD assembly lookup now indexes the verified codes. Scene shortcuts and buttons use the same actions, and opacity changes are grouped by frame.

В Portable встроенные примеры находятся под командами открытия и восстановления проекта. **Учебная сцена EW-03** открывает временную копию. Если открыть упражнение из проекта, оно прочитает сохранённое состояние EW-03. При закрытии упражнения изменения сбрасываются. Для проверки сборок NWD появился индекс подтверждённых кодов. Клавиши и кнопки сцены выполняют одни и те же команды. Изменения прозрачности применяются один раз за кадр.

**Themes → Interface** switches between Atlas and EIMS in Portable, Desktop, Server and the Dashboard Viewer. Both keep your selected objects, section and current view. Choose **Apply** to save the preference locally. The Portable Suite passes the selected interface when opening 3D and Audit.

В разделе **Темы → Интерфейс** выберите Atlas или EIMS. Выделение, сечение и положение камеры сохраняются. Нажмите **Применить**, чтобы запомнить выбор в браузере. Оба интерфейса доступны в Portable, Desktop, Server и Dashboard Viewer.

Open the extracted [Hub Portable Suite](https://github.com/Kivian-hub/EDWall-Hub/releases/tag/v0.3.5) in Edge or Chrome. In Standard send a published EDWall-3D 1.1.0 edition to 3D. Check the preview and choose **Apply**. Import the source model and its elements. **Send register to Audit** sends every tag, including filtered-out rows, through a private browser channel. Keep the tabs open until confirmation. The limit is 100,000 tags and 32 MiB per workbook. No server or file handoff is required. Trust only verified local applications. For standalone use place EDWall-3D.html beside the Standard Portable HTML and Audit-Portable.html.

Откройте распакованный Hub Portable Suite в Edge или Chrome. Из Standard передайте опубликованную редакцию EDWall-3D 1.1.0. Проверьте её и нажмите «Применить». Загрузите исходную модель и импортируйте элементы. «Передать реестр в Audit» отправляет все теги, включая скрытые фильтром. Оставьте вкладки открытыми до подтверждения. Ограничения составляют 100 000 тегов и 32 МиБ на книгу. Используйте только проверенные локальные файлы. Для отдельного запуска положите EDWall-3D.html, HTML Standard Portable и Audit-Portable.html рядом.

RC14 accepts large Standard XLSX exports with up to 64 MiB of expanded XML and a maximum of 32 MiB per XML part. The input limit remains 32 MiB. For large files, the CSV folder is also supported. Hub Portable may open the local HTML with temporary language and theme options, for example ?lang=ru&theme=dark&ui=eims. This does not overwrite saved choices.

В RC14 для больших книг Standard разрешено до 64 МиБ распакованных XML при ограничении в 32 МиБ на каждую часть. Сам файл по-прежнему ограничен 32 МиБ. Можно также открыть папку CSV. При запуске из Hub Portable параметры языка и темы действуют только на текущую страницу.

RC14 keeps exact tag and property search, similar matches, field filters and saved sets. The local generative search service and its model dependency have been removed. The catalog and selection panels, keyboard navigation, narrow layouts and scene printing have been updated.

В RC14 доступны поиск по тегам и свойствам, похожие совпадения, ручные фильтры и сохранённые наборы. Сервис генеративного поиска удалён. Обновлены панели каталога и выборки, навигация с клавиатуры, компоновка узких окон и печать текущего вида.

The Linux Docker server now runs as an unprivileged user. The example Compose deployment uses a read-only root filesystem and keeps project data in the existing bind mount. Check the directory owner before upgrading. [Linux deployment and upgrade](SERVER.md) Published EDWall-3D 1.1.0 standards still import from XLSX or all 23 CSV tables, with full revision history and all effective class masks. Synapse 1.0.0 remains supported. Standalone table imports complete while model links refresh. [Import guide](SOMA.md)

Docker-сервер под Linux теперь работает без прав root. В примере Compose корневая файловая система доступна только для чтения, а проекты остаются в прежнем каталоге данных. Перед обновлением проверьте права владельца каталога. [Запуск и обновление Linux-сервера](SERVER.md#запуск-и-обновление-linux-сервера) Поддерживается импорт опубликованного стандарта EDWall-3D 1.1.0 из XLSX или всех 23 CSV с полными снимками редакций и проверкой всех действующих масок класса. Пакеты Synapse 1.0.0 также принимаются. Импорт самостоятельной таблицы завершается при обновлении связей модели. [Руководство по импорту](SOMA.ru.md)

**Release candidate for local evaluation.** Windows x64 Setup is unsigned. Back up existing projects before opening them. Check the downloaded file against [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/SHA256SUMS.txt) from this version.

## Choose a download

| Download | Start here |
| --- | --- |
| [EDWall-3D-1.3.0-rc.14-Portable.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Portable.zip) | Extract and open `EDWall-3D.html` in Edge or Chrome. Select **Demo** and find `V3_NE_HI`. |
| [EDWall-3D-1.3.0-rc.14-Setup.exe](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Setup.exe) | Install Desktop for the current user. Stop any running copy first. |
| [EDWall-3D-1.3.0-rc.14-Windows-x64.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Windows-x64.zip) | Extract to a new writable folder and start `EDWall-3D.exe`. |
| [EDWall-3D-1.3.0-rc.14-Dashboard-Viewer.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Dashboard-Viewer.zip) | Open `Demo.html` offline. See `START.md` for the model service and hosted reports. |

```powershell
Get-FileHash .\EDWall-3D-1.3.0-rc.14-* -Algorithm SHA256
```

## Included features

- Choose **Atlas** or **EIMS** in **Themes**. Both support light, dark and system modes. Atlas Light remains the default. The print stylesheet uses a light background in both interfaces.

- The header downloads a complete Portable project backup in one click. Import models and tables from the action bar and return to the overview from the scene toolbar.
- Choose the language and theme before opening a Portable project, including in a short window. The Viewer puts the tag selector next to the revision.
- IFC, RVM and NWD show their original model hierarchy. Attribute filtering keeps the parent path and reveals the first result. The NWD eye loads the branch within the memory budget and warns when some geometry remains unloaded.

- The new name is **EDWall-3D**. Existing data directories and integration keys stay in place. Open your original `.tectum.zip` archive and save a new copy as `.edwall.zip`.

- Exact linking keeps significant spaces and zeros. Repeating an unchanged Synapse 1.0.0 import preserves its history. Version 2.0.0 remains unsupported.
- Desktop upgrades back up existing data and retain recognized shortcuts. Keep the previous program and a separate pre-upgrade data copy for rollback.
- Language changes update table controls and scene tools. The PDF viewer counts matches. NWD status follows the loaded geometry.
- Practice with the bundled NWD and RVM/ATT examples. Parser users can pack both libraries from source without relying on a registry entry.
- The Viewer includes a standalone example. Metabase and single-user Superset use embedded views. Grafana and Power BI Desktop open browser links. Airflow publishes revisions and includes its publisher module.

**Review older hosted reports before sharing.** Create new bundles with the current release and configure explicit revision grants, including on loopback. Keep full backups private. Reports include the full model even when one tag is highlighted. A local-owner grant is for one trusted user.

## Русский

- Выберите **Atlas** или **EIMS** в меню **Темы**. Оба интерфейса поддерживают светлую, тёмную и системную темы. По умолчанию открыт светлый Atlas. Печать в обоих интерфейсах использует светлый фон.

- В шапке Portable можно скачать полную копию проекта в один клик. Импорт моделей и таблиц доступен с панели команд, общий вид — с панели сцены.
- Язык и тему можно выбрать до входа в проект даже в низком окне. В Viewer тег выбирается рядом с ревизией.
- IFC, RVM и NWD показывают исходную иерархию. Фильтр оставляет путь до объектов и раскрывает первое совпадение. «Глаз» в NWD загружает ветку в пределах памяти и показывает предупреждение при неполной загрузке.

Новое имя программы — **EDWall-3D**. Сохраняются прежние каталоги данных и ключи интеграций. Старый архив `.tectum.zip` можно открыть и сохранить копию в `.edwall.zip`.

**Кандидат для локальной проверки.** Установщик Windows x64 без подписи. Сверьте загруженные файлы с [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/SHA256SUMS.txt) этой версии. Перед обновлением закройте Desktop и сохраните всю папку данных с предыдущей сборкой для отката.

- **[Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Portable.zip)** — откройте `EDWall-3D.html` в Edge или Chrome, выберите **RU → Демо** и найдите `V3_NE_HI`. В `Examples` добавлены NWD и пара RVM/ATT.
- **Desktop** — запустите [Setup для Windows](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Setup.exe) для текущего пользователя или распакуйте [Windows x64 ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Windows-x64.zip) в новую папку с правом записи и откройте `EDWall-3D.exe`.
- **[Dashboard Viewer ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.14/EDWall-3D-1.3.0-rc.14-Dashboard-Viewer.zip)** — откройте `Demo.html` без сервера. Условия подключения своей модели и отчётов описаны в `START.md`.

Точная привязка сохраняет пробелы и ведущие нули. Повторный импорт неизменённого Synapse 1.0.0 сохраняет историю. Версия 2.0.0 не поддерживается. Обновлены переключение языка, счётчик совпадений PDF, состояние геометрии NWD и перенос данных Desktop.

В Metabase и однопользовательском Superset сцена встраивается в дашборд. Grafana и Power BI Desktop открывают ссылки в браузере. Airflow публикует ревизии. Для старых отчётов Hosted создайте новые архивы и задайте явные права на ревизии. Полные резервные копии оставьте у себя. Получатель отчёта видит всю модель, даже если выделен один объект.
