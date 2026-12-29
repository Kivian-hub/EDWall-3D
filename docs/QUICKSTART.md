# EDWall-3D · Quick start / Быстрый старт

## English

**Share an IFC observation.** In a local workspace with one original IFC model, open **Scene tools → Model review (BCF)**. Select objects, adjust the camera and section first. Enter a topic and your name, then download the review. To reply, open the file with the same model, check the snapshot and add a comment. Download your reply before closing. **Show on model** applies the original view. Names and assignments are notes entered by participants.

This local BCF 2.1 subset carries one topic, one PNG snapshot, a camera with a 42° perspective or orthographic projection, selected and hidden objects, and axis-aligned cuts. Keep the original file if the application reports an unsupported field. Colours, attachments and measurements are excluded. Save measurements with **Save view** in the project. Surface picks are displayed to the nearest millimetre. The display precision does not establish measurement accuracy.

**Choose a workspace.** Open **Themes** on the start screen or in the model toolbar. Try **Atlas** for a document view or **EIMS** for compact panels with an engineering sidebar on wide screens. Select **Light**, **Dark** or **System** independently of the language. Use **Apply** to remember the setting or press **Esc** to leave the preview. If the browser blocks storage, the choice lasts for this tab. Switching layouts keeps the model, camera, selection, section and table open. On a phone or tablet, open **View** in the lower-right corner of the scene and choose one of seven camera directions.

**Portable.** Open the extracted file `EDWall-3D.html` in Edge or Chrome. The app works offline.
<!-- repository-only -->
**Start with Portable.** Compare the archive's SHA-256 with the matching entry in [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt) from the same release. Extract [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) and open `EDWall-3D.html` in Edge or Chrome. The downloaded app works offline.
<!-- /repository-only -->

### Check a valve

1. Select **Demo → Search**, enter `V3_NE_HI` and select the exact result. One valve lights up.
2. Open **Value sources**. Compare `Ready` in `register-en.xlsx` (Register, A3) with `In progress` in `site-update.csv` (B2 and B3). Follow a cell link back to its row.
3. Open the linked valve passport. Page 2 names the valve. Find `NEW-007` to see a register row without geometry. The files under `Demo-Project` are synthetic.

<!-- repository-only -->
![Portable: the selected valve and its status sources in Excel and CSV](images/valve-en.png)
<!-- /repository-only -->

### Try your own files

The local server accepts individual model files up to 16 GiB. Use a regular browser window for large models. A private window may limit temporary storage. Open only the branches you need for a large NWD model. Available memory and model complexity still limit the geometry you can display. An ATT attributes file can be up to 2 GiB. The ZIP backup is separate and holds up to 1 GiB of project data. For a larger project, stop the server and copy the entire project folder, including all original files. Keep the originals until you have reopened the copy and checked the model.

Start a **New empty project** for each exercise. Use **Import model** in the action bar. To choose a format-specific picker, open **Model files** from the workspace rail. If the file picker shows only some extensions, use the button for the format you need.

| Button | Choose | Check the result |
| --- | --- | --- |
| **IFC** | `Demo-Project/models/plant-room.ifc` | Choose **Tag**, then **Import elements**. Use **Import table** with `Demo-Project/registry/register-en.xlsx`. Choose **Register**, header row **2**, **Tag (B)**. Select a linked row. |
| **NWD** | `Examples/valve.nwd` or a self-contained NWD or NWC file with embedded geometry | Open the model tree. Enable the branch you need to load its geometry. Look for `V-101` in the example. Export NWF assemblies to NWD or IFC first. |
| **RVM** | Select `Examples/unit-02.rvm` and `Examples/unit-02.att` together in one picker | Select `ATT.SPEC` and **Import elements**. Find `V-205` and check `/A150`. For your own models use the same base name for both files. |

For a review exercise use `Examples/review.ifc` with `Examples/review.csv`. Inspect **Linked**, **Needs review** and **No 3D** before committing. Preserve case, spaces and leading zeros. Use text cells for codes.

<!-- repository-only -->
![Portable: the import preview shows linked rows, candidates for review and rows without geometry](images/linking-review-en.png)
<!-- /repository-only -->

Open the model tree from the workspace rail to browse each file's hierarchy. Choose an attribute above the tree and apply a value filter to keep the matching objects and their parent branches. For a custom property, enter the property name shown in the object card. Use the eye to show or hide geometry. In NWD, the eye loads the branch within the geometry memory budget. The tree warns you when some elements remain unloaded. To stop opening a model, click **Stop opening layer**. The file stays in the model list so you can retry.

