import {createHash} from 'node:crypto';
import {readFile,mkdir,rename,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {canonical} from '../../../packages/creative-project/src/canonical.ts';
import {parseAuthoringJson} from '../../../packages/creative-project/src/strict-json.ts';
import {check} from './document.mjs';
import {withProjectFileLock} from '../editor-state.mjs';
import {assertStorePath} from './store-path.mjs';
import {
 VARIANTS_FORMAT,
 LANGUAGE_PATTERN,
 emptyVariantStore,
 visibleStringVariables,
 extractLocalizableStrings,
 validateVariantStore,
 assertVariantStore,
 materializeVariant,
 createLocaleVariant,
 createPresetOverlay,
} from './variants-core.mjs';

export {
 VARIANTS_FORMAT,
 LANGUAGE_PATTERN,
 emptyVariantStore,
 visibleStringVariables,
 extractLocalizableStrings,
 validateVariantStore,
 assertVariantStore,
 materializeVariant,
 createLocaleVariant,
 createPresetOverlay,
};

export const variantStoreHash=store=>'sha256:'+createHash('sha256').update(canonical(store)).digest('hex');
export const variantsPath=projectRoot=>resolve(projectRoot,'variants.json');

export async function readVariants(projectRoot,baseProject){
 await assertStorePath(projectRoot);
 const path=variantsPath(projectRoot);
 await assertStorePath(path);
 let store;
 try{store=parseAuthoringJson(await readFile(path,'utf8'));}catch(error){if(error.code==='ENOENT')return emptyVariantStore();throw error;}
 assertVariantStore(store,baseProject,{failOnOrphans:false,failOnIncomplete:false});
 return store;
}

export async function updateVariants(projectRoot,baseProject,expectedRevision,update){
 await assertStorePath(projectRoot);
 const path=variantsPath(projectRoot);
 await assertStorePath(path);
 return withProjectFileLock(path+'.lock',async()=>{
  const current=await readVariants(projectRoot,baseProject);
  check(expectedRevision===undefined||current.revision===expectedRevision,'E_NATIVE_STALE');
  const variants=update(globalThis.structuredClone(current))??current;
  const next={format:VARIANTS_FORMAT,revision:current.revision+1,variants:variants.variants??variants};
  assertVariantStore(next,baseProject,{failOnOrphans:false,failOnIncomplete:true});
  await mkdir(projectRoot,{recursive:true});
  const temporary=path+'.'+createHash('sha256').update(JSON.stringify(next)+Math.random()).digest('hex').slice(0,16)+'.tmp';
  try{await writeFile(temporary,JSON.stringify(next),{flag:'wx'});await rename(temporary,path);}finally{await rm(temporary,{force:true});}
  return next;
 });
}
