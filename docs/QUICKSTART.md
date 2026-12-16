# Kladis 3D · 0.1-beta · Quickstart / Быстрый старт

## English

Install Desktop with `Kladis-3D-0.1-beta-Setup.exe` (per-user, no administrator rights; the uninstaller keeps your data unless you explicitly confirm deletion), or extract the entire ZIP into a writable folder for the portable desktop edition. English is the default language for both the interface and Windows tray; click **RU** / **EN** in the top bar (or in the Portable start dialog / tray menu) to switch anytime without reloading — your choice is saved. Project data stays in its original language.

1. **Launch:**
   - **Portable HTML (fastest, zero install, no SmartScreen):** double-click `Kladis3D.html` in Edge or Chrome, click **Choose project folder**, and select a copy of `Demo-Project`.
   - **Desktop (Windows x64):** recommended: run the Setup.exe, then open **Kladis 3D** from the Start menu. ZIP edition: verify `SHA256SUMS.txt`, close any previously running instance, and run `Kladis3D.exe`. The installer and binaries are unsigned beta — if SmartScreen prompts, choose **More info → Run anyway**. A local app opens at `http://127.0.0.1:8775/`. Use the tray menu to stop the server cleanly. The installed edition keeps projects in `%LOCALAPPDATA%\Kladis3D\data`.
2. **Find a tag in 3D:** search for **V3_NE_HI** and select it. The valve highlights in 3D and opens its object card. Click **Overview** (`R`) to see all four pump units.
3. **Import the register (`register-en.xlsx`):** open **Table → Import Excel**, choose `Demo-Project/registry/register-en.xlsx`, sheet **Register**, header row **2**, tag column **Tag** (for the Russian sample, use `registry.xlsx`, sheet **Реестр**, column **Позиция**). Before saving, inspect the three preview groups (**Linked**, **Needs review**, **No 3D**): 9 items link to 3D and **NEW-007** stays unlinked. Never force an approximate match.
4. **Inspect a multi-source conflict & verifiable totals (`site-update.csv`):** import `Demo-Project/registry/site-update.csv` (or `Examples/site-update.csv`, tag column **Tag**). Open **V3_NE_HI** → **Value sources**: `register-en.xlsx` reports `Ready`, while `site-update.csv` reports `In progress` — Kladis 3D shows both sources side by side and lets you choose the authoritative source. Note that `V3_NE_HI` has two work orders (`WO-101` = 100 and `WO-102` = 200, total 300), and unlinked `NEW-007` remains preserved in totals.
5. **Backups & upgrades:** before closing Portable in memory mode, download a ZIP backup. Before opening an existing schema 1–24 database in schema 25, keep a separate backup copy with Kladis 3D closed.

Local use only. Keep phone Wi-Fi access off on shared networks. On multi-user Windows terminal servers (RDS / Citrix), use Portable HTML only.

---

## Русский

Установите Desktop через `Kladis-3D-0.1-beta-Setup.exe` (для текущего пользователя, без прав администратора; удаление сохраняет данные, пока вы явно не подтвердите их удаление) или распакуйте архив целиком в доступную для записи папку для переносной версии Desktop. Основной язык интерфейса и системного трея — английский; кнопки **RU** и **EN** в шапке (в стартовом окне Portable или меню трея) переключают язык без перезагрузки и сохраняют выбор. Данные проекта сохраняют исходный язык.

1. **Запуск:**
   - **Portable HTML (быстрее всего, без установки и SmartScreen):** откройте `Kladis3D.html` в Edge или Chrome, нажмите **«Выбрать папку проекта»** и укажите копию папки `Demo-Project`.
   - **Desktop (Windows x64):** рекомендуется запустить Setup.exe и открыть **Kladis 3D** из меню «Пуск». ZIP-версия: сверьте `SHA256SUMS.txt`, закройте предыдущую версию и запустите `Kladis3D.exe`. Установщик и бинарники — неподписанная бета; при окне SmartScreen выберите **«Подробнее → Выполнить в любом случае»**. Откроется `http://127.0.0.1:8775/`. Останавливайте сервер через «Выход» в системном трее. Установленная версия хранит проекты в `%LOCALAPPDATA%\Kladis3D\data`.
2. **Поиск тега в 3D:** найдите **V3_NE_HI** и выберите его. Клапан подсветится на модели и откроет карточку. Кнопка **«Общий вид»** (`R`) возвращает все четыре агрегата.
3. **Импорт ведомости (`registry.xlsx` / `register-en.xlsx`):** откройте **«Таблица → Импорт Excel»**, выберите `Demo-Project/registry/registry.xlsx`, лист **Реестр**, строку заголовков **2**, столбец **Позиция** (или англоязычную книгу `register-en.xlsx` на 10 строк, лист **Register**, столбец **Tag**). В предпросмотре видны группы **«Связано»**, **«Требует проверки»** и **«Без 3D»** (**NEW-007** остаётся без 3D). Не назначайте похожий код.
4. **Проверка конфликта источников и итогов (`site-update.csv`):** импортируйте `Demo-Project/registry/site-update.csv` (столбец **Tag**). В карточке **V3_NE_HI** откройте **«Источники значений»**: разные статусы из двух файлов отображаются рядом с выбором приоритетного источника, а две работы (`WO-101` = 100 и `WO-102` = 200) и несвязанный `NEW-007` сохраняются в итогах без искажений.
5. **Резервные копии и схема 25:** в режиме памяти Portable сохраните ZIP до закрытия вкладки. Перед обновлением существующей базы (схемы 1–24 → 25) сделайте отдельную копию при закрытом Kladis 3D.

Используйте локально. В общедоступной сети не включайте доступ телефона. На общих терминальных серверах (RDS / Citrix) используйте только Portable HTML.

---

## Exact-matching exercise / Проверка точного совпадения

Use a **separate empty project** for `Examples/review.ifc` and `Examples/review.csv`. Match the `Tag` column to IFC `Name` with exact matching: `MATCH-01` links cleanly, `REVIEW-01` appears on two distinct valves and goes to review, and lowercase `match-01` stays unlinked.

В **отдельном пустом проекте** откройте `Examples/review.ifc` и `Examples/review.csv`. Сопоставьте столбец `Tag` с полем IFC `Name` по точному коду: `MATCH-01` связывается однозначно, `REVIEW-01` соответствует двум разным клапанам и уходит на проверку, а `match-01` в нижнем регистре остаётся без связи.
