import {Buffer} from 'node:buffer';
import {assertStorePath} from './store-path.mjs';
import {mkdir,mkdtemp,writeFile,readFile,rename,rm,rmdir,access} from 'node:fs/promises';
import {resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID,createHash} from 'node:crypto';
import {projectBundle,readProjectBundle} from './project-bundle.mjs';
import {lowerAssets,storeVerifiedDeliveryAsset} from './assets.mjs';
import {saveRevisionLineage} from './asset-lineage.mjs';
import {resolveNativeTool} from './native-bin.mjs';
import {IS_SOURCE_CHECKOUT,PACKAGE_ROOT} from '../runtime-paths.mjs';
import {readVariants,variantsPath} from './variants.mjs';
import {withProjectFileLock} from '../editor-state.mjs';
const run=promisify(execFile);
export async function exportProjectFile(service,id,revisionId){const current=await service.read(id,revisionId),projectRoot=resolve(service.store.root,id),assets=await lowerAssets(projectRoot,current.project.assets),variants=await withProjectFileLock(variantsPath(projectRoot)+'.lock',()=>readVariants(projectRoot,current.project));return projectBundle(current.project,Object.fromEntries(assets.map(a=>[a.hash,a.data])),variants);}
export async function importProjectFile(service,text,{copy=false}={}){
 await assertStorePath(service.store.root);await mkdir(service.store.root,{recursive:true});const stage=await mkdtemp(resolve(service.store.root,'.import-'));let reserved;
 try{
 const decodeImage=async(bytes,mime)=>{let tool=resolveNativeTool('inspect');if(!tool&&IS_SOURCE_CHECKOUT){await run('cargo',['build','--locked','-p','playable-cli'],{cwd:PACKAGE_ROOT});tool=resolveNativeTool('inspect');}if(!tool)throw Error('E_NATIVE_BIN_UNAVAILABLE');await writeFile(resolve(stage,'image'),bytes);const result=JSON.parse((await run(tool.command,[...tool.prefixArgs,stage,'image'],{timeout:10000})).stdout)[0];if(result.source_mime!==mime)throw Error('E_NATIVE_ASSET_MIME');};
 const bundle=await readProjectBundle(text,{decodeImage});if(copy)bundle.project.projectId=bundle.project.projectId.slice(0,32)+'-import-'+randomUUID().slice(0,8);const id=bundle.project.projectId,target=resolve(service.store.root,id);
 const journal=resolve(service.history.directory,createHash('sha256').update(service.store.root+'\0'+id).digest('hex')+'.json');try{await access(journal);throw Error('E_PROJECT_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}
 const folder=resolve(stage,id);await mkdir(folder);await mkdir(resolve(folder,'revisions'));await writeFile(resolve(folder,'workspace.json'),JSON.stringify({format:'tora-local-workspace-1',id,kind:'native-scene',status:'DRAFT',activeRevision:'initial'}));for(const asset of bundle.project.assets)await storeVerifiedDeliveryAsset(folder,{...asset,bytes:Buffer.from(bundle.assets[asset.hash],'base64'),expectedHash:asset.hash});await saveRevisionLineage(folder,bundle.project,null);await writeFile(resolve(folder,'project.json'),JSON.stringify(bundle.project));if(bundle.variants)await writeFile(resolve(folder,'variants.json'),JSON.stringify(bundle.variants),{flag:'wx'});
 // Reserving the ID prevents concurrent creators from being overwritten.
 try{await mkdir(target);reserved=target;}catch(e){if(e.code==='EEXIST')throw Error('E_PROJECT_EXISTS',{cause:e});throw e;}await rename(folder,target);reserved=undefined;return {status:'IMPORTED',projectId:id,accepted:false};
 }finally{if(reserved)await rmdir(reserved);await rm(stage,{recursive:true,force:true});}
}
export async function importProjectPath(service,file,options){const {stat}=await import('node:fs/promises');if((await stat(file)).size>64*1024*1024)throw Error('E_BUNDLE_SIZE');return importProjectFile(service,await readFile(file,'utf8'),options);}
