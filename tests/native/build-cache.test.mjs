import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readdir,readFile,rm,utimes,writeFile} from 'node:fs/promises';
import {cpus,tmpdir} from 'node:os';
import process from 'node:process';
import {resolve} from 'node:path';
import {NativeBuildCache,VerificationReceiptCache,buildCacheKey} from '../../scripts/lean/native/build-cache.mjs';
import {closeSharedBrowser,defaultQaConcurrency,withBrowserContext} from '../../scripts/lean/native/browser-pool.mjs';
import {loadCatalogSync,resetCatalogCache} from '../../scripts/lean/native/catalog-cache.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {emptyProject} from '../../scripts/lean/native/document.mjs';
import {registerSource} from '../../scripts/lean/native/assets.mjs';
import {musicAsset} from '../../scripts/lean/native/author-games.mjs';

const revision=()=> 'rev-00000000-0000-4000-8000-000000000000';

test('native cache defaults are bounded and peek never builds or changes counters',async t=>{
 const root=await mkdtemp(resolve(tmpdir(),'tora-cache-defaults-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const cache=new NativeBuildCache(),receipts=new VerificationReceiptCache(root);
 assert.equal(cache.maxEntries,64);assert.equal(receipts.maxFiles,512);
 let builds=0;assert.equal(cache.peek('missing'),null);assert.equal(builds,0);
 assert.deepEqual(await cache.getOrBuild('key',async()=>{builds++;return {html:'cached'};}),{html:'cached',cacheHit:false});
 const before=cache.stats();assert.deepEqual(cache.peek('key'),{html:'cached',cacheHit:true});assert.deepEqual(cache.stats(),before);assert.equal(builds,1);
});

test('verification receipt keys default to full QA and isolate artifact checks',()=>{
 const cache=new VerificationReceiptCache('unused'),input={artifactHash:'sha256:'+'b'.repeat(64),checkerVersion:'qa-1',kind:'creative-qa'};
 assert.equal(cache.receiptKey(input),cache.receiptKey({...input,qaTier:'full'}));
 assert.notEqual(cache.receiptKey(input),cache.receiptKey({...input,qaTier:'smoke'}));
 assert.notEqual(cache.receiptKey(input),cache.receiptKey({...input,artifactCheckVersion:'artifact-2'}));
 assert.equal(cache.receiptKey({...input,artifactCheckVersion:'artifact-2'}),cache.receiptKey({...input,qaTier:'full',artifactCheckVersion:'artifact-2'}));
});

test('receipt artifact pruning preserves referenced directories and bounds each sweep',async t=>{
 const root=await mkdtemp(resolve(tmpdir(),'tora-artifact-prune-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const cache=new VerificationReceiptCache(root,{maxFiles:2}),qaRoot=resolve(root,'qa-by-artifact'),kept=resolve(qaRoot,'kept'),nested=resolve(kept,'nested'),first=resolve(qaRoot,'orphan-a'),second=resolve(qaRoot,'orphan-b');
 await mkdir(nested,{recursive:true});await mkdir(first,{recursive:true});await mkdir(second,{recursive:true});await writeFile(resolve(nested,'evidence.txt'),'keep');
 const key=cache.receiptKey({artifactHash:'sha256:'+'c'.repeat(64),checkerVersion:'qa-1',kind:'creative-qa'});await cache.write(key,{outputDir:nested});
 assert.deepEqual(await cache.pruneOrphanedArtifactDirs(qaRoot),[first]);assert.deepEqual((await readdir(qaRoot)).sort(),['kept','orphan-b']);
 assert.deepEqual(await cache.pruneOrphanedArtifactDirs(qaRoot),[second]);assert.deepEqual(await readdir(qaRoot),['kept']);assert.equal(await readFile(resolve(nested,'evidence.txt'),'utf8'),'keep');
});

test('QA concurrency uses CPU capacity and validates positive integer overrides',t=>{
 const original=process.env.TORA_QA_CONCURRENCY;t.after(()=>{if(original===undefined)delete process.env.TORA_QA_CONCURRENCY;else process.env.TORA_QA_CONCURRENCY=original;});
 delete process.env.TORA_QA_CONCURRENCY;assert.equal(defaultQaConcurrency(),Math.min(4,Math.max(1,cpus().length-1)));
 for(const value of ['1','2','8']){process.env.TORA_QA_CONCURRENCY=value;assert.equal(defaultQaConcurrency(),Number(value));}
 for(const value of ['','0','-1','1.5',' 2','two','9007199254740992']){process.env.TORA_QA_CONCURRENCY=value;assert.throws(()=>defaultQaConcurrency(),/E_QA_CONCURRENCY/);}
});

test('browser contexts always close and retry one mid-run disconnect',async t=>{
 await closeSharedBrowser();t.after(()=>closeSharedBrowser());
 const browsers=[],contexts=[];
 const launcher=async()=>{
  let connected=true;const listeners=[];
  const instance={
   id:browsers.length+1,isConnected:()=>connected,on:(event,fn)=>{if(event==='disconnected')listeners.push(fn);},
   async newContext(options){if(!connected)throw Error('Browser disconnected');const context={options,closes:0,async close(){this.closes++;}};contexts.push(context);return context;},
   async close(){connected=false;for(const fn of listeners)fn();},crash(){connected=false;for(const fn of listeners)fn();},
  };browsers.push(instance);return instance;
 };
 const contextOptions={viewport:{width:390,height:844}};
 assert.equal(await withBrowserContext(async(context,instance)=>{assert.equal(context.options,contextOptions);assert.equal(instance,browsers[0]);return 'done';},{launcher,contextOptions}),'done');
 await assert.rejects(withBrowserContext(async()=>{throw Error('authoring failed');},{launcher}),/authoring failed/);assert.equal(browsers.length,1);
 let attempts=0;assert.equal(await withBrowserContext(async(context,instance)=>{attempts++;if(attempts===1){instance.crash();throw Error('Target closed');}return instance.id;},{launcher}),2);
 assert.equal(attempts,2);assert.equal(browsers.length,2);
 let failures=0;await assert.rejects(withBrowserContext(async(context,instance)=>{failures++;instance.crash();throw Error('Target closed '+failures);},{launcher}),/Target closed 2/);
 assert.equal(failures,2);assert.equal(browsers.length,3);assert.equal(contexts.length,6);assert.ok(contexts.every(context=>context.closes===1));
});

test('native builds deduplicate and preserve bytes while keys isolate content and runtime',async t=>{
 const root=await mkdtemp(resolve(tmpdir(),'tora-build-cache-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const music=musicAsset(),registered=await registerSource(resolve(root,'cache-proof'),music),delivery={...registered},project=emptyProject({id:'cache-proof',name:'Cache proof'});delete delivery.optimization;
 project.assets=[delivery];project.revisionId=revision();
 const service=new NativeService({root},{});
 const cold=await service.build('cache-proof',project),warm=await service.build('cache-proof',project);
 assert.equal(cold.cacheHit,false);assert.equal(warm.cacheHit,true);assert.equal(warm.html,cold.html);assert.deepEqual(warm.manifest,cold.manifest);
 const concurrent=new NativeBuildCache();let calls=0;
 const values=await Promise.all(Array.from({length:5},()=>concurrent.getOrBuild('one',async()=>{calls++;await new Promise(resolveDelay=>globalThis.setTimeout(resolveDelay,10));return {html:'same'};})));
 assert.equal(calls,1);assert.equal(values[0].cacheHit,false);assert.ok(values.slice(1).every(value=>value.cacheHit));assert.equal(concurrent.stats().inFlightDedupes,4);
 const runtimeHash='sha256:'+'0'.repeat(64),key=buildCacheKey({project,target:'standalone-browser-draft',runtimeHash});
 assert.notEqual(buildCacheKey({project:{...project,revisionId:'rev-other'},target:'standalone-browser-draft',runtimeHash}),key);
 assert.notEqual(buildCacheKey({project:{...project,assets:[{...registered,hash:'sha256:'+'1'.repeat(64)}]},target:'standalone-browser-draft',runtimeHash}),key);
 assert.notEqual(buildCacheKey({project,target:'unity-ads-ua-playable',runtimeHash}),key);
 assert.notEqual(buildCacheKey({project,target:'standalone-browser-draft',runtimeHash:'sha256:'+'1'.repeat(64)}),key);
 await assert.rejects(concurrent.getOrBuild('failure',async()=>{throw Error('no');}),/no/);
 assert.equal(concurrent.inFlight.has('failure'),false);
});

test('verification receipts are atomic, isolated and corruption-tolerant',async t=>{
 const root=await mkdtemp(resolve(tmpdir(),'tora-verify-cache-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const cache=new VerificationReceiptCache(root,{maxFiles:2});
 const input={artifactHash:'sha256:'+'a'.repeat(64),checkerVersion:'qa-1',kind:'creative-qa',viewport:{width:390,height:844},host:'unity',scenario:'candidate'},key=cache.receiptKey(input);
 assert.equal(await cache.read(key),null);await cache.write(key,{ok:true,screenshots:[]});assert.deepEqual(await cache.read(key),{ok:true,screenshots:[]});
 for(const field of ['checkerVersion','kind','viewport','host','scenario','artifactHash'])assert.equal(await cache.read(cache.receiptKey({...input,[field]:field==='viewport'?{width:320,height:568}:'changed'})),null,field);
 const path=cache.path(key);await writeFile(path,'{"partial"');assert.equal(await cache.read(key),null);
 await writeFile(path,JSON.stringify({format:'wrong',key,payload:{ok:true}}));assert.equal(await cache.read(key),null);
 await cache.write(cache.receiptKey({...input,scenario:'two'}),{id:2});await cache.write(cache.receiptKey({...input,scenario:'three'}),{id:3});
 assert.equal((await Promise.all([cache.read(key),cache.read(cache.receiptKey({...input,scenario:'two'}))])).filter(Boolean).length,1);
 assert.deepEqual(await cache.read(cache.receiptKey({...input,scenario:'three'})),{id:3});
});

test('catalog reads are frozen, indexed and invalidated by changed stat metadata',async t=>{
 const folder=await mkdtemp(resolve(tmpdir(),'tora-catalog-cache-')),path=resolve(folder,'catalog.json');t.after(()=>rm(folder,{recursive:true,force:true}));
 await writeFile(path,JSON.stringify({format:'tora-free-asset-catalog-1',sources:[]}));resetCatalogCache();
 const first=loadCatalogSync(path),second=loadCatalogSync(path);assert.equal(first,second);assert.ok(Object.isFrozen(first.sources));assert.ok(first.bySource instanceof Map);
 const before=await readFile(path);await writeFile(path,JSON.stringify({format:'tora-free-asset-catalog-1',sources:[{id:'changed',files:[]}]}));
 await utimes(path,new Date(),new Date(Date.now()+2000));const third=loadCatalogSync(path);
 assert.notEqual(third,first);assert.equal(third.sources[0].id,'changed');assert.ok(before.length>0);
 assert.throws(()=>{first.sources.push({});},TypeError);
});
