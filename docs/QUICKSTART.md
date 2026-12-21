# Tectum 3D 1.3.0-rc.5 · Quick start / Быстрый старт

## English

**Try Portable first.** Verify the release files against `SHA256SUMS.txt`. Extract `Tectum-3D-1.3.0-rc.5-Portable.zip` and open `Tectum3D.html` in Edge or Chrome. Select **Demo**, then **Search** and the exact tag `V3_NE_HI`. The valve highlights in the 3D scene.

- **Check a value.** In the selected object card, open **Value sources**. The register reports `Ready` and the site update reports `In progress`. Both records remain visible.
- **Check a document.** Open the linked valve passport on page 2. The PDF and both source tables use synthetic data. The source files are available under `Demo-Project`.
- **Check another status.** The demo includes the unmatched register code `NEW-007`. A row without 3D stays in the register.

**Use your own files.** Start a new project, add an IFC with **Model files → IFC**, choose the IFC property containing your equipment codes, and confirm **Import elements**. Choose **Table → Import Excel** and select the tag column. Review **Linked**, **Needs review** and **No 3D** before importing. For the bundled `plant-room.ifc`, choose the IFC property **Tag**. For the English workbook `register-en.xlsx`, choose sheet **Register**, header row **2** and column **Tag (B)**. Select a tag from the imported table to highlight the object. Use **Project → Export .tectum.zip** to keep a backup from browser memory.

**Use Desktop on Windows x64.** Run `Tectum-3D-1.3.0-rc.5-Setup.exe` for a per-user install and open **Tectum 3D** from Start. The installer is unsigned. With `Tectum-3D-1.3.0-rc.5-Windows-x64.zip`, extract the full archive to a writable folder and run `Tectum3D.exe`. The bundled runtime serves the app on `127.0.0.1:8775` by default. Exit from the tray to stop it.

**Keep a backup before updating.** The installed edition keeps data under `%LOCALAPPDATA%\Tectum3D\data` by default. To return to an earlier version, use its verified program files with the backup made before updating. Keep both files and data in Local only unless an approved deployment requires a different connection mode.

## Русский

**Начните с Portable.** Сверьте файлы с `SHA256SUMS.txt`. Распакуйте `Tectum-3D-1.3.0-rc.5-Portable.zip` и откройте `Tectum3D.html` в Edge или Chrome. Нажмите **RU**, затем **Демо**. В **Поиске** выберите точный тег `V3_NE_HI`. Клапан подсветится в сцене.

- **Проверьте значение.** В карточке откройте источники значений. В Excel указано `Ready`, в CSV с площадки — `In progress`. Обе записи видны.
- **Откройте документ.** Перейдите на страницу 2 связанного паспорта клапана. PDF и обе таблицы содержат синтетические данные. Исходные файлы лежат в `Demo-Project`.
- **Проверьте позицию без 3D.** В демо есть код `NEW-007`. Запись без связанного объекта остаётся в реестре.

**Подключите свои файлы.** Создайте проект, добавьте IFC через **Файлы моделей → IFC**, выберите свойство с кодами оборудования и подтвердите импорт элементов. Через **Таблица → Импорт Excel** выберите столбец тегов и проверьте группы связанных записей, записей на проверку и записей без 3D. Для комплектного `plant-room.ifc` выберите свойство **Tag**. Для `register-en.xlsx` укажите лист **Register**, строку **2** и столбец **Tag (B)**. После импорта нажмите на тег в таблице. Для резервной копии проекта в памяти используйте **Проект → Экспортировать .tectum.zip**.

**Для Desktop на Windows x64** запустите `Tectum-3D-1.3.0-rc.5-Setup.exe`, затем откройте **Tectum 3D** из меню «Пуск». Установщик для текущего пользователя без цифровой подписи. Если используете `Tectum-3D-1.3.0-rc.5-Windows-x64.zip`, распакуйте архив целиком в доступную для записи папку и запустите `Tectum3D.exe`. Локальный адрес по умолчанию — `127.0.0.1:8775`. Завершить работу сервера можно через трей.

**Сделайте резервную копию перед обновлением.** Установленная редакция по умолчанию хранит данные в `%LOCALAPPDATA%\Tectum3D\data`. Для возврата к прошлой версии используйте её проверенные файлы и копию данных, сделанную до обновления. Для локальной работы оставьте режим **Только локально**.
