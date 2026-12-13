import {setTimeout,clearTimeout,setInterval,clearInterval} from 'node:timers';
import {Buffer} from 'node:buffer';
import {watch} from 'node:fs';
import {readFile,stat} from 'node:fs/promises';
import {parseAuthoringJson} from '../../../packages/creative-project/src/strict-json.ts';
import {capabilities,capabilitiesForPacks,capabilitySummary,compactCapabilities,limits} from './contracts.mjs';
import {buildInspectTree,NativeAgentTools} from './agent-tools.mjs';
import {check,exact} from './document.mjs';
import {NativeReview} from './review.mjs';
import {reviewRuntimeBundle} from './compiler.mjs';
import {listDemosWithStatus,materializeDemo} from './demos.mjs';
import {AssetCatalog,discoverAssets} from './asset-catalog.mjs';
import {RemoteCc0Fetcher} from './remote-cc0-fetcher.mjs';
import {stageVerifiedCc0Assets} from './cc0-staging.mjs';
import {fetchCc0Properties} from './cc0-inputs.mjs';
import {prepAssets} from './asset-prep.mjs';
import {PACKAGE_ROOT} from '../runtime-paths.mjs';
import {projectWinCueTrack,replaceProjectWinCue,winCuePreview} from './win-cues.mjs';
import {composeStarter,listStarters} from './starters.mjs';
import {importProjectFile} from './local-bundle.mjs';
import {BUNDLE_LIMIT} from './project-bundle.mjs';
import {buildQuickEditOperations,summarizeQuickEdit} from './quick-edit.mjs';
import {lowerAssets} from './assets.mjs';
import {assertStorePath} from './store-path.mjs';
import {randomUUID} from 'node:crypto';
import {relative,resolve,sep,dirname,basename} from 'node:path';

