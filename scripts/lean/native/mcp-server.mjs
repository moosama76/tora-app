/** Local MCP stdio adapter, legacy protocol 2025-11-25. stdout is protocol only. */
import process from 'node:process';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {lstat,readFile,readdir,stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ProjectStore} from '../project-store.mjs';
import {EditorState} from '../editor-state.mjs';
import {NativeService} from './service.mjs';
import {buildInspectTree,NativeAgentTools} from './agent-tools.mjs';
import {packageVersion} from './native-bin.mjs';
import {fetchCc0Properties,pivotMode,stageCc0ItemSchema} from './cc0-inputs.mjs';
import {availablePacks,capabilities,capabilitiesForPacks,capabilitySummary,compactCapabilities} from './contracts.mjs';
import {NativeReview} from './review.mjs';
import {targets} from './network-targets.mjs';
import {AssetCatalog,discoverAssets} from './asset-catalog.mjs';
import {RemoteCc0Fetcher} from './remote-cc0-fetcher.mjs';
import {stageVerifiedCc0Assets} from './cc0-staging.mjs';
import {composeStarter,listStarters,starterInputProperties} from './starters.mjs';
import {prepAssets} from './asset-prep.mjs';
import {closeSharedBrowser,getSharedBrowser} from './browser-pool.mjs';
import {PACKAGE_ROOT,defaultStoreRoot,resolveWorkspaceRoot} from '../runtime-paths.mjs';

const string={type:'string'},boolean={type:'boolean'},integer={type:'integer'},strings={type:'array',items:string};
const expected={type:'object',properties:{revisionId:string,contentHash:string},required:['revisionId','contentHash'],additionalProperties:false};
const assetSchema={type:'object',properties:{id:string,mime:{type:'string',enum:['image/png','image/jpeg','image/webp','font/woff2','audio/wav','audio/mpeg','model/tora-mesh','model/gltf-binary','model/gltf+json','model/obj']},data:string,sourceHash:string,useOriginal:boolean,maxTextureSide:integer,preserveGeometry:boolean,targetTriangles:integer,rights:string,optimize:{type:'string',enum:['auto','lossless','none']},preserveResolution:boolean},required:['id','mime','rights'],additionalProperties:false};
const sliceGridSchema={type:'object',properties:{cols:integer,rows:integer,margin:integer,spacing:integer,trimCells:boolean,skipEmpty:boolean,maxFrames:integer,outputMode:{type:'string',enum:['frames','strip']}},required:['cols','rows'],additionalProperties:false};
const prepItemSchema={type:'object',properties:{filePath:string,sourceId:string,outputPrefix:string,rights:string,styleFamily:string,mode:{type:'string',enum:['auto','lossless','none']},maxTextureSide:integer,preserveGeometry:boolean,preserveResolution:boolean,preserveNamedNodes:boolean,preserveNodes:strings,targetTriangles:integer,targetBytes:integer,targetHeightMeters:{type:'number'},pivotMode,upAxis:{type:'string',enum:['auto','y','z']},crop:{type:'array',items:integer},trim:boolean,alphaThreshold:integer,paddingPx:integer,resize:{type:'array',items:integer},maxSide:integer,allowDeform:boolean,sliceGrid:sliceGridSchema},additionalProperties:false};

