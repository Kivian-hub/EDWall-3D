**Русский** · [English](README.md)

# Kladis 3D

**Открытый офлайн-инструмент для связи 3D BIM/CAD (IFC, Navisworks NWD/NWC, AVEVA RVM+ATT) с ведомостями оборудования (Excel, CSV, SQLite, SQL, PDF/DOCX): прослеживаемость до ячейки и отдельные JavaScript-парсеры.**

[**▶ Открыть живое демо**](https://kladis-eng.github.io/kladis-3d/) · [Быстрый старт](docs/QUICKSTART.md) · [Metabase 3D Viewer](docs/METABASE.ru.md) · [Отдельные парсеры](#отдельные-javascript-парсеры) · [Принципы проектирования](docs/DESIGN_PRINCIPLES.ru.md)

[![CI](https://github.com/kladis-eng/kladis-3d/actions/workflows/check.yml/badge.svg)](https://github.com/kladis-eng/kladis-3d/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >=24](https://img.shields.io/badge/node-%3E%3D24-339933)](#сборка-из-исходников)
[![Network: zero internet](https://img.shields.io/badge/network-zero%20internet-10232c)](docs/LOCAL_NETWORK.ru.md)

![Насосная станция Kladis 3D — цветная 3D-модель, отдельные парсеры, живое демо и версионные данные](docs/images/overview-ru.png)

Живое демо открывается на цветной насосной станции. Нажмите **«Показать конфликт значений»**, чтобы сравнить конфликтующие `Status` из `register-en.xlsx` и `site-update.csv`, или **«Открыть кейс проверки»**, чтобы увидеть двух кандидатов в 3D на один тег. Это статическая сборка для GitHub Pages: 100% в браузере, без сервера и без запросов после загрузки страницы.

![Проход по Kladis 3D — поиск тега, подсветка в 3D, карточка нескольких источников и инструменты сцены](docs/images/demo-walkthrough.gif)

## Зачем Kladis 3D

- **Закрытые 3D-форматы без лицензии.** Нативные парсеры без зависимостей читают Navisworks NWD/NWC и AVEVA RVM+ATT в браузере или Node.js. Без облачной конвертации, установки Navisworks и загрузки файлов.
- **Конфликты ведомостей остаются видимыми.** Точная идентичность тега, три группы импорта (Связано / Требует проверки / Без 3D), источник каждой ячейки и переход к строке книги. Порядок импорта никогда не перезаписывает значение молча.
- **Работа в закрытом контуре.** Desktop слушает `127.0.0.1`, Portable HTML — один файл на `file://`, у Live Demo нет сервера. Необязательные связи с Metabase и PostgreSQL остаются в локальной инфраструктуре.

## Попробовать

| Способ | Что получите |
| --- | --- |
| **[Живое демо](https://kladis-eng.github.io/kladis-3d/)** | Без установки. Насосная станция, конфликт и кейс проверки уже загружены. |
| **Portable HTML** · `Kladis-3D-0.1-beta-Portable.zip` | Один `Kladis3D.html` (~12 МБ) для Edge/Chrome, без установки и сети. Скачайте из Releases и откройте `Demo-Project`. |
| **Отдельные парсеры** | `npm install @kladis/nwd-parser @kladis/rvm-parser` — см. ниже. |
| **Установщик Desktop** · `Kladis-3D-0.1-beta-Setup.exe` | Рекомендуется. Установка Windows x64 для текущего пользователя без прав администратора; ярлык в меню «Пуск»; данные хранятся в `%LOCALAPPDATA%\Kladis3D\data` и переживают обновление и удаление. Неподписанная бета. |
| **Desktop ZIP** · `Kladis-3D-0.1-beta-Windows-x64.zip` | Переносимая сборка Windows x64 со встроенным Node.js 24 для ИТ-развёртывания и изолированных сетей. Сначала сверьте `SHA256SUMS.txt`. |
| **Metabase + viewer** | [Пример Docker Compose](metabase/docker-compose.example.yml) и [руководство](docs/METABASE.ru.md). Сборка локально: `npm run build:report`. |

В синтетическом демо откройте `Demo-Project/registry/register-en.xlsx` (лист **Register**, строка заголовков 2, столбец тега **Tag**), затем `site-update.csv`. В карточке **V3_NE_HI → Источники значений** сравните `Ready` и `In progress`; две работы дают **100 + 200 = 300**. В отдельном пустом проекте `examples/review.ifc` + `examples/review.csv` показывают точное и спорное совпадение.

## Отдельные JavaScript-парсеры

Два парсера опубликованы как npm-пакеты монорепозитория под MIT: объявления TypeScript, ноль runtime-зависимостей, примеры для Three.js.

```sh
npm install @kladis/nwd-parser
npm install @kladis/rvm-parser
```

```js
import { readFileSync } from 'node:fs';
import { parseNwd } from '@kladis/nwd-parser';

const model = parseNwd(readFileSync('plant.nwd'));
console.log(model.stats); // { elements, geometries, parts, triangles, skippedNonTriangles }
```

- [@kladis/nwd-parser](packages/nwd-parser/README.md) — Navisworks 2016–2026 `.nwd`/`.nwc` DbCache: иерархия, GUID, трансформации, геометрия, свойства, потоковый ModelSource.
- [@kladis/rvm-parser](packages/rvm-parser/README.md) — AVEVA PDMS/E3D `.rvm` (бинарный и ASCII) и `.att`, тесселяция всех 11 типов примитивов.

## Визуальный обзор

| Предпросмотр импорта (Связано / Требует проверки / Без 3D) | Источники значений и разрешение конфликта |
| :---: | :---: |
| ![Предпросмотр импорта Excel с тремя группами](docs/images/linking-review-en.png) | ![Карточка объекта с конфликтующими источниками и ссылками](docs/images/conflict-origins-en.png) |
| **Metabase 3D Viewer (куб контекста 20 м)** | **Тёмная тема и инструменты 3D (сечение, линейка)** |
| ![Просмотрщик Metabase с подсветкой тега и кубом контекста](docs/images/metabase-viewer-en.png) | ![Тёмная тема с сечением и инструментами 3D](docs/images/tools-dark-en.png) |

## Возможности

- **IFC2x3/IFC4** через `web-ifc` (WASM): федеративные слои, свойства, аудит ревизий и gzip-кэш геометрии P3DM.
- **Navisworks NWD/NWC**: иерархия, трансформации, свойства, подтверждённые привязки тегов и потоковая загрузка веток (до 10 млн треугольников на ручную загрузку ветки).
- **AVEVA RVM+ATT**: детерминированные GUID и импорт парных атрибутов.
- **Точная идентичность тега** (регистр, пунктуация и ведущие нули значимы), ручная проверка спорных кандидатов и неизменяемые источники значений с выбором приоритета.
- **Наборы, 3D-инструменты и документы**: «Сохранить в набор», сечение, линейка, рамка выделения, «Изолировать»/«Скрыть», сохранённые виды, PNG-снимки, 16 тем, индексация PDF/DOCX по коду тега, нечёткий поиск, `Ctrl+K` и запросы по правилам на EN/RU.
- **Metabase**: авторизация по отдельному вопросу проекта, проверка сессии, read-only витрины с проверяемыми итогами, версионные снимки и 3D-ссылки через iframe.
- **Необязательный локальный ИИ**: [поиск по правилам работает без модели](docs/LOCAL_AI.ru.md); локальный Qwen3-0.6B ONNX можно установить отдельно.

## Принципы и поставки

У Kladis 3D два назначения — локальная работа одного пользователя (**Desktop**, **Portable HTML**) и интеграция с **Metabase**. Подробнее — в [принципах проектирования](docs/DESIGN_PRINCIPLES.ru.md) и [конституции проекта](docs/CONCEPT.ru.md). Desktop по умолчанию слушает `127.0.0.1`; LAN и QR для телефона включаются вручную. Portable и Live Demo не требуют сервера. [Локальная сеть](docs/LOCAL_NETWORK.ru.md) описывает корпоративный allowlist имён и проверку TLS.

## Известные ограничения беты

- **Неподписанный установщик и бинарники Windows:** сверьте `SHA256SUMS.txt`; SmartScreen может предупредить. Альтернатива — Portable HTML.
- **Схема 25:** сделайте копию проекта схемы 1–24 до открытия; старые сборки схемы 25 не откроют.
- **Браузеры для Portable:** чтение и запись папки работают в Edge и Chrome. Firefox/Safari без выбора папки используют постоянное хранилище браузера (OPFS), если оно доступно; иначе переходят в режим памяти — выгрузите ZIP-копию до закрытия вкладки.
- **Многопользовательские хосты (RDS/Citrix/VDI):** используйте только Portable HTML; `127.0.0.1` общий для сессий ОС.
- **Metabase — бета:** отдельный вопрос проекта и локальный HTTPS-прокси. Не публикуйте просмотрщик и Desktop в интернет.
- **Navisworks NWF** с внешними ссылками сначала экспортируйте в самодостаточный NWD или IFC.

## Сборка из исходников

Нужны Node.js 24+, npm и Edge или Chrome (а для пересборки `Kladis3D.exe` на Windows — `csc.exe`).

```sh
npm ci --ignore-scripts
npm run build:all
npm start
```

Откройте `http://127.0.0.1:8775/`. Portable HTML собирается в `release/Kladis3D-Portable/Kladis3D.html`. Изменяемые данные Desktop по умолчанию лежат в `Portal/data`; укажите `KLADIS_DATA_DIR`, чтобы выбрать другой каталог. Установленная версия использует `%LOCALAPPDATA%\Kladis3D\data`. О [переносе старых данных](docs/UPGRADING.md) читайте отдельно.

```sh
npm run verify:public
npm run lint
npm test
npm run test:local
npm run test:browser
npm run test:portable
npm run build:demo      # статическое демо для GitHub Pages -> dist-demo/
```

- Браузерные тесты в Chrome: `IFC_BROWSER=chrome`.
- Сборка релиза Windows: `npm run build:exe`, переменная `NODE_DISTRIBUTION_LICENSE` с файлом лицензии именно вашей сборки Node.js, затем `npm run release:windows` на чистом клоне. Нужен Inno Setup 6 (ISCC.exe в PATH, в каталоге установки по умолчанию или в `ISCC_EXE`); команда записывает `Kladis-3D-0.1-beta-Setup.exe`, Portable- и Windows-x64-архивы и `SHA256SUMS.txt` в одну выведенную папку внутри `release/artifacts/`. `npm run build:installer` пересобирает только Setup.exe из подготовленного дерева `.local/installer-stage`. Релиз собирает и публикует только workflow по тегу — см. [CONTRIBUTING.md](CONTRIBUTING.md).
- Необязательные компоненты (веса Qwen3-0.6B, конвертер NwcIO) и перечень сторонних лицензий: [docs/COMPONENTS.ru.md](docs/COMPONENTS.ru.md). Резервные копии и перенос больших папок: [docs/QUICKSTART.md](docs/QUICKSTART.md).

## Лицензии и товарные знаки

- **Исходный код:** Kladis 3D распространяется по [лицензии MIT](LICENSE).
- **Собранные релизы:** `Kladis3D.html` и `Windows-x64.zip` включают сторонние компоненты под их лицензиями — в частности `web-ifc` (**MPL-2.0**, [соответствующий исходный код](https://github.com/ThatOpen/engine_web-ifc/tree/43189a7d65cd6e471d3fb674939dd1844ee46ac6)) и встроенный Node.js в Windows-архиве. Полные уведомления — в `THIRD-PARTY-NOTICES.txt`.
- **Товарные знаки:** Kladis 3D — независимый open-source проект; он не аффилирован с Autodesk (Navisworks), AVEVA (PDMS/E3D), Microsoft (Excel, Windows) и Metabase, не одобрен и не спонсируется ими.

[Участие](CONTRIBUTING.md) · [Кодекс поведения](CODE_OF_CONDUCT.md) · [Изменения](CHANGELOG.md) · [Безопасность](SECURITY.md) · [Лицензия](LICENSE) · [Принципы](docs/DESIGN_PRINCIPLES.ru.md) · [Конституция](docs/CONCEPT.ru.md)
