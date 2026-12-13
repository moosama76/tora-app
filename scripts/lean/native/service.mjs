import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Buffer} from 'node:buffer';
import {writeFile,mkdir,mkdtemp,readFile,copyFile,rm,rename,stat} from 'node:fs/promises';
import {resolve,dirname,relative,isAbsolute,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,projectContent} from '../../../packages/creative-project/src/canonical.ts';
import {check,exact,applyOperations,validateDocument,references} from './document.mjs';
import {compileNative,hash,projectUses3d,runtime3dBundle,runtimeBundle} from './compiler.mjs';
import {lowerAssets,modelSourceTypes,readOriginal,registerSource,registerSourceBytes,registerSourceFromFile,safeFile} from './assets.mjs';
import {optimizeAudio} from './audio-optimize.mjs';
import {readRevisionLineage,saveRevisionLineage} from './asset-lineage.mjs';
import {resolvePreparedProvenance} from './asset-prep.mjs';
import {capabilities} from './contracts.mjs';
import {CREATIVE_QA_CHECKER_VERSION,CREATIVE_QA_FORMAT,getPlaywrightBrowserVersion,runStaticPreflight} from './creative-qa.mjs';
import {isAudioMime} from './media-validate.mjs';
import {acceptsTargetBytes,assertNetworkTarget} from './network-targets.mjs';
import {NativeBuildCache,VerificationReceiptCache,buildCacheKey} from './build-cache.mjs';
import {mapWithConcurrency} from './concurrency.mjs';
import {assertSingleVisualStyleFamily} from './cc0-staging.mjs';
import {requireNativeTool} from './native-bin.mjs';
import {closeSharedBrowser,defaultQaConcurrency,getSharedBrowser} from './browser-pool.mjs';
import {exportBudget} from './export-budget.mjs';
import {playableHTML} from './html.mjs';
import {createPresetOverlay,extractLocalizableStrings,materializeVariant,readVariants,updateVariants,validateVariantStore,variantStoreHash,visibleStringVariables} from './variants.mjs';
import {qaAdapterForProject} from './qa-adapters.mjs';
import {variantAdapterForProject} from './variant-adapters.mjs';
import {withProjectFileLock} from '../editor-state.mjs';
const runTool=promisify(execFile);
const checkerHashCache=new Map();
async function nativeBinaryHash(commandPath){
 const info=await stat(commandPath),cached=checkerHashCache.get(commandPath);
 if(cached&&cached.mtimeMs===info.mtimeMs&&cached.size===info.size)return cached.digest;
 const digest=hash(await readFile(commandPath));
 checkerHashCache.set(commandPath,{mtimeMs:info.mtimeMs,size:info.size,digest});
 return digest;
}
const MODEL_FIT_LADDER=Object.freeze([
 {maxTextureSide:256,targetBytes:180000},
 {maxTextureSide:192,targetBytes:110000},
 {maxTextureSide:128,targetBytes:64000},
 {maxTextureSide:96,targetBytes:36000},
]);
const IMAGE_FIT_SIDES=Object.freeze([512,384,256,160]);
const PREAPPLY_AUDIO_BLOCKERS=new Set(['audio-role-mismatch','audio-valence-mismatch','audio-win-loss-duplicate','audio-contour-mismatch','audio-clipping']);
let sharedBatchJobs=0;
export const contentHash=p=>hash('tora-v2-hash/1\ndocument-content\n'+canonical(projectContent(p)));
export function requireCreativeQa(report){
 if(report?.ok)return report;
 const error=Error('E_CREATIVE_QA');error.code='E_CREATIVE_QA';error.creativeQa=report;throw error;
}
async function defaultQaRunner(options){const {runCreativeQa}=await import('./creative-qa.mjs');return runCreativeQa(options);}
function qaScenarioTag({motionFilmstrip=true,recordVideo=false}={}){
 return `motion=${motionFilmstrip?1:0};video=${recordVideo?1:0}`;
}
function qaReportSatisfiesOptions(report,{motionFilmstrip=true,recordVideo=false,isDefaultRunner=true}={}){
 const warningKinds=new Set((report?.warnings??[]).map(w=>w?.defectKind));
 if(recordVideo){
  if(!report?.video?.path||!report?.video?.sha256||warningKinds.has('video-capture-failed'))return false;
 }
 if(motionFilmstrip){
  if(warningKinds.has('motion-filmstrip-failed'))return false;
  if(isDefaultRunner&&(report?.interactions?.length??0)>0&&!(report?.motionFilmstrips?.length>0))return false;
 }
 return true;
}
function evidenceFiles(report){return [...(report.screenshots??[]),...(report.contactSheets??[]),...(report.motionFilmstrips??[]),...(report.video?[report.video]:[])];}
function evidencePath(root,path){
 if(typeof path!=='string'||isAbsolute(path))throw Error('E_QA_EVIDENCE_PATH');
 const srcRoot=resolve(root),resolved=resolve(srcRoot,path),rel=relative(srcRoot,resolved);
 if(!rel||rel==='..'||rel.startsWith('..'+sep))throw Error('E_QA_EVIDENCE_PATH');
 return resolved;
}
async function verifyAndCopyQaArtifacts(cachedOutputDir,targetOutputDir,report,options={}){
 if(!qaReportSatisfiesOptions(report,options))return false;
 const files=evidenceFiles(report);
 try{
  for(const entry of files){
   if(!entry?.path||!entry?.sha256)return false;
   const bytes=await readFile(evidencePath(cachedOutputDir,entry.path));
   if(hash(bytes)!==entry.sha256)return false;
  }
  await readFile(evidencePath(cachedOutputDir,'report.json'));
 }catch{return false;}
 const srcRoot=resolve(cachedOutputDir),dstRoot=resolve(targetOutputDir);
 if(srcRoot!==dstRoot){
  await mkdir(dstRoot,{recursive:true});
  for(const entry of files){
   const dst=evidencePath(dstRoot,entry.path);
   await mkdir(dirname(dst),{recursive:true});
   await copyFile(evidencePath(srcRoot,entry.path),dst);
  }
  await copyFile(evidencePath(srcRoot,'report.json'),evidencePath(dstRoot,'report.json'));
 }
 return true;
}
async function copyFailedQaArtifacts(source,target,report){
 await mkdir(target,{recursive:true});
 for(const entry of evidenceFiles(report)){
  if(!entry?.path)continue;
  try{const bytes=await readFile(evidencePath(source,entry.path));if(entry.sha256&&hash(bytes)!==entry.sha256)throw Error('E_QA_EVIDENCE_HASH');const destination=evidencePath(target,entry.path);await mkdir(dirname(destination),{recursive:true});await writeFile(destination,bytes);}
  catch(error){if(error.code!=='ENOENT')throw error;}
 }
 await copyFile(evidencePath(source,'report.json'),evidencePath(target,'report.json'));return target;
}
async function writeAtomic(path,bytes){
 await mkdir(dirname(path),{recursive:true});const temporary=resolve(dirname(path),'.'+randomUUID()+'.tmp');
 try{await writeFile(temporary,bytes,{flag:'wx'});await rename(temporary,path);}finally{await rm(temporary,{force:true});}
}
function deliveryFilename(id,artifact,target){
 if(artifact.archiveFilename)return artifact.archiveFilename;
 return target==='standalone-browser-draft'?`${id}-draft.html`:'index.html';
}
function artifactCheckFailure(report,cause){
 const error=Error('E_ARTIFACT_CHECK',{cause});error.code='E_ARTIFACT_CHECK';error.artifactCheck=report;return error;
}
function expectedCopyFor(project,variant){
 if(!variant?.language)return undefined;
 const checks={opening:new Set(),'after-first-input':new Set(),'end-card':new Set(),timeout:new Set(),defeat:new Set()},components=new Map(project.components.map(component=>[component.id,component])),sceneStates=new Map(project.scenes.map(scene=>[scene.id,scene.role==='end-card'?(/defeat|fail|loss|lose/i.test(scene.id)&&project.scenes.some(s=>/timeout/i.test(s.id))?'defeat':/fail|loss|lose|defeat|timeout/i.test(scene.id)?'timeout':'end-card'):'opening']));
 const effectivelyVisible=component=>{for(let current=component;current;current=components.get(current.parentId))if(current.parameters.visible===false)return false;return true;};
 const rendered=component=>component?.parameters.text?.replace(/\{\{([a-z0-9_.-]+)\}\}/g,(_,key)=>String(project.variables.find(variable=>variable.id===key)?.initial??''));
 const descendants=id=>{const ids=new Set([id]);for(let changed=true;changed;){changed=false;for(const component of project.components)if(component.parentId&&ids.has(component.parentId)&&!ids.has(component.id)){ids.add(component.id);changed=true;}}return ids;};
 const phaseOutcome=value=>{if(!value||typeof value!=='object')return false;if(/(?:^|\.)phase$/.test(value.variableId??'')&&['cta','payoff'].includes(value.value))return true;return Object.values(value).some(phaseOutcome);};
 const descriptor=qaAdapterForProject(project),canCheckEndCard=project.scenes.some(scene=>scene.role==='end-card')||Boolean(descriptor?.qa?.playToEndCard),canCheckTimeout=[...sceneStates.values()].includes('timeout')||Boolean(descriptor?.qa?.deadlineBehaviorId&&descriptor?.qa?.phaseVariable);
 const stateFor=(binding,component)=>{
  const event=project.events.find(item=>item.id===binding.eventId),sceneState=sceneStates.get(component?.sceneId)??'opening',transition=binding.actions.find(action=>action.kind==='changeScene');
  if(transition){const state=sceneStates.get(transition.sceneId)??sceneState;return state==='end-card'&&!canCheckEndCard||state==='timeout'&&!canCheckTimeout?null:state;}
  if(event?.kind==='timer'&&(/deadline|timeout/i.test(event.behaviorId??'')||binding.actions.some(action=>action.kind==='set'&&/(?:^|\.)phase$/.test(action.variableId??'')&&action.value==='cta')))return canCheckTimeout?'timeout':null;
  if(event?.kind==='variableChange'&&(phaseOutcome(binding.condition)||binding.actions.some(action=>action.kind==='set'&&/(?:^|\.)phase$/.test(action.variableId??'')&&['cta','payoff'].includes(action.value))))return canCheckEndCard?'end-card':null;
  if(['variableChange','timer'].includes(event?.kind))return null;
  return sceneState;
 };
 const revealed=new Map(),hidden=new Map(),overrides=new Map();
 for(const binding of project.eventBindings){
  for(const action of binding.actions)if(action.kind==='setComponent'){
   const component=components.get(action.componentId),state=stateFor(binding,component);
   if(action.key==='visible'){
    const states=action.value===true?revealed:hidden;for(const id of descendants(action.componentId)){if(!states.has(id))states.set(id,new Set());states.get(id).add(state);}
   }
   if(action.key==='text'){if(!overrides.has(action.componentId))overrides.set(action.componentId,new Set());overrides.get(action.componentId).add(state);}
  }
 }
 for(const id of Object.keys(variant.texts??{})){
  const component=components.get(id);if(!component)continue;const text=rendered(component);if(!text?.trim())continue;
  const states=revealed.get(id);if(states)for(const state of states)if(state&&!overrides.get(id)?.has(state)&&!hidden.get(id)?.has(state))checks[state].add(text);
  else {const state=sceneStates.get(component.sceneId)??'opening';if(effectivelyVisible(component)&&!hidden.get(id)?.has(state))checks[state].add(text);}
 }
 const visibleVariables=new Set(project.components.filter(component=>component.contract==='native.text.v1').flatMap(component=>[...component.parameters.text.matchAll(/\{\{([a-z0-9_.-]+)\}\}/g)].map(match=>match[1])));
 for(const binding of project.eventBindings)for(const action of binding.actions){
  if(typeof action.value!=='string'||!action.value.trim()||action.value.includes('{{'))continue;
  const isText=action.kind==='setComponent'&&action.key==='text',isVisibleVariable=action.kind==='set'&&visibleVariables.has(action.variableId);if(!isText&&!isVisibleVariable)continue;
  const event=project.events.find(item=>item.id===binding.eventId),component=components.get(action.componentId),state=stateFor(binding,component);
  if(isVisibleVariable&&['click','timer'].includes(event?.kind)){
   const linked=project.components.filter(component=>component.contract==='native.text.v1'&&component.parameters.text.includes('{{'+action.variableId+'}}'));
   if(state&&linked.some(component=>revealed.get(component.id)?.has(state)||effectivelyVisible(component)&&!hidden.get(component.id)?.has(state)))checks[state].add(action.value);continue;
  }
  if(isText&&state&&!hidden.get(action.componentId)?.has(state)&&(effectivelyVisible(component)||revealed.get(action.componentId)?.has(state)))checks[state].add(action.value);
 }
 const result=Object.fromEntries(Object.entries(checks).filter(([,values])=>values.size).map(([state,values])=>[state,[...values]]));
 return Object.keys(result).length?result:undefined;
}
export class NativeService{
 constructor(store,history,{qaRunner=defaultQaRunner,browserProvider,useVerifyCache}={}){this.store=store;this.history=history;this.qaRunner=qaRunner;this.browserProvider=browserProvider;this.useVerifyCache=useVerifyCache;this.buildCache=new NativeBuildCache();this.verifyCache=new VerificationReceiptCache(store.root);}
 async create(input){check(input?.id!=='compose'&&/^[a-z][a-z0-9-]{1,47}$/.test(input?.id)&&exact(input,['id','name','kind','androidUrl']),'E_NATIVE_ARGUMENT');await this.store.createNative(input);return this.read(input.id);}
 async read(id,revisionId){const base=await this.store.open(id);check(base.project.base.kind==='native-scene','E_NATIVE_KIND');const journal=await this.history.readRevisionJournal(id);revisionId??=journal.history[journal.index];check(revisionId==='initial'||/^rev-[a-f0-9-]{36}$/.test(revisionId),'E_NATIVE_REVISION');check((journal.revisions??journal.history).includes(revisionId)||journal.accepted.includes(revisionId),'E_NATIVE_NOT_FOUND');const project=revisionId==='initial'?base.project:validateDocument(JSON.parse((await safeFile(resolve(this.store.root,id,'revisions',revisionId,'project.json'))).toString()));check(project.projectId===id&&project.revisionId===revisionId,'E_NATIVE_REVISION');const digest=contentHash(project);if(journal.hashes?.[revisionId])check(journal.hashes[revisionId]===digest,'E_NATIVE_HASH');return {project,revisionId,contentHash:digest,accepted:journal.accepted.includes(revisionId),workingRevision:journal.history[journal.index],editorUrl:'/?project='+id,capabilities:capabilities()};}
 async preview(id,envelope){check(exact(envelope,['format','expected','operations','previewDigest'])&&envelope.format==='tora-transaction-1'&&exact(envelope.expected,['revisionId','contentHash']),'E_NATIVE_ENVELOPE');const current=await this.read(id);check(envelope.expected.revisionId===current.revisionId&&envelope.expected.contentHash===current.contentHash,'E_NATIVE_STALE');const result=applyOperations(current.project,envelope.operations);result.effects.changed=Object.fromEntries(['scenes','components','variables','gameplay','events','eventBindings','assets'].map(key=>[key,[...new Set([...current.project[key],...result.project[key]].map(x=>x.id))].filter(id=>JSON.stringify(current.project[key].find(x=>x.id===id))!==JSON.stringify(result.project[key].find(x=>x.id===id)))]));result.effects.affectedBindings=result.project.eventBindings.filter(b=>result.effects.changed.events.includes(b.eventId)).map(b=>b.id);result.effects.assetReferences=current.project.components.filter(c=>result.effects.removed.includes(c.id)).flatMap(c=>c.assetSlots.map(a=>({componentId:c.id,assetId:a.assetId,remainingReferences:result.project.components.filter(x=>x.assetSlots.some(s=>s.assetId===a.assetId)).length,assetRetained:true})));const digest=hash(canonical({expected:envelope.expected,operations:envelope.operations,effects:result.effects,resultHash:contentHash(result.project)}));return {...result,previewDigest:digest,expected:envelope.expected};}
 async transact(id,envelope,{guard,record,registeredAssets=[]}={}){
  const preview=await this.preview(id,envelope);
  check(envelope.previewDigest===preview.previewDigest,'E_NATIVE_PREVIEW_STALE');
  const project=preview.project;
  const touchesAudioWiring=envelope.operations.some(op=>['putBehavior','putBinding','replaceAsset'].includes(op.kind));
  const touchesAssetUpload=envelope.operations.some(op=>['registerAsset','updateAsset'].includes(op.kind));
  if(envelope.expected.revisionId!=='initial'&&(touchesAudioWiring||touchesAssetUpload)&&project.gameplay.some(b=>b.kind==='audio')&&project.assets.some(a=>isAudioMime(a.mime))){
   const lowered=await lowerAssets(resolve(this.store.root,id),project.assets);
   const preflight=await runStaticPreflight({...project,assets:lowered});
   const blocking=preflight.blockers.filter(d=>touchesAudioWiring?PREAPPLY_AUDIO_BLOCKERS.has(d.defectKind):d.defectKind==='audio-clipping');
   if(blocking.length)requireCreativeQa({...preflight,ok:false,blockers:blocking});
  }
  project.revisionId='rev-'+randomUUID();
  const artifact=await this.build(id,project);
  return this.history.commitRevision(id,envelope.expected.revisionId,async state=>{
   guard?.(state);
   const folder=resolve(this.store.root,id,'revisions',project.revisionId);
   await mkdir(folder);
   await writeFile(resolve(folder,'project.json'),JSON.stringify(project),{flag:'wx'});
   await writeFile(resolve(folder,'playable.html'),artifact.html,{flag:'wx'});
   await writeFile(resolve(folder,'manifest.json'),JSON.stringify(artifact.manifest),{flag:'wx'});
   const revision={revisionId:project.revisionId,contentHash:contentHash(project)};
   await saveRevisionLineage(resolve(this.store.root,id),project,envelope.expected.revisionId,registeredAssets);
   state.hashes={...state.hashes,[revision.revisionId]:revision.contentHash};
   state.revisions=[...new Set([...(state.revisions??state.history),revision.revisionId])];
   state.history=state.history.slice(0,state.index+1);
   state.history.push(revision.revisionId);
   state.index++;
   record?.(state,revision);
   return {state,value:{...revision,previousRevisionId:envelope.expected.revisionId,artifact:artifact.manifest,effects:preview.effects,editorUrl:'/?project='+id,capabilities:capabilities()}};
  });
 }
 async navigate(id,{expected,action}){const current=await this.read(id);check(expected?.revisionId===current.revisionId&&expected.contentHash===current.contentHash,'E_NATIVE_STALE');check(['undo','redo','save'].includes(action),'E_NATIVE_ARGUMENT');await this.history.commitRevision(id,current.revisionId,async state=>{const index=state.index+(action==='undo'?-1:action==='redo'?1:0);check(state.history[index],'E_NATIVE_HISTORY_BOUNDARY');state.index=index;return {state,value:true};});return this.read(id);}
 async accept(id,{revisionId,contentHash:expected}){const current=await this.read(id,revisionId);check(current.contentHash===expected,'E_NATIVE_STALE');await this.history.commitRevision(id,current.workingRevision,async state=>{state.accepted=[...new Set([...state.accepted,revisionId])];return {state,value:true};});return {revisionId,contentHash:expected,accepted:true};}
 async fitToTarget(id,project,assets,target,{fitTargetBudget=true,preferWebp=false}={}){
  const projectRoot=resolve(this.store.root,id),origContentHash=contentHash(project);
  if(!preferWebp){
   try{return await compileNative(project,{assets,target,sourceContentHash:origContentHash});}
   catch(error){if(error.message!=='E_UPLOAD_SIZE')throw error;}
  }
  const used=new Set(references([project.components,project.gameplay,project.events,project.eventBindings]));
  let workingAssets=(fitTargetBudget?assets.filter(a=>used.has(a.id)):assets).map(a=>({...a}));
  const droppedUnused=fitTargetBudget?assets.filter(a=>!used.has(a.id)).map(a=>a.id):[];
  const steps=[];
  const makeProject=()=>({...project,assets:workingAssets.map(asset=>{const copy={...asset};delete copy.data;return copy;})});
  const makeReport=()=>({fitTargetBudget,policy:fitTargetBudget?'fit-v2':'webp-v1',droppedUnused,steps,...(preferWebp?{preferWebp:true}:{})});
  if(droppedUnused.length&&!preferWebp){
   try{return await compileNative(makeProject(),{assets:workingAssets,target,sourceContentHash:origContentHash,optimizationReport:makeReport()});}
   catch(error){if(error.message!=='E_UPLOAD_SIZE')throw error;}
  }
  const lineage=await readRevisionLineage(projectRoot,project.revisionId);
  const stageRoot=resolve(projectRoot,'sources/assets');
  await mkdir(stageRoot,{recursive:true});
  const stage=await mkdtemp(resolve(stageRoot,'.fit-'));
  try{
   const modelIds=fitTargetBudget?workingAssets.filter(a=>a.mime==='model/gltf-binary').sort((a,b)=>b.bytes-a.bytes||a.id.localeCompare(b.id)).map(a=>a.id):[];
   let stepIndex=0;
   for(const tier of MODEL_FIT_LADDER){
    for(const assetId of modelIds){
     const idx=workingAssets.findIndex(a=>a.id===assetId);
     if(idx<0)continue;
     const current=workingAssets[idx],entry=lineage[assetId];
     let sourceBytes=Buffer.from(current.data,'base64'),source='delivery-fallback',ext='.glb';
     if(entry?.masterAvailable&&entry?.originalHash){
      try{
       sourceBytes=await readOriginal(projectRoot,entry.originalHash);
       source='master';
       ext=modelSourceTypes.get(entry.originalMime)??'.glb';
      }catch(err){if(err.code!=='ENOENT')throw err;}
     }
     const inName=`in-${stepIndex}${ext}`,outName=`out-${stepIndex}.glb`;
     stepIndex++;
     await writeFile(resolve(stage,inName),sourceBytes);
     const tool=requireNativeTool('optimize-3d');
     const opts={mode:'auto',maxTextureSide:tier.maxTextureSide,targetBytes:tier.targetBytes,preserveNamedNodes:true};
     await runTool(tool.command,[...tool.prefixArgs,stage,inName,outName,JSON.stringify(opts)],{timeout:120000,maxBuffer:1048576});
     const fitted=await readFile(resolve(stage,outName));
     if(fitted.length>=current.bytes)continue;
     const fittedHash=hash(fitted);
     workingAssets[idx]={...current,data:fitted.toString('base64'),bytes:fitted.length,hash:fittedHash,mime:'model/gltf-binary'};
     steps.push({assetId,kind:'model',source,fromBytes:current.bytes,toBytes:fitted.length,fittedHash,maxTextureSide:tier.maxTextureSide,targetBytes:tier.targetBytes});
     if(!preferWebp){
      try{return await compileNative(makeProject(),{assets:workingAssets,target,sourceContentHash:origContentHash,optimizationReport:makeReport()});}
      catch(error){if(error.message!=='E_UPLOAD_SIZE')throw error;}
     }
    }
   }
   const minImageBytes=preferWebp?0:32768;
   const imageIds=workingAssets.filter(a=>['image/png','image/jpeg','image/webp'].includes(a.mime)&&a.bytes>minImageBytes).sort((a,b)=>b.bytes-a.bytes||a.id.localeCompare(b.id)).map(a=>a.id);
   const imageFitSides=fitTargetBudget?[2048,...IMAGE_FIT_SIDES]:[2048];
   for(const maxSide of imageFitSides){
    for(const assetId of imageIds){
     const idx=workingAssets.findIndex(a=>a.id===assetId);
     if(idx<0)continue;
     const current=workingAssets[idx],entry=lineage[assetId];
     let sourceBytes=Buffer.from(current.data,'base64'),source='delivery-fallback',srcMime=current.mime;
     if(entry?.masterAvailable&&entry?.originalHash){
      try{
       sourceBytes=await readOriginal(projectRoot,entry.originalHash);
       source='master';
       srcMime=entry.originalMime??current.mime;
      }catch(err){if(err.code!=='ENOENT')throw err;}
     }
     const ext=srcMime==='image/jpeg'?'.jpg':srcMime==='image/webp'?'.webp':'.png',inName=`img-${stepIndex}${ext}`,prepOutDir=`imgout-${stepIndex}`,optOut=`imgopt-${stepIndex}`;
     stepIndex++;
     await writeFile(resolve(stage,inName),sourceBytes);
     const prepTool=requireNativeTool('prep');
     const prepReport=JSON.parse((await runTool(prepTool.command,[...prepTool.prefixArgs,stage,inName,prepOutDir,JSON.stringify({outputPrefix:'fit',maxSide})],{timeout:60000,maxBuffer:1048576})).stdout);
     const preppedRel=`${prepOutDir}/${prepReport.outputs[0].file}`;
     const optTool=requireNativeTool('optimize');
     const optReport=JSON.parse((await runTool(optTool.command,[...optTool.prefixArgs,stage,preppedRel,optOut,JSON.stringify({mode:'auto',preserveResolution:false,allowWebp:true})],{timeout:60000,maxBuffer:1048576})).stdout);
     const fitted=await readFile(resolve(stage,optOut));
     if(fitted.length>=current.bytes)continue;
     const fittedHash=hash(fitted);
     workingAssets[idx]={...current,data:fitted.toString('base64'),bytes:fitted.length,hash:fittedHash,mime:optReport.mime??current.mime};
     steps.push({assetId,kind:'image',source,fromBytes:current.bytes,toBytes:fitted.length,fittedHash,maxSide});
     if(fitTargetBudget&&(!preferWebp||maxSide<2048)){
      try{return await compileNative(makeProject(),{assets:workingAssets,target,sourceContentHash:origContentHash,optimizationReport:makeReport()});}
      catch(error){if(error.message!=='E_UPLOAD_SIZE')throw error;}
     }
    }
    if(fitTargetBudget&&preferWebp&&maxSide===2048){
     try{return await compileNative(makeProject(),{assets:workingAssets,target,sourceContentHash:origContentHash,optimizationReport:makeReport()});}
     catch(error){if(error.message!=='E_UPLOAD_SIZE')throw error;}
    }
   }
   if(fitTargetBudget){
    const audioIds=workingAssets.filter(a=>isAudioMime(a.mime)&&a.bytes>16384).sort((a,b)=>b.bytes-a.bytes||a.id.localeCompare(b.id)).map(a=>a.id);
    for(const tier of [{sampleRate:22050,bitrates:[48,32]},{sampleRate:22050,bitrates:[32]}]){
     for(const assetId of audioIds){
      const idx=workingAssets.findIndex(a=>a.id===assetId);
      if(idx<0)continue;
      const current=workingAssets[idx],entry=lineage[assetId];
      let sourceBytes=Buffer.from(current.data,'base64'),source='delivery-fallback',srcMime=current.mime;
      if(entry?.masterAvailable&&entry?.originalHash){
       try{
        sourceBytes=await readOriginal(projectRoot,entry.originalHash);
        source='master';
        srcMime=entry.originalMime??current.mime;
       }catch(err){if(err.code!=='ENOENT')throw err;}
      }
      let fitted;
      try{
       fitted=await optimizeAudio(sourceBytes,srcMime,{mode:'auto',stagingDir:stage,sampleRate:tier.sampleRate,bitrates:tier.bitrates});
      }catch{continue;} // Try the next candidate if the encoder cannot fit this source.
      if(fitted.bytes.length>=current.bytes)continue;
      const fittedHash=hash(fitted.bytes);
      workingAssets[idx]={...current,data:fitted.bytes.toString('base64'),bytes:fitted.bytes.length,hash:fittedHash,mime:fitted.mime};
      steps.push({assetId,kind:'audio',source,fromBytes:current.bytes,toBytes:fitted.bytes.length,fittedHash,sampleRate:tier.sampleRate,bitrates:tier.bitrates});
      try{return await compileNative(makeProject(),{assets:workingAssets,target,sourceContentHash:origContentHash,optimizationReport:makeReport()});}
      catch(error){if(error.message!=='E_UPLOAD_SIZE')throw error;}
     }
    }
   }
  }finally{await rm(stage,{recursive:true,force:true});}
  return compileNative(makeProject(),{assets:workingAssets,target,sourceContentHash:origContentHash,optimizationReport:makeReport()});
 }
 async build(id,project,target='standalone-browser-draft',{fitTargetBudget=false,preferWebp=false,preLoweredAssets}={}){
  const assets=preLoweredAssets??await lowerAssets(resolve(this.store.root,id),project.assets);
  check(Array.isArray(assets)&&assets.length===project.assets.length&&assets.every((asset,index)=>asset.id===project.assets[index].id&&asset.hash===project.assets[index].hash&&asset.bytes===project.assets[index].bytes&&asset.mime===project.assets[index].mime&&typeof asset.data==='string'),'E_NATIVE_ASSET');
  check(typeof fitTargetBudget==='boolean'&&typeof preferWebp==='boolean','E_NATIVE_ARGUMENT');
  const runtimeHash=hash(projectUses3d(project)?await runtime3dBundle():await runtimeBundle()),key=buildCacheKey({project,target,runtimeHash,fitPolicyKey:fitTargetBudget?preferWebp?'fit-webp-v1':'fit-v2':preferWebp?'webp-v1':'standard',deliveredAssetHashes:assets.map(a=>a.hash)});
  return this.buildCache.getOrBuild(key,()=>fitTargetBudget||preferWebp?this.fitToTarget(id,project,assets,target,{fitTargetBudget,preferWebp}):compileNative(project,{assets,target}));
 }
 async render(id,revisionId){check(typeof revisionId==='string','E_NATIVE_ARGUMENT');const {project}=await this.read(id,revisionId),assets=await lowerAssets(resolve(this.store.root,id),project.assets),artifact=await compileNative(project,{assets});return {assets,artifact:artifact.manifest};}
 async upload(id,{expected,asset,provenance},source){
  const result=await this.uploadBatch(id,{expected,assets:[{...asset,...(provenance?{provenance}:{})}]},source);
  const {assets,...revision}=result;
  return {...revision,asset:assets[0]};
 }
 async uploadBatch(id,{expected,assets},source={}){
  check(Array.isArray(assets)&&assets.length>=1&&assets.length<=32,'E_NATIVE_ARGUMENT');
  check(expected&&exact(expected,['revisionId','contentHash']),'E_NATIVE_ENVELOPE');
  const ids=assets.map(item=>item?.id);
  check(new Set(ids).size===ids.length,'E_NATIVE_DUPLICATE');
  const current=await this.read(id);
  check(expected.revisionId===current.revisionId&&expected.contentHash===current.contentHash,'E_NATIVE_STALE');
  const projectRoot=resolve(this.store.root,id);
  const registered=await mapWithConcurrency(assets,4,async (item,index)=>{
   const {provenance,sourceHash,useOriginal,...input}=item;
   const filePath=source.filePaths?.[index];
   check([Boolean(filePath),Boolean(input.data),Boolean(sourceHash),useOriginal===true].filter(Boolean).length===1,'E_NATIVE_ASSET');
   const opts=provenance?{provenance}:{};
   if(filePath)return registerSourceFromFile(projectRoot,source.workspaceRoot,filePath,input,{...opts,preparedProvenance:resolvePreparedProvenance});
   if(sourceHash||useOriginal){
    const lineage=(await readRevisionLineage(projectRoot,expected.revisionId))[input.id];
    const originalHash=sourceHash??lineage?.originalHash;
    if(!originalHash||useOriginal&&!lineage?.masterAvailable)throw Error('E_ASSET_ORIGINAL_UNAVAILABLE');
    if(useOriginal)input.mime=lineage.originalMime;
    const bytes=await readOriginal(projectRoot,originalHash).catch(error=>{
     if(error.code==='ENOENT')throw Error('E_ASSET_ORIGINAL_UNAVAILABLE',{cause:error});
     throw error;
    });
    check(hash(bytes)===originalHash,'E_NATIVE_ASSET_HASH');
    if(!provenance&&lineage?.originalHash===originalHash){
     opts.provenance=current.project.assets.find(asset=>asset.id===input.id)?.provenance;
    }
    if(lineage?.dependencyManifestHash&&lineage.originalHash===originalHash)opts.dependencyManifestHash=lineage.dependencyManifestHash;
    return registerSourceBytes(projectRoot,input,bytes,opts);
   }
   return registerSource(projectRoot,input,opts);
  });
  assertSingleVisualStyleFamily(current.project.assets,registered);
  const existingIds=new Set(current.project.assets.map(a=>a.id));
  const operations=registered.map(metadata=>{
   const {optimization,...record}=metadata;void optimization;
   return {kind:existingIds.has(record.id)?'updateAsset':'registerAsset',asset:record};
  });
  const envelope={format:'tora-transaction-1',expected,operations};
  const preview=await this.preview(id,envelope);
  const committed=await this.transact(id,{...envelope,previewDigest:preview.previewDigest},{registeredAssets:registered});
  return {...committed,assets:registered.map(({optimization,...record})=>({...record,...(optimization?{optimization}:{})}))};
 }
 async runQa(id,{revisionId,target='standalone-browser-draft',outputDir,motionFilmstrip=true,recordVideo=false,artifact:prebuiltArtifact,fitTargetBudget=false,preferWebp=false,reuseVideoReceipt=false,variantId,project:projectOverride,variant,expectedCopyChecks,preLoweredAssets,confirmReviewed,browserProvider}={}){
  assertNetworkTarget(target);const current=await this.read(id,revisionId);let selected;
  if(!projectOverride&&variantId)selected=await this.selectVariant(id,current,variantId);
  const project=projectOverride??selected?.project??current.project;
  variant??=selected?.variant;expectedCopyChecks??=expectedCopyFor(project,variant);
  const artifact=prebuiltArtifact??await this.build(id,project,target,{fitTargetBudget,preferWebp,preLoweredAssets}),artifactHash=artifact.manifest.artifactHash,packagedCheck=confirmReviewed!==undefined?await this.verifyPackagedArtifact(id,artifact,target,{confirmReviewed}):undefined;
  const isDefaultRunner=this.qaRunner===defaultQaRunner,cacheEnabled=this.useVerifyCache??isDefaultRunner;
  const qaRoot=resolve(this.store.root,id,'qa'),byArtifactRoot=resolve(qaRoot,'by-artifact');await mkdir(byArtifactRoot,{recursive:true});
  let browserVersion,receiptKey,scenarioHash;
  const lineage=await readRevisionLineage(resolve(this.store.root,id),current.project.revisionId);
  const provenanceTag=Object.keys(lineage).length?';lineage='+hash(canonical(lineage)):'';
  const scenarioFor=video=>qaScenarioTag({motionFilmstrip,recordVideo:video})+(fitTargetBudget?';fit=1':'')+(preferWebp?';webp=1':'')+(expectedCopyChecks?';copy='+hash(canonical(expectedCopyChecks)):'')+provenanceTag;
  const scenario=scenarioFor(recordVideo);
  if(cacheEnabled)browserVersion=await getPlaywrightBrowserVersion();
  const checkerVersion=`${CREATIVE_QA_CHECKER_VERSION}:${browserVersion??'not-loaded'}`;
  scenarioHash=hash(canonical({artifactHash,target,checkerVersion,scenario}));
  const immutableDir=resolve(byArtifactRoot,`${artifactHash.slice(7,23)}-${scenarioHash.slice(7,19)}`),resolvedOut=resolve(outputDir??immutableDir);
  const keyFor=video=>this.verifyCache.receiptKey({artifactHash,checkerVersion:`${CREATIVE_QA_CHECKER_VERSION}:${browserVersion}`,kind:'creative-qa',host:target,scenario:scenarioFor(video),qaTier:'full'});
  if(cacheEnabled){
   receiptKey=keyFor(recordVideo);
   for(const key of [receiptKey,...(reuseVideoReceipt&&!recordVideo?[keyFor(true)]:[])]){
    const cached=await this.verifyCache.read(key);
    if(cached?.report?.ok!==true||cached.report.format!==CREATIVE_QA_FORMAT||typeof cached.outputDir!=='string'||!resolve(cached.outputDir).startsWith(byArtifactRoot+sep))continue;
    if(await verifyAndCopyQaArtifacts(cached.outputDir,resolvedOut,cached.report,{motionFilmstrip,recordVideo,isDefaultRunner}))return {...cached.report,artifactHash,outputDir:resolvedOut,immutableOutputDir:cached.outputDir,cacheHit:true,...(packagedCheck?{artifactCheck:packagedCheck}:{})};
   }
  }
  const stage=await mkdtemp(resolve(qaRoot,'.stage-'));
  try{
   let report,lastError;
   for(let attempt=0;attempt<2;attempt++){
    const browser=isDefaultRunner&&(this.browserProvider??browserProvider)?await (this.browserProvider??browserProvider)():undefined;
    try{report=await this.qaRunner({html:artifact.html,project,lineage,outputDir:stage,network:target,motionFilmstrip,recordVideo,...(expectedCopyChecks?{expectedCopyChecks}:{}),...(browser?{browser}:{})});lastError=undefined;break;}
    catch(error){lastError=error;if(!isDefaultRunner||attempt||!/disconnect|closed|crash/i.test(error?.message??''))throw error;}
   }
   if(lastError)throw lastError;
   let stampedReport={...report,artifactHash};await writeFile(resolve(stage,'report.json'),JSON.stringify(report));
   if(report?.ok!==true||!qaReportSatisfiesOptions(report,{motionFilmstrip,recordVideo,isDefaultRunner})){const failureDir=await copyFailedQaArtifacts(stage,outputDir?resolvedOut:resolve(qaRoot,'failures',randomUUID()),report);return {...stampedReport,outputDir:failureDir,cacheHit:false,...(packagedCheck?{artifactCheck:packagedCheck}:{})};}
   if(!await verifyAndCopyQaArtifacts(stage,stage,report,{motionFilmstrip,recordVideo,isDefaultRunner}))throw Error('E_QA_EVIDENCE_HASH');
   await withProjectFileLock(resolve(byArtifactRoot,'.publish.lock'),async()=>{
    try{await rename(stage,immutableDir);}
    catch(error){
     if(!['EEXIST','ENOTEMPTY','EPERM'].includes(error.code))throw error;
     let existing;try{existing=JSON.parse(await readFile(resolve(immutableDir,'report.json'),'utf8'));}catch{existing=null;}
     if(existing?.ok===true&&await verifyAndCopyQaArtifacts(immutableDir,immutableDir,existing,{motionFilmstrip,recordVideo,isDefaultRunner})){report=existing;stampedReport={...report,artifactHash};}
     else{
      const corrupt=resolve(byArtifactRoot,'.corrupt-'+randomUUID());await rename(immutableDir,corrupt);
      try{await rename(stage,immutableDir);await rm(corrupt,{recursive:true,force:true});}catch(publishError){await rename(corrupt,immutableDir).catch(()=>{});throw publishError;}
     }
    }
    if(cacheEnabled&&receiptKey){await this.verifyCache.write(receiptKey,{report:stampedReport,outputDir:immutableDir});await this.verifyCache.pruneOrphanedArtifactDirs(byArtifactRoot);}
   });
   if(!await verifyAndCopyQaArtifacts(immutableDir,resolvedOut,stampedReport,{motionFilmstrip,recordVideo,isDefaultRunner}))throw Error('E_QA_EVIDENCE_HASH');
   return {...stampedReport,outputDir:resolvedOut,immutableOutputDir:immutableDir,cacheHit:false,...(packagedCheck?{artifactCheck:packagedCheck}:{})};
  }finally{await rm(stage,{recursive:true,force:true});}
 }
 async verifyPackagedArtifact(id,artifact,target,{confirmReviewed}={}){
  const networkTarget=assertNetworkTarget(target);if(networkTarget.hostKind==='browser')return {technicalStatus:'PASS',ruleVerificationStatus:'not-applicable',ruleReviewStatus:'not-applicable',status:'DRAFT',cacheHit:false};
  check(confirmReviewed===undefined||typeof confirmReviewed==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(confirmReviewed),'E_NATIVE_ARGUMENT');
  const payload=Buffer.from(artifact.archiveBytes??artifact.html),artifactHash=artifact.manifest.artifactHash,filename=deliveryFilename(id,artifact,target);
  check(hash(payload)===artifactHash,'E_ARTIFACT_CHECK');
  const tool=requireNativeTool('cli'),checkerVersion=await nativeBinaryHash(tool.command),reviewedOn=new Date().toISOString().slice(0,10),key=this.verifyCache.receiptKey({artifactHash,checkerVersion,artifactCheckVersion:'playable-artifact-check-1',kind:'packaged-artifact',host:target,scenario:canonical({confirmReviewed:confirmReviewed??'',reviewedOn}),qaTier:'full'});
  const valid=cached=>cached?.artifactHash===artifactHash&&cached.filename===filename&&cached.report?.technicalStatus==='PASS'&&cached.report.fileBytes===payload.length&&(!confirmReviewed||cached.report.status==='STATIC_PASS');
  const cached=await this.verifyCache.read(key);if(valid(cached))return {...cached,cacheHit:true};
  const qaRoot=resolve(this.store.root,id,'qa');await mkdir(qaRoot,{recursive:true});const stage=await mkdtemp(resolve(qaRoot,'.artifact-'));
  try{
   const stagedPath=resolve(stage,filename);await writeFile(stagedPath,payload,{flag:'wx'});
   const args=[...tool.prefixArgs,'artifact','check',stagedPath,'--network',target,...(confirmReviewed?['--confirm-reviewed',confirmReviewed]:[]),'--json'];
   let stdout,exitCode=0;try{stdout=(await runTool(tool.command,args,{timeout:120000,maxBuffer:4*1024*1024})).stdout;}catch(error){stdout=error.stdout;exitCode=typeof error.code==='number'?error.code:-1;if(!stdout)throw artifactCheckFailure(null,error);}
   let report;try{report=JSON.parse(stdout);}catch(error){throw artifactCheckFailure(null,error);}
   if(exitCode===5||report.technicalStatus!=='PASS'||![0,6].includes(exitCode)||confirmReviewed&&(exitCode!==0||report.status!=='STATIC_PASS'))throw artifactCheckFailure(report);
   check(report.fileBytes===payload.length,'E_ARTIFACT_CHECK');
   const result={artifactHash,filename,checkerVersion,report,ruleReviewStatus:report.status,ruleVerificationStatus:networkTarget.ruleVerificationStatus};
   await this.verifyCache.write(key,result);return {...result,cacheHit:false};
  }finally{await rm(stage,{recursive:true,force:true});}
 }
 async selectVariant(id,current,variantId){
  if(variantId===undefined||variantId==='base')return {project:globalThis.structuredClone(current.project),variant:undefined,store:await readVariants(resolve(this.store.root,id),current.project)};
  const store=await readVariants(resolve(this.store.root,id),current.project),variant=store.variants.find(item=>item.id===variantId);check(variant,'E_NATIVE_NOT_FOUND');
  const report=validateVariantStore(store,current.project,{failOnOrphans:false,failOnIncomplete:false});
  const issues=[...report.orphans,...report.incomplete].filter(item=>item.variantId===variantId);check(!issues.length,'E_NATIVE_VARIANT',{issues});
  return {project:materializeVariant(current.project,variant),variant,store};
 }
 async listVariants(id){
  const current=await this.read(id),store=await readVariants(resolve(this.store.root,id),current.project),validation=validateVariantStore(store,current.project,{failOnOrphans:false,failOnIncomplete:false}),localizable=extractLocalizableStrings(current.project),visible=visibleStringVariables(current.project);
  localizable.variables=Object.fromEntries(current.project.variables.filter(variable=>variable.type==='string'&&visible.has(variable.id)).map(variable=>[variable.id,variable.initial]));
  return {...store,hash:variantStoreHash(store),diagnostics:[...validation.diagnostics,...validation.orphans,...validation.incomplete],localizable,baseRevisionId:current.revisionId,baseContentHash:current.contentHash};
 }
 async upsertVariant(id,variant,{expectedVariantRevision}={}){
  const current=await this.read(id),store=await updateVariants(resolve(this.store.root,id),current.project,expectedVariantRevision,current=>{const index=current.variants.findIndex(item=>item.id===variant?.id);if(index<0)current.variants.push(variant);else current.variants[index]=variant;return current;});
  return {...store,hash:variantStoreHash(store),variant:store.variants.find(item=>item.id===variant.id)};
 }
 async deleteVariant(id,variantId,{expectedVariantRevision}={}){
  const current=await this.read(id);check(typeof variantId==='string'&&variantId!=='base','E_NATIVE_ARGUMENT');
  const store=await updateVariants(resolve(this.store.root,id),current.project,expectedVariantRevision,current=>{check(current.variants.some(item=>item.id===variantId),'E_NATIVE_NOT_FOUND');current.variants=current.variants.filter(item=>item.id!==variantId);return current;});return {...store,hash:variantStoreHash(store)};
 }
 async diffVariant(id,variantId,{revisionId}={}){const current=await this.read(id,revisionId),selected=await this.selectVariant(id,current,variantId);return {projectId:id,variantId:variantId??'base',variant:selected.variant,project:selected.project,baseRevisionId:current.revisionId,baseContentHash:current.contentHash,variantStoreHash:variantStoreHash(selected.store)};}
 async createPresetVariant(id,input){
  const {action,expectedVariantRevision,...presetInput}=input;void action;
  const current=await this.read(id),descriptor=variantAdapterForProject(current.project),useModulePreset=presetInput.preset!=='locale'&&descriptor?.variantPreset,generated=useModulePreset?descriptor.variantPreset(presetInput.preset):{},base=createPresetOverlay(current.project,presetInput),overlay={...generated};delete overlay.id;delete overlay.label;delete overlay.preset;
  const variant=useModulePreset?{id:base.id,label:base.label,preset:base.preset,...overlay}:{...base,...overlay};
  return this.upsertVariant(id,variant,{expectedVariantRevision});
 }
 async estimateBudget(id,{target='standalone-browser-draft',variantId,revisionId,fitTargetBudget=false,preferWebp=false}={}){
  const networkTarget=assertNetworkTarget(target),current=await this.read(id,revisionId),selected=await this.selectVariant(id,current,variantId),project=selected.project,assets=await lowerAssets(resolve(this.store.root,id),project.assets),runtime=projectUses3d(project)?await runtime3dBundle():await runtimeBundle(),runtimeHash=hash(runtime),key=buildCacheKey({project,target,runtimeHash,fitPolicyKey:fitTargetBudget?preferWebp?'fit-webp-v1':'fit-v2':preferWebp?'webp-v1':'standard',deliveredAssetHashes:assets.map(asset=>asset.hash)}),cached=this.buildCache.peek(key);
  const measured=cached?.manifest?.budget,html=measured?null:playableHTML({...project,assets},runtime,target==='standalone-browser-draft'?{}:{network:target}),budget=measured??exportBudget(project,assets,runtime,networkTarget,Buffer.byteLength(html),Buffer.byteLength(html)),status=!acceptsTargetBytes(networkTarget,budget.totalBytes)?'over':networkTarget.maxBytes!==null&&budget.totalBytes>=networkTarget.maxBytes*.95?'tight':'ok';
  return {...budget,target,variantId:variantId??'base',fitTargetBudget,preferWebp,measurement:measured?'measured':'estimated',...(measured||networkTarget.packaging!=='zip'?{}:{estimateBasis:'uncompressed-html'}),status,unusedAssetCount:budget.perAsset.filter(asset=>asset.unused).length,topAssets:[...budget.perAsset].sort((a,b)=>b.rawBytes-a.rawBytes||a.id.localeCompare(b.id)).slice(0,3)};
 }
 async verifyExportEntry(id,current,project,target,{fitTargetBudget=false,preferWebp=false,confirmReviewed,preLoweredAssets,variant,expectedCopyChecks,browserProvider}={}){
  const artifact=await this.build(id,project,target,{fitTargetBudget,preferWebp,preLoweredAssets}),[artifactCheck,creativeQaResult]=await Promise.all([this.verifyPackagedArtifact(id,artifact,target,{confirmReviewed}),this.runQa(id,{revisionId:current.revisionId,target,artifact,fitTargetBudget,preferWebp,reuseVideoReceipt:true,project,variant,preLoweredAssets,expectedCopyChecks,browserProvider})]),creativeQa=requireCreativeQa(creativeQaResult);
  check(creativeQa.artifactHash===artifact.manifest.artifactHash,'E_CREATIVE_QA_HASH_MISMATCH');
  const checks=[...artifact.manifest.checks,'creative-qa',...(target==='standalone-browser-draft'?[]:['rust-artifact-check'])];
  return {target,artifact,creativeQa,artifactCheck,manifest:{...artifact.manifest,...(variant?{variantId:variant.id}:{}),accepted:current.accepted,creativeQa:{format:CREATIVE_QA_FORMAT,ok:true,blockers:0,warnings:creativeQa.warnings.length,artifactHash:creativeQa.artifactHash,evidencePath:creativeQa.immutableOutputDir},artifactCheck:{technicalStatus:artifactCheck.report?.technicalStatus??'PASS',ruleReviewStatus:artifactCheck.ruleReviewStatus,ruleVerificationStatus:artifactCheck.ruleVerificationStatus,artifactHash:artifact.manifest.artifactHash},checks}};
 }
 async export(id,{revisionId,target,fitTargetBudget=false,preferWebp=false,variantId,confirmReviewed}){
  check(typeof revisionId==='string','E_NATIVE_ARGUMENT');assertNetworkTarget(target);const current=await this.read(id,revisionId),selected=await this.selectVariant(id,current,variantId),verified=await this.verifyExportEntry(id,current,selected.project,target,{fitTargetBudget,preferWebp,confirmReviewed,variant:selected.variant});return {...verified.artifact,creativeQa:verified.creativeQa,artifactCheck:verified.artifactCheck,manifest:verified.manifest};
 }
 async exportBatch(id,{revisionId,targets,outputDir,fitTargetBudget=false,preferWebp=false,confirmReviewed,variantId}){
  check(Array.isArray(targets)&&targets.length>=1&&targets.length<=8&&new Set(targets).size===targets.length,'E_NATIVE_ARGUMENT');check(typeof outputDir==='string'&&outputDir.length>0,'E_AGENT_OUTPUT');for(const target of targets)assertNetworkTarget(target);
  const current=await this.read(id,revisionId),selected=await this.selectVariant(id,current,variantId),preLoweredAssets=await lowerAssets(resolve(this.store.root,id),current.project.assets),resolvedDir=resolve(outputDir),browserProvider=this.browserProvider??getSharedBrowser;
  if(!this.browserProvider)sharedBatchJobs++;
  try{
   const verified=await mapWithConcurrency(targets,defaultQaConcurrency(),target=>this.verifyExportEntry(id,current,selected.project,target,{fitTargetBudget,preferWebp,confirmReviewed,preLoweredAssets,variant:selected.variant,browserProvider}));
   const exports=[];for(const row of verified){const filename=deliveryFilename(id,row.artifact,row.target),output=resolve(resolvedDir,row.target,filename);await writeAtomic(output,row.artifact.archiveBytes??row.artifact.html);exports.push({target:row.target,output,artifactHash:row.artifact.manifest.artifactHash,bytes:row.artifact.manifest.bytes,packaging:row.artifact.manifest.packaging,cacheHit:Boolean(row.creativeQa.cacheHit),artifactCheck:{technicalStatus:row.artifactCheck.report?.technicalStatus??'PASS',ruleReviewStatus:row.artifactCheck.ruleReviewStatus},evidencePath:row.creativeQa.immutableOutputDir});}
   return {status:'EXPORTED',projectId:id,variantId:variantId??'base',expected:{revisionId:current.revisionId,contentHash:current.contentHash},outputDir:resolvedDir,exports};
  }finally{if(!this.browserProvider&&--sharedBatchJobs===0)await closeSharedBrowser();}
 }
 async exportVariantMatrix(id,{revisionId,variants,targets,outputDir,fitTargetBudget=false,preferWebp=false,confirmReviewed,onProgress,expectedCopyChecks}={}){
  check(Array.isArray(variants)&&variants.length>=1&&variants.length<=128&&new Set(variants).size===variants.length&&Array.isArray(targets)&&targets.length>=1&&targets.length<=8&&new Set(targets).size===targets.length,'E_NATIVE_ARGUMENT');check(typeof outputDir==='string'&&outputDir.length>0,'E_AGENT_OUTPUT');for(const target of targets)assertNetworkTarget(target);
  const current=await this.read(id,revisionId),store=await readVariants(resolve(this.store.root,id),current.project),validation=validateVariantStore(store,current.project,{failOnOrphans:false,failOnIncomplete:false});check(validation.valid,'E_NATIVE_VARIANT',validation);
  const resolvedIds=[];
  for(const requested of variants){
   if(requested==='all')for(const item of store.variants){if(!resolvedIds.includes(item.id))resolvedIds.push(item.id);}
   else if(!resolvedIds.includes(requested))resolvedIds.push(requested);
  }
  check(resolvedIds.length>=1&&resolvedIds.length<=128,'E_NATIVE_ARGUMENT');
  const pinned={baseRevisionId:current.revisionId,baseContentHash:current.contentHash,variantStoreRevision:store.revision,variantStoreHash:variantStoreHash(store)},materializedVariants=resolvedIds.map(variantId=>{
   if(variantId==='base')return {variantId:'base',variant:undefined,project:globalThis.structuredClone(current.project)};
   const variant=store.variants.find(item=>item.id===variantId);check(variant,'E_NATIVE_NOT_FOUND');
   return {variantId,variant,project:materializeVariant(current.project,variant)};
  }),preLoweredAssets=await lowerAssets(resolve(this.store.root,id),current.project.assets),jobs=materializedVariants.flatMap(({variantId,variant,project})=>targets.map(target=>({variantId,variant,project,target}))),resolvedDir=resolve(outputDir),browserProvider=this.browserProvider??getSharedBrowser;
  if(!this.browserProvider)sharedBatchJobs++;
  try{
  const entries=await mapWithConcurrency(jobs,defaultQaConcurrency(),async job=>{onProgress?.({status:'started',variantId:job.variantId,target:job.target});try{const verified=await this.verifyExportEntry(id,current,job.project,job.target,{fitTargetBudget,preferWebp,confirmReviewed,preLoweredAssets,variant:job.variant,expectedCopyChecks:expectedCopyChecks?.[job.variantId],browserProvider});onProgress?.({status:'passed',variantId:job.variantId,target:job.target});return {...job,status:'PASS',...verified};}catch(error){onProgress?.({status:'failed',variantId:job.variantId,target:job.target,error:error.message});return {...job,status:'FAIL',error:error.message,creativeQa:error.creativeQa,artifactCheck:error.artifactCheck};}});
  const passing=entries.filter(entry=>entry.status==='PASS'),exports=[];for(const entry of passing){const folder=resolve(resolvedDir,entry.variantId,entry.target),filename=deliveryFilename(id,entry.artifact,entry.target),output=resolve(folder,filename);await writeAtomic(output,entry.artifact.archiveBytes??entry.artifact.html);exports.push({variantId:entry.variantId,target:entry.target,output,artifactHash:entry.artifact.manifest.artifactHash,bytes:entry.artifact.manifest.bytes,evidencePath:entry.creativeQa.immutableOutputDir,artifactCheck:{technicalStatus:entry.artifactCheck.report?.technicalStatus??'PASS',ruleReviewStatus:entry.artifactCheck.ruleReviewStatus}});}
  const failures=entries.filter(entry=>entry.status==='FAIL').map(entry=>({variantId:entry.variantId,target:entry.target,error:entry.error,blockers:entry.creativeQa?.blockers??entry.artifactCheck?.findings??[]})),summary={format:'tora-variant-matrix-1',status:failures.length?'FAILED':'EXPORTED',projectId:id,...pinned,outputDir:resolvedDir,exports,failures,entries:entries.map(entry=>({variantId:entry.variantId,target:entry.target,status:entry.status,artifactHash:entry.artifact?.manifest.artifactHash,error:entry.error}))};await writeAtomic(resolve(resolvedDir,'matrix-summary.json'),JSON.stringify(summary));return summary;
  }finally{if(!this.browserProvider&&--sharedBatchJobs===0)await closeSharedBrowser();}
 }
}