export function nativeApi(service,{catalog,remoteFetcher}={}){
 const review=new NativeReview(service);
 const assetCatalog=catalog??new AssetCatalog({root:PACKAGE_ROOT});
 const cc0Fetcher=remoteFetcher??new RemoteCc0Fetcher({workspaceRoot:service.store.workspaceRoot,catalog:assetCatalog});
 const matrixJobs=new Map();
 const eventStreams=new Set();
 const projectEvent=async id=>{
  const [current,metadata]=await Promise.all([service.read(id),review.read(id)]);
  const requests=metadata.requests.filter(item=>!item.readOnly);
  const candidate=requests.findLast(item=>item.status==='candidate'&&(item.baseline??item.expected)?.revisionId===current.revisionId);
  return {revisionId:current.revisionId,contentHash:current.contentHash,pendingReviewCount:requests.filter(item=>['waiting','claimed','building','candidate','needs-scope','rejected'].includes(item.status)).length,latestCandidateId:candidate?.id??null};
 };
 const availableTemplates=async()=>{
  const starterInfo=listStarters();
  return {starters:starterInfo.starters,defaults:starterInfo.defaults,guidance:starterInfo.guidance,templates:starterInfo.starters.map(item=>({
   id:item.id,kind:'starter',name:item.name,genre:item.genre,description:item.tagline,
   mechanic:item.mechanic,previews:[],defaults:starterInfo.defaults,
  }))};
 };
 const uniqueSlug=async(raw,fallback)=>{
  const base=String(raw??'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^[^a-z]+/,'').replace(/-+$/,'').slice(0,38);
  const slug=base.length>=2&&base!=='compose'?base:fallback;
  const existing=new Set((await service.store.list()).map(p=>p.id));
  if(!existing.has(slug))return slug;
  for(let n=2;n<999;n++){
   const suffix='-'+n;
   const candidate=slug.slice(0,48-suffix.length)+suffix;
   if(!existing.has(candidate))return candidate;
  }
  throw Error('E_PROJECT_EXISTS');
 };
 return Object.assign(async(req,res,url,port)=>{
 if(['/api/projects/from-chat','/api/projects/compose'].includes(url.pathname))return false;
 const match=/^\/api\/projects\/([a-z][a-z0-9-]{1,47})(?:\/(transactions\/preview|transactions|history|accept|export|render|review|events|win-cue|stage-cc0|budget|variants|export-matrix|quick-edit|qa-asset|qa|assets(?:\/[a-z][a-z0-9_.-]{0,95}(?:\/raw)?)?))?$/.exec(url.pathname);
 const matrixJob=/^\/api\/projects\/([a-z][a-z0-9-]{1,47})\/export-matrix\/([a-f0-9-]{36})$/.exec(url.pathname);
 const winCueMatch=/^\/api\/catalog\/win-cues\/([a-z0-9-]+)$/.exec(url.pathname);
 const startersRoute=url.pathname==='/api/starters';
 const startersComposeRoute=url.pathname==='/api/starters/compose';
 const importProjectRoute=url.pathname==='/api/projects/import';
 const assetsCatalogRoute=url.pathname==='/api/assets/catalog';
 const assetsFetchRoute=url.pathname==='/api/assets/fetch-cc0';
 const assetsPrepRoute=url.pathname==='/api/assets/prep';
 const demosRoute=url.pathname==='/api/demos';
 const demosOpenRoute=url.pathname==='/api/demos/open';
 const top=startersRoute||startersComposeRoute||importProjectRoute||assetsCatalogRoute||assetsFetchRoute||assetsPrepRoute||demosRoute||demosOpenRoute||['/api/open','/api/creation/capabilities','/api/projects'].includes(url.pathname);
 if(!match&&!matrixJob&&!winCueMatch&&!top&&url.pathname!=='/review-runtime.js')return false;
 const json=(status,value)=>{if(res.headersSent||res.writableEnded)return;res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
 try{check(req.headers.host==='127.0.0.1:'+port,'E_NATIVE_ORIGIN');
 if(match?.[2]==='events'){
  check(req.method==='GET','E_NATIVE_METHOD');
  const allowedOrigin='http://127.0.0.1:'+port;
  check(!req.headers.origin||req.headers.origin===allowedOrigin,'E_NATIVE_ORIGIN');
  check(!req.headers['sec-fetch-site']||['same-origin','none'].includes(String(req.headers['sec-fetch-site'])),'E_NATIVE_ORIGIN');
  check(eventStreams.size<16,'E_NATIVE_STREAM_LIMIT');
  const id=match[1],stream={watchers:[],debounce:null,ping:null,closed:false,lastSignature:'',emitSeq:0,cleanup:()=>{}};eventStreams.add(stream);
  const cleanup=(end=false)=>{
   if(stream.closed)return;stream.closed=true;eventStreams.delete(stream);
   if(stream.debounce)clearTimeout(stream.debounce);if(stream.ping)clearInterval(stream.ping);
   for(const watcher of stream.watchers)try{watcher.close();}catch{/* Ignore watcher teardown errors. */}
   if(end&&!res.writableEnded&&!res.destroyed)try{res.end();}catch{/* ignore */}
  };
  stream.cleanup=cleanup;
  req.once('close',()=>cleanup());res.once('close',()=>cleanup());res.once('error',()=>cleanup());
  try{
   const initialPayload=await projectEvent(id);const journalPath=await service.history.file(id);if(stream.closed)return true;
   stream.lastSignature=JSON.stringify(initialPayload);
   const emit=async()=>{
    stream.debounce=null;if(stream.closed)return;
    const seq=++stream.emitSeq;
    try{
     const payload=await projectEvent(id),signature=JSON.stringify(payload);
     if(stream.closed||seq!==stream.emitSeq||res.writableEnded||res.destroyed)return;
     if(signature!==stream.lastSignature){stream.lastSignature=signature;res.write(`event: project-updated\ndata: ${signature}\n\n`);}
    }catch{cleanup(true);}
   };
   const schedule=()=>{if(stream.closed)return;if(stream.debounce)clearTimeout(stream.debounce);stream.debounce=setTimeout(()=>{void emit();},150);stream.debounce.unref?.();};
   const addWatcher=(targetPath,listener)=>{
    const watcher=watch(targetPath,listener);
    watcher.unref?.();
    watcher.on('error',()=>cleanup(true));
    stream.watchers.push(watcher);
   };
   const projectRoot=resolve(service.store.root,id);
   addWatcher(projectRoot,schedule);
   addWatcher(resolve(projectRoot,'revisions'),schedule);
   const journalName=basename(journalPath);
   addWatcher(dirname(journalPath),(event,filename)=>{if(!filename||filename.toString()===journalName)schedule();});
   res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});
   res.write('retry: 3000\n\n');
   stream.ping=setInterval(()=>{if(stream.closed||res.writableEnded||res.destroyed){cleanup();return;}try{res.write(': ping\n\n');}catch{cleanup(true);}},25000);stream.ping.unref();
  }catch(error){cleanup(res.headersSent);if(res.headersSent)return true;throw error;}
  return true;
 }
 if(url.pathname==='/review-runtime.js'){
  check(req.method==='GET','E_NATIVE_METHOD');
  res.setHeader('Content-Type','text/javascript');res.end(await reviewRuntimeBundle());return true;
 }
 if(winCueMatch||(match?.[2]==='win-cue'&&req.method==='GET')){
  check(req.method==='GET','E_NATIVE_METHOD');
  const asset=winCueMatch?await winCuePreview(winCueMatch[1]):await projectWinCueTrack(service,match[1],url.searchParams.get('track'));
  res.writeHead(200,{'Content-Type':asset.mime,'X-Content-Type-Options':'nosniff'});res.end(asset.bytes);
  return true;
 }
 if(startersRoute){
  check(req.method==='GET','E_NATIVE_METHOD');
  json(200,await availableTemplates());return true;
 }
 if(match?.[2]==='qa-asset'&&req.method==='GET'){
  const rel=url.searchParams.get('file');
  check(typeof rel==='string'&&rel.length>0&&rel.length<=260&&!rel.includes('\0')&&!rel.startsWith('/')&&!rel.includes('..')&&!rel.includes('\\')&&!rel.split('/').some(seg=>!seg||seg.startsWith('.'))&&/\.(?:png|jpg|jpeg|webp)$/i.test(rel),'E_NATIVE_ARGUMENT');
  const qaRoot=resolve(service.store.root,match[1],'qa');
  const target=resolve(qaRoot,rel);
  check(target.startsWith(qaRoot+sep),'E_NATIVE_NOT_FOUND');
  await assertStorePath(target);
  const info=await stat(target);
  check(info.isFile(),'E_NATIVE_NOT_FOUND');
  const bytes=await readFile(target);
  const ext=rel.toLowerCase().split('.').pop();
  const mime=ext==='png'?'image/png':ext==='webp'?'image/webp':'image/jpeg';
  res.writeHead(200,{'Content-Type':mime,'X-Content-Type-Options':'nosniff'});res.end(bytes);
  return true;
 }
 const rawAssetMatch=match?.[2]&&req.method==='GET'?/^assets\/([a-z][a-z0-9_.-]{0,95})\/raw$/.exec(match[2]):null;
 if(rawAssetMatch){
  const assetId=rawAssetMatch[1];
  const current=await service.read(match[1]);
  const asset=current.project.assets.find(item=>item.id===assetId);
  check(asset,'E_NATIVE_NOT_FOUND');
  const [lowered]=await lowerAssets(resolve(service.store.root,match[1]),[asset]);
  res.writeHead(200,{'Content-Type':asset.mime,'X-Content-Type-Options':'nosniff'});
  res.end(Buffer.from(lowered.data,'base64'));
  return true;
 }
 if(assetsCatalogRoute){
  check(req.method==='GET','E_NATIVE_METHOD');
  const limitParam=url.searchParams.get('limit');
  const limit=limitParam!==null?Number(limitParam):40;
  check(Number.isInteger(limit)&&limit>=1&&limit<=100,'E_NATIVE_ARGUMENT');
  const result=await discoverAssets(assetCatalog,cc0Fetcher,{
   query:url.searchParams.get('query')??'',
   kind:url.searchParams.get('kind')??undefined,
   styleFamily:url.searchParams.get('styleFamily')??undefined,
   includeRemote:url.searchParams.get('includeRemote')==='1'||url.searchParams.get('includeRemote')==='true',
   includeLegacyDemos:['1','true'].includes(url.searchParams.get('includeLegacyDemos')),
   limit,
  });
  json(200,result);
  return true;
 }
 if(demosRoute){
  check(req.method==='GET','E_NATIVE_METHOD');
  json(200,{demos:await listDemosWithStatus(service)});return true;
 }
 if(match?.[2]==='review'&&req.method==='GET'){
  const candidate=url.searchParams.get('candidate');
  json(200,candidate?await review.candidate(match[1],candidate):url.searchParams.get('bundle')==='1'?await review.bundle(match[1]):await review.read(match[1]));
  return true;
 }
 if(req.method==='GET'){if(url.pathname==='/api/open'){const id=url.searchParams.get('project'),opened=await service.store.open(id);if(opened.project.base.kind!=='native-scene')return false;const result=await service.read(id);json(200,{...result,projectId:id,inputKind:'native-scene-document'});return true;}if(url.pathname==='/api/creation/capabilities'){const summary=url.searchParams.get('summary'),format=url.searchParams.get('format'),packsParam=url.searchParams.get('packs'),namesParam=url.searchParams.get('names');if(summary==='1'||summary==='true'){json(200,capabilitySummary());return true;}check(format===null||format==='full'||format==='compact','E_NATIVE_ARGUMENT');const packs=packsParam?packsParam.split(',').filter(Boolean):undefined,names=namesParam?namesParam.split(',').filter(Boolean):undefined;if(format==='compact'){json(200,compactCapabilities({packs,names}));return true;}if(names){const tools=new NativeAgentTools(service);json(200,await tools.run({command:'contracts',packs,names}));return true;}json(200,packs?capabilitiesForPacks(packs):capabilities());return true;}else if(url.pathname==='/api/projects'){const projects=await service.store.list();for(const p of projects)if(p.kind==='native-scene'){const r=await service.read(p.id);p.workingRevision=r.revisionId;}json(200,{projects});}else if(matrixJob){const job=matrixJobs.get(matrixJob[2]);check(job&&job.projectId===matrixJob[1],'E_NATIVE_NOT_FOUND');json(200,job);return true;}else if(match?.[2]==='budget'){const target=url.searchParams.get('target')??'standalone-browser-draft',variantId=url.searchParams.get('variant')??undefined,fitTargetBudget=url.searchParams.get('fit')==='1'||url.searchParams.get('fit')==='true',preferWebp=url.searchParams.get('webp')==='1'||url.searchParams.get('webp')==='true';json(200,await service.estimateBudget(match[1],{target,variantId,revisionId:url.searchParams.get('revision')??undefined,fitTargetBudget,preferWebp}));}else if(match?.[2]==='variants'){const variantId=url.searchParams.get('variant');json(200,variantId?await service.diffVariant(match[1],variantId,{revisionId:url.searchParams.get('revision')??undefined}):await service.listVariants(match[1]));}else if(match?.[2]==='render')json(200,await service.render(match[1],url.searchParams.get('revision')));else if(match?.[2]?.startsWith('assets/')){const r=await service.read(match[1]),asset=r.project.assets.find(a=>a.id===match[2].slice(7));check(asset,'E_NATIVE_NOT_FOUND');json(200,asset);}else if(match&&!match[2]){const current=await service.read(match[1],url.searchParams.get('revision')??undefined);const tree=url.searchParams.get('tree');json(200,tree==='1'||tree==='true'?buildInspectTree(match[1],current,url.searchParams.get('sceneId')??undefined):current);}else check(false,'E_NATIVE_METHOD');return true;}
 check(req.method==='POST','E_NATIVE_METHOD');check(req.headers.origin==='http://127.0.0.1:'+port,'E_NATIVE_ORIGIN');check(req.headers['content-type']==='application/json','E_NATIVE_CONTENT_TYPE');req.setTimeout(15000,()=>req.destroy());let bytes=0;const chunks=[];const assetUpload=match?.[2]==='assets',maxBytes=importProjectRoute?BUNDLE_LIMIT+1024*1024:assetUpload?12*1024*1024:limits.transactionBytes;for await(const chunk of req){bytes+=chunk.length;check(bytes<=maxBytes,'E_NATIVE_SIZE');chunks.push(chunk);}req.setTimeout(0);const body=parseAuthoringJson(Buffer.concat(chunks).toString(),{bytes:maxBytes,nodes:limits.nodes,depth:limits.depth,allowNull:match?.[2]==='review'});
 if(startersComposeRoute){
  check(exact(body,['starter','id','name','ctaLabel','winTitle','timeoutTitle','durationSeconds','winHoldSeconds','palette','androidUrl','art','audio','includeLegacyDemos'])&&typeof body.starter==='string','E_NATIVE_ARGUMENT');
  const resolvedId=body.id?String(body.id):await uniqueSlug(body.name||body.starter,body.starter);
  const composed=await composeStarter({...body,id:resolvedId,deliver:false},{service,catalog:assetCatalog,remoteFetcher:cc0Fetcher,workspaceRoot:service.store.workspaceRoot});
  const read=await service.read(composed.projectId);
  json(201,{...composed,name:read.project.creativeBrief?.goal??body.name??composed.projectId,revisionId:read.revisionId,contentHash:read.contentHash});
  return true;
 }
 if(importProjectRoute){
  check(exact(body,['bundleText','copy'])&&typeof body.bundleText==='string'&&body.bundleText.length>0&&(body.copy===undefined||typeof body.copy==='boolean'),'E_NATIVE_ARGUMENT');
  let imported;
  try{
   imported=await importProjectFile(service,body.bundleText,{copy:body.copy!==false});
  }catch(error){
   if(/^E_[A-Z0-9_]+$/.test(error.message))throw error;
   if(/exceeds 64 MiB/i.test(error.message??''))throw Error('E_BUNDLE_SIZE',{cause:error});
   throw Error('E_BUNDLE_INVALID',{cause:error});
  }
  const read=await service.read(imported.projectId);
  json(201,{...imported,name:read.project.creativeBrief?.goal??imported.projectId,revisionId:read.revisionId,contentHash:read.contentHash,editorUrl:'/?project='+encodeURIComponent(imported.projectId)});
  return true;
 }
 if(assetsFetchRoute){
  check(exact(body,Object.keys(fetchCc0Properties))&&typeof body.sourceUrl==='string'&&(body.includeLegacyDemos===undefined||typeof body.includeLegacyDemos==='boolean'),'E_NATIVE_ARGUMENT');
  json(200,await cc0Fetcher.fetchPackWithFallback(body));
  return true;
 }
 if(assetsPrepRoute){
  check(exact(body,['items'])&&Array.isArray(body.items),'E_NATIVE_ARGUMENT');
  json(200,await prepAssets({workspaceRoot:service.store.workspaceRoot,items:body.items,catalog:assetCatalog,remoteFetcher:cc0Fetcher}));
  return true;
 }
 if(demosOpenRoute){
  check(exact(body,['id']),'E_NATIVE_ARGUMENT');
  json(200,await materializeDemo(service,body.id));
  return true;
 }
 if(url.pathname==='/api/projects'){check(body.kind===undefined||body.kind==='native-scene','E_NATIVE_KIND');json(201,await service.create(body));return true;}
 check(match,'E_NATIVE_NOT_FOUND');const [,id,route]=match;const fields={history:['expected','action'],accept:['revisionId','contentHash']}[route];if(fields)check(exact(body,fields)&&fields.every(key=>Object.hasOwn(body,key)),'E_NATIVE_ARGUMENT');
 if(route==='export')check(exact(body,['revisionId','target','fitTargetBudget','preferWebp','variantId','confirmReviewed'])&&Object.hasOwn(body,'revisionId')&&Object.hasOwn(body,'target')&&(body.fitTargetBudget===undefined||typeof body.fitTargetBudget==='boolean')&&(body.preferWebp===undefined||typeof body.preferWebp==='boolean'),'E_NATIVE_ARGUMENT');
 if(route==='export-matrix')check(exact(body,['revisionId','variants','targets','fitTargetBudget','preferWebp','confirmReviewed','outputDir'])&&typeof body.revisionId==='string'&&Array.isArray(body.variants)&&Array.isArray(body.targets)&&(body.preferWebp===undefined||typeof body.preferWebp==='boolean'),'E_NATIVE_ARGUMENT');
 if(route==='variants')check(exact(body,['action','variant','variantId','expectedVariantRevision','preset','id','label','language','texts','actionTexts','variables','storeUrl','direction','text'])&&['upsert','delete','preset'].includes(body.action),'E_NATIVE_ARGUMENT');
 if(route==='assets')check((exact(body,['expected','asset'])&&Object.hasOwn(body,'expected')&&Object.hasOwn(body,'asset'))||(exact(body,['expected','assets'])&&Object.hasOwn(body,'expected')&&Object.hasOwn(body,'assets')),'E_NATIVE_ARGUMENT');
 if(route==='stage-cc0')check(exact(body,['expected','items'])&&Object.hasOwn(body,'expected')&&Array.isArray(body.items),'E_NATIVE_ARGUMENT');
 if(route==='review')json(200,await review.post(id,body));
 else if(route==='transactions/preview'){const {project,...preview}=await service.preview(id,body);void project;json(200,preview);}
 else if(route==='transactions')json(201,await service.transact(id,body));
 else if(route==='assets')json(201,Array.isArray(body.assets)?await service.uploadBatch(id,body):await service.upload(id,body));
 else if(route==='stage-cc0')json(201,await stageVerifiedCc0Assets({service,projectId:id,expected:body.expected,items:body.items,catalog:assetCatalog,remoteFetcher:cc0Fetcher}));
 else if(route==='win-cue')json(201,await replaceProjectWinCue(service,id,body));
 else if(route==='history')json(200,await service.navigate(id,body));
 else if(route==='accept')json(200,await service.accept(id,body));
 else if(route==='variants'){
  if(body.action==='upsert')json(200,await service.upsertVariant(id,body.variant,{expectedVariantRevision:body.expectedVariantRevision}));
  else if(body.action==='delete')json(200,await service.deleteVariant(id,body.variantId,{expectedVariantRevision:body.expectedVariantRevision}));
  else json(201,await service.createPresetVariant(id,body));
 }
 else if(route==='export-matrix'){
  const jobId=randomUUID(),requested=body.outputDir?resolve(service.store.workspaceRoot,body.outputDir):resolve(service.store.root,id,'exports',jobId),workspace=resolve(service.store.workspaceRoot);check(requested===workspace||requested.startsWith(workspace+sep),'E_AGENT_OUTPUT');
  const job={projectId:id,jobId,status:'RUNNING',progress:[]};matrixJobs.set(jobId,job);json(202,{jobId,status:'RUNNING'});
  void service.exportVariantMatrix(id,{...body,outputDir:requested,onProgress:progress=>{job.progress.push({...progress,at:Date.now()});}}).then(result=>{Object.assign(job,result);}).catch(error=>{job.status='FAILED';job.error=/^E_[A-Z0-9_]+$/.test(error.message)?error.message:'E_NATIVE_FAILED';}).finally(()=>{for(const [key,value]of matrixJobs)if(key!==jobId&&value.completedAt&&Date.now()-value.completedAt>3600000)matrixJobs.delete(key);job.completedAt=Date.now();});
 }
 else if(route==='quick-edit'){
  check(exact(body,['expected','edits'])&&Object.hasOwn(body,'expected')&&Array.isArray(body.edits),'E_QUICK_EDIT_ARGUMENT');
  const current=await service.read(id);
  check(body.expected?.revisionId===current.revisionId&&body.expected?.contentHash===current.contentHash,'E_NATIVE_STALE');
  const operations=buildQuickEditOperations(current.project,body.edits);
  const envelope={format:'tora-transaction-1',expected:body.expected,operations};
  const preview=await service.preview(id,envelope);
  const committed=await service.transact(id,{...envelope,previewDigest:preview.previewDigest});
  const updated=await service.read(id,committed.revisionId);
  json(200,{revisionId:committed.revisionId,contentHash:committed.contentHash,quickEdit:summarizeQuickEdit(updated.project)});
 }
 else if(route==='qa'){
  check(exact(body,['revisionId','target','variantId','fitTargetBudget','preferWebp'])&&(body.preferWebp===undefined||typeof body.preferWebp==='boolean'),'E_NATIVE_ARGUMENT');
  const target=body.target??'standalone-browser-draft';
  const variantId=body.variantId&&body.variantId!=='base'?body.variantId:undefined;
  const fitTargetBudget=Boolean(body.fitTargetBudget);
  const report=await service.runQa(id,{
   revisionId:body.revisionId,
   target,
   variantId,
   fitTargetBudget,
   preferWebp:body.preferWebp===true,
   motionFilmstrip:true,
   recordVideo:false,
  });
  const budget=await service.estimateBudget(id,{target,variantId,revisionId:body.revisionId,fitTargetBudget,preferWebp:body.preferWebp===true});
  const qaRoot=resolve(service.store.root,id,'qa');
  const assetUrl=relPath=>{
   if(!relPath||!report.outputDir)return null;
   const full=resolve(report.outputDir,relPath);
   if(!full.startsWith(qaRoot+sep))return null;
   const rel=relative(qaRoot,full).split(sep).join('/');
   return `/api/projects/${encodeURIComponent(id)}/qa-asset?file=${encodeURIComponent(rel)}`;
  };
  const sheet=report.contactSheets?.find(item=>item.state==='all')??report.contactSheets?.[0];
  const filmstrip=report.motionFilmstrips?.[0];
  json(200,{
   ok:Boolean(report.ok),
   target,
   bytes:budget.totalBytes,
   cacheHit:Boolean(report.cacheHit),
   blockers:report.blockers??[],
   warnings:report.warnings??[],
   checkedStates:report.summary?.checkedStates??[],
   storeCta:report.checks?.browser?.storeCta??null,
   contactSheetUrl:assetUrl(sheet?.path),
   filmstripUrl:assetUrl(filmstrip?.path),
  });
 }
 else if(route==='export')json(200,await service.export(id,body));
 else check(false,'E_NATIVE_METHOD');return true;
 }catch(e){const msg=String(e?.message??'');const code=/^E_[A-Z0-9_]+$/.test(msg)?msg:/Executable doesn't exist|playwright install|browserType\.launch/i.test(msg)?'E_CHROMIUM_MISSING':e.code==='EEXIST'?'E_NATIVE_EXISTS':e.code==='ENOENT'?'E_NATIVE_NOT_FOUND':'E_NATIVE_FAILED';const status=code.includes('STALE')||code.endsWith('EXISTS')?409:code==='E_NATIVE_STREAM_LIMIT'?429:code.includes('ORIGIN')?403:code.includes('SIZE')||code.includes('LIMIT')?413:code.includes('NOT_FOUND')?404:code.startsWith('E_V2_')||code.includes('ENVELOPE')||code.includes('ARGUMENT')||code.includes('JSON')||code.includes('METHOD')||code.includes('CONTENT_TYPE')?400:422;json(status,{error:code,...(e.detail?{detail:e.detail}:{})});return true;}
 },{close(){for(const stream of [...eventStreams])stream.cleanup(true);}});}
