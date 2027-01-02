# EDWall 3D · Первый запуск / First steps

[Русский](#ru) · [English](#en) · [Все версии / All downloads](DOWNLOADS.md) · [Windows & Portable v2027.01.02.2](https://github.com/Kivian-hub/EDWall-3D/releases/tag/v2027.01.02.2)

[Пример для локального сервера Windows / Windows local server example](WINDOWS-START.md)

## RU

## Сверьте объект модели с ведомостью

Понадобятся модель и ведомость оборудования. Найдите клапан V3_NE_HI, сравните два статуса и определите, какие ячейки нужно перепроверить.

### Первая задача в Portable

1. Скачайте [архив Portable](https://github.com/Kivian-hub/EDWall-3D/releases/download/v2027.01.02.2/EDWall-3D-Portable.zip).
2. В Проводнике нажмите **Извлечь все**.
3. Выберите новую папку с правом записи.
4. Откройте `EDWall-3D.html` в Microsoft Edge.
5. Выберите русский язык.
6. Нажмите **Демо** в разделе **Встроенные примеры**.
7. Если появится запрос, выберите папку Demo-Project из отдельного архива 3D.
8. Откройте **Поиск**.
9. Введите V3_NE_HI.
10. Выберите клапан. На модели подсветится один объект.
11. Откройте источники значений. Сравните A3 в register-en.xlsx с B2 и B3 в site-update.csv.

Нажмите **Скачать копию**. Сохраните файл .edwall.zip. Откройте копию и повторите поиск клапана. Для чтения сводки откройте Demo.html из Dashboard Viewer. Не рассылайте полную резервную копию. Локальные документы и связи остаются в 3D. В Audit можно передать только разрешённые теги и атрибуты модели.

### [Windows x64](https://github.com/Kivian-hub/EDWall-3D/releases/download/v2027.01.02.2/EDWall-3D-1.3.0-rc.14-Setup.exe)

1. Откройте `EDWall-3D-1.3.0-rc.14-Setup.exe`.
2. Выберите **Install for me only** для установки в свой профиль.
3. Прочитайте условия лицензии.
4. Если вы согласны, выберите **I accept the agreement**.
5. Нажимайте **Next**, чтобы оставить предложенную папку и ярлыки.
6. Нажмите **Install**.
7. Оставьте флажок **Launch EDWall-3D**.
8. Нажмите **Finish**. Дождитесь открытия учебной насосной станции.
9. Нажмите **RU**.
10. Откройте **Поиск**.
11. Введите `V3_NE_HI`.
12. Выберите найденный клапан. Сверьте код справа.

![Демо насосной станции в Spatial Studio для Windows. Поиск V3_NE_HI нашёл один клапан из 130 тегов.](images/windows-search-ru.png)

13. Нажмите **Сохранить в набор**.
14. Проверьте название в окне сохранения.
15. Нажмите **Сохранить**.
16. Откройте **Наборы**. Убедитесь, что в наборе один тег.
17. В области уведомлений щёлкните значок EDWall-3D правой кнопкой.
18. Выберите выход с остановкой сервера.
19. Откройте EDWall-3D из меню «Пуск».
20. В **Наборах** выберите сохранённое имя. Должен подсветиться тот же клапан.

Перед обновлением остановите сервер. Скопируйте целиком `%LOCALAPPDATA%\Tectum3D\data` в новую папку. Запустите установщик в том же профиле. Снова откройте набор. При удалении откажитесь от очистки данных. В версии из ZIP откройте `EDWall-3D.exe` и сохраняйте папку `data` рядом с ним.

У установщика этого выпуска нет цифровой подписи. Если Edge предупреждает о неизвестном издателе, проверьте источник и SHA-256 файла с администратором. Не отключайте защиту Windows.

### [Все пять приложений](https://github.com/Kivian-hub/EDWall-Hub/releases/download/v2027.01.02.2/EDWall-Portable.zip)

1. Распакуйте EDWall-Portable.zip в отдельную папку.
2. Откройте EDWall.html рядом с папкой Apps.
3. Нажмите **Подключить папку Apps**.
4. В окне выбора укажите соседнюю папку Apps. Проверьте, что найдены четыре приложения.
5. Откройте нужное приложение из Hub. Если доступна только **Проверить копию папки**, повторите проверку после каждого изменения.

Audit.html и Standard.html в корне открывают примеры. Не переименовывайте папки в Apps. У Audit имя папки rc8 сохранено для переходов из 3D. Само приложение в этом комплекте имеет версию rc10.

### Если что-то пошло не так

Если виден текст страницы, выберите **Открыть с помощью → Microsoft Edge**. Если файл не найден, распакуйте весь архив заново. Проверьте **Загрузки** через **Ctrl+J**. При отказе в доступе сообщите администратору проект и редакцию. Пароль или ключ не пересылайте.

### Совместная проверка и обновление

Portable работает без сети после скачивания. Для именного решения нужен доступ к серверу организации. Передайте разрешённый файл через согласованный канал. Получатель входит под своим именем, сверяет проект и редакцию, возвращает квитанцию и отдельное решение. Сохраните их вместе с исходной редакцией. Отзыв серверных прав не удаляет скачанные копии.

Перед обновлением закройте приложение. Скопируйте рабочие данные отдельно. Распакуйте новую версию в другую папку. Откройте копию и сверьте знакомый тег, редакцию и вложение. Сохраните прежнюю версию для возврата. Чтобы удалить Portable, удалите только папку программы после проверки копии.

[Администратору](SERVER.md) · [Разработчику](../CONTRIBUTING.md)

## EN

## Check model objects against records

Use a model and equipment register to locate valve V3_NE_HI. Compare the status in two sources and identify the cells that need review.

### First task in Portable

1. Download the [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v2027.01.02.2/EDWall-3D-Portable.zip).
2. In File Explorer, choose **Extract All**.
3. Choose a new writable folder.
4. Open `EDWall-3D.html` in Microsoft Edge.
5. Choose **Demo** under **Built-in examples**.
6. If prompted, select Demo-Project from the standalone 3D archive.
7. Open **Search**.
8. Enter V3_NE_HI.
9. Select the valve. One object should light up.
10. Expand **Value sources**. Compare register-en.xlsx A3 with site-update.csv B2 and B3.

Choose **Download backup**. Save the .edwall.zip file. Open the backup and find the valve again. For a read-only example, open Demo.html in Dashboard Viewer. Keep full backups private. Local files and links stay in 3D. Send only permitted model tags and attributes to Audit.

### [Windows x64](https://github.com/Kivian-hub/EDWall-3D/releases/download/v2027.01.02.2/EDWall-3D-1.3.0-rc.14-Setup.exe)

1. Open `EDWall-3D-1.3.0-rc.14-Setup.exe`.
2. Choose **Install for me only**.
3. Read the licence.
4. If you agree, select **I accept the agreement**.
5. Choose **Next** on each page to keep the suggested folder and shortcuts.
6. Choose **Install**.
7. Leave **Launch EDWall-3D** checked.
8. Choose **Finish**. Wait for the pump station demo to open.
9. Select **Search**.
10. Type `V3_NE_HI`.
11. Choose the matching valve. Check the code on its card.

![Pump station demo in Spatial Studio for Windows. Searching for V3_NE_HI finds one valve among 130 tags.](images/windows-search-en.png)

12. Choose **Save to set**.
13. Check the set name in the dialog.
14. Choose **Save**.
15. Open **Sets**. Check that the new set has one tag.
16. Right-click EDWall-3D in the notification area.
17. Choose **Exit and stop server**.
18. Open EDWall-3D from Start.
19. In **Sets** select the saved name. The same valve should light up.

Before updating, stop the server. Copy the entire `%LOCALAPPDATA%\Tectum3D\data` folder to a new location. Run Setup under the same user profile. Reopen the set. Decline project deletion during uninstall. For the ZIP edition open `EDWall-3D.exe` and preserve the adjacent `data` folder.

This release has an unsigned installer. If Edge warns about an unknown publisher, ask your administrator to verify the source and SHA-256 of the file. Keep Windows protection enabled.

### [All five applications](https://github.com/Kivian-hub/EDWall-Hub/releases/download/v2027.01.02.2/EDWall-Portable.zip)

1. Extract EDWall-Portable.zip to a separate folder.
2. Open EDWall.html beside Apps.
3. Select **Connect Apps folder**.
4. Choose the adjacent Apps folder. Check that all four applications appear.
5. Open an application from Hub. If only **Check a folder copy** is available, repeat the check after any changes.

Audit.html and Standard.html at the top level are examples. Keep the Apps folder names intact. The rc8 folder name preserves the link from 3D. The bundled Audit application is rc10.

### Troubleshooting

If the file opens as text, choose **Open with → Microsoft Edge**. For missing files extract the full ZIP again. Check **Downloads** with **Ctrl+J**. If access is denied, tell your administrator the project and revision. Keep passwords and keys private.

### Review and updates

Portable works offline after download. Named decisions require access to your organization’s server. Use the approved channel to send the permitted file. The recipient signs in, checks the project and revision, and returns a receipt and a separate decision. Keep both with the source revision. Revoking server access cannot recall downloaded copies.

Close the app before updating. Back up working data separately. Extract the new version to a different folder. Open a copy and check a known tag, revision and attachment. Keep the original version for recovery. To uninstall Portable, remove only the program folder after checking the backup.

[Administration](SERVER.md) · [Development](../CONTRIBUTING.md)

---

## Linux · v2027.01.02.1

**v2027.01.02.1 · Linux PC · Edge or Chrome · Training data only**

1. Extract the Linux server. In EDWall-3D run `node server/server.mjs` with Node.js 24. Open the printed address and select an object in the pump station demo.
2. Match the exact tag, project and revision. Check ambiguous matches against identifiers and geometry. Save a view, assign a clash, then compare the corrected model with the original.
3. Share only permitted model tags and attributes with Audit. Documents and tables loaded into 3D and their links stay local. Verify the exact tag and project before viewing an Audit reference.

Keep original files and work in a new folder. Before installing, compare each download with SHA256SUMS.txt from the same release. If your administrator has already started the server, open the supplied address in your browser. Use your own account. The exchange checks are included.

## Первые шаги

**v2027.01.02.1 · ПК с Linux · Edge или Chrome · Учебные данные**

1. Распакуйте серверный архив для Linux, откройте каталог EDWall-3D и выполните `node server/server.mjs` с Node.js 24. Откройте показанный локальный адрес. Для знакомства используйте демонстрационную насосную станцию.
2. Выберите объект и найдите точное обозначение. Для своего проекта загрузите модель, проверьте версию и проект перед применением данных Standard. При нескольких совпадениях сопоставьте объекты по идентификатору и геометрии.
3. Для замечания сохраните ракурс и назначьте ответственного. Сверьте исправленную модель с исходной. Проверьте исчезнувшие и новые коллизии по отдельности.
4. Передавайте в Audit разрешённые теги и атрибуты самой модели. Загруженные в 3D документы, таблицы и связи остаются в 3D. Для просмотра документов Audit сверяйте проект, точное обозначение и происхождение записи.

Сохраните оригиналы, работайте в новой папке. Если сервер уже развёрнут, откройте адрес от администратора и используйте свою учётную запись. Проверки обмена встроены. При самостоятельной установке скачайте файлы одного выпуска и проверьте их командой `sha256sum -c SHA256SUMS.txt`. Для полной проверки в каталоге должны быть все файлы из описи.

## Spatial Studio

Press **Ctrl+K** to search. Select an element to examine its properties. Keep drawings and tables you add to 3D in this project. Send only authorised model attributes to Audit. Check the project and exact tag before opening a document link from Audit.

Нажмите **Ctrl+K** для поиска. Выберите элемент для просмотра свойств. Добавленные в 3D чертежи и таблицы остаются в этом проекте. Передавайте в Audit только разрешённые сведения из самой модели. Перед открытием связи с документом из Audit проверьте проект и точное обозначение.

## Releases · Выпуски

[Standard](https://github.com/Kivian-hub/EDWall-Standard/releases/tag/v2027.01.02.1) · [Audit](https://github.com/Kivian-hub/EDWall-Audit/releases/tag/v2027.01.02.1) · [3D](https://github.com/Kivian-hub/EDWall-3D/releases/tag/v2027.01.02.1) · [Handover](https://github.com/Kivian-hub/EDWall-Handover/releases/tag/v2027.01.02.1) · [Hub](https://github.com/Kivian-hub/EDWall-Hub/releases/tag/v2027.01.02.1)