export const tools=[];
function define(name,description,properties={},required=[],readOnly=false){tools.push({name:'tora_'+name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint:readOnly,destructiveHint:!readOnly,openWorldHint:false}});}
define('brief','Read current production instructions and core authoring documentation. Load domain guides with packs or legacy full references with full:true. Pass alreadyRead:[{name,sha256}] on re-reads to omit unchanged docs.',{packs:strings,full:boolean,alreadyRead:{type:'array',items:{type:'object',properties:{name:string,sha256:string},required:['name','sha256'],additionalProperties:false}}},[],true);
define('capabilities','Discover supported contracts. Use packs for domains, names for exact descriptors, summary for the pack index, format:"compact" for concise schema with units, or omit all for the full registry.',{names:strings,packs:strings,summary:boolean,format:{type:'string',enum:['full','compact']}},[],true);
define('starters','Inspect editable examples and inherited UI, art and audio sources. Start an original theme with tora_create.',{},[],true);
define('compose_starter','Instantiate an explicit demonstration with its sample UI, art, music and effects. Supply complete art/audio overrides or explicitly retain omitted sample roles with includeLegacyDemos:true. Use tora_create for new themes.',starterInputProperties,['id','starter']);
define('create','Start an original editable native project. Read tora_brief first and plan the player decision, interface, music and cues.',{id:string,name:string,androidUrl:string},['id','name']);
define('inspect','Inspect current state and revision identity. Use tree:true for a compact scene outline, narrow with ids/search, or full:true for the complete project. includeBudget adds the selected target/variant budget; includeReview adds compact pending review requests.',{id:string,revisionId:string,ids:strings,fields:strings,search:string,full:boolean,tree:boolean,sceneId:string,includeBudget:boolean,includeReview:boolean,target:string,variantId:string},['id'],true);
define('edit','Preview and commit native operations against expected revision. Supply operations or commitPreviewDigest (not both). Scope lists intended changed IDs; scopeCreates:true auto-allows brand-new records whose pre-existing targets are in scope.',{id:string,expected,operations:{type:'array',items:{type:'object'}},scope:strings,previewOnly:boolean,previewDigest:string,commitPreviewDigest:string,scopeCreates:boolean},['id','expected','scope']);
define('list_assets','Find local OFL fonts, verified CC0 assets and cached matches. Demo assets are excluded by default. Set includeRemote:true for supported online sources. Remote packs require verification before use.',{query:string,kind:{type:'string',enum:['sprite','audio','mesh','font']},styleFamily:string,includeRemote:boolean,includeLegacyDemos:boolean,limit:integer},[],true);
define('fetch_cc0_pack','Fetch and verify supported CC0 material from Kenney, Quaternius, OpenGameArt, KayKit, Poly Haven or Meta Open Sound (CC0 piano and guitar collections only). Keep any returned credit. Use includeLegacyDemos:true only for explicit demo fallback.',fetchCc0Properties,['sourceUrl']);
define('stage_cc0_assets','Stage up to 32 verified CC0 assets or bundled OFL fonts in one revision with provenance and license evidence. Keep UI and world art visually coherent.',{id:string,expected,items:{type:'array',items:stageCc0ItemSchema}},['id','expected','items']);
define('prep_assets','Prepare directory-based OBJ/glTF/GLB models with local dependencies, or prepare PNG/JPEG assets mechanically (crop, trim transparent padding, aspect-safe resize, or grid slice) into .tora/prepared-assets with hash-bound provenance receipts for tora_upload_assets.',{items:{type:'array',items:prepItemSchema}},['items']);
define('upload_assets','Batch upload and optimize up to 32 PNG/JPEG/WebP/WOFF2/WAV/MP3/mesh assets in one atomic revision. Prefer workspace filePath (avoids the 12 MiB MCP frame limit) or supply base64 data / retained sourceHash. Set preferWebp:true to opt in to WebP image candidates.',{id:string,expected,preferWebp:boolean,items:{type:'array',items:{type:'object',properties:{filePath:string,asset:assetSchema},required:['asset'],additionalProperties:false}}},['id','expected','items']);
define('render','Write an HTML scene preview to output. Open it in a browser for visual inspection; this tool does not capture screenshots.',{id:string,revisionId:string,sceneId:string,output:string},['id','output']);
define('qa','Run deterministic static, acoustic, four-viewport layout, primary-interaction, and motion filmstrip QA on a native revision. Screenshots and sheets are saved to outputDir; pass includeImages:true to attach triage contact sheets and filmstrips as inline MCP image blocks (opt-in, omitted by default). Pass recordVideo:true for an opt-in WebM clip or fitTargetBudget:true to verify a target-fitted export variant. A pass is engineering verification, not creative, device, or network acceptance.',{id:string,revisionId:string,output:string,target:{type:'string',enum:[...targets]},motionFilmstrip:boolean,recordVideo:boolean,fitTargetBudget:boolean,preferWebp:boolean,variantId:string,confirmReviewed:string,includeImages:boolean},['id']);
define('export','Write standalone HTML, any of seven ad-network HTML/ZIP artifacts, a batch of targets to outputDir, a pinned variant matrix, or an editable project bundle. Set fitTargetBudget:true to opt in to deterministic export-time budget fitting without mutating stored revisions. Network exports must pass Creative QA and Rust artifact inspection on the exact delivered artifact; project format exports the current working head. Passing QA is not visual, device, or network approval.',{id:string,revisionId:string,output:string,format:{type:'string',enum:['project']},target:{type:'string',enum:[...targets]},targets:{type:'array',items:{type:'string',enum:[...targets]}},variants:strings,variantId:string,outputDir:string,fitTargetBudget:boolean,preferWebp:boolean,confirmReviewed:string},['id']);
define('variants','List, materialize/diff, upsert, delete, or create preset creative variants. Locale variants require complete visible component, variable, and runtime-action translations.',{id:string,revisionId:string,action:{type:'string',enum:['list','diff','upsert','delete','preset']},variantId:string,variant:{type:'object'},expectedVariantRevision:integer,preset:string,label:string,language:string,texts:{type:'object'},actionTexts:{type:'object'},variables:{type:'object'},storeUrl:string,direction:{type:'string',enum:['auto','ltr','rtl']},text:string},['id','action']);
define('history','Save, undo or redo against expected revision.',{id:string,expected,action:{type:'string',enum:['save','undo','redo']}},['id','expected','action']);
define('review_claim','Claim a scoped editor review request. Returns its exact baseline, native record scopes, notes, frames, and any existing candidate.',{id:string,requestId:string},['id','requestId']);
define('review_propose','Submit native operations for every note in a review request. The stored request supplies authorization. Creates are checked against the computed diff and shared reference rules; candidates require standalone-browser QA and are never committed automatically.',{id:string,requestId:string,proposalId:string,operations:{type:'array',items:{type:'object'}},addressedNoteIds:strings,summary:string},['id','requestId','proposalId','operations','addressedNoteIds','summary']);
define('review_needs_scope','Explain why a claimed note needs a different or broader edit before attempting it.',{id:string,requestId:string,reason:string},['id','requestId','reason']);

