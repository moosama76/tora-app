import {randomUUID} from 'node:crypto';
import {mkdir,rename,rm,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {check} from './document.mjs';
import {safeFile} from './assets.mjs';
import {assertStorePath} from './store-path.mjs';

async function load(root){
 const path=resolve(root,'sources/assets/lineage.json');
 try{
  const ledger=JSON.parse((await safeFile(path)).toString());
  check(ledger.format==='tora-asset-lineage-1'&&ledger.revisions&&typeof ledger.revisions==='object','E_ASSET_LINEAGE');
  return ledger;
 }catch(error){
  if(error.code!=='ENOENT')throw error;
  return {format:'tora-asset-lineage-1',revisions:{}};
 }
}

export async function readRevisionLineage(root,revisionId){
 const ledger=await load(root);
 return ledger.revisions[revisionId]??{};
}

// The caller holds the project journal lock, or owns an unpublished import directory.
export async function saveRevisionLineage(root,project,parentRevisionId,registered=[]){
 const ledger=await load(root);
 const parent=ledger.revisions[parentRevisionId]??{};
 const uploads=new Map(registered.map(asset=>[asset.id,asset]));
 const entries=Object.create(null);
 for(const asset of project.assets){
  const upload=uploads.get(asset.id);
  const receipt=upload?.optimization;
  if(upload&&receipt?.originalHash){
   check(upload.hash===asset.hash,'E_ASSET_LINEAGE');
   const {originalHash,originalMime,originalBytes,dependencyManifestHash,options,...facts}=receipt;
   entries[asset.id]={deliveryHash:asset.hash,originalHash,originalMime,originalBytes,
    ...(dependencyManifestHash?{dependencyManifestHash}:{}),options:options??{mode:receipt.mode},
    receipt:facts,masterAvailable:true};
  }else if(!upload&&parent[asset.id]?.deliveryHash===asset.hash){
   entries[asset.id]=parent[asset.id];
  }else{
   entries[asset.id]={deliveryHash:asset.hash,masterAvailable:false};
  }
 }
 ledger.revisions[project.revisionId]=entries;
 const path=resolve(root,'sources/assets/lineage.json');
 await assertStorePath(path);await mkdir(dirname(path),{recursive:true});
 const temp=path+'.'+randomUUID();
 try{
  await writeFile(temp,JSON.stringify(ledger),{flag:'wx'});
  await rename(temp,path);
 }finally{await rm(temp,{force:true});}
}
