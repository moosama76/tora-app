import {isDeepStrictEqual} from 'node:util';
import {check,references} from './document.mjs';

export const nativeCollections=['scenes','components','variables','gameplay','events','eventBindings','assets'];
const mutableCollections=['components','variables','gameplay','events','eventBindings'];

export function nativeRecordRefs(record){
 const refs=[...references(record)];
 if(record?.parentId)refs.push(record.parentId);
 if(record?.contract==='native.text.v1'&&typeof record.parameters?.text==='string'){
  for(const match of record.parameters.text.matchAll(/\{\{([a-z0-9_.-]+)\}\}/g))refs.push(match[1]);
 }
 return refs;
}

export function changedNativeRecords(before,after){
 const ids=new Set(nativeCollections.flatMap(collection=>[...before[collection],...after[collection]].map(record=>record.id)));
 const changed=[...ids].filter(id=>{
  const find=project=>nativeCollections.flatMap(collection=>project[collection]).find(record=>record.id===id);
  return !isDeepStrictEqual(find(before),find(after));
 });
 if(!isDeepStrictEqual(before.base,after.base))changed.push('$project.base');
 return changed;
}

export function outsideNativeScope(before,after,changed,scope,allowCreates=false,createScope=scope){
 const authorized=new Set(scope);
 if(!allowCreates)return changed.filter(id=>!authorized.has(id));
 const createAuthorized=new Set(createScope);
 const existingAll=new Set(nativeCollections.flatMap(collection=>before[collection].map(record=>record.id)));
 const existingMutable=new Set(mutableCollections.flatMap(collection=>before[collection].map(record=>record.id)));
 const previewById=new Map(nativeCollections.flatMap(collection=>after[collection].map(record=>[record.id,record])));
 return changed.filter(id=>{
  if(authorized.has(id))return false;
  if(id==='$project.base'||existingAll.has(id))return true;
  const record=previewById.get(id);
  if(!record)return true;
  return nativeRecordRefs(record).some(ref=>existingMutable.has(ref)&&!createAuthorized.has(ref));
 });
}

export function assertNativeScope(before,after,changed,scope,allowCreates=false,createScope=scope){
 const outside=outsideNativeScope(before,after,changed,scope,allowCreates,createScope);
 check(outside.length===0,'E_REVIEW_OUTSIDE_SCOPE',{outsideScope:outside});
}