function valid(value,schema){
 if(schema.type==='object'){if(!value||typeof value!=='object'||Array.isArray(value))return false;if(schema.required?.some(k=>!Object.hasOwn(value,k)))return false;if(schema.additionalProperties===false&&Object.keys(value).some(k=>!Object.hasOwn(schema.properties,k)))return false;return Object.entries(schema.properties??{}).every(([k,s])=>!Object.hasOwn(value,k)||valid(value[k],s));}
 if(schema.type==='array')return Array.isArray(value)&&value.every(v=>valid(v,schema.items));
 if(schema.type==='integer')return Number.isInteger(value);
 if(schema.type==='number')return typeof value==='number'&&Number.isFinite(value);
 return typeof value===schema.type&&(!schema.enum||schema.enum.includes(value));
}

const error=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
const projectIdPattern=/^[a-z][a-z0-9-]{1,47}$/;
const QA_INLINE_BASE64_LIMIT=1_500_000;
const promptDescriptors=[
 {name:'create-playable',description:'Create a complete editable Tora playable from a creative brief.',arguments:[{name:'brief',description:'Creative brief, audience, mechanic, visual direction, and Store destination.',required:true}]},
 {name:'review-and-repair',description:'Claim a scoped Studio review request, inspect it, repair it, and propose a QA-checked candidate.',arguments:[{name:'id',description:'Tora project ID.',required:true},{name:'requestId',description:'Scoped review request UUID.',required:false}]},
 {name:'localize-and-export-matrix',description:'Create checked locale variants and export a pinned network matrix.',arguments:[{name:'id',description:'Tora project ID.',required:true},{name:'locales',description:'Comma-separated locale codes.',required:true},{name:'targets',description:'Optional comma-separated network target IDs.',required:false}]},
];
const resourceTemplates=[
 {uriTemplate:'tora://projects/{id}/tree',name:'Project scene tree',description:'Compact editable scene outline for a Tora project.',mimeType:'application/json'},
 {uriTemplate:'tora://projects/{id}/review',name:'Project review journal',description:'Scoped review requests, candidates, and current revision identity.',mimeType:'application/json'},
 {uriTemplate:'tora://projects/{id}/qa/latest',name:'Latest Creative QA report',description:'Most recent stored Creative QA report for a Tora project.',mimeType:'application/json'},
];
const firstDraft='Follow the first-draft process in CORE_AUTHORING. Start original themes with tora_create. Plan the player choice, changing stakes, distinctive HUD, music and cues before searching for assets. Compare two outcomes in one exported scene. Listen to the packaged mix and inspect muted play. Never inherit demo roles silently.';
const promptText=(name,args)=>{
 if(name==='create-playable')return `Create an editable Tora playable from this brief:\n\n${args.brief}\n\nRead tora_brief first, discover tora_capabilities, then use native edits. ${firstDraft} Include gameplay, win/timeout end cards, and a Store CTA. Run tora_qa (use includeImages:true if you want inline triage sheets), inspect full-size visual evidence, repair defects, and use tora_export. Preserve rights and provenance for studio, generated/custom, and third-party assets.`;
 if(name==='review-and-repair')return `Review and repair Tora project ${args.id}${args.requestId?` using review request ${args.requestId}`:' using the current scoped review request'}. Read tora_brief, call tora_review_claim, inspect only the authorized baseline and records, and make native edits that address every note. Run tora_qa (pass includeImages:true if you want inline triage images) and inspect the visual evidence. Follow CORE_AUTHORING for the affected states. Listen to the packaged mix and check muted play. Keep intentional assets and flag inherited demo roles within scope. Submit exactly one QA-checked candidate with tora_review_propose; never promote it automatically. Use tora_review_needs_scope if authorization is insufficient.`;
 return `Localize Tora project ${args.id} for ${args.locales}. Read tora_brief and inspect the project. Use tora_variants to create complete visible-text and runtime-action translations for each locale, preserving the base revision. Run tora_qa for each relevant variant, inspect visual evidence, then use tora_export with a pinned targets/variants matrix${args.targets?` for ${args.targets}`:' after discovering network targets with tora_capabilities'}. Report verification separately from official network acceptance.`;
};

