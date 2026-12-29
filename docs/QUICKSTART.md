# EDWall-3D · Quick start / Быстрый старт

[English](#english) · [Русский](#русский)

## English

<!-- repository-only -->
Download [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) and check its SHA-256 against [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt) from the same release. The [Windows server](#server-on-windows-x64) is optional.
<!-- /repository-only -->

Extract the entire ZIP to a writable folder. Open `EDWall-3D.html` in Microsoft Edge or Google Chrome. No installation, administrator rights or internet connection are required. If the file opens as text, right-click it and choose **Open with** to select a browser.

### Check a valve

1. Under **Built-in examples**, choose **Demo**. The other button, **Training scene**, opens a separate exercise. If prompted for a folder, choose `Demo-Project` from the archive.
2. Once the pump station opens, select **Search**, type `V3_NE_HI` and choose the matching tag. A single valve lights up.
3. Expand **Value sources**. Compare `Ready` in `register-en.xlsx` (Register, A3) with `In progress` in `site-update.csv` (B2 and B3). Click a cell link to open the original row.
4. Open the valve passport from the card. The reference is on page 2. Search for `NEW-007` to see a spare pump listed in the register without a model object.

<!-- repository-only -->
![Portable shows the selected valve and its status sources in Excel and CSV](images/conflict-origins-en.png)
<!-- /repository-only -->

### Save a project

Select **Choose project folder** if you want to work in a local folder. In memory mode, click **Download backup** in the header before closing the tab. The `.edwall.zip` file contains your database, models and attachments. Reopen a copy of the archive and check a known tag and document. Opening the app from disk supports folder and archive storage.

### Keep a local history in Portable

Before opening a new empty project, expand **Name the new project** to give it a name. To suggest a change, open **Project → Project history → New proposal**. Enter a name and the change you want to make. Use **Record a decision** to save the reviewer’s name and reason. These entries stay in the project and its backup. They do not change server permissions or approve a release.

For a training transfer, use the exact project ID as the project name. Open **Review a training package**, select the complete transfer JSON file (up to 16 MB), check the revision and checksum, then choose **Record package**. Use **Save package as JSON** to pass a copy to a colleague. This step does not send it automatically. The history also records workbooks received from Standard for review and deliveries confirmed by Audit.

If your register comes from PostgreSQL, export the table or query as CSV, Excel or SQLite. Open **Database export** in the data panel, choose the file and check the tag column. Import a new export when the source changes.

### Try your own files

Start a **New empty project** for each exercise. Use **Import model** in the action bar. To choose a format-specific picker, open **Model files** from the workspace rail. If the file picker shows only some extensions, use the button for the format you need.

| Button | Choose | Check the result |
| --- | --- | --- |
| **IFC** | `Demo-Project/models/plant-room.ifc` | Choose **Tag**, then **Import elements**. Use **Import table** with `Demo-Project/registry/register-en.xlsx`. Choose **Register**, header row **2**, **Tag (B)**. Select a linked row. |
| **NWD** | `Examples/valve.nwd` or a self-contained NWD or NWC file with embedded geometry | Open the model tree. Enable the branch you need to load its geometry. Look for `V-101` in the example. Export NWF assemblies to NWD or IFC first. |
| **RVM** | Select `Examples/unit-02.rvm` and `Examples/unit-02.att` together in one picker | Select `ATT.SPEC` and **Import elements**. Find `V-205` and check `/A150`. For your own models use the same base name for both files. |

For a review exercise use `Examples/review.ifc` with `Examples/review.csv`. Before saving, check that **Linked**, **Needs review** and **No 3D** each show one row. Preserve case, spaces and leading zeros. Use text cells for codes.

<!-- repository-only -->
![Import preview with a linked row, an ambiguous match and an unlinked row](images/linking-review-en.png)
<!-- /repository-only -->

Open the model tree from the workspace rail to browse each file's hierarchy. Choose an attribute above the tree and apply a value filter to keep the matching objects and their parent branches. For a custom property, enter the property name shown in the object card. Use the eye to show or hide geometry. In NWD, the eye loads the branch within the geometry memory budget. The tree warns you when some elements remain unloaded. To stop opening a model, click **Stop opening layer**. The file stays in the model list so you can retry.

The local server accepts individual model files up to 16 GiB. Use a regular browser window for large models. A private window may limit temporary storage. Open only the branches you need for a large NWD model. Available memory and model complexity still limit the geometry you can display. An ATT attributes file can be up to 2 GiB. The ZIP backup is separate and holds up to 1 GiB of project data. For a larger project, stop the server and copy the entire project folder, including all original files. Keep the originals until you have reopened the copy and checked the model.

### Choose a layout

Open **Themes** on the start screen or in the model toolbar. Try **Atlas** for a document view or **EIMS** for compact panels with an engineering sidebar on wide screens. Select **Light**, **Dark** or **System** independently of the language. Use **Apply** to remember the setting or press **Esc** to leave the preview. If the browser blocks storage, the choice lasts for this tab. Switching layouts keeps the model, camera, selection, section and table open. On a phone or tablet, open **View** in the lower-right corner of the scene and choose one of seven camera directions.

### Compare two IFC revisions

Choose the earlier file as A and the later one as B. Use **View in revision A** to inspect missing geometry without changing your open view. Check the proposed object links before you confirm them. Link changes are recorded in the tag history. If a link has changed in the meantime, compare the files again. Ambiguous matches need a manual check.

### Share an IFC observation

In a local workspace with one original IFC model, open **Scene tools → Model review (BCF)**. Select objects, adjust the camera and section first. Enter a topic and your name, then download the review. To reply, open the file with the same model, check the snapshot and add a comment. Download your reply before closing. **Show on model** applies the original view. Names and assignments are notes entered by participants.

This local BCF 2.1 subset carries one topic, one PNG snapshot, a camera with a 42° perspective or orthographic projection, selected and hidden objects, and axis-aligned cuts. Keep the original file if the application reports an unsupported field. Colours, attachments and measurements are excluded. Save measurements with **Save view** in the project. Surface picks are displayed to the nearest millimetre. The display precision does not establish measurement accuracy.

### Review a transfer to Audit

Open **Send register to Audit** in Portable. Check the project, applied Standard revision and outgoing row count before confirming. The visible count covers tags with displayed geometry before section clipping and camera cropping. Hiding or selecting objects does not restrict export. Cancel leaves the scene untouched. A receipt confirms delivery only.

Use the project folder’s `audit-access.json` file to limit the list of tags for Audit. Codes must match exactly. An empty list, invalid file or denied folder access blocks transfer. This is a local sharing preference. Anyone able to edit the folder can change it. Without this file, including when opening an in-memory copy or ZIP, all local rows are in scope. Other exports and server permissions are separate.
<!-- repository-only -->
To restrict this route in a project folder, place `audit-access.json` at its root, for example `{"schema":"edwall.3d.audit-access.v1","allow":["P-001","P-002"]}`.
<!-- /repository-only -->

<!-- repository-only -->
### Server on Windows x64

1. Download [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip). Verify the ZIP and extract it into a new writable folder. This local server is unsigned. Keep device protection enabled.
2. Read `START.html`. In the folder containing that file, open PowerShell as a regular user and run the included copy of Node.js.

   ```powershell
   .\runtime\node.exe .\server\server.mjs
   ```

3. Leave PowerShell open and visit [http://127.0.0.1:8775](http://127.0.0.1:8775) in Edge on the same computer. On first launch you should see a sample project.
4. Press **Ctrl+C** in PowerShell to stop the server before copying the entire `data` folder for backup.
<!-- /repository-only -->

## Русский

<!-- repository-only -->
Скачайте [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) и сверьте SHA-256 архива со строкой в [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt) того же выпуска. Для первого знакомства [сервер Windows](#сервер-на-windows-x64) не требуется.
<!-- /repository-only -->

Распакуйте архив целиком в папку с правом записи. Откройте `EDWall-3D.html` в Microsoft Edge или Google Chrome и нажмите **RU**. Установка, права администратора и интернет не нужны. Если вместо программы открылся текст, щёлкните по файлу правой кнопкой мыши и выберите браузер через **Открыть с помощью**.

### Проверьте клапан

1. В разделе **Встроенные примеры** нажмите **Демо**. Соседняя кнопка **Учебная сцена** открывает другое упражнение. Если появится запрос на выбор папки, укажите `Demo-Project` из архива.
2. Когда появится насосная станция, откройте **Поиск**. Введите `V3_NE_HI` и выберите этот тег в списке. На модели подсветится один клапан.
3. Раскройте **Источники значений**. Сравните `Ready` в `register-en.xlsx` (лист Register, A3) с `In progress` в `site-update.csv` (B2 и B3). Нажмите на ссылку на ячейку, чтобы открыть исходную строку.
4. Из карточки откройте паспорт клапана. Упоминание находится на второй странице. Найдите `NEW-007` — это запасной насос, который внесли в реестр, но пока не добавили в модель.

<!-- repository-only -->
![В Portable видны выбранный клапан и источники статуса в Excel и CSV](images/conflict-origins-ru.png)
<!-- /repository-only -->

### Сохраните проект

Для работы в папке нажмите **Выбрать папку проекта**. Если проект открыт в памяти, перед закрытием вкладки нажмите **Скачать копию**. Архив `.edwall.zip` содержит базу, модели и вложения. Откройте копию архива и проверьте знакомый тег и документ. При запуске с диска сохраняйте проект в папке или архиве.

### Ведите историю проекта в Portable

Перед созданием пустого проекта раскройте **Название нового проекта** и введите имя. Чтобы предложить изменение, откройте **Проект → История проекта → Новое предложение**. Укажите имя и опишите, что нужно изменить. Нажмите **Записать решение**, укажите автора решения и его обоснование. Записи сохраняются в проекте и резервной копии. Они не меняют права на сервере и не утверждают выпуск.

Для учебного обмена дайте проекту имя, совпадающее с его идентификатором. Нажмите **Проверить учебный комплект**, выберите полный файл обмена JSON размером до 16 МБ, сверьте редакцию и контрольную сумму. Нажмите **Записать комплект**. Чтобы передать копию коллеге, нажмите **Сохранить комплект в JSON** и отправьте файл самостоятельно. В историю также попадают книги, полученные для проверки из Standard, и передачи, получение которых подтвердил Audit.

Если реестр хранится в PostgreSQL, выгрузите таблицу или результат запроса в CSV, Excel или SQLite. На панели данных выберите **Выгрузка из БД**, откройте файл и проверьте столбец с тегами. При изменении исходных данных загрузите свежую выгрузку.

### Загрузите свои файлы

Для каждого упражнения создайте **Новый пустой проект**. Нажмите **Импорт модели** на панели команд. Для выбора отдельного формата откройте **Файлы моделей** на панели рабочего пространства.

| Кнопка | Файлы | Ожидаемый результат |
| --- | --- | --- |
| **IFC** | `Demo-Project/models/plant-room.ifc` | Выберите **Tag** и нажмите **Импортировать элементы**. Через **Импорт таблицы** откройте `Demo-Project/registry/register-en.xlsx`. Лист **Register**, заголовки в строке **2**, столбец **Tag (B)**. Выберите связанную строку. |
| **NWD** | `Examples/valve.nwd` или файл NWD или NWC со встроенной геометрией | В дереве включите нужную ветку для загрузки геометрии. Найдите `V-101`. Сборки NWF сначала экспортируйте в NWD или IFC. |
| **RVM** | Выберите вместе `Examples/unit-02.rvm` и `Examples/unit-02.att` | Отметьте `ATT.SPEC` и нажмите **Импортировать элементы**. У `V-205` проверьте `/A150`. У своих файлов используйте одинаковое имя до расширения. |

Для проверки спорных совпадений используйте `Examples/review.ifc` и `Examples/review.csv`. В окне проверки будет одна связанная строка, одна спорная и одна без 3D. Сохраняйте регистр букв, пробелы и ведущие нули. Используйте текстовые ячейки для кодов.

<!-- repository-only -->
![Предпросмотр импорта реестра с одной связанной строкой, одной спорной и одной без 3D](images/linking-review-ru.png)
<!-- /repository-only -->

Откройте **Модель**, чтобы увидеть иерархию каждого файла. Фильтр над деревом оставляет подходящие объекты и ветки, ведущие к ним. Для произвольного свойства введите имя из карточки объекта. Кнопка с глазом показывает или скрывает геометрию. В NWD она загружает ветку в пределах лимита памяти. При неполной загрузке над деревом модели появляется предупреждение. Чтобы остановить загрузку, нажмите **Прервать открытие слоя**. Файл останется в списке моделей. Вы сможете открыть его позже.

Локальный сервер принимает модели размером до 16 ГиБ каждая. Крупные модели открывайте в обычном окне браузера. В приватном окне временное хранилище может быть ограничено. В крупной модели NWD открывайте только нужные ветви. Объём видимой геометрии по-прежнему зависит от сложности модели и доступной памяти. Файл атрибутов ATT может занимать до 2 ГиБ. Для резервной копии ZIP действует отдельное ограничение в 1 ГиБ данных проекта. Для большего проекта остановите сервер и скопируйте папку проекта со всеми исходными файлами. Сохраните оригиналы, пока не откроете копию и не проверите модель.

### Выберите оформление

Нажмите **Темы** на начальном экране или в панели модели. В **Atlas** заголовки напоминают оформление документов. В **EIMS** на широком экране рядом со значками видны названия разделов. Выберите светлую, тёмную или системную тему независимо от языка. Нажмите **Применить**, чтобы запомнить настройки, или **Esc**, чтобы отменить предпросмотр. Если браузер блокирует хранение настроек, выбор действует в текущей вкладке. При смене интерфейса сохраняются модель, ракурс, выделение, сечение и открытая таблица. На телефоне и планшете откройте меню **Ракурс** в правом нижнем углу сцены и выберите одно из семи направлений камеры.

### Сравните две ревизии IFC

Выберите прежний файл как A и новый как B. Кнопка **Показать в редакции A** откроет прежнюю геометрию и сохранит текущий вид. Проверьте предложенные связи перед подтверждением. Изменения попадут в историю тега. Если за это время связь уже изменили, повторите сравнение. Неоднозначные совпадения нужно проверить вручную.

### Обсудите модель IFC

Откройте одну исходную модель, выделите объекты и настройте камеру и сечения. В инструментах сцены выберите «Замечание по модели (BCF)». Укажите тему и своё имя, скачайте файл. Для ответа откройте его с той же моделью, сверьте снимок и добавьте комментарий. Скачайте ответ до закрытия окна. Кнопка «Показать на модели» применяет исходный вид. Имена и назначения указывают участники.

Локальный обмен BCF 2.1 поддерживает одну тему, один снимок PNG, перспективу 42° и ортогональную проекцию, выделение, скрытые объекты и сечения вдоль осей. Если программа сообщает о неподдерживаемом поле, сохраните исходный файл. Цвета, вложения и измерения в обмен не входят. Точки измерений можно сохранить в проекте командой «Сохранить вид». Расстояние между точками на поверхности округляется до миллиметра. Точность самого измерения необходимо проверить отдельно.

### Проверьте состав передачи в Audit

В Portable откройте **Передать реестр в Audit**. Перед подтверждением сверьте проект, редакцию Standard и число строк к отправке. Видимость учитывает теги с отображаемой геометрией до сечений и обрезки кадра. Скрытие или выбор объекта не ограничивают выгрузку. Отмена сохраняет сцену. Квитанция подтверждает только доставку.

Файл `audit-access.json` в папке проекта ограничивает список тегов для передачи в Audit. Коды сравниваются точно. Пустой список, повреждённый файл или отсутствие доступа к папке блокируют передачу. Это локальная настройка. Её может изменить любой пользователь с правами записи в папку. Без файла, включая копию в памяти или ZIP, в передачу входит весь локальный реестр. Другие выгрузки и серверные права регулируются отдельно.
<!-- repository-only -->
Чтобы ограничить эту передачу в папке проекта, поместите в её корень `audit-access.json`, например `{"schema":"edwall.3d.audit-access.v1","allow":["P-001","P-002"]}`.
<!-- /repository-only -->

<!-- repository-only -->
### Сервер на Windows x64

1. Скачайте [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip). Сверьте контрольную сумму ZIP и распакуйте его в новую папку с правом записи. У локального сервера нет цифровой подписи. Оставьте защиту компьютера включённой.
2. Прочитайте `START.html`. В папке с этим файлом откройте PowerShell без прав администратора и выполните команду. Node.js уже есть в архиве.

   ```powershell
   .\runtime\node.exe .\server\server.mjs
   ```

3. Оставьте PowerShell открытым. На этом же компьютере откройте в Edge [http://127.0.0.1:8775](http://127.0.0.1:8775). При первом запуске появится пример проекта.
4. Чтобы остановить сервер, нажмите **Ctrl+C** в PowerShell. После остановки можно скопировать всю папку `data` для резервного хранения.
<!-- /repository-only -->
