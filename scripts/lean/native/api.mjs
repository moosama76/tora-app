import process from 'node:process';
import {Buffer} from 'node:buffer';
import {existsSync} from 'node:fs';
import {readFile,stat} from 'node:fs/promises';
import {parseAuthoringJson} from '../../../packages/creative-project/src/strict-json.ts';
import {capabilities,capabilitiesForPacks,capabilitySummary,compactCapabilities,limits} from './contracts.mjs';
import {buildInspectTree,NativeAgentTools} from './agent-tools.mjs';
import {check,exact} from './document.mjs';
import {NativeReview} from './review.mjs';
import {ReviewConnection} from './review-connection.mjs';
import {configuredReviewAgent,configuredReviewInterpreter,reviewRoutingFlags} from './review-resolver.mjs';
import {requestReviewCompletion,reviewProviderConfig} from './review-provider.mjs';
import {ReviewIntake} from './review-intake.mjs';
import {reviewRuntimeBundle} from './compiler.mjs';
import {composeFromFreePack,freePackPreview,listFreePacks} from './chat-compose.mjs';
import {listDemosWithStatus,materializeDemo} from './demos.mjs';
import {AssetCatalog} from './asset-catalog.mjs';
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
import {LANGUAGE_PATTERN} from './variants.mjs';
import {randomUUID} from 'node:crypto';
import {relative,resolve,sep} from 'node:path';

