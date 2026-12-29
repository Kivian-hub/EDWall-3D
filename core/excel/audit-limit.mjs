import { TagSetError } from '../catalog/tag-sets.mjs';
import { formatTranslation } from '../../src/locale-core.js';

export function checkAuditSize(count,language){
  const limit=20000;
  if(count>limit)throw new TagSetError(413,formatTranslation('audit.exportLimit',language,{count,limit}));
}
