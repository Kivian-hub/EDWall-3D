# EDWall-3D 1.3.0-rc.5

**Release candidate for local evaluation.** Windows x64 Setup is unsigned. Back up existing projects before opening them. Check the downloaded file against [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/SHA256SUMS.txt) from this version.

## Choose a download

| Download | Start here |
| --- | --- |
| [EDWall-3D-1.3.0-rc.5-Portable.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/EDWall-3D-1.3.0-rc.5-Portable.zip) | Extract and open `EDWall-3D.html` in Edge or Chrome. Select **Demo** and find `V3_NE_HI`. |
| [EDWall-3D-1.3.0-rc.5-Setup.exe](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/EDWall-3D-1.3.0-rc.5-Setup.exe) | Install Desktop for the current user. Stop any running copy first. |
| [EDWall-3D-1.3.0-rc.5-Windows-x64.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/EDWall-3D-1.3.0-rc.5-Windows-x64.zip) | Extract to a new writable folder and start `EDWall-3D.exe`. |
| [EDWall-3D-1.3.0-rc.5-Dashboard-Viewer.zip](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/EDWall-3D-1.3.0-rc.5-Dashboard-Viewer.zip) | Open `Demo.html` offline. See `START.md` for the model service and hosted reports. |

```powershell
Get-FileHash .\EDWall-3D-1.3.0-rc.5-* -Algorithm SHA256
```

## What changed

- The new name is **EDWall-3D**. Existing data directories and integration keys stay in place. Open your original `.tectum.zip` archive and save a new copy as `.edwall.zip`.

- Exact linking keeps significant spaces and zeros. Repeating an unchanged Synapse 1.0.0 import preserves its history. Version 2.0.0 remains unsupported.
- Desktop upgrades back up existing data and retain recognized shortcuts. Keep the previous program and a separate pre-upgrade data copy for rollback.
- Language changes update table controls and scene tools. The PDF viewer counts matches. NWD status follows the loaded geometry.
- Practice with the bundled NWD and RVM/ATT examples. Parser users can pack both libraries from source without relying on a registry entry.
- The Viewer includes a standalone example. Metabase and single-user Superset use embedded views. Grafana and Power BI Desktop open browser links. Airflow publishes revisions and includes its publisher module.

**Review older hosted reports before sharing.** Create new bundles with RC5 and configure explicit revision grants, including on loopback. Keep full backups private. Reports include the full model even when one tag is highlighted. A local-owner grant is for one trusted user.

## Русский

Новое имя программы — **EDWall-3D**. Сохраняются прежние каталоги данных и ключи интеграций. Старый архив `.tectum.zip` можно открыть и сохранить копию в `.edwall.zip`.

**Кандидат для локальной проверки.** Установщик Windows x64 без подписи. Сверьте загруженные файлы с [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/SHA256SUMS.txt) этой версии. Перед обновлением закройте Desktop и сохраните всю папку данных с предыдущей сборкой для отката.

- **[Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/EDWall-3D-1.3.0-rc.5-Portable.zip)** — откройте `EDWall-3D.html` в Edge или Chrome, выберите **RU → Демо** и найдите `V3_NE_HI`. В `Examples` добавлены NWD и пара RVM/ATT.
- **Desktop** — запустите [Setup для Windows](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/EDWall-3D-1.3.0-rc.5-Setup.exe) для текущего пользователя или распакуйте [Windows x64 ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/EDWall-3D-1.3.0-rc.5-Windows-x64.zip) в новую папку с правом записи и откройте `EDWall-3D.exe`.
- **[Dashboard Viewer ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/download/v1.3.0-rc.5/EDWall-3D-1.3.0-rc.5-Dashboard-Viewer.zip)** — откройте `Demo.html` без сервера. Условия подключения своей модели и отчётов описаны в `START.md`.

Точная привязка сохраняет пробелы и ведущие нули. Повторный импорт неизменённого Synapse 1.0.0 сохраняет историю. Версия 2.0.0 не поддерживается. Обновлены переключение языка, счётчик совпадений PDF, состояние геометрии NWD и перенос данных Desktop.

В Metabase и однопользовательском Superset сцена встраивается в дашборд. Grafana и Power BI Desktop открывают ссылки в браузере. Airflow публикует ревизии. Для старых отчётов Hosted создайте новые архивы и задайте явные права на ревизии. Полные резервные копии оставьте у себя. Получатель отчёта видит всю модель, даже если выделен один объект.
