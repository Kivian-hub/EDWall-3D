# EDWall-3D 1.3.0-rc.13 · Quick start / Быстрый старт

## English

**Choose a workspace.** Open **Themes** on the start screen or in the model toolbar. Try **Atlas** for a document view or **EIMS** for compact panels with an engineering sidebar on wide screens. Select **Light**, **Dark** or **System** independently of the language. Use **Apply** to remember the setting or press **Esc** to leave the preview. If the browser blocks storage, the choice lasts for this tab. Switching layouts keeps the model, camera, selection, section and table open. On a phone or tablet, open **View** in the lower-right corner of the scene and choose one of seven camera directions.

**Start with Portable.** Compare the archive's SHA-256 with the matching entry in [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/SHA256SUMS.txt) from the same release. Extract [EDWall-3D-1.3.0-rc.13-Portable.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/EDWall-3D-1.3.0-rc.13-Portable.zip) and open `EDWall-3D.html` in Edge or Chrome. The downloaded app works offline.

### Check a valve

1. Select **Demo → Search**, enter `V3_NE_HI` and select the exact result. One valve lights up.
2. Open **Value sources**. Compare `Ready` in `register-en.xlsx` (Register, A3) with `In progress` in `site-update.csv` (B2 and B3). Follow a cell link back to its row.
3. Open the linked valve passport. Page 2 names the valve. Find `NEW-007` to see a register row without geometry. The files under `Demo-Project` are synthetic.

![RC13 Portable: the selected valve and its status sources in Excel and CSV](images/valve-en.png)

### Try your own files

Start a **New empty project** for each exercise. Use **Import model** in the action bar. To choose a format-specific picker, open **Model files** from the workspace rail. If the file picker shows only some extensions, use the button for the format you need.

| Button | Choose | Check the result |
| --- | --- | --- |
| **IFC** | `Demo-Project/models/plant-room.ifc` | Choose **Tag**, then **Import elements**. Use **Import table** with `Demo-Project/registry/register-en.xlsx`. Choose **Register**, header row **2**, **Tag (B)**. Select a linked row. |
| **NWD** | `Examples/valve.nwd` or a self-contained NWD/NWC DbCache file | Open the model tree. Enable the branch you need to load its geometry. Look for `V-101` in the example. Export NWF assemblies to NWD or IFC first. |
| **RVM** | Select `Examples/unit-02.rvm` and `Examples/unit-02.att` together in one picker | Select `ATT.SPEC` and **Import elements**. Find `V-205` and check `/A150`. For your own models use the same base name for both files. |

For a review exercise use `Examples/review.ifc` with `Examples/review.csv`. Inspect **Linked**, **Needs review** and **No 3D** before committing. Preserve case, spaces and leading zeros. Use text cells for codes.

![RC13 Portable: the import preview shows linked rows, candidates for review and rows without geometry](images/linking-review-en.png)

Open the model tree from the workspace rail to browse each file's hierarchy. Choose an attribute above the tree and apply a value filter to keep the matching objects and their parent branches. For a custom property, enter the property name shown in the object card. Use the eye to show or hide geometry. In NWD, the eye loads the branch within the geometry memory budget. The tree warns you when some elements remain unloaded.

**Keep your work.** In memory mode click **Download backup** in the header before closing the tab. The .edwall.zip contains the database, models and attachments. Reopen the backup in a separate project and check a known tag and document. The standalone HTML opened from disk does not offer origin-private browser storage.

### Desktop on Windows x64

Run [EDWall-3D-1.3.0-rc.13-Setup.exe](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/EDWall-3D-1.3.0-rc.13-Setup.exe) for the current user or extract the full [EDWall-3D-1.3.0-rc.13-Windows-x64.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/EDWall-3D-1.3.0-rc.13-Windows-x64.zip) to a new writable folder and run `EDWall-3D.exe`. The installer is unsigned. The local server defaults to `127.0.0.1:8775`. Use **Exit** in the tray to stop it.

Before upgrading, close Desktop and copy the complete data folder. The default is `%LOCALAPPDATA%\Tectum3D\data` for Setup or `data` beside the ZIP launcher. Keep your previous build. For rollback, pair it with the pre-upgrade copy. Use Portable on shared Windows hosts.

## Русский