async function latestQaReport(store,id){
 const root=resolve(store.root,id,'qa'),pending=[root],reports=[];let visited=0;
 while(pending.length&&visited<256){
  const directory=pending.shift();visited++;
  let entries;try{entries=await readdir(directory,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')continue;throw error;}
  for(const entry of entries){
   if(entry.isSymbolicLink())continue;
   if(entry.isDirectory()&&/^\.(stage|corrupt|artifact)-/.test(entry.name))continue;
   const path=resolve(directory,entry.name);
   if(entry.isDirectory())pending.push(path);
   else if(entry.isFile()&&entry.name==='report.json')reports.push(path);
  }
 }
 const stamped=(await Promise.all(reports.map(async path=>{
  try{return {path,mtimeMs:(await stat(path)).mtimeMs};}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
 }))).filter(Boolean);
 stamped.sort((a,b)=>b.mtimeMs-a.mtimeMs||a.path.localeCompare(b.path));
 for(const {path} of stamped){try{return JSON.parse(await readFile(path,'utf8'));}catch(error){if(error.code!=='ENOENT')continue;}}
 return {status:'NOT_FOUND',projectId:id};
}

export function createMcpServer({
 workspaceRoot,
 storeRoot,
 browserProvider=getSharedBrowser,
 catalog,
 remoteFetcher,
}={}){
 const ws=resolveWorkspaceRoot(workspaceRoot);
 const resolvedStoreRoot=storeRoot?resolve(ws,storeRoot):defaultStoreRoot(ws);
 const store=new ProjectStore(resolvedStoreRoot,{workspaceRoot:ws});
 const service=new NativeService(store,new EditorState(store),{browserProvider});
 const agent=new NativeAgentTools(service);
 const review=new NativeReview(service);
 const assetCatalog=catalog??new AssetCatalog({root:PACKAGE_ROOT});
 const cc0Fetcher=remoteFetcher??new RemoteCc0Fetcher({workspaceRoot:ws,catalog:assetCatalog});

 let initialized=false,ready=false,briefRead=false;

 function promptResult(params){
  const name=params?.name,descriptor=promptDescriptors.find(item=>item.name===name);
  if(!descriptor)throw Error('E_MCP_PROMPT_NOT_FOUND');
  const args=params?.arguments??{};
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.values(args).some(value=>typeof value!=='string'))throw Error('E_MCP_ARGUMENT');
  for(const argument of descriptor.arguments)if(argument.required&&(typeof args[argument.name]!=='string'||!args[argument.name].trim()))throw Error('E_MCP_ARGUMENT');
  for(const key of ['id','requestId'])if(args[key]!==undefined&&(key==='id'?!projectIdPattern.test(args[key]):!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(args[key])))throw Error('E_MCP_ARGUMENT');
  return {description:descriptor.description,messages:[{role:'user',content:{type:'text',text:promptText(name,args)}}]};
 }
 async function resourceResult(uri){
  if(typeof uri!=='string')throw Error('E_MCP_URI');
  let value;
  if(uri==='tora://projects')value={projects:await store.list()};
  else{
   const match=/^tora:\/\/projects\/([^/]+)\/(tree|review|qa\/latest)$/.exec(uri);
   if(!match||!projectIdPattern.test(match[1]))throw Error('E_MCP_URI');
   const [,id,kind]=match;
   if(kind==='tree')value=buildInspectTree(id,await service.read(id));
   else if(kind==='review')value=await review.read(id);
   else{await service.read(id);value={...await latestQaReport(store,id),projectId:id};}
  }
  return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(value)}]};
 }

 async function call(name,args){
  const tool=tools.find(t=>t.name===name);if(!tool)throw Error('E_MCP_UNKNOWN_TOOL');if(!valid(args,tool.inputSchema))throw Error('E_MCP_ARGUMENT');
  if(name==='tora_brief'){
   const resolvePlayableBrief=async()=>{
    if(process.env.TORA_PLAYABLE_BRIEF){
     const explicit=resolve(process.env.TORA_PLAYABLE_BRIEF);
     return {name:'playable',path:explicit,text:await readFile(explicit,'utf8')};
    }
    for(const candidate of [resolve(homedir(),'.codex/PLAYABLE_AI_MASTER.md'),resolve(PACKAGE_ROOT,'docs/PLAYABLE_BRIEF.md')]){
     try{return {name:'playable',path:candidate,text:await readFile(candidate,'utf8')};}
     catch(err){if(err.code!=='ENOENT')throw err;}
    }
    throw Error('E_MCP_BRIEF_UNAVAILABLE');
   };
   const requested=args.packs??[];
   if(new Set(requested).size!==requested.length||requested.some(id=>!availablePacks.some(pack=>pack.id===id)))throw Error('E_MCP_UNKNOWN_PACK');
   const domainPacks=requested.filter(id=>id!=='core');
   const files=[
    ['production',resolve(PACKAGE_ROOT,'PRODUCTION_MASTER.md')],
    ['winEffectsAndCta',resolve(PACKAGE_ROOT,'skills/tora-playables/references/win-effects-and-cta.md')],
    ['uiFundamentals',resolve(PACKAGE_ROOT,'skills/tora-ui-fundamentals/SKILL.md')],
    ['authoring',resolve(PACKAGE_ROOT,'docs/reference/CORE_AUTHORING.md')],
    ...domainPacks.map(id=>['pack:'+id,resolve(PACKAGE_ROOT,`docs/reference/packs/${id}.md`)]),
    ...(args.full?[['fullAuthoring',resolve(PACKAGE_ROOT,'docs/TORA_CREATION_API.md')],['agentTools',resolve(PACKAGE_ROOT,'docs/NATIVE_AGENT_TOOLS.md')]]:[]),
   ];
   let rawDocuments;
   try{
    const [playable,...rest]=await Promise.all([resolvePlayableBrief(),...files.map(async([docName,path])=>({name:docName,path,text:await readFile(path,'utf8')}))]);
    rawDocuments=[rest[0],playable,...rest.slice(1)];
   }catch{throw Error('E_MCP_BRIEF_UNAVAILABLE');}
   const known=new Map((args.alreadyRead??[]).map(entry=>[entry.name,entry.sha256]));
   const digests={};
   const documents=rawDocuments.map(doc=>{
    const sha256='sha256:'+createHash('sha256').update(doc.text,'utf8').digest('hex');
    digests[doc.name]=sha256;
    if(known.get(doc.name)===sha256)return {name:doc.name,path:doc.path,sha256,omitted:true};
    return doc;
   });
   briefRead=true;return {documents,digests,availablePacks:availablePacks.map(({id,description})=>({id,description})),store:store.root,workspace:ws,instructions:'Apply these briefs. Mandatory Tora-only authoring rule: author EVERY scene, component, behavior, event, win/lose end card, and exported playable inside Tora as an editable tora-native project via tora_create/tora_compose_starter, tora_edit, tora_qa, and tora_export. NEVER bypass Tora by hand-writing standalone HTML, custom JavaScript, Canvas, WebGL, or off-engine runtimes; if a requested mechanic is not supported by tora_capabilities, stop and report the exact Tora engine gap to the user instead of authoring off-engine HTML. '+firstDraft+' Establish one coherent visual style and an asset plan before implementation. Use retained project assets, studio uploads, generated/custom assets, or third-party/CC0 libraries with verified commercial-use rights and recorded provenance, author, source URL, and source hashes where applicable. Keep visual assets within one style family; audio may use a separate compatible pack. Inspect packaged screenshots and footage; tests do not establish visual quality. Use connected browser tools to inspect actual exported output.'};
  }
  if(name==='tora_capabilities'){
   if(args.summary)return capabilitySummary();
   if(args.format==='compact'){
    if(args.names)return agent.run({command:'contracts',names:args.names,packs:args.packs,format:'compact'});
    return compactCapabilities({packs:args.packs});
   }
   if(args.packs){const scoped=capabilitiesForPacks(args.packs);if(!args.names)return scoped;}
   return args.names||args.packs?agent.run({command:'contracts',names:args.names,packs:args.packs}):capabilities();
  }
  if(name==='tora_list_assets')return discoverAssets(assetCatalog,cc0Fetcher,{query:'',limit:40,...args});
  if(name==='tora_starters')return listStarters();
  if(!['tora_inspect'].includes(name)&&!briefRead)throw Error('E_MCP_READ_BRIEF_FIRST');
  if(name==='tora_compose_starter')return composeStarter(args,{service,catalog:assetCatalog,remoteFetcher:cc0Fetcher,workspaceRoot:ws});
  if(name==='tora_variants'){
   try{return await agent.run({...args,command:'variants'});}
   catch(err){if(err.message==='E_AGENT_ARGUMENT')throw Error('E_MCP_ARGUMENT',{cause:err});throw err;}
  }
  if(name==='tora_fetch_cc0_pack'){
   const receipt=await cc0Fetcher.fetchPackWithFallback(args);
   return {
    online:receipt.online!==false,
    ...(receipt.warning?{warning:receipt.warning}:{}),
    ...(receipt.advisory?{advisory:receipt.advisory}:{}),
    ...(receipt.credit?{credit:receipt.credit}:{}),
    ...(receipt.error?{error:receipt.error}:{}),
    ...(receipt.sourceId?{sourceId:receipt.sourceId,provider:receipt.provider,packTitle:receipt.packTitle,author:receipt.author,license:receipt.license,sourceUrl:receipt.sourceUrl,cached:Boolean(receipt.cached)}:{}) ,
    files:(receipt.files??[]).map(({storedPath,masterStoredPath,...file})=>{void storedPath;void masterStoredPath;return file;}),
    skippedModels:receipt.skippedModels??[],totalMatchingModels:receipt.totalMatchingModels??0,truncated:Boolean(receipt.truncated),remainingModelPaths:receipt.remainingModelPaths??[],
    ...(receipt.fallbackLocalMatches?{fallbackLocalMatches:receipt.fallbackLocalMatches}:{}),
   };
  }
  if(name==='tora_stage_cc0_assets'){
   const r=await stageVerifiedCc0Assets({service,projectId:args.id,expected:args.expected,items:args.items,catalog:assetCatalog,remoteFetcher:cc0Fetcher});
   return {status:'STAGED',assets:r.assets,expected:{revisionId:r.revisionId,contentHash:r.contentHash}};
  }
  if(name==='tora_prep_assets'){
   return prepAssets({workspaceRoot:ws,items:args.items,catalog:assetCatalog,remoteFetcher:cc0Fetcher});
  }
  if(name==='tora_review_claim')return review.claim(args.id,args.requestId);
  if(name==='tora_review_propose'){const {id,...proposal}=args;return review.propose(id,proposal);}
  if(name==='tora_review_needs_scope')return review.needsScope(args.id,args.requestId,args.reason);
  if(name==='tora_upload_assets'){
   if(!Array.isArray(args.items)||args.items.length<1||args.items.length>32)throw Error('E_MCP_ARGUMENT');
   for(const item of args.items){
    if([item.filePath,item.asset?.data,item.asset?.sourceHash,item.asset?.useOriginal].filter(Boolean).length!==1)throw Error('E_MCP_ARGUMENT');
   }
   const assets=args.items.map(item=>args.preferWebp===true&&['image/png','image/jpeg','image/webp'].includes(item.asset.mime)?{...item.asset,preferWebp:true}:item.asset);
   const r=await service.uploadBatch(args.id,{expected:args.expected,assets},{workspaceRoot:ws,filePaths:args.items.map(item=>item.filePath)});
   return {status:'UPLOADED',assets:r.assets,expected:{revisionId:r.revisionId,contentHash:r.contentHash}};
  }
  if(name==='tora_export'&&args.format==='project'&&args.revisionId)throw Error('E_MCP_PROJECT_EXPORT_HEAD_ONLY');
  if(name==='tora_export'){
   const isBatch=args.targets!==undefined;
   if(isBatch&&(args.output||args.target||args.format||!args.outputDir))throw Error('E_MCP_ARGUMENT');
   if(!isBatch&&(!args.output||args.outputDir||args.variants!==undefined))throw Error('E_MCP_ARGUMENT');
   if(isBatch&&args.variants!==undefined&&(!args.variants.length||args.variantId))throw Error('E_MCP_ARGUMENT');
  }
  const input={...args,command:name.slice(5)};
  for(const key of ['output','outputDir']){
   if(typeof input[key]==='string'&&input[key].length)input[key]=resolve(ws,input[key]);
  }
  return agent.run(input);
 }

 async function dispatch(request){
  if(!request||Array.isArray(request)||request.jsonrpc!=='2.0'||typeof request.method!=='string')return error(request?.id??null,-32600,'Invalid Request');
  const notification=!Object.hasOwn(request,'id');
  if(notification){if(request.method==='notifications/initialized'&&initialized)ready=true;return;}
  const {id,method}=request;
  if(method==='initialize'){if(initialized)return error(id,-32600,'Already initialized');if(!request.params?.protocolVersion)return error(id,-32602,'Missing protocolVersion');initialized=true;return {jsonrpc:'2.0',id,result:{protocolVersion:'2025-11-25',serverInfo:{name:'tora',version:packageVersion(PACKAGE_ROOT)},capabilities:{tools:{},resources:{},prompts:{}},instructions:'Use tora_brief before authoring. Use tora_create for new themes. Inspect the packaged visuals and listen to the mix. Use tora_capabilities for supported contracts. This local service shares Tora native project storage; no HTTP endpoint is needed.'}};}
  if(method==='ping')return {jsonrpc:'2.0',id,result:{}};
  if(!ready)return error(id,-32000,'Initialize first');
  if(method==='tools/list')return {jsonrpc:'2.0',id,result:{tools}};
  if(['prompts/list','prompts/get','resources/list','resources/templates/list','resources/read'].includes(method)){
   try{
    let result;
    if(method==='prompts/list')result={prompts:promptDescriptors};
    else if(method==='prompts/get')result=promptResult(request.params);
    else if(method==='resources/list')result={resources:[{uri:'tora://projects',name:'Tora projects',description:'Editable native projects in the shared local store.',mimeType:'application/json'}]};
    else if(method==='resources/templates/list')result={resourceTemplates};
    else result=await resourceResult(request.params?.uri);
    return {jsonrpc:'2.0',id,result};
   }catch(e){
    const code=/^E_[A-Z0-9_]+$/.test(e.message)?e.message:e.code==='ENOENT'?'E_NATIVE_NOT_FOUND':'E_MCP_FAILED';
    return error(id,['E_MCP_URI','E_MCP_ARGUMENT','E_MCP_PROMPT_NOT_FOUND'].includes(code)?-32602:-32000,code);
   }
  }
  if(method!=='tools/call')return error(id,-32601,'Method not found');
  try{
   const result=await call(request.params?.name,request.params?.arguments??{});
   const content=[];
   if(request.params.name==='tora_review_claim'){
    const {frames,...details}=result;
    content.push({type:'text',text:JSON.stringify(details)});
    for(const {noteId,data} of frames??[]){
     content.push({type:'text',text:'Frozen frame for note '+noteId},{type:'image',mimeType:'image/jpeg',data});
    }
   }else{
    content.push({type:'text',text:JSON.stringify(result)});
    if(request.params.name==='tora_qa'&&request.params.arguments?.includeImages===true&&result.outputDir){
     let remaining=QA_INLINE_BASE64_LIMIT;
     const outputRoot=resolve(result.outputDir);
     const hasReportMedia=Array.isArray(result.contactSheets)||Array.isArray(result.motionFilmstrips);
     const candidates=hasReportMedia?[
      ...(result.contactSheets?.filter(sheet=>sheet?.state==='all'&&typeof sheet.path==='string').slice(0,1).map(sheet=>[sheet.path,'Creative QA contact sheet'])??[]),
      ...(result.motionFilmstrips?.filter(strip=>strip?.kind==='interaction'&&typeof strip.path==='string').slice(0,1).map(strip=>[strip.path,'Creative QA interaction filmstrip'])??[]),
      ...(result.motionFilmstrips?.filter(strip=>strip?.kind==='end-card'&&typeof strip.path==='string').slice(0,1).map(strip=>[strip.path,'Creative QA end-card filmstrip'])??[]),
     ]:[
      ['screenshots/contact-sheet.png','Creative QA contact sheet'],
      ['screenshots/filmstrip-interaction.png','Creative QA interaction filmstrip'],
      ['screenshots/filmstrip-end-card.png','Creative QA end-card filmstrip'],
     ];
     for(const [relPath,label]of candidates){
      try{
       const path=resolve(outputRoot,relPath);
       if(!path.startsWith(outputRoot+sep))continue;
       const info=await lstat(path);
       const base64Bytes=4*Math.ceil(info.size/3);
       if(!info.isFile()||!info.size||base64Bytes>remaining)continue;
       const data=(await readFile(path)).toString('base64');
       if(data.length>remaining)continue;
       content.push({type:'text',text:label},{type:'image',mimeType:'image/png',data});remaining-=data.length;
      }catch{/* Optional visual evidence does not change the QA result. */}
     }
    }
   }
   return {jsonrpc:'2.0',id,result:{content}};
  }catch(e){
   const code=/^E_[A-Z0-9_]+$/.test(e.message)?e.message:'E_MCP_FAILED';
   const payload={status:'REJECTED',code,...(e.detail?{detail:e.detail}:{}),...(e.creativeQa?{creativeQa:e.creativeQa}:{})};
   return {jsonrpc:'2.0',id,result:{isError:true,content:[{type:'text',text:JSON.stringify(payload)}]}};
  }
 }

 return {dispatch,store,service,workspaceRoot:ws,close:closeSharedBrowser};
}

