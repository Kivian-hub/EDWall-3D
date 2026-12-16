**Русский** · [English](README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="src/brand/kladis-dark.svg">
  <img src="src/brand/kladis-light.svg" alt="Kladis 3D" width="300">
</picture>

# Kladis 3D

**Офлайн-связывание 3D BIM/CAD (IFC, Navisworks NWD/NWC, AVEVA RVM+ATT) ↔ ведомостями оборудования с происхождением значений до ячейки плюс самостоятельные JavaScript-парсеры без зависимостей.**

[**Живое демо**](https://kladis-eng.github.io/kladis-3d/) · [**GitHub Releases**](https://github.com/kladis-eng/kladis-3d/releases) · [Быстрый старт](docs/QUICKSTART.md) · [Отдельные парсеры](#отдельные-javascript-парсеры) · [Принципы проектирования](docs/DESIGN_PRINCIPLES.ru.md)

[![CI](https://github.com/kladis-eng/kladis-3d/actions/workflows/check.yml/badge.svg)](https://github.com/kladis-eng/kladis-3d/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >=24](https://img.shields.io/badge/node-%3E%3D24-339933)](#сборка-из-исходников)
[![Network: zero internet](https://img.shields.io/badge/network-zero%20internet-10232c)](docs/LOCAL_NETWORK.ru.md)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-open-1f883d)](https://kladis-eng.github.io/kladis-3d/)

![Живое демо Kladis 3D — синтетическая насосная станция со связанными значениями ведомости](docs/images/overview-ru.png)

**Kladis 3D 0.1-beta даёт две вещи:**

- **Самостоятельные JavaScript-парсеры.** [`@kladis/nwd-parser`](packages/nwd-parser/README.md) читает файлы Navisworks `.nwd`/`.nwc` (DbCache), а [`@kladis/rvm-parser`](packages/rvm-parser/README.md) — AVEVA `.rvm` + `.att`. Оба пакета под лицензией MIT, без runtime-зависимостей, с объявлениями TypeScript; работают в Node.js и Web Worker без установки CAD и облачной конвертации.
- **Прозрачная связь 3D ↔ ведомостей.** Точная идентичность тега, группы **Связано / Требует проверки / Без 3D**, источник для каждой ячейки и конфликты, которые остаются видимыми, а не решаются порядком импорта. В синтетическом демо две работы дают **100 + 200 = 300**. Всё доступно как один автономный HTML-файл и как однофайловый установщик Windows.

## Попробовать

| Начните с | Что получите |
| --- | --- |
| **[Установщик Desktop (рекомендуется)](https://github.com/kladis-eng/kladis-3d/releases/download/v0.1-beta/Kladis-3D-0.1-beta-Setup.exe)** · `Kladis-3D-0.1-beta-Setup.exe` | Windows x64. Один клик — не нужно распаковывать ZIP; права администратора не требуются (по умолчанию установка для текущего пользователя). Ярлык в меню «Пуск»; проекты остаются в `%LOCALAPPDATA%\Kladis3D\data` при обновлении и удалении. Неподписанная бета. |
| **[Portable HTML](https://github.com/kladis-eng/kladis-3d/releases/download/v0.1-beta/Kladis-3D-0.1-beta-Portable.zip)** · `Kladis-3D-0.1-beta-Portable.zip` | Распакуйте и откройте `Kladis3D.html` в Edge или Chrome. Без установки и сети; проект хранится в выбранной папке, доступен офлайн-кэш геометрии P3DM, работает экспорт проверенных витрин данных. |
| **[Живое демо](https://kladis-eng.github.io/kladis-3d/)** | Без установки. Синтетическая насосная станция с кейсами конфликта значений и проверки; перетащенные файлы разбираются локально. |
| **Отдельные парсеры** | `npm install @kladis/nwd-parser @kladis/rvm-parser`. См. [использование и API](#отдельные-javascript-парсеры). |

**ИТ-развёртывание и изолированные сети:** `Kladis-3D-0.1-beta-Windows-x64.zip` — полный комплект для Windows x64 со встроенным Node.js 24. Перед использованием сверьте `SHA256SUMS.txt` из того же GitHub Release.

В синтетическом демо (генерируется командой `npm run demo`) откройте `Demo-Project/registry/register-en.xlsx` (лист **Register**, строка заголовков 2, столбец тега **Tag**), затем `site-update.csv`. Откройте **V3_NE_HI → Источники значений**, сравните `Ready` и `In progress`; две работы дают **100 + 200 = 300**. В отдельном пустом проекте `examples/review.ifc` + `examples/review.csv` показывают точное и спорное совпадения.

## Визуальный обзор

![Проход по Kladis 3D — поиск тега, подсветка в 3D, карточка нескольких источников и инструменты сцены](docs/images/demo-walkthrough.gif)

| Предпросмотр импорта (Связано / Требует проверки / Без 3D) | Источники значений и разрешение конфликта |
| :---: | :---: |
| ![Предпросмотр импорта Excel с тремя группами](docs/images/linking-review-en.png) | ![Карточка объекта с конфликтующими источниками и ссылками](docs/images/conflict-origins-en.png) |
| **Тёмная тема и инструменты 3D (сечение)** | **Русский интерфейс (те же данные)** |
| ![Тёмная тема с сечением и инструментами 3D](docs/images/tools-dark-en.png) | ![Русский интерфейс того же синтетического демо](docs/images/overview-ru.png) |

## Отдельные JavaScript-парсеры

Два парсера — отдельные npm-пакеты под MIT с объявлениями TypeScript, без runtime-зависимостей и с примерами для Three.js. Они работают в Node.js 24+, браузерах и Web Workers.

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

- [@kladis/nwd-parser](packages/nwd-parser/README.md) — строгий DbCache Navisworks `.nwd`/`.nwc`: иерархия, GUID, трансформации, геометрия, материалы, потоковый `ModelSource`, ограниченное декодирование.
- [@kladis/rvm-parser](packages/rvm-parser/README.md) — AVEVA PDMS/E3D `.rvm` (бинарный и ASCII) и атрибуты `.att`; все 11 видов примитивов.

## Основные возможности 0.1-beta

- **IFC2x3/IFC4** через `web-ifc` (WASM): федеративные слои, свойства, аудит ревизий и gzip-кэш геометрии P3DM.
- **Navisworks NWD/NWC**: иерархия, трансформации, свойства и подтверждённые привязки тегов; потоковая загрузка веток по требованию с безопасным пределом 5 млн треугольников по умолчанию и явным выбором предела 10 млн.
- **AVEVA RVM+ATT**: детерминированные GUID и импорт парных атрибутов.
- **Точная идентичность тега** (регистр, пунктуация и ведущие нули значимы), ручная проверка спорных кандидатов, неизменяемые источники значений и выбор «предпочесть этот источник» для каждого поля.
- **Наборы, инструменты 3D и документы**: «Сохранить в набор», сечение, линейка, рамка выделения, «Изолировать»/«Скрыть», сохранённые виды, PNG-снимки, индексация PDF/DOCX по коду тега, нечёткий поиск, `Ctrl+K` и запросы по правилам на EN/RU.
- **Portable HTML**: хранение проекта в выбранной папке (OPFS или режим памяти там, где нет доступа к папке), недавние папки проектов, переиспользуемый кэш геометрии P3DM и экспорт проверенных витрин данных.
- **Desktop**: локальный сервер по умолчанию слушает `127.0.0.1`; необязательный доступ с телефона по частной Wi-Fi и необязательные источники PostgreSQL остаются в локальной инфраструктуре.

## Совместимость и известные ограничения

Парсеры — строгие читатели: повреждённый, усечённый или неподдерживаемый файл вызывает ошибку и никогда не показывается как пустая модель. Ниже описано то, что проверяют тесты репозитория, а не независимая сертификация каждого выпуска CAD.

| Формат | Что поддерживается в 0.1-beta | Известные ограничения |
| --- | --- | --- |
| Navisworks `.nwd` / `.nwc` | Строгий контейнер DbCache: иерархия, GUID, фрагменты/позы, трансформации, геометрия, материалы и пересчёт единиц Revit. Проверено на одной нативной фикстуре NWC и синтетических записях DbCache. | Покрытие всех выпусков Navisworks независимо не сертифицировано. `.nwf` распознаётся, но внешние ссылки не разрешаются — экспортируйте самодостаточный NWD или IFC. Метаданные `parseNwd()` содержат только path/class/text; полные вкладки свойств доступны через низкоуровневый API чтения. UV и текстуры не экспортируются. Только чтение. |
| AVEVA `.rvm` + `.att` | Бинарный и ASCII RVM; `.att` в UTF-8, UTF-16 с BOM или Windows-1251; связывание атрибутов по полному пути, суффиксу или имени; все 11 видов примитивов; отверстия в группах граней. Проверено на синтетических бинарных и ASCII-фикстурах. | Изогнутые примитивы тесселируются приближённо; разрешение задаёт `circleSegments` (по умолчанию 16), это не точные B-rep поверхности. Текстуры и внешние ссылки не читаются. Покрытие выпусков PDMS/E3D независимо не сертифицировано. Только чтение. |

Ограничения приложения и поставки в 0.1-beta:

- **Неподписанный установщик и бинарники Windows:** сверьте `SHA256SUMS.txt`; SmartScreen может предупредить — тогда используйте Portable HTML.
- **Схема 25:** сделайте копию проекта схемы 1–24 до открытия; старые сборки схемы 25 не откроют.
- **Браузеры для Portable:** чтение и запись папки требуют Edge или Chrome. Firefox/Safari используют постоянное хранилище браузера (OPFS), если оно доступно; иначе переходят в режим памяти — выгрузите ZIP-копию до закрытия вкладки.
- **Многопользовательские хосты (RDS/Citrix/VDI):** используйте только Portable HTML; `127.0.0.1` общий для сессий ОС.
- **Интеграция с Metabase — бета:** отдельный вопрос проекта и локальный HTTPS-прокси. Не публикуйте просмотрщик и Desktop в интернет.
- **Navisworks NWF** с внешними ссылками сначала экспортируйте в самодостаточный NWD или IFC.
- **Локальный ИИ доступен только в Desktop:** он работает в потоке Node.js worker внутри серверного процесса Desktop, но не в Portable HTML и не в Live Demo.
- **Автосохранение Portable выгружает снимки SQLite в Web Worker:** каталог остаётся синхронным в основном потоке и повторяет свои SQL-записи в соединении `sql.js` внутри worker; там выполняются `PRAGMA quick_check` и полный экспорт снимка. Если worker недоступен, экспорт возвращается в основной поток. Зеркало держит вторую копию базы в памяти; заморозка на проектах 30–100 МБ пока не измерялась.
- **Пределы треугольников NWD — это предохранители:** предел 5 млн по умолчанию или 10 млн по явному выбору не гарантирует, что любая модель такого размера поместится во вкладку браузера. Крупные производственные модели здесь не измерялись; измеренные синтетические фикстуры описаны в [BENCHMARK.md](docs/BENCHMARK.md).

## Экспериментальные и расширенные модули

Эти модули есть в 0.1-beta, но не входят в стабильное ядро. Их руководства описывают ограничения.

- **Metabase 3D Viewer (бета)** — связывает модель с записями и сохранёнными выборками Metabase в рамках прав Metabase; поддерживает версионные витрины данных и 3D-ссылки. [Настройка и ограничения](docs/METABASE.ru.md).
- **Адаптер классов Soma** — необязательный импорт пакета обмена Soma 1.0.0 (профиль `Kladis`) и сопоставление требований класса с полями проекта. Это адаптер проектной схемы, а не общеотраслевой стандарт; сетевых подключений он не делает. [Адаптер Soma](docs/SOMA.ru.md).
- **16 выбираемых тем** — в диалоге тем также есть системный вариант.
- **Необязательный локальный ИИ-поиск** — поиск по правилам работает без модели; необязательная модель Qwen3-0.6B ONNX работает в локальном потоке Node.js worker внутри сервера Desktop и не входит в Portable HTML и Live Demo. [Локальный ИИ](docs/LOCAL_AI.ru.md).

![Просмотрщик Metabase 3D с подсветкой V3_NE_HI и кубом контекста 20 м](docs/images/metabase-viewer-en.png)

## Экосистема Kladis

| Проект | Назначение | Репозиторий |
| --- | --- | --- |
| **Kladis 3D** (`kladis-3d`) | Связывание 3D с ведомостями офлайн, парсеры и просмотрщик | [kladis-eng/kladis-3d](https://github.com/kladis-eng/kladis-3d) — этот репозиторий |
| **Kladis Soma** (`soma`) | Управление моделью данных проекта / ISM | [kladis-eng/soma](https://github.com/kladis-eng/soma) — планируемый репозиторий организации |
| **Kladis Agent** (`agent`) | Локальный ИИ-агент | [kladis-eng/agent](https://github.com/kladis-eng/agent) — планируемый репозиторий организации |

Автоматические доказательства приёмки и открытые условия: [запись о приёмке 0.1-beta](docs/ACCEPTANCE-0.1-beta.md).

## Принципы проектирования и редакции

У Kladis 3D три редакции — **Desktop**, **Portable HTML** и **Metabase 3D Viewer** — и разрешённое владельцем статическое **Live Demo**, которое не является четвёртой редакцией. [Принципы проектирования](docs/DESIGN_PRINCIPLES.ru.md) и полная [конституция проекта](docs/CONCEPT.ru.md) описывают общие правила: одинаковые данные и настройки должны давать одинаковые связи, значения, происхождение и итоги. Live Demo и Portable не требуют сервера; [Локальная сеть](docs/LOCAL_NETWORK.ru.md) описывает корпоративный allowlist имён и проверку TLS.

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
npm run verify:identity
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
- **Собранные релизы:** `Kladis3D.html` и Windows-пакеты включают сторонние компоненты под их лицензиями — в частности `web-ifc` (**MPL-2.0**, [соответствующий исходный код](https://github.com/ThatOpen/engine_web-ifc/tree/43189a7d65cd6e471d3fb674939dd1844ee46ac6)) и встроенный Node.js в Windows-пакетах. Полные уведомления — в `THIRD-PARTY-NOTICES.txt`.
- **Товарные знаки:** Kladis 3D — независимый open-source проект; он не аффилирован с Autodesk (Navisworks), AVEVA (PDMS/E3D), Microsoft (Excel, Windows) и Metabase, не одобрен и не спонсируется ими.

[Участие](CONTRIBUTING.md) · [Кодекс поведения](CODE_OF_CONDUCT.md) · [Изменения](CHANGELOG.md) · [Безопасность](SECURITY.md) · [Лицензия](LICENSE) · [Принципы](docs/DESIGN_PRINCIPLES.ru.md) · [Конституция](docs/CONCEPT.ru.md)