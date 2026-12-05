import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath,URL} from 'node:url';
import {check,exact,identifier} from './document.mjs';
import {registerSource} from './assets.mjs';
import {validateAssetPolicy} from './asset-policy.mjs';
import {loadCatalog} from './catalog-cache.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
export async function catalogAudio(){return (await loadCatalog()).audioFiles;}

export async function stageAudio(service,id,imports,{optimize}={}){
 check(Array.isArray(imports)&&imports.length<=8,'E_REVIEW_IMPORT');
 if(!imports.length)return [];
 const catalog=await catalogAudio(),operations=[];
 for(const item of imports){
  check(exact(item,['catalogId','assetId'])&&identifier(item.assetId),'E_REVIEW_IMPORT');
  const choice=catalog.find(cue=>cue.catalogId===item.catalogId);
  check(choice,'E_REVIEW_IMPORT');
  const {source,file}=choice;
  const provenance={origin:'third-party-free',sourceId:source.id,sourceFile:file.path,sourceHash:file.sha256,author:source.author,license:source.license,sourceUrl:source.sourceUrl,styleFamily:source.styleFamily};
  const data=(await readFile(resolve(root,file.file))).toString('base64');
  const receipt=validateAssetPolicy({mime:file.mime,data,provenance},{role:'audio'});
  const rights=[source.author+', '+source.license+'. '+source.sourceUrl,receipt.attribution].filter(Boolean).join('\n');
  const asset=await registerSource(resolve(service.store.root,id),{id:item.assetId,mime:file.mime,data,rights,...(optimize?{optimize}:{})});
  const record={...asset};delete record.optimization;
  operations.push({kind:'registerAsset',asset:{...record,provenance:JSON.stringify(receipt)}});
 }
 return operations;
}