let defaultServer=null;
export async function dispatch(request){
 defaultServer??=createMcpServer();
 return defaultServer.dispatch(request);
}

export async function startMcpServer(options={}){
 const server=createMcpServer(options);
 const shutdown=()=>{void server.close().finally(()=>process.exit(0));};
 process.once('SIGINT',shutdown);
 process.once('SIGTERM',shutdown);
 let pending=Buffer.alloc(0);
 try{
  for await(const chunk of process.stdin){
   pending=Buffer.concat([pending,chunk]);
   let newline;
   while((newline=pending.indexOf(10))!==-1){
    const line=pending.subarray(0,newline);
    pending=pending.subarray(newline+1);
    if(line.length>12582912)throw Error('E_MCP_INPUT_LIMIT');
    if(!line.length)continue;
    let request,response;
    try{request=JSON.parse(line.toString('utf8'));}catch{response=error(null,-32700,'Parse error');}
    response??=await server.dispatch(request);
    if(response)process.stdout.write(JSON.stringify(response)+'\n');
   }
   if(pending.length>12582912)throw Error('E_MCP_INPUT_LIMIT');
  }
 }finally{
  await server.close();
 }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 await startMcpServer().catch(()=>{process.stderr.write('Tora MCP transport failed\n');process.exitCode=1;});
}