**Настройте рабочее место.** Нажмите **Темы** на начальном экране или в панели модели. В **Atlas** заголовки напоминают оформление документов. В **EIMS** на широком экране рядом со значками видны названия разделов. Выберите светлую, тёмную или системную тему независимо от языка. Нажмите **Применить**, чтобы запомнить настройки, или **Esc**, чтобы отменить предпросмотр. Если браузер блокирует хранение настроек, выбор действует в текущей вкладке. При смене интерфейса сохраняются модель, ракурс, выделение, сечение и открытая таблица. На телефоне и планшете откройте меню **Ракурс** в правом нижнем углу сцены и выберите одно из семи направлений камеры.

**Начните с Portable.** Сверьте SHA-256 архива со строкой в [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/SHA256SUMS.txt) того же выпуска. Распакуйте [EDWall-3D-1.3.0-rc.13-Portable.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/EDWall-3D-1.3.0-rc.13-Portable.zip) и откройте `EDWall-3D.html` в Edge или Chrome. Нажмите **RU**. Приложение работает без интернета.

### Проверьте клапан

1. В **Демо → Поиск** введите `V3_NE_HI` и выберите точное совпадение. На модели подсветится один клапан.
2. Раскройте **Источники значений**. Сравните `Ready` в `register-en.xlsx` (лист Register, A3) с `In progress` в `site-update.csv` (B2 и B3). Перейдите по ссылке к исходной строке.
3. Откройте паспорт клапана на странице 2. Затем найдите `NEW-007`. Эта позиция есть в реестре, но у неё нет геометрии. В `Demo-Project` лежат синтетические данные.

![RC13 Portable: выбранный клапан и источники статуса в Excel и CSV](images/valve-ru.png)

### Загрузите свои файлы

Для каждого упражнения создайте **Новый пустой проект**. Нажмите **Импорт модели** на панели команд. Для выбора отдельного формата откройте **Файлы моделей** на панели рабочего пространства.

| Кнопка | Файлы | Ожидаемый результат |
| --- | --- | --- |
| **IFC** | `Demo-Project/models/plant-room.ifc` | Выберите **Tag** и нажмите **Импортировать элементы**. Через **Импорт таблицы** откройте `Demo-Project/registry/register-en.xlsx`. Лист **Register**, заголовки в строке **2**, столбец **Tag (B)**. Выберите связанную строку. |
| **NWD** | `Examples/valve.nwd` или самостоятельный NWD/NWC DbCache | В дереве включите нужную ветку для загрузки геометрии. Найдите `V-101`. Сборки NWF сначала экспортируйте в NWD или IFC. |
| **RVM** | Выберите вместе `Examples/unit-02.rvm` и `Examples/unit-02.att` | Отметьте `ATT.SPEC` и нажмите **Импортировать элементы**. У `V-205` проверьте `/A150`. У своих файлов используйте одинаковое имя до расширения. |

Для проверки спорных совпадений используйте `Examples/review.ifc` и `Examples/review.csv`. Перед импортом проверьте связанные строки, спорные варианты и строки без 3D. Сохраняйте регистр букв, пробелы и ведущие нули. Используйте текстовые ячейки для кодов.

Откройте **Модель**, чтобы увидеть иерархию каждого файла. Фильтр над деревом оставляет подходящие объекты и ветки, ведущие к ним. Для произвольного свойства введите имя из карточки объекта. Кнопка с глазом показывает или скрывает геометрию. В NWD она загружает ветку в пределах лимита памяти. При неполной загрузке над деревом модели появляется предупреждение.

**Сохраните работу.** Перед закрытием вкладки нажмите **Скачать копию** в шапке. Архив .edwall.zip включает базу, модели и вложения. Откройте копию в отдельном проекте и проверьте знакомый тег и документ.

### Desktop на Windows x64

Запустите [EDWall-3D-1.3.0-rc.13-Setup.exe](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/EDWall-3D-1.3.0-rc.13-Setup.exe) для текущего пользователя или распакуйте [EDWall-3D-1.3.0-rc.13-Windows-x64.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.13/EDWall-3D-1.3.0-rc.13-Windows-x64.zip) в новую папку с правом записи и запустите `EDWall-3D.exe`. Установщик без цифровой подписи. Локальный адрес по умолчанию — `127.0.0.1:8775`. Для остановки выйдите через значок в трее.

До обновления закройте Desktop и скопируйте всю папку данных. По умолчанию это `%LOCALAPPDATA%\Tectum3D\data` для Setup или `data` рядом с программой для ZIP. Для отката используйте предыдущую сборку и копию данных до обновления. На общих терминальных серверах используйте Portable.
