# Kladis 3D • Local benchmark

On 16 December 2026 the Windows x64 beta candidate ran on an AMD Ryzen 5 7500F with Node.js 24.21.0 and Edge 159.0.4402.55. The demo is generated from scratch with 130 IFC products, including eight valves. The scene initially displays 128 products because the slab and wall are hidden.

| Operation | Five runs in milliseconds | Median |
| --- | --- | --- |
| Desktop navigation to load message and visible canvas | 718, 389, 380, 374, 371 | 380 ms |
| Open Portable HTML to the project picker | 335, 331, 328, 343, 342 | 335 ms |
| Enter `V3_NE_HI`, select it and wait for highlight confirmation | 98, 142, 99, 98, 95 | 98 ms |

To reproduce, build with `npm run build:all`, then run `npm run benchmark`. The script opens a disposable project and five fresh browser contexts per mode in one browser at 1440 × 900. Server startup is excluded. Server and OS caches may be warm. Portable is offline. Timings include browser automation. They do not estimate production model capacity or performance on other devices.

The Portable browser suite additionally reproduces a dense scene using 2,400 IFC copies. It checks visible element and WebGL draw counts. Results on this machine included 2,528 visible products and 16 draw calls during orbit. The test uses repeated geometry, so these figures cannot predict the cost of 2,528 different meshes.

---

## Локальные замеры (RU)

16 декабря 2026 года на AMD Ryzen 5 7500F с Node.js 24.21.0 и Edge 159.0.4402.55 измерена воспроизводимая синтетическая демо-модель (130 элементов IFC, включая 8 клапанов; на старте видны 128 объектов, перекрытие и стена скрыты):

| Операция | Пять прогонов, мс | Медиана |
| --- | --- | --- |
| Открытие Desktop до сообщения о загрузке и видимого 3D-холста | 718, 389, 380, 374, 371 | 380 мс |
| Открытие автономного `Kladis3D.html` до выбора проекта | 335, 331, 328, 343, 342 | 335 мс |
| Поиск `V3_NE_HI`, выбор тега и подтверждение подсветки | 98, 142, 99, 98, 95 | 98 мс |

### Как повторить

После сборки (`npm run build:all`) запустите `npm run benchmark`. Скрипт создаёт временную копию проекта и открывает по пять чистых контекстов браузера на каждый режим в окне 1440 × 900. Время старта сервера не включено, Portable проверяется без сети. Это локальные замеры на синтетической модели; время загрузки крупных производственных IFC и NWD следует проверять отдельно. В наборе тестов Portable также проверяется плотная сцена из 2 400 копий геометрии (2 528 видимых объектов, 16 вызовов отрисовки WebGL на кадр при вращении).
