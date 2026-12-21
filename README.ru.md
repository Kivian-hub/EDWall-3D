[English](README.md) · **Русский**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/brand/tectum-dark.svg">
  <img src="src/brand/tectum-light.svg" alt="Tectum 3D" width="300">
</picture>

# Tectum 3D

**Офлайн-линкер 3D BIM/CAD (IFC, Navisworks NWD/NWC, AVEVA RVM+ATT) ↔ реестр оборудования и PDF с происхождением каждого значения, плюс JS-парсеры без зависимостей.**

[Live Demo](https://Kivian-hub.github.io/tectum-3d/) · [Релизы](https://github.com/Kivian-hub/tectum-3d/releases) · [Быстрый старт](docs/QUICKSTART.md) · [Парсеры](#самостоятельные-javascript-парсеры) · [Архитектура](docs/CONCEPT.ru.md)

[![CI](https://github.com/Kivian-hub/tectum-3d/actions/workflows/check.yml/badge.svg)](https://github.com/Kivian-hub/tectum-3d/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >=24](https://img.shields.io/badge/node-%3E%3D24-339933)](#сборка-из-исходников)
[![Offline first](https://img.shields.io/badge/network-local%20only-10232c)](docs/LOCAL_NETWORK.ru.md)
[![Version: 1.3.0-rc.5](https://img.shields.io/badge/release-1.3.0--rc.5-1f883d)](CHANGELOG.md)

![Tectum 3D — модель насосной станции со связанным реестром и паспортом PDF](docs/images/overview-ru.png)

Tectum 3D объединяет два инструмента в одном MIT-репозитории:

- **Самостоятельные JavaScript-парсеры.** [`@tectum-3d/nwd-parser`](packages/nwd-parser/README.md) читает Navisworks `.nwd`/`.nwc` DbCache, а [`@tectum-3d/rvm-parser`](packages/rvm-parser/README.md) — AVEVA PDMS/E3D `.rvm` + `.att`. Без runtime-зависимостей, с декларациями TypeScript, работают в Node.js 24+ и Web Worker без CAD и облака.
- **Проверяемая связь 3D ↔ таблицы и документы.** Точное сопоставление тегов, корзины предпросмотра **Связано / Проверить / Без 3D**, происхождение до ячейки, видимые конфликты вместо тихой перезаписи и переход к нужной странице PDF — офлайн в одном HTML-файле, в Windows Desktop или в read-only Dashboard Viewer.

## Загрузки

| Редакция | Файл | Описание |
| --- | --- | --- |
| **Portable HTML** | `Tectum-3D-1.3.0-rc.5-Portable.zip` | Без установки. Распакуйте и откройте `Tectum3D.html` в Edge или Chrome. Внутри демо насосной станции, реестры Excel/CSV и паспорт клапана PDF. |
| **Установщик Windows** | `Tectum-3D-1.3.0-rc.5-Setup.exe` | Установка для текущего пользователя Windows x64 (без прав администратора). Включает Node.js 24 и сохраняет проекты при обновлении. Без цифровой подписи. |
| **Portable ZIP для Windows** | `Tectum-3D-1.3.0-rc.5-Windows-x64.zip` | Та же сборка Desktop без установщика. Распакуйте в папку с правом записи и запустите `Tectum3D.exe`. |
| **Dashboard Viewer** | `Tectum-3D-1.3.0-rc.5-Dashboard-Viewer.zip` | Read-only 3D-контекст опубликованных ревизий для Metabase, Superset, Airflow, Grafana и Power BI. См. [запуск Viewer](docs/VIEWER-QUICKSTART.md). |

Перед запуском сверьте контрольные суммы по `SHA256SUMS.txt` из того же релиза.

**Первая минута в Portable:**
1. Откройте `Tectum3D.html`, нажмите **RU** и **Демо**.
2. В **Поиске** выберите тег `V3_NE_HI` — клапан подсветится в 3D.
3. Откройте **Источники значений**, чтобы сравнить Excel и CSV, или перейдите к странице 2 связанного паспорта клапана PDF.

В [быстром старте](docs/QUICKSTART.md) показано, как загрузить свою модель IFC/NWD/RVM и сохранить резервную копию.

## Визуальный обзор

![Обзор Tectum 3D — общий вид, поиск, конфликты источников, паспорт PDF, предпросмотр Excel и секущий куб](docs/images/demo-walkthrough.gif)

| Предпросмотр импорта (Linked / Needs review / No 3D) | Источники значений и конфликты |
| :---: | :---: |
| ![Предпросмотр импорта](docs/images/linking-review-en.png) | ![Карточка объекта со сравнением источников](docs/images/conflict-origins-en.png) |
| **Связанный паспорт оборудования (PDF, стр. 2)** | **Тёмная тема и секущий куб** |
| ![Связанный паспорт клапана](docs/images/passport-pdf-en.png) | ![Тёмная тема с активным сечением](docs/images/tools-dark-en.png) |
| **Read-only Dashboard Viewer (куб контекста 20 м)** | **Английский интерфейс (живой EN/RU)** |
| ![Dashboard Viewer с выделением V3_NE_HI](docs/images/metabase-viewer-en.png) | ![Английский интерфейс](docs/images/overview-en.png) |

## Самостоятельные JavaScript-парсеры

В корне исходников RC5 соберите локальные пакеты. Установите полученные файлы в каталог своего приложения. Доступ к реестру npm не требуется.

```sh
npm pack ./packages/nwd-parser --offline --ignore-scripts
npm pack ./packages/rvm-parser --offline --ignore-scripts

# Скопируйте созданные .tgz в проект и выполните там
npm install --offline --ignore-scripts --no-audit --no-fund ./tectum-3d-nwd-parser-1.3.0-rc.5.tgz ./tectum-3d-rvm-parser-1.3.0-rc.5.tgz
```

```js
import { readFileSync } from 'node:fs';
import { parseNwd } from '@tectum-3d/nwd-parser';

const model = parseNwd(readFileSync('plant.nwd'));
console.log(model.stats); // { elements, geometries, parts, triangles, skippedNonTriangles }
```

- [`@tectum-3d/nwd-parser`](packages/nwd-parser/README.md) — строгий парсер Navisworks `.nwd`/`.nwc` DbCache (иерархия, GUID, трансформации, геометрия, материалы, потоковый `ModelSource`).
- [`@tectum-3d/rvm-parser`](packages/rvm-parser/README.md) — AVEVA PDMS/E3D `.rvm` (binary и ASCII) и `.att` для всех 11 типов примитивов.

## Возможности и документация

- **Форматы:** IFC2x3/IFC4 (`web-ifc` WASM), Navisworks `.nwd`/`.nwc` DbCache и AVEVA `.rvm` + `.att`. Строгая проверка отклоняет повреждённые файлы вместо пустой сцены.
- **Данные и источники:** точные коды тегов, проверка неоднозначных совпадений, неизменяемое происхождение значений, резервные копии `.tectum.zip`, индексация PDF/DOCX/XLSX и режим **Только локально** по умолчанию.
- **3D и интерфейс:** наборы, секущий куб, линейка, Изолировать/Скрыть, сохранённые виды, палитра команд `Ctrl+K`, 16 тем и живое переключение EN/RU.
- **Руководства:** [Архитектура](docs/CONCEPT.ru.md) · [Принципы проектирования](docs/DESIGN_PRINCIPLES.ru.md) · [Локальная сеть](docs/LOCAL_NETWORK.ru.md) · [Интеграция дашбордов](docs/METABASE.ru.md) · [Superset](docs/SUPERSET.md) · [Бенчмарки](docs/BENCHMARK.md) · [Обновление](docs/UPGRADING.md) · [Компоненты и лицензии](docs/COMPONENTS.ru.md).

## Сборка из исходников

Требуются Node.js 24+, npm и Edge или Chrome (для Windows-сборки дополнительно Inno Setup 6 и файл `LICENSE` комплектного Node.js).

```sh
npm ci --ignore-scripts
npm run verify:public
npm run test:base
npm run build:all
npm run build:demo
```

Сборка установщика и архивов для Windows:

```sh
npm run build:exe
npm run release:windows
```

## Лицензия

Проект распространяется под [лицензией MIT](LICENSE). Готовые сборки включают сторонние компоненты под собственными лицензиями — в частности `web-ifc` (**MPL-2.0**) и Node.js 24 в Windows-пакетах. См. `THIRD-PARTY-NOTICES.txt` и [docs/COMPONENTS.ru.md](docs/COMPONENTS.ru.md).

Tectum 3D — независимый open-source проект, не аффилированный с Autodesk (Navisworks), AVEVA (PDMS/E3D), Microsoft (Excel, Windows) или Metabase.

[История изменений](CHANGELOG.md) · [Участие в разработке](CONTRIBUTING.md) · [Кодекс поведения](CODE_OF_CONDUCT.md) · [Безопасность](SECURITY.md)
