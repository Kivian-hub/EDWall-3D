import {formatTranslation,LOCALES} from '../../src/locale-core.js';

// The publication, its keys and the original comparison remain untouched.
// Use names from the same edition as the value being described.
export const generatedKey = value => typeof value==='string' &&
  /(?:^|[/:])[a-f0-9]{32}(?:[a-f0-9]{32})?(?:$|[/:])/i.test(value);

export function publicationLabels(data,language){
  const indices=new Map();
  const t=(key,vars)=>formatTranslation(key,language,vars);
  const fallback=t('somaCard.notSet');
  function name(table,id){
    if(id==null || id==='@unassigned')return fallback;
    if(!indices.has(table))indices.set(table,new Map((data?.[table]||[]).map(r=>[r.id,r])));
    const row=indices.get(table).get(id);
    const label=row?.name || row?.symbol || row?.code || id;
    return generatedKey(label)?t('somaTable.'+table):label;
  }
  const targets={class_id:'Classes',assigned_at_id:'Classes',attribute_id:'Attributes',rule_id:'Rules',
    unit_id:'Units',layer_id:'Layers',base_layer_id:'Layers',list_id:'Lists',stage_id:'Stages',
    source_id:'Sources',discipline_id:'Disciplines',document_id:'Classes',block_id:'Blocks'};
  function value(key,item){
    if(item==null)return fallback;
    if(Object.hasOwn(targets,key))return name(targets[key],item);
    if(key==='state'&&['required','optional','notApplicable','undetermined'].includes(item))return t('somaCard.'+item);
    if(typeof item==='boolean')return t(item?'somaRead.yes':'somaRead.no');
    if(key==='checksum'||key==='constraints'||generatedKey(item)||/^\s*[\[{]/.test(String(item)))return null;
    return String(item);
  }
  return {name,value};
}

export function readableChanges(language,before,after){
  const old=publicationLabels(before,language),next=publicationLabels(after,language);
  const t=(key,vars)=>formatTranslation(key,language,vars);
  return (table,prev,row,fields)=>{
    const caption=[row.name,row.code,row.class_id&&next.name('Classes',row.class_id),
      row.attribute_id&&next.name('Attributes',row.attribute_id),row.stage_id&&next.name('Stages',row.stage_id)]
      .filter(label=>label&&!generatedKey(label));
    if(!caption.length&&table==='Sources'&&row.id==='project')caption.push(t('somaTable.StandardSnapshot'));
    else if(!caption.length&&row.id&&!generatedKey(row.id))caption.push(row.id);
    return {label:[...new Set(caption)].join(' · '),lines:fields.map(k=>{
      const a=old.value(k,prev[k]),b=next.value(k,row[k]);
      const label=t('somaField.'+k);
      return a===null||b===null||a===b ? t('somaRead.changed',{label}):label+' · '+a+' → '+b;
    })};
  };
}

export function readingError(key,language,vars={}){
  const t=(id,values)=>formatTranslation(id,language,values);
  const field=k=>Object.hasOwn(LOCALES.en,'somaField.'+k)?t('somaField.'+k):t('somaRead.unknown');
  const fields=v=>v?.split(', ').map(field).join(', ');
  const name=vars.name && t('somaTable.'+vars.name);
  const where=vars.where?.split(' · ');
  if(where)where.push(field(where.pop()));
  const category={
    dialect:'rule',length:'rule',expression:'rule',maskRow:'rule',positions:'rule',maskPositions:'rule',
    maskInheritance:'rule',snapshotChunks:'publication',snapshotContent:'publication',snapshotIdentity:'publication',
    target:'target',role:'target',unknown:'target',ref:'target',packageId:'mixed',schema:'schema',mismatch:'schema'
  }[key] || key;
  if(Object.hasOwn(LOCALES.en,'somaRead.'+category))return t('somaRead.'+category,{
    ...vars,name,where:where?.join(' · '),fields:fields(vars.fields),at:vars.at||vars.loc
  });
  return t('somaValidation.'+key,{...vars,name});
}
