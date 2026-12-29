[English](README.md) · **Русский**

# EDWall-3D

По реестру клапан готов к работе. В отчёте с площадки проверка ещё идёт. В EDWall-3D можно найти этот клапан на модели, сравнить данные из двух источников и посмотреть страницу паспорта, где он упомянут.

**[Скачать Portable для Edge или Chrome](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip)** · [Другие варианты](#что-скачать) · [Руководство](docs/README.ru.md)

**Ранняя альфа-версия продукта, протестированная на синтетических данных.** Для знакомства подойдёт встроенный пример или копия ваших файлов.

## Найдите клапан на модели

1. Распакуйте весь ZIP в папку, куда можно сохранять файлы. Откройте `EDWall-3D.html` в Edge или Chrome и нажмите **RU**. Установка, права администратора и интернет не нужны.
2. В разделе **Встроенные примеры** нажмите **Демо**. Когда появится насосная станция, откройте **Поиск** и введите обозначение клапана (тег) `V3_NE_HI`. Выберите его в списке. На модели подсветится один клапан.
3. В карточке клапана раскройте **Источники значений**. Перейдите по ссылкам на ячейки. В `register-en.xlsx` на листе Register в A3 стоит **Ready** («Готов»), а в `site-update.csv` в B2 и B3 — **In progress** («В работе»).

![От общего вида насосной станции до карточки клапана, двух разных статусов и строки Excel](docs/images/demo-walkthrough-ru.gif)

[Карточка клапана крупным планом](docs/images/valve-ru.png) · [Вторая страница паспорта (EN)](docs/images/passport-pdf-en.png) · [Файлы для практики](docs/QUICKSTART.md#загрузите-свои-файлы)

Теперь найдите `NEW-007`. Это запасной насос. Он есть в реестре, но на модели его пока нет, поэтому при выборе строки ничего не подсветится.

**Как сохранить работу.** Для работы в папке нажмите **Выбрать папку проекта**. Если проект открыт в памяти браузера, перед закрытием вкладки нажмите **Скачать копию**. Сохраните архив целиком вместе с моделями и вложениями. [Как восстановить проект](docs/PORTABLE-PROJECT-ARCHIVE.md)

## Что скачать

| Файл | Когда пригодится |
| --- | --- |
| [Portable ZIP](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Portable.zip) | Для первого знакомства и автономной работы. Распакуйте и откройте `EDWall-3D.html`. |
| [Server for Windows](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/EDWall-3D-Server-Windows.zip) | Для отдельного компьютера с Windows x64. Распакуйте в новую папку с правом записи и откройте инструкцию `START.html`. Сервер без цифровой подписи работает локально на `127.0.0.1`. |
| [Общий комплект EDWall Portable](https://github.com/Kivian-hub/EDWall-Hub/releases/latest/download/EDWall-Portable.zip) | Если кроме 3D вам нужны Hub, Standard, Audit и Handover. |

Архивы **Source code** на [странице выпуска](https://github.com/Kivian-hub/EDWall-3D/releases/latest) нужны для сборки программы. Чтобы проверить отдельный архив 3D, сравните его SHA-256 со строкой для этого файла в [SHA256SUMS.txt](https://github.com/Kivian-hub/EDWall-3D/releases/latest/download/SHA256SUMS.txt) того же выпуска.

[Как запустить сервер](docs/QUICKSTART.md#сервер-на-windows-x64) · [Прежние установки Desktop](docs/UPGRADING.md) · [Настройки сети](docs/NETWORK-MODES.ru.md)

## Работа со своей моделью

- **Откройте модель.** Подойдут IFC2x3 и IFC4, Navisworks NWD/NWC со встроенной геометрией (DbCache) или AVEVA RVM с необязательным файлом ATT. Сборку NWF со ссылками сначала экспортируйте в самостоятельную модель. [Форматы и примеры](examples/README.md#русский)
- **Сопоставьте реестр с моделью.** Загрузите Excel или CSV. Проверьте регистр букв, пробелы и ведущие нули в тегах. Строки без совпадений можно оставить для проверки. [Спорные связи (EN)](docs/images/linking-review-en.png) · [Импорт из EDWall-Standard](docs/SOMA.ru.md)
- **Осмотрите оборудование.** Скройте соседние объекты, [сделайте сечение (EN)](docs/images/tools-dark-en.png) или сохраните вид. В меню [Темы → Интерфейс](docs/images/chooser-ru.png) можно сравнить [Atlas](docs/images/overview-ru.png) и [EIMS (EN)](docs/images/conflict-origins-en.png). Чтобы запомнить выбор, нажмите **Применить**.
- **Передайте отчёт.** Даже если в [окне просмотра](docs/images/dashboard-viewer-ru.png) виден только один клапан с его окружением, файл может содержать всю модель. Перед отправкой проверьте [состав отчёта](docs/SNAPSHOT-REPORT.md). [Интеграции с дашбордами](docs/INTEGRATIONS.md#русский)

## Помощь и разработка

[Частые проблемы](docs/README.ru.md#частые-проблемы) · [Ограничения](docs/LIMITS.md#русский) · [Сообщить об ошибке](https://github.com/Kivian-hub/EDWall-3D/issues/new/choose) · [Безопасность и конфиденциальность](SECURITY.md#русский)

Покажите ошибку на небольшом примере. Не публикуйте рабочие документы, личные пути к файлам и данные для входа.

[Сборка и тесты](docs/DEVELOPMENT.md#русский) · [Измерения](docs/BENCHMARK.md) · [Описание выпуска](docs/RELEASE-NOTES.md#русский) · [История изменений](CHANGELOG.md) · [Как участвовать](CONTRIBUTING.md) · [Правила общения](CODE_OF_CONDUCT.md) · [Поддержка](SUPPORT.md)

[Лицензия Apache 2.0](LICENSE) · [Уведомления](NOTICE) · [Лицензии компонентов](docs/COMPONENTS.ru.md)

EDWall-3D — независимый проект. Он не связан с Autodesk, AVEVA, Microsoft и поставщиками BI-систем.
