export const ruleFields = {
  category: 'Класс', module: 'Модуль', status: 'Статус',
  pbs: 'PBS', discipline: 'Дисциплина', geometry: 'Геометрия', text: 'Текст',
  code: 'Код тега', displayName: 'Название', ifcName: 'Имя в модели',
  ifcClass: 'Класс в модели', storey: 'Уровень'
};

export const searchFacetFields = ['category', 'module', 'status', 'discipline', 'pbs', 'storey', 'geometry'];
export const geometryFacetLabels = { linked: 'С 3D', missing: 'Без 3D' };

export const ruleOperators = {
  eq: 'равно',
  contains: 'содержит',
  neq: 'не равно'
};