**Keep your work.** In memory mode click **Download backup** in the header before closing the tab. The .edwall.zip contains the database, models and attachments. Reopen the backup in a separate project and check a known tag and document. The standalone HTML opened from disk does not offer origin-private browser storage.

### Compare two IFC revisions

Choose the earlier file as A and the later one as B. Use **View in revision A** to inspect missing geometry without changing your open view. Check the proposed object links before you confirm them. Link changes are recorded in the tag history. If a link has changed in the meantime, compare the files again. Ambiguous matches need a manual check.

### Review a transfer to Audit

Open **Send register to Audit** in Portable. Check the project, applied Standard revision and outgoing row count before confirming. The visible count covers tags with displayed geometry before section clipping and camera cropping. Hiding or selecting objects does not restrict export. Cancel leaves the scene untouched. A receipt confirms delivery only.

Use the project folder’s `audit-access.json` file to limit the list of tags for Audit. Codes must match exactly. An empty list, invalid file or denied folder access blocks transfer. This is a local sharing preference. Anyone able to edit the folder can change it. Without this file, including when opening an in-memory copy or ZIP, all local rows are in scope. Other exports and server permissions are separate.
<!-- repository-only -->
To restrict this route in a project folder, place `audit-access.json` at its root, for example `{"schema":"edwall.3d.audit-access.v1","allow":["P-001","P-002"]}`.
<!-- /repository-only -->

<!-- repository-only -->
### Server on Windows x64

Extract [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip) to a new writable folder. Follow `START.html` and open `http://127.0.0.1:8775` on the same computer. The server is unsigned. To stop it, press **Ctrl+C** in its PowerShell window. Back up the entire `data` folder after stopping the server.
<!-- /repository-only -->

## Русский

**Обсудить модель IFC.** Откройте одну исходную модель, выделите объекты и настройте камеру и сечения. В инструментах сцены выберите «Замечание по модели (BCF)». Укажите тему и своё имя, скачайте файл. Для ответа откройте его с той же моделью, сверьте снимок и добавьте комментарий. Скачайте ответ до закрытия окна. Кнопка «Показать на модели» применяет исходный вид. Имена и назначения указывают участники.

Локальный обмен BCF 2.1 поддерживает одну тему, один снимок PNG, перспективу 42° и ортогональную проекцию, выделение, скрытые объекты и сечения вдоль осей. Если программа сообщает о неподдерживаемом поле, сохраните исходный файл. Цвета, вложения и измерения в обмен не входят. Точки измерений можно сохранить в проекте командой «Сохранить вид». Расстояние между точками на поверхности округляется до миллиметра. Точность самого измерения необходимо проверить отдельно.

**Настройте рабочее место.** Нажмите **Темы** на начальном экране или в панели модели. В **Atlas** заголовки напоминают оформление документов. В **EIMS** на широком экране рядом со значками видны названия разделов. Выберите светлую, тёмную или системную тему независимо от языка. Нажмите **Применить**, чтобы запомнить настройки, или **Esc**, чтобы отменить предпросмотр. Если браузер блокирует хранение настроек, выбор действует в текущей вкладке. При смене интерфейса сохраняются модель, ракурс, выделение, сечение и открытая таблица. На телефоне и планшете откройте меню **Ракурс** в правом нижнем углу сцены и выберите одно из семи направлений камеры.

**Portable.** Откройте распакованный файл `EDWall-3D.html` в Edge или Chrome. Нажмите **RU**. Приложение работает без интернета.
<!-- repository-only -->
**Начните с Portable.** Сверьте SHA-256 архива со строкой в [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt) того же выпуска. Распакуйте [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) и откройте `EDWall-3D.html` в Edge или Chrome. Нажмите **RU**. Приложение работает без интернета.
<!-- /repository-only -->

### Проверьте клапан

1. В **Демо → Поиск** введите `V3_NE_HI` и выберите точное совпадение. На модели подсветится один клапан.
2. Раскройте **Источники значений**. Сравните `Ready` в `register-en.xlsx` (лист Register, A3) с `In progress` в `site-update.csv` (B2 и B3). Перейдите по ссылке к исходной строке.
3. Откройте паспорт клапана на странице 2. Затем найдите `NEW-007`. Эта позиция есть в реестре, но у неё нет геометрии. В `Demo-Project` лежат синтетические данные.

<!-- repository-only -->
![Portable: выбранный клапан и источники статуса в Excel и CSV](images/valve-ru.png)
<!-- /repository-only -->

### Загрузите свои файлы

