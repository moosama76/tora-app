import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readdir,rename,rm,stat,writeFile} from 'node:fs/promises';
import {isAbsolute,relative,resolve} from 'node:path';
import {canonical,projectContent} from '../../../packages/creative-project/src/canonical.ts';
import {safeFile} from './assets.mjs';
import {assertStorePath} from './store-path.mjs';

const digest=value=>'sha256:'+createHash('sha256').update(value).digest('hex');
export const VERIFICATION_CACHE_VERSION='tora-verify-cache-1';
export function buildCacheKey({project,target,runtimeHash,fitPolicyKey='standard',deliveredAssetHashes=project.assets.map(asset=>asset.hash)}){
 return digest(canonical({format:'tora-build-cache-2',revisionId:project.revisionId,contentHash:digest('tora-v2-hash/1\ndocument-content\n'+canonical(projectContent(project))),target,runtimeHash,fitPolicyKey,deliveredAssetHashes}));
}
export class NativeBuildCache{
 constructor({maxEntries=64}={}){
  if(!Number.isSafeInteger(maxEntries)||maxEntries<1)throw Error('E_NATIVE_CACHE_ARGUMENT');
  this.maxEntries=maxEntries;this.entries=new Map();this.inFlight=new Map();this.counters={hits:0,misses:0,inFlightDedupes:0};
 }
 peek(key){
  if(!this.entries.has(key))return null;
  return {...this.entries.get(key),cacheHit:true};
 }
 async getOrBuild(key,buildFn){
  if(this.entries.has(key)){
   const value=this.entries.get(key);this.entries.delete(key);this.entries.set(key,value);this.counters.hits++;
   return {...value,cacheHit:true};
  }
  if(this.inFlight.has(key)){
   this.counters.inFlightDedupes++;return {...await this.inFlight.get(key),cacheHit:true};
  }
  this.counters.misses++;
  const promise=Promise.resolve().then(buildFn);
  this.inFlight.set(key,promise);
  try{
   const value=await promise;this.entries.set(key,value);
   while(this.entries.size>this.maxEntries)this.entries.delete(this.entries.keys().next().value);
   return {...value,cacheHit:false};
  }finally{this.inFlight.delete(key);}
 }
 stats(){return {...this.counters};}
}
export class VerificationReceiptCache{
 constructor(storeRoot,{maxFiles=512}={}){
  if(!Number.isSafeInteger(maxFiles)||maxFiles<1)throw Error('E_NATIVE_CACHE_ARGUMENT');
  this.root=resolve(storeRoot,'.cache','verify');this.maxFiles=maxFiles;
 }
 receiptKey({artifactHash,checkerVersion,kind,viewport,host,scenario,qaTier='full',artifactCheckVersion}){
  return digest(canonical({format:VERIFICATION_CACHE_VERSION,artifactHash,checkerVersion,kind,viewport:viewport??'',host:host??'',scenario:scenario??'',qaTier,artifactCheckVersion:artifactCheckVersion??''}));
 }
 path(key){
  if(typeof key!=='string'||!/^sha256:[a-f0-9]{64}$/.test(key))throw Error('E_NATIVE_CACHE_KEY');
  return resolve(this.root,key.slice(7)+'.json');
 }
 async read(key){
  await assertStorePath(this.root);
  try{
   const envelope=JSON.parse((await safeFile(this.path(key))).toString());
   if(envelope?.format!==VERIFICATION_CACHE_VERSION||envelope.key!==key||!Object.hasOwn(envelope,'payload'))return null;
   return envelope.payload;
  }catch{return null;}
 }
 async write(key,payload){
  await assertStorePath(this.root);await mkdir(this.root,{recursive:true});await assertStorePath(this.root);
  const path=this.path(key),temporary=resolve(this.root,'.'+key.slice(7)+'-'+randomUUID()+'.tmp');
  try{
   await writeFile(temporary,JSON.stringify({format:VERIFICATION_CACHE_VERSION,key,payload}),{flag:'wx'});
   await rename(temporary,path);
  }finally{await rm(temporary,{force:true});}
  const names=(await readdir(this.root)).filter(name=>/^[a-f0-9]{64}\.json$/.test(name));
  if(names.length>this.maxFiles){
   const oldest=await Promise.all(names.map(async name=>({name,stats:await stat(resolve(this.root,name))})));
   oldest.sort((a,b)=>a.stats.mtimeMs-b.stats.mtimeMs||a.name.localeCompare(b.name));
   for(const {name} of oldest.slice(0,names.length-this.maxFiles))await rm(resolve(this.root,name),{force:true});
  }
  return payload;
 }
 async pruneOrphanedArtifactDirs(qaByArtifactRoot){
  await assertStorePath(this.root);
  let names;
  try{names=(await readdir(this.root)).filter(name=>/^[a-f0-9]{64}\.json$/.test(name)).sort();}
  catch(error){if(error.code!=='ENOENT')throw error;names=[];}
  if(names.length>this.maxFiles)return [];
  const referenced=[];
  for(const name of names){
   try{
    const envelope=JSON.parse((await safeFile(resolve(this.root,name))).toString());
    if(envelope?.format!==VERIFICATION_CACHE_VERSION||envelope.key!=='sha256:'+name.slice(0,-5)||typeof envelope.payload?.outputDir!=='string')continue;
    referenced.push(resolve(envelope.payload.outputDir));
   }catch{/* ignore invalid receipts */}
  }
  const root=resolve(qaByArtifactRoot);await assertStorePath(root);
  let entries;
  try{entries=await readdir(root,{withFileTypes:true});}
  catch(error){if(error.code==='ENOENT')return [];throw error;}
  const contains=(parent,child)=>{const rel=relative(parent,child);return rel===''||!rel.startsWith('..')&&!isAbsolute(rel);};
  const removed=[];
  for(const entry of entries.filter(entry=>entry.isDirectory()).sort((a,b)=>a.name.localeCompare(b.name)).slice(0,this.maxFiles)){
   const path=resolve(root,entry.name);
   if(referenced.some(output=>contains(path,output)||contains(output,path)))continue;
   await rm(path,{recursive:true,force:true});removed.push(path);
  }
  return removed;
 }
}
