// Product-specific next step for Navisworks files that the built-in parser
// cannot read. This guidance belongs to the application, not to the parser
// package; en.json maps this source phrase to English for the default UI.
export const NAVISWORKS_CONVERSION_HINT =
  'Встроенный парсер не смог прочитать эту модель Navisworks (например, NWF со ссылками или неподдерживаемая версия формата). ' +
  'Конвертируйте файл в IFC конвертером NwcIO: в серверном режиме положите конвертер в папку runtime\\nwcio (или задайте NWCIO_PATH); ' +
  'в portable-режиме перетащите файл на «Конвертер NWD\\Конвертировать.cmd» из папки релиза ' +
  'и добавьте полученный .ifc в проект.';