const connectionErrors={
 E_REVIEW_KEY_FORMAT:400,E_REVIEW_KEY_SAVE:500,E_MODEL_AUTH:401,E_MODEL_FORBIDDEN:403,
 E_MODEL_QUOTA:402,E_MODEL_UNAVAILABLE:422,E_MODEL_UNSUPPORTED_CAPABILITY:422,
 E_MODEL_RATE_LIMIT:429,E_MODEL_TIMEOUT:504,E_MODEL_TRANSPORT:502,
 E_MODEL_UPSTREAM:502,E_MODEL_REQUEST:502,
};
export function nativeApi(service,connection=new ReviewConnection(service.store.root),{agentFactory,catalog,remoteFetcher}={}){
 const intakes=new ReviewIntake(service,{connection,agentFactory});
 const assetCatalog=catalog??new AssetCatalog({root:PACKAGE_ROOT});
 const cc0Fetcher=remoteFetcher??new RemoteCc0Fetcher({workspaceRoot:service.store.workspaceRoot,catalog:assetCatalog});
 const matrixJobs=new Map();
 const providerForConnection=async()=>{
  if(process.env.TORA_REVIEW_PROVIDER){
   const config=reviewProviderConfig();
   return {
    config,
    info:config?{
     provider:config.provider,
     providerLabel:config.provider,
     model:config.model,
     modelLabel:config.model,
     vision:Boolean(config.vision),
     verified:config.provider!=='orca'&&config.provider!=='openai-compatible',
    }:undefined,
   };
  }
  const active=await connection.read();
  if(!active)return {config:undefined,info:undefined};
  const config=reviewProviderConfig({
   provider:active.provider,
   model:active.model,
   endpoint:active.endpoint,
   apiKey:active.apiKey,
   vision:active.vision,
  });
  return {
   config,
   info:{
    provider:active.provider,
    providerLabel:active.providerLabel,
    model:active.model,
    modelLabel:active.modelLabel,
    capabilities:active.capabilities,
    audioSummary:active.audioSummary,
    videoSummary:active.videoSummary,
    verified:Boolean(active.verified),
    legacy:Boolean(active.legacy),
   },
  };
 };
 const reviewForConnection=async()=>{
  const {config:provider,info:connectionInfo}=await providerForConnection();
  const routing=reviewRoutingFlags();
  return new NativeReview(service,{
   agent:configuredReviewAgent(provider,connection.fetch),
   interpreter:routing.interpretation?configuredReviewInterpreter(provider,connection.fetch):undefined,
   deterministic:routing.deterministic,
   connectionInfo,
  });
 };
 const FREE_PACK_PROBES={
  'tiny-farm':'assets/kenney-harvest/imported/Tiles/tile_0008.png',
  'crop-sort':'assets/kenney-harvest/imported/Tiles/tile_0008.png',
  'star-salvage':'assets/kenney-space-salvage/imported/PNG/playerShip1_blue.png',
 };
 const STARTER_META={
  'stack-and-serve':{genre:'3D Cooking',tagline:'Stack 5 3D burger ingredients to complete an order with celebratory end card.'},
  'tap-targets':{genre:'2D Racing',tagline:'Tap cars arriving in pit boxes with crisp arcade feedback and Store CTA.'},
 };
 const availableTemplates=async()=>{
  const starterInfo=listStarters();
  const templates=[];
  for(const item of starterInfo.starters){
   const meta=STARTER_META[item.id]??{genre:'Playable starter',tagline:item.mechanic};
   templates.push({
    id:item.id,kind:'starter',name:item.name,genre:meta.genre,
    description:meta.tagline,mechanic:item.mechanic,previews:[],defaults:starterInfo.defaults,
   });
  }
  try{
   const free=await listFreePacks();
   for(const pack of free.visualPacks??[]){
    const probe=FREE_PACK_PROBES[pack.id];
    if(probe&&existsSync(resolve(PACKAGE_ROOT,probe))){
     templates.push({
      id:pack.id,kind:'free-pack',name:pack.label.replace(/\s+Art Pack$/i,''),
      genre:pack.mechanicLabel,description:pack.description,
      previews:pack.previews,defaultAudioPack:pack.defaultAudioPack,
     });
    }
   }
  }catch{/* Ignore catalog lookup error when packs are absent in lean installs. */}
  return {starters:starterInfo.starters,defaults:starterInfo.defaults,templates};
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
 const translateLocalizable=async(projectId,{language,label})=>{
  check(typeof language==='string'&&LANGUAGE_PATTERN.test(language),'E_NATIVE_ARGUMENT');
  check(label===undefined||(typeof label==='string'&&label.length<=60),'E_NATIVE_ARGUMENT');
  const safeLabel=typeof label==='string'?[...label].filter(ch=>{const code=ch.codePointAt(0);return code>=32&&code!==127;}).join('').trim():'';
  const {config:provider,info}=await providerForConnection();
  check(provider?.apiKey&&info?.verified,'E_BYOK_NOT_CONFIGURED');
  const variantsInfo=await service.listVariants(projectId);
  const localizable=variantsInfo.localizable??{texts:{},actionTexts:{},variables:{}};
  const instructions=[
   `Translate all playable-ad UI strings into language "${language}"${safeLabel?` (${safeLabel})`:''}.`,
   'Return ONLY one JSON object with exact keys "texts", "actionTexts", and "variables", matching the exact record IDs provided.',
   'Keep every translation short and punchy for mobile playable ads (buttons <= 3 words). Preserve every {{placeholder}} token verbatim.',
  ].join('\n');
  const envelope=await requestReviewCompletion({
   config:{...provider,timeoutMs:30000,maximumResponseBytes:32768},
   fetchImpl:connection.fetch,
   request:{
    model:provider.model,
    messages:[
     {role:'system',content:instructions},
     {role:'user',content:JSON.stringify(localizable)},
    ],
    max_tokens:1024,
    response_format:{type:'json_object'},
    stream:false,
   },
  });
  const raw=envelope.choices?.[0]?.message?.content;
  check(typeof raw==='string'&&raw.trim(),'E_REVIEW_MODEL_RESPONSE');
  const stripped=raw.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim();
  let parsed;
  try{parsed=JSON.parse(stripped);}catch{throw Error('E_REVIEW_MODEL_RESPONSE');}
  check(parsed&&typeof parsed==='object'&&!Array.isArray(parsed),'E_REVIEW_MODEL_RESPONSE');
  const stripControl=(value,allowNewline)=>[...value].filter(ch=>{
   const code=ch.codePointAt(0);
   return (code>=32&&code!==127)||(allowNewline&&code===10);
  }).join('');
  const sanitizeMap=(source,translated,allowNewline=false)=>{
   const srcObj=translated&&typeof translated==='object'&&!Array.isArray(translated)?translated:{};
   const out={};
   for(const [k,orig]of Object.entries(source??{})){
    const candidate=typeof srcObj[k]==='string'?stripControl(srcObj[k],allowNewline).trim():'';
    const origPlaceholders=[...String(orig).matchAll(/\{\{[^}]+\}\}/g)].map(m=>m[0]);
    const keepsPlaceholders=origPlaceholders.every(token=>candidate.includes(token));
    out[k]=candidate&&keepsPlaceholders?candidate.slice(0,512):orig;
   }
   return out;
  };
  return {
   language,
   model:info.modelLabel??info.model,
   texts:sanitizeMap(localizable.texts,parsed.texts,true),
   actionTexts:sanitizeMap(localizable.actionTexts,parsed.actionTexts,false),
   variables:sanitizeMap(localizable.variables,parsed.variables,false),
  };
 };
 return async(req,res,url,port)=>{
 const match=/^\/api\/projects\/([a-z][a-z0-9-]{1,47})(?:\/(transactions\/preview|transactions|history|accept|export|render|review|win-cue|stage-cc0|budget|variants\/translate|variants|export-matrix|quick-edit|qa-asset|qa|assets(?:\/[a-z][a-z0-9_.-]{0,95}(?:\/raw)?)?))?$/.exec(url.pathname);
 const matrixJob=/^\/api\/projects\/([a-z][a-z0-9-]{1,47})\/export-matrix\/([a-f0-9-]{36})$/.exec(url.pathname);
 const intake=/^\/api\/review-intakes(?:\/([a-f0-9-]{36})(?:\/(submit|assets|references|cancel|retry)(?:\/([a-z0-9_.-]+))?)?)?$/.exec(url.pathname);
 const previewMatch=/^\/api\/catalog\/preview\/([a-z0-9-]+)$/.exec(url.pathname);
 const winCueMatch=/^\/api\/catalog\/win-cues\/([a-z0-9-]+)$/.exec(url.pathname);
 const connectionRoute=url.pathname==='/api/review/connection';
 const catalogRoute=url.pathname==='/api/catalog/packs';
 const startersRoute=url.pathname==='/api/starters';
 const startersComposeRoute=url.pathname==='/api/starters/compose';
 const importProjectRoute=url.pathname==='/api/projects/import';
 const assetsCatalogRoute=url.pathname==='/api/assets/catalog';
 const assetsFetchRoute=url.pathname==='/api/assets/fetch-cc0';
 const assetsPrepRoute=url.pathname==='/api/assets/prep';
 const fromChatRoute=url.pathname==='/api/projects/from-chat';
 const demosRoute=url.pathname==='/api/demos';
 const demosOpenRoute=url.pathname==='/api/demos/open';
 const top=connectionRoute||catalogRoute||startersRoute||startersComposeRoute||importProjectRoute||assetsCatalogRoute||assetsFetchRoute||assetsPrepRoute||fromChatRoute||demosRoute||demosOpenRoute||['/api/open','/api/creation/capabilities','/api/projects'].includes(url.pathname);
 if(!match&&!matrixJob&&!intake&&!previewMatch&&!winCueMatch&&!top&&url.pathname!=='/review-runtime.js')return false;
 const json=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
 try{check(req.headers.host==='127.0.0.1:'+port,'E_NATIVE_ORIGIN');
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
 if(catalogRoute){
  check(req.method==='GET','E_NATIVE_METHOD');
  json(200,await listFreePacks());return true;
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
  const result=await cc0Fetcher.search({
   query:url.searchParams.get('query')??'',
   kind:url.searchParams.get('kind')??undefined,
   styleFamily:url.searchParams.get('styleFamily')??undefined,
   includeRemote:url.searchParams.get('includeRemote')==='1'||url.searchParams.get('includeRemote')==='true',
   limit,
  });
  json(200,{summary:assetCatalog.summary(),online:result.online,...(result.warning?{warning:result.warning}:{}),assets:result.assets,cachedRemoteCount:result.cachedRemoteMatches?.length??0,remotePacks:result.remotePacks});
  return true;
 }
 if(demosRoute){
  check(req.method==='GET','E_NATIVE_METHOD');
  json(200,{demos:await listDemosWithStatus(service)});return true;
 }
 if(previewMatch){
  check(req.method==='GET','E_NATIVE_METHOD');
  const file=await freePackPreview(previewMatch[1]);
  res.writeHead(200,{'Content-Type':file.mime,'X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=3600'});
  res.end(file.bytes);return true;
 }
 if(connectionRoute&&req.method==='GET'){
  json(200,await connection.status());return true;
 }
 if(intake&&req.method==='GET'){
  const [,id,route,assetId]=intake;
  if((route==='assets'||route==='references')&&assetId){
   const asset=route==='references'?await intakes.referenceAsset(id,assetId):await intakes.asset(id,assetId);
   res.writeHead(200,{'Content-Type':asset.mime,'X-Content-Type-Options':'nosniff'});res.end(asset.bytes);
  }else{
   check(id&&!route,'E_NATIVE_METHOD');json(200,await intakes.read(id));
  }
  return true;
 }
 if(match?.[2]==='review'&&req.method==='GET'){
  const review=await reviewForConnection();
  const candidate=url.searchParams.get('candidate');
  json(200,candidate?await review.candidate(match[1],candidate):url.searchParams.get('bundle')==='1'?await review.bundle(match[1]):await review.read(match[1]));
  return true;
 }
 if(req.method==='GET'){if(url.pathname==='/api/open'){const id=url.searchParams.get('project'),opened=await service.store.open(id);if(opened.project.base.kind!=='native-scene')return false;const result=await service.read(id);json(200,{...result,projectId:id,inputKind:'native-scene-document'});return true;}if(url.pathname==='/api/creation/capabilities'){const summary=url.searchParams.get('summary'),format=url.searchParams.get('format'),packsParam=url.searchParams.get('packs'),namesParam=url.searchParams.get('names');if(summary==='1'||summary==='true'){json(200,capabilitySummary());return true;}check(format===null||format==='full'||format==='compact','E_NATIVE_ARGUMENT');const packs=packsParam?packsParam.split(',').filter(Boolean):undefined,names=namesParam?namesParam.split(',').filter(Boolean):undefined;if(format==='compact'){json(200,compactCapabilities({packs,names}));return true;}if(names){const tools=new NativeAgentTools(service);json(200,await tools.run({command:'contracts',packs,names}));return true;}json(200,packs?capabilitiesForPacks(packs):capabilities());return true;}else if(url.pathname==='/api/projects'){const projects=await service.store.list();for(const p of projects)if(p.kind==='native-scene'){const r=await service.read(p.id);p.workingRevision=r.revisionId;}json(200,{projects});}else if(matrixJob){const job=matrixJobs.get(matrixJob[2]);check(job&&job.projectId===matrixJob[1],'E_NATIVE_NOT_FOUND');json(200,job);return true;}else if(match?.[2]==='budget'){const target=url.searchParams.get('target')??'standalone-browser-draft',variantId=url.searchParams.get('variant')??undefined,fitTargetBudget=url.searchParams.get('fit')==='1'||url.searchParams.get('fit')==='true';json(200,await service.estimateBudget(match[1],{target,variantId,revisionId:url.searchParams.get('revision')??undefined,fitTargetBudget}));}else if(match?.[2]==='variants'){const variantId=url.searchParams.get('variant');json(200,variantId?await service.diffVariant(match[1],variantId,{revisionId:url.searchParams.get('revision')??undefined}):await service.listVariants(match[1]));}else if(match?.[2]==='render')json(200,await service.render(match[1],url.searchParams.get('revision')));else if(match?.[2]?.startsWith('assets/')){const r=await service.read(match[1]),asset=r.project.assets.find(a=>a.id===match[2].slice(7));check(asset,'E_NATIVE_NOT_FOUND');json(200,asset);}else if(match&&!match[2]){const current=await service.read(match[1],url.searchParams.get('revision')??undefined);const tree=url.searchParams.get('tree');json(200,tree==='1'||tree==='true'?buildInspectTree(match[1],current,url.searchParams.get('sceneId')??undefined):current);}else check(false,'E_NATIVE_METHOD');return true;}
 check(req.method==='POST','E_NATIVE_METHOD');check(req.headers.origin==='http://127.0.0.1:'+port,'E_NATIVE_ORIGIN');check(req.headers['content-type']==='application/json','E_NATIVE_CONTENT_TYPE');req.setTimeout(15000,()=>req.destroy());let bytes=0;const chunks=[];const assetUpload=match?.[2]==='assets'||intake?.[2]==='assets',maxBytes=connectionRoute?8192:importProjectRoute?BUNDLE_LIMIT+1024*1024:assetUpload?12*1024*1024:limits.transactionBytes;for await(const chunk of req){bytes+=chunk.length;check(bytes<=maxBytes,'E_NATIVE_SIZE');chunks.push(chunk);}req.setTimeout(0);const body=parseAuthoringJson(Buffer.concat(chunks).toString(),{bytes:maxBytes,nodes:limits.nodes,depth:limits.depth,allowNull:match?.[2]==='review'});
 if(connectionRoute){
  if(body.action==='disconnect'){
   check(exact(body,['action']),'E_NATIVE_ARGUMENT');
   json(200,await connection.disconnect());
   return true;
  }
  if(body.action==='models'){
   check(exact(body,['action','provider','apiKey','endpoint','preset']),'E_NATIVE_ARGUMENT');
   json(200,await connection.listModels({provider:body.provider,apiKey:body.apiKey,endpoint:body.endpoint,preset:body.preset}));
   return true;
  }
  if(Object.hasOwn(body,'provider')||Object.hasOwn(body,'model')){
   check(exact(body,['provider','model','apiKey','endpoint','preset','vision']),'E_NATIVE_ARGUMENT');
   json(200,await connection.save({provider:body.provider,model:body.model,apiKey:body.apiKey,endpoint:body.endpoint,preset:body.preset,vision:body.vision}));
   return true;
  }
  check(exact(body,['apiKey']),'E_NATIVE_ARGUMENT');
  json(200,await connection.save(body.apiKey));
  return true;
 }
 if(fromChatRoute){
  const {config:providerConfig}=await providerForConnection();
  json(201,await composeFromFreePack(service,body,{providerConfig,fetchImpl:connection.fetch}));
  return true;
 }
 if(startersComposeRoute){
  check(exact(body,['starter','id','name','ctaLabel','winTitle','timeoutTitle','durationSeconds','winHoldSeconds','palette','androidUrl'])&&typeof body.starter==='string','E_NATIVE_ARGUMENT');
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
  check(exact(body,Object.keys(fetchCc0Properties))&&typeof body.sourceUrl==='string','E_NATIVE_ARGUMENT');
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
 if(intake){
  const [,id,route,assetId]=intake;
  check(!assetId,'E_NATIVE_METHOD');
  if(!id)json(201,await intakes.create(body));
  else if(route==='assets')json(201,await intakes.upload(id,body));
  else if(route==='submit')json(200,await intakes.submit(id,body));
  else if(route==='cancel'&&exact(body,[]))json(200,await intakes.cancel(id));
  else if(route==='retry'&&exact(body,[]))json(200,await intakes.retry(id));
  else check(false,'E_NATIVE_METHOD');
  return true;
 }
 if(url.pathname==='/api/projects'){check(body.kind===undefined||body.kind==='native-scene','E_NATIVE_KIND');json(201,await service.create(body));return true;}
 check(match,'E_NATIVE_NOT_FOUND');const [,id,route]=match;const fields={history:['expected','action'],accept:['revisionId','contentHash']}[route];if(fields)check(exact(body,fields)&&fields.every(key=>Object.hasOwn(body,key)),'E_NATIVE_ARGUMENT');
 if(route==='export')check(exact(body,['revisionId','target','fitTargetBudget','variantId','confirmReviewed'])&&Object.hasOwn(body,'revisionId')&&Object.hasOwn(body,'target')&&(body.fitTargetBudget===undefined||typeof body.fitTargetBudget==='boolean'),'E_NATIVE_ARGUMENT');
 if(route==='export-matrix')check(exact(body,['revisionId','variants','targets','fitTargetBudget','confirmReviewed','outputDir'])&&typeof body.revisionId==='string'&&Array.isArray(body.variants)&&Array.isArray(body.targets),'E_NATIVE_ARGUMENT');
 if(route==='variants')check(exact(body,['action','variant','variantId','expectedVariantRevision','preset','id','label','language','texts','actionTexts','variables','storeUrl','direction','text'])&&['upsert','delete','preset'].includes(body.action),'E_NATIVE_ARGUMENT');
 if(route==='assets')check((exact(body,['expected','asset'])&&Object.hasOwn(body,'expected')&&Object.hasOwn(body,'asset'))||(exact(body,['expected','assets'])&&Object.hasOwn(body,'expected')&&Object.hasOwn(body,'assets')),'E_NATIVE_ARGUMENT');
 if(route==='stage-cc0')check(exact(body,['expected','items'])&&Object.hasOwn(body,'expected')&&Array.isArray(body.items),'E_NATIVE_ARGUMENT');
 if(route==='review'){
  const review=await reviewForConnection();
  const saved=await review.post(id,body);
  // Once a batch is received, processing belongs to the server, even if the tab closes.
  const start=body.action==='request'&&saved.status==='waiting'&&(review.configured||review.hasDeterministicIntent(saved));
  json(200,start?await review.resolve(id,saved.id):saved);
 }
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
 else if(route==='variants/translate'){
  check(exact(body,['language','label']),'E_NATIVE_ARGUMENT');
  json(200,await translateLocalizable(id,body));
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
  check(exact(body,['revisionId','target','variantId','fitTargetBudget']),'E_NATIVE_ARGUMENT');
  const target=body.target??'standalone-browser-draft';
  const variantId=body.variantId&&body.variantId!=='base'?body.variantId:undefined;
  const fitTargetBudget=Boolean(body.fitTargetBudget);
  const report=await service.runQa(id,{
   revisionId:body.revisionId,
   target,
   variantId,
   fitTargetBudget,
   motionFilmstrip:true,
   recordVideo:false,
  });
  const budget=await service.estimateBudget(id,{target,variantId,revisionId:body.revisionId,fitTargetBudget});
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
 }catch(e){const msg=String(e?.message??'');const code=/^E_[A-Z0-9_]+$/.test(msg)?msg:/Executable doesn't exist|playwright install|browserType\.launch/i.test(msg)?'E_CHROMIUM_MISSING':e.code==='EEXIST'?'E_NATIVE_EXISTS':e.code==='ENOENT'?'E_NATIVE_NOT_FOUND':'E_NATIVE_FAILED';const status=code.includes('STALE')||code.endsWith('EXISTS')?409:code.includes('ORIGIN')?403:code.includes('SIZE')||code.includes('LIMIT')?413:code.includes('NOT_FOUND')?404:code.startsWith('E_V2_')||code.includes('ENVELOPE')||code.includes('ARGUMENT')||code.includes('JSON')||code.includes('METHOD')||code.includes('CONTENT_TYPE')?400:422;json((connectionRoute&&connectionErrors[code])||status,{error:code,...(e.detail?{detail:e.detail}:{})});return true;}
 };}