Локальный сервер принимает модели размером до 16 ГиБ каждая. Крупные модели открывайте в обычном окне браузера. В приватном окне временное хранилище может быть ограничено. В крупной модели NWD открывайте только нужные ветви. Объём видимой геометрии по-прежнему зависит от сложности модели и доступной памяти. Файл атрибутов ATT может занимать до 2 ГиБ. Для резервной копии ZIP действует отдельное ограничение в 1 ГиБ данных проекта. Для большего проекта остановите сервер и скопируйте папку проекта со всеми исходными файлами. Сохраните оригиналы, пока не откроете копию и не проверите модель.

Для каждого упражнения создайте **Новый пустой проект**. Нажмите **Импорт модели** на панели команд. Для выбора отдельного формата откройте **Файлы моделей** на панели рабочего пространства.

| Кнопка | Файлы | Ожидаемый результат |
| --- | --- | --- |
| **IFC** | `Demo-Project/models/plant-room.ifc` | Выберите **Tag** и нажмите **Импортировать элементы**. Через **Импорт таблицы** откройте `Demo-Project/registry/register-en.xlsx`. Лист **Register**, заголовки в строке **2**, столбец **Tag (B)**. Выберите связанную строку. |
| **NWD** | `Examples/valve.nwd` или файл NWD или NWC со встроенной геометрией | В дереве включите нужную ветку для загрузки геометрии. Найдите `V-101`. Сборки NWF сначала экспортируйте в NWD или IFC. |
| **RVM** | Выберите вместе `Examples/unit-02.rvm` и `Examples/unit-02.att` | Отметьте `ATT.SPEC` и нажмите **Импортировать элементы**. У `V-205` проверьте `/A150`. У своих файлов используйте одинаковое имя до расширения. |

Для проверки спорных совпадений используйте `Examples/review.ifc` и `Examples/review.csv`. Перед импортом проверьте связанные строки, спорные варианты и строки без 3D. Сохраняйте регистр букв, пробелы и ведущие нули. Используйте текстовые ячейки для кодов.

Откройте **Модель**, чтобы увидеть иерархию каждого файла. Фильтр над деревом оставляет подходящие объекты и ветки, ведущие к ним. Для произвольного свойства введите имя из карточки объекта. Кнопка с глазом показывает или скрывает геометрию. В NWD она загружает ветку в пределах лимита памяти. При неполной загрузке над деревом модели появляется предупреждение. Чтобы остановить загрузку, нажмите **Прервать открытие слоя**. Файл останется в списке моделей. Вы сможете открыть его позже.

**Сохраните работу.** Перед закрытием вкладки нажмите **Скачать копию** в шапке. Архив .edwall.zip включает базу, модели и вложения. Откройте копию в отдельном проекте и проверьте знакомый тег и документ.

### Сравните две ревизии IFC

Выберите прежний файл как A и новый как B. Кнопка **Показать в редакции A** откроет прежнюю геометрию и сохранит текущий вид. Проверьте предложенные связи перед подтверждением. Изменения попадут в историю тега. Если за это время связь уже изменили, повторите сравнение. Неоднозначные совпадения нужно проверить вручную.

### Проверьте состав передачи в Audit

В Portable откройте **Передать реестр в Audit**. Перед подтверждением сверьте проект, редакцию Standard и число строк к отправке. Видимость учитывает теги с отображаемой геометрией до сечений и обрезки кадра. Скрытие или выбор объекта не ограничивают выгрузку. Отмена сохраняет сцену. Квитанция подтверждает только доставку.

Файл `audit-access.json` в папке проекта ограничивает список тегов для передачи в Audit. Коды сравниваются точно. Пустой список, повреждённый файл или отсутствие доступа к папке блокируют передачу. Это локальная настройка. Её может изменить любой пользователь с правами записи в папку. Без файла, включая копию в памяти или ZIP, в передачу входит весь локальный реестр. Другие выгрузки и серверные права регулируются отдельно.
<!-- repository-only -->
Чтобы ограничить эту передачу в папке проекта, поместите в её корень `audit-access.json`, например `{"schema":"edwall.3d.audit-access.v1","allow":["P-001","P-002"]}`.
<!-- /repository-only -->

<!-- repository-only -->
### Сервер на Windows x64

Распакуйте [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip) в новую папку с правом записи. Следуйте инструкции `START.html` и откройте `http://127.0.0.1:8775` на том же компьютере. Сервер без подписи. Чтобы остановить сервер, нажмите **Ctrl+C** в окне PowerShell. После остановки скопируйте папку `data` целиком.
<!-- /repository-only -->
