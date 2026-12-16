import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';

const dataDir = new URL('../../data/', import.meta.url);

export const demoClasses = {
  IfcValve: ['Клапаны', '01 Трубопроводные системы', 'Трубопроводы'],
  IfcPipeSegment: ['Участки труб', '01 Трубопроводные системы', 'Трубопроводы'],
  IfcPipeFitting: ['Фитинги', '01 Трубопроводные системы', 'Трубопроводы'],
  IfcBuildingElementProxy: ['Оборудование и прочие элементы', '02 Оборудование', 'Оборудование'],
  IfcElectricDistributionBoard: ['Электрощиты', '03 Электроснабжение', 'Электрика'],
  IfcLightFixture: ['Светильники', '03 Электроснабжение', 'Электрика'],
  IfcCableCarrierSegment: ['Кабельные каналы', '03 Электроснабжение', 'Электрика'],
  IfcMember: ['Опоры и каркасы', '04 Конструкции', 'Конструкции'],
  IfcRailing: ['Ограждения', '04 Конструкции', 'Конструкции'],
  IfcWall: ['Стены', '04 Конструкции', 'Конструкции'],
  IfcSlab: ['Перекрытия', '04 Конструкции', 'Конструкции'],
  IfcFooting: ['Фундаменты и ступени', '04 Конструкции', 'Конструкции']
};

export function loadDemoSeedData() {
  const tags = parse(readFileSync(new URL('tags.csv', dataDir), 'utf8'), {
    columns: true, bom: true, skip_empty_lines: true
  });
  const scanProperties = JSON.parse(readFileSync(new URL('scan-properties.json', dataDir), 'utf8'));
  return { tags, scanProperties, classes: demoClasses };
}
