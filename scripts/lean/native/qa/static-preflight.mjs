import {Buffer} from 'node:buffer';
import {AssetCatalog} from '../asset-catalog.mjs';
import {loadCatalog} from '../catalog-cache.mjs';
import {contracts,behaviors} from '../contracts.mjs';
import {isAudioMime,validateGlbHeader,validateWebp} from '../media-validate.mjs';
import {glbBudgetInfo} from '../export-budget.mjs';
import {formatCreativeQaReport,hash,issue} from './report.mjs';

const pixelGlyphs=new Set([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?.:,+-/\' ']);
const roleWords={
 win:['win','won','winner','success','successful','victory','victorious','complete','completed','completion','goal','payoff'],
 loss:['defeat','defeated','loss','lose','lost','failure','failed','fail','gameover','timeout','deadline'],
 reward:['reward','award','prize'],
 reject:['reject','rejected','invalid','mistake','error','wrong'],
 match:['match','matched','clear','cleared'],
 tap:['tap','click','press','select'],
 ambient:['ambient','ambience','background'],
};
const valences={
 win:new Set(['celebratory','positive']),reward:new Set(['celebratory','positive']),
 loss:new Set(['negative']),reject:new Set(['negative']),
 match:new Set(['positive','neutral']),tap:new Set(['positive','neutral']),
};

function semanticText(value){
 return String(value??'').replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
function normalizeRole(value){
 const text=semanticText(value);
 if(!text)return undefined;
 for(const [role,words]of Object.entries(roleWords))if(words.some(word=>new RegExp(`\\b${word}\\b`).test(text)))return role;
 return undefined;
}
function audioContext(project,behavior){
 const bindings=(project.eventBindings??[]).filter(binding=>binding.actions?.some(action=>action.kind==='playAudio'&&action.behaviorId===behavior.id));
 const events=new Map((project.events??[]).map(event=>[event.id,event]));
 const scenes=new Map((project.scenes??[]).map(scene=>[scene.id,scene]));
 const explicitRole=normalizeRole([behavior.parameters?.role,behavior.parameters?.semanticRole,behavior.parameters?.cue].filter(Boolean).join(' '));
 const ownRole=normalizeRole([behavior.id,behavior.label,behavior.componentId].filter(Boolean).join(' '));
 const bindingParts=[];
 for(const binding of bindings){
  const event=events.get(binding.eventId);
  bindingParts.push(binding.id,event?.id,event?.kind,event?.sceneId,event?.componentId,event?.variableId);
  const scene=scenes.get(event?.sceneId);bindingParts.push(scene?.label,scene?.role);
  for(const action of binding.actions??[]){
   if(action.kind==='changeScene'){
    bindingParts.push(action.sceneId);const target=scenes.get(action.sceneId);bindingParts.push(target?.label,target?.role);
   }
   if(['set','add'].includes(action.kind))bindingParts.push(action.variableId);
  }
 }
 const bindingRole=normalizeRole(bindingParts.filter(Boolean).join(' '));
 return {bindings,role:explicitRole??(ownRole==='ambient'?ownRole:bindingRole??ownRole),text:[...bindingParts].filter(Boolean).join(' ')};
}
function catalogIndex(catalog){
 const bySource=new Map(),byHash=new Map();
 if(!catalog)return {bySource,byHash};
 const add=(file,source)=>{
  const metadata=file?.audioMeta??file?.metadata?.audio;
  if(!metadata)return;
  if(source?.id&&file.path)bySource.set(`${source.id}:${file.path}`,metadata);
  if(file.sha256)byHash.set(file.sha256,metadata);
  if(file.hash)byHash.set(file.hash,metadata);
 };
 for(const source of catalog.sources??[])for(const file of source.files??[])add(file,source);
 for(const file of Array.isArray(catalog)?catalog:[])add(file,file);
 return {bySource,byHash};
}
function audioAsset(project,behavior){
 const component=(project.components??[]).find(row=>row.id===behavior.componentId);
 const assetId=component?.assetSlots?.[0]?.assetId;
 const asset=(project.assets??[]).find(row=>row.id===assetId);
 return {component,asset,valid:isAudioMime(asset?.mime)};
}
let demoCatalog;
function provenanceOf(asset){
 if(typeof asset?.provenance!=='string')return asset?.provenance;
 try{return JSON.parse(asset.provenance);}catch{return undefined;}
}
async function auditAssetLineage(project,options,routes,blockers,warnings){
 const authored=new Map((options.authoredAssets??[]).map(asset=>[asset.id,asset]));
 const assets=project.assets??[],review=[],legacy=[];
 const catalog=assets.length?await (demoCatalog??=new AssetCatalog().load()):null;
 const swaps=(project.eventBindings??[]).flatMap(binding=>(binding.actions??[]).filter(action=>action.kind==='setAsset'));
 for(const asset of assets){
  const source=authored.get(asset.id),lineage=options.lineage?.[asset.id];
  const bytes=await defaultBytes(asset),digest=bytes&&hash(bytes);
  if(options.packaged&&(!bytes||asset.hash&&asset.hash!==digest||asset.bytes!==undefined&&asset.bytes!==bytes.length)){
   blockers.push(issue('blocker','packaged-asset-integrity',null,'Rebuild the artifact with the matching embedded bytes, size and SHA-256 digest.',{
    detail:asset.id,metrics:{assetId:asset.id,mime:asset.mime,declaredBytes:asset.bytes,actualBytes:bytes?.length??0,declaredHash:asset.hash,actualHash:digest},
   }));
  }
  if(asset.mime?.startsWith('font/'))continue;
  const sourceId=catalog.legacyDemoSource(asset)??catalog.legacyDemoSource(source)??catalog.legacyDemoSource(lineage)??catalog.legacyDemoSource({hash:digest});
  if(!sourceId){
   if(![asset,source,lineage].some(row=>row?.sourceId||provenanceOf(row)?.sourceId))review.push(asset.id);
   continue;
  }
  const components=(project.components??[]).filter(c=>c.assetSlots?.some(slot=>slot.assetId===asset.id)||swaps.some(a=>a.componentId===c.id&&a.assetId===asset.id));
  const audio=routes.filter(route=>route.asset?.id===asset.id||components.some(c=>route.behavior.componentId===c.id));
  const roles=audio.length?audio.map(route=>route.behavior.parameters?.role||route.role||route.behavior.parameters?.bus||'sfx'):components.map(c=>c.contract);
  const componentIds=components.map(c=>c.id);
  legacy.push(asset.id);
  warnings.push(issue('warning','legacy-demo-reuse',componentIds[0],'Confirm this sample asset suits the new creative and was deliberately retained. Review the packaged visuals and mix.',{
   detail:asset.id+' matches '+sourceId,relatedComponentIds:componentIds,
   metrics:{assetId:asset.id,sourceId,assetHash:digest??asset.hash,authorHash:source?.hash,originalHash:lineage?.originalHash,roles:[...new Set(roles)],behaviorIds:audio.map(route=>route.behavior.id)},
  }));
 }
 if(review.length)warnings.push(issue('warning','asset-lineage-review',null,'Confirm the origin and intended use of these uploads. Their available metadata does not establish demo reuse.',{metrics:{assetIds:review.sort()}}));
 return {legacyDemoAssetIds:legacy.sort(),lineageReviewAssetIds:review};
}
async function defaultBytes(asset){return asset?.data?Buffer.from(asset.data,'base64'):undefined;}
async function loadAnalyzer(){
 const module=await import('../audio-analysis.mjs');
 if(typeof module.analyzeAudio==='function')return module.analyzeAudio;
 if(typeof module.analyzeWav!=='function')throw Error('audio-analysis.mjs does not export analyzeWav(bytes)');
 return module.analyzeWav;
}
function missingModule(error){
 return error?.code==='ERR_MODULE_NOT_FOUND'&&String(error.message).includes('audio-analysis.mjs');
}
function unsupportedPixelCharacters(text){
 const staticText=String(text??'').replace(/\{\{[a-z0-9_.-]+\}\}/gi,'');
 return [...new Set([...staticText].filter(character=>character!=='\n'&&character!=='\r'&&!pixelGlyphs.has(character.toUpperCase())))].sort();
}
function addTextDefects(blockers,component,text){
 const unsupported=unsupportedPixelCharacters(text);
 if(!unsupported.length)return;
 blockers.push(issue('blocker','pixel-text-unsupported-character',component.id,'Use supported pixel glyphs or select a standard font with the required character coverage.',{
  detail:`Unsupported pixel text: ${unsupported.map(character=>JSON.stringify(character)).join(', ')}`,metrics:{unsupported},
 }));
}
function acousticDefects(asset,analysis,behaviorIds,roles=[]){
 const blockers=[],warnings=[],componentId=behaviorIds[0]?.componentId??null;
 if(analysis.clipping===true||analysis.clipped===true||analysis.clippedSamples>0||(analysis.clipping===undefined&&analysis.clipped===undefined&&analysis.clippedSamples===undefined&&Number.isFinite(analysis.peakDbfs)&&analysis.peakDbfs>=0)){
  blockers.push(issue('blocker','audio-clipping',componentId,'Reduce source gain and replace the WAV with a non-clipping master.',{detail:`${asset.id} contains clipped or full-scale samples.`,metrics:{assetId:asset.id,peakDbfs:analysis.peakDbfs,clippedSamples:analysis.clippedSamples}}));
 }
 const silenceThreshold=Number.isFinite(analysis.silenceThresholdDbfs)?analysis.silenceThresholdDbfs:-60;
 if(analysis.silent===true||analysis.isSilent===true||analysis.rmsDbfs===-Infinity||analysis.peakDbfs===-Infinity||analysis.trimmedDurationSec===0||(Number.isFinite(analysis.rmsDbfs)&&analysis.rmsDbfs<=silenceThreshold)){
  blockers.push(issue('blocker','audio-silence',componentId,'Replace the silent WAV with an audible, semantically appropriate cue.',{detail:`${asset.id} is silent at the analysis threshold.`,metrics:{assetId:asset.id,rmsDbfs:analysis.rmsDbfs,silenceThresholdDbfs:silenceThreshold}}));
 }
 if(roles.includes('win')&&analysis.pitchContour==='falling'){
  blockers.push(issue('blocker','audio-contour-mismatch',componentId,'Replace the descending-pitch cue on the win event with a rising celebratory fanfare.',{detail:`${asset.id} has a falling pitch contour (${analysis.startHz} Hz -> ${analysis.endHz} Hz) on a win event.`,metrics:{assetId:asset.id,pitchContour:analysis.pitchContour,startHz:analysis.startHz,endHz:analysis.endHz}}));
 }
 if(roles.includes('loss')&&analysis.pitchContour==='rising'){
  warnings.push(issue('warning','audio-contour-mismatch',componentId,'Verify whether this rising-pitch cue fits a loss or timeout outcome.',{detail:`${asset.id} has a rising pitch contour (${analysis.startHz} Hz -> ${analysis.endHz} Hz) on a loss event.`,metrics:{assetId:asset.id,pitchContour:analysis.pitchContour,startHz:analysis.startHz,endHz:analysis.endHz}}));
 }
 for(const [field,kind]of [['leadingSilenceSec','audio-leading-silence'],['trailingSilenceSec','audio-trailing-silence']])if(Number.isFinite(analysis[field])&&analysis[field]>.25){
  warnings.push(issue('warning',kind,componentId,'Trim excessive silence while preserving the intended attack and release.',{detail:`${asset.id} has ${analysis[field]} seconds of ${field==='leadingSilenceSec'?'leading':'trailing'} silence.`,metrics:{assetId:asset.id,seconds:analysis[field]}}));
 }
 return {blockers,warnings};
}

function isLossEndCard(scene){
 return normalizeRole(scene.id)==='loss'||normalizeRole(scene.label)==='loss'||/fail|defeat|loss|lose|timeout|deadline/i.test(String(scene.id??''));
}
export function endingScenes(project){
 const cards=(project?.scenes??[]).filter(scene=>scene.role==='end-card');
 return {win:cards.filter(scene=>!isLossEndCard(scene)).map(scene=>scene.id),timeout:cards.filter(isLossEndCard).map(scene=>scene.id)};
}
export function detectPhaseOutcomes(project){
 const eventsById=new Map((project?.events??[]).map(event=>[event.id,event]));
 const lossPhases=[];
 let hasPhaseWin=false,phaseTimeoutBinding=null,phaseVariable=null,phaseDeadlineBehaviorId=null;
 for(const binding of project?.eventBindings??[]){
  const event=eventsById.get(binding.eventId);
  const phaseSets=(binding.actions??[]).filter(action=>action.kind==='set'&&/(?:^|\.)phase$/.test(action.variableId??''));
  if(!phaseSets.length)continue;
  for(const action of phaseSets){
   const val=String(action.value??'').toLowerCase();
   const lossSemantic=normalizeRole(binding.id)==='loss'||normalizeRole(event?.id)==='loss';
   if(val==='payoff'||(val==='cta'&&event?.kind!=='timer'&&!lossSemantic))hasPhaseWin=true;
   if(normalizeRole(val)!=='loss'&&!(val==='cta'&&(lossSemantic||event?.kind==='timer')))continue;
   lossPhases.push(val);
   if(!phaseTimeoutBinding||/deadline|timeout/i.test(event?.behaviorId)){
    phaseTimeoutBinding=binding;
    phaseVariable=action.variableId;
    if(event?.kind==='timer'&&event.behaviorId)phaseDeadlineBehaviorId=event.behaviorId;
   }
  }
 }
 return {hasPhaseWin,phaseTimeoutBinding,phaseVariable,phaseDeadlineBehaviorId,lossPhases};
}

export async function runStaticPreflight(projectOrOptions,suppliedOptions={}){
 const wrapped=projectOrOptions&&typeof projectOrOptions==='object'&&Object.hasOwn(projectOrOptions,'project');
 const project=wrapped?projectOrOptions.project:projectOrOptions;
 const options=wrapped?projectOrOptions:suppliedOptions;
 if(!project||typeof project!=='object')throw Error('A native creative project is required');
 const blockers=[],warnings=[],components=project.components??[],assets=project.assets??[],audio=(project.gameplay??[]).filter(behavior=>behavior.kind==='audio');
 const catalog=options.catalog===undefined?await loadCatalog():options.catalog;
 const catalogLookup=catalogIndex(catalog),bytesFor=options.assetBytes??defaultBytes;
 const routes=audio.map(behavior=>({behavior,...audioAsset(project,behavior),...audioContext(project,behavior)}));
 const assetLineage=await auditAssetLineage(project,options,routes,blockers,warnings);
 for(const route of routes){
  const {behavior,asset,valid,role}=route;
  if(!valid){
   blockers.push(issue('blocker','audio-asset-missing',behavior.componentId,'Bind the audio behavior to an existing audio/wav or audio/mpeg project asset.',{detail:`${behavior.id} has no usable audio asset; the runtime cannot play the intended cue.`,metrics:{behaviorId:behavior.id}}));
   if(behavior.parameters?.allowSynthFallback!==true){
    blockers.push(issue('blocker','audio-synth-fallback-disallowed',behavior.componentId,'Provide the missing audio asset; do not ship the raw oscillator fallback.',{detail:`${behavior.id} would use synthesis and allowSynthFallback is not enabled.`,metrics:{behaviorId:behavior.id}}));
   }
   continue;
  }
  const provenance=provenanceOf(asset)??provenanceOf(options.authoredAssets?.find(row=>row.id===asset.id));
  const metadata=(provenance?.sourceId&&provenance.sourceFile?catalogLookup.bySource.get(`${provenance.sourceId}:${provenance.sourceFile}`):undefined)??catalogLookup.byHash.get(asset.hash);
  if(metadata&&role){
   const roles=(metadata.roles??(metadata.role?[metadata.role]:[])).map(normalizeRole).filter(Boolean);
   if(roles.length&&!roles.includes(role)){
    blockers.push(issue('blocker','audio-role-mismatch',behavior.componentId,'Choose a catalog cue whose verified semantic role matches the triggering event.',{detail:`${behavior.id} is triggered as ${role}, but ${asset.id} is cataloged as ${roles.join(', ')}.`,metrics:{behaviorId:behavior.id,assetId:asset.id,expectedRole:role,catalogRoles:roles}}));
   }
   const expectedValences=valences[role];
   if(expectedValences&&metadata.valence&&!expectedValences.has(semanticText(metadata.valence))){
    blockers.push(issue('blocker','audio-valence-mismatch',behavior.componentId,'Choose a cue with valence appropriate to the gameplay outcome.',{detail:`${behavior.id} expects ${[...expectedValences].join(' or ')} valence, not ${metadata.valence}.`,metrics:{behaviorId:behavior.id,assetId:asset.id,expectedValence:[...expectedValences],catalogValence:metadata.valence}}));
   }
  }
 }
 const wins=routes.filter(route=>route.role==='win'&&route.valid),losses=routes.filter(route=>route.role==='loss'&&route.valid);
 const duplicateKeys=new Set();
 for(const win of wins)for(const loss of losses){
  const winHash=win.asset.data?hash(Buffer.from(win.asset.data,'base64')):win.asset.hash,lossHash=loss.asset.data?hash(Buffer.from(loss.asset.data,'base64')):loss.asset.hash;
  if(!winHash||winHash!==lossHash)continue;
  const key=`${win.behavior.id}:${loss.behavior.id}`;
  if(duplicateKeys.has(key))continue;
  duplicateKeys.add(key);
  blockers.push(issue('blocker','audio-win-loss-duplicate',win.behavior.componentId,'Assign distinct, outcome-appropriate assets to win and loss events.',{detail:`${win.behavior.id} and ${loss.behavior.id} use the same audio hash.`,relatedComponentIds:[win.behavior.componentId,loss.behavior.componentId],metrics:{assetHash:winHash,winBehaviorId:win.behavior.id,lossBehaviorId:loss.behavior.id}}));
 }
 const busRank={music:0,sfx:1,stinger:2};
 const mixes=routes.filter(route=>Object.hasOwn(busRank,route.behavior.parameters?.bus??'sfx')).map(route=>({...route,bus:route.behavior.parameters?.bus??'sfx',volume:route.behavior.parameters?.volume??.09}));
 for(const lower of mixes)for(const higher of mixes){
  if(busRank[lower.bus]>=busRank[higher.bus]||!(lower.volume>higher.volume))continue;
  blockers.push(issue('blocker','audio-mix-hierarchy',lower.behavior.componentId,'Adjust bus volumes so music <= sfx <= stinger at every simultaneous cue pairing.',{detail:`${lower.behavior.id} (${lower.bus}=${lower.volume}) is louder than ${higher.behavior.id} (${higher.bus}=${higher.volume}).`,relatedComponentIds:[lower.behavior.componentId,higher.behavior.componentId],metrics:{lowerBehaviorId:lower.behavior.id,higherBehaviorId:higher.behavior.id,lowerBus:lower.bus,higherBus:higher.bus,lowerVolume:lower.volume,higherVolume:higher.volume}}));
 }
 const pixelComponents=components.filter(component=>component.contract==='native.text.v1'&&component.parameters?.fontFamily==='pixel');
 for(const component of pixelComponents){
  addTextDefects(blockers,component,component.parameters?.text);
  for(const binding of project.eventBindings??[])for(const action of binding.actions??[])if(action.kind==='setComponent'&&action.componentId===component.id&&action.key==='text')addTextDefects(blockers,component,action.value);
 }
 const isPixelArt=pixelComponents.length>0||components.some(component=>component.contract==='native.image.v1'&&component.parameters?.smoothing===false);
 if(!isPixelArt){
  for(const behavior of (project.gameplay??[]).filter(item=>item.kind==='emitter'&&item.parameters?.shape==='pixel-confetti')){
   blockers.push(issue('blocker','particle-style-clash',behavior.componentId,'Use smooth vector particle shapes (circle or square) instead of pixel-confetti when the playable uses non-pixel art.',{detail:`${behavior.id} emits pixel-confetti in a non-pixel visual style.`,metrics:{behaviorId:behavior.id,shape:behavior.parameters.shape}}));
  }
 }
 const eventsById=new Map((project.events??[]).map(event=>[event.id,event]));
 const hasStoreAction=(project.eventBindings??[]).some(binding=>binding.actions?.some(action=>action.kind==='store'));
 const scenesById=new Map((project.scenes??[]).map(scene=>[scene.id,scene]));
 const {win:winEndCards,timeout:lossEndCards}=endingScenes(project);
 const endCardSceneIds=new Set([...winEndCards,...lossEndCards]);
 const winEndCardSceneIds=new Set(winEndCards);
 const lossEndCardSceneIds=new Set(lossEndCards);
 const phaseInfo=detectPhaseOutcomes(project);
 const enforceEndCards=options.requireEndCards===true||hasStoreAction||endCardSceneIds.size>0;
 const replayBlocked=new Set();
 for(const binding of project.eventBindings??[]){
  const event=eventsById.get(binding.eventId);
  if(event?.kind==='click'&&binding.actions?.some(action=>action.kind==='restart')){
   const cid=event.componentId??null;
   if(cid&&replayBlocked.has(cid))continue;
   if(cid)replayBlocked.add(cid);
   blockers.push(issue('blocker','end-card-replay-button',cid,'Remove Play Again / Replay buttons from playable ad end cards; lead players to the primary Store CTA instead. Keep runtime.restart() for host or review resets only.',{detail:`${binding.id} wires a player click on ${cid??'a component'} to restart.`,metrics:{bindingId:binding.id,componentId:cid}}));
  }
 }
 if(enforceEndCards){
  for(const component of components){
   if(component.contract!=='native.button.v1'||replayBlocked.has(component.id))continue;
   const label=components.find(item=>item.parentId===component.id&&item.contract==='native.text.v1')?.parameters?.text??'';
   if(/^\s*(?:play\s+again|try\s+again|replay|restart)\s*$/i.test(String(label))){
    replayBlocked.add(component.id);
    blockers.push(issue('blocker','end-card-replay-button',component.id,'Remove Play Again / Replay buttons from playable ad end cards; lead players to the primary Store CTA instead.',{detail:`Button ${component.id} uses replay copy "${label}" on a playable ad end card.`,metrics:{componentId:component.id,label}}));
   }
  }
 }
 function imageDimensions(bytes,mime){
  if(!bytes||bytes.length<24)return null;
  if(mime==='image/png'&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47){
   const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
   return {width:view.getUint32(16,false),height:view.getUint32(20,false)};
  }
  if(mime==='image/jpeg'&&bytes[0]===0xff&&bytes[1]===0xd8){
   let i=2;
   while(i+9<bytes.length){
    if(bytes[i]!==0xff){i++;continue;}
    const marker=bytes[i+1];
    if(marker===0xc0||marker===0xc1||marker===0xc2){
     const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
     return {height:view.getUint16(i+5,false),width:view.getUint16(i+7,false)};
    }
    const len=(bytes[i+2]<<8)|bytes[i+3];
    if(len<2)break;
    i+=2+len;
   }
  }
  if(mime==='image/webp'){
   try{return validateWebp(bytes,'E_WEBP_INVALID',16384);}catch{return null;}
  }
  return null;
 }
 const componentsById=new Map(components.map(c=>[c.id,c]));
 const ctaComponentIds=new Set();
 const checkedCtaIds=new Set();
 const storeButtonsByScene=new Map();
 const reachableScenes=new Set();
 const gameplay=project.gameplay??[];
 const pressFeedbackTargets=new Set(gameplay.filter(behavior=>
  behavior.kind==='press-feedback'&&(behavior.parameters?.scaleDown??behaviors['press-feedback'].scaleDown.default)<1
 ).map(behavior=>behavior.componentId));
 const buttonDefaults=contracts['native.button.v1'].properties;
 for(const binding of project.eventBindings??[]){
  for(const action of binding.actions??[])if(action.kind==='changeScene'&&action.sceneId)reachableScenes.add(action.sceneId);
  if(!binding.actions?.some(action=>action.kind==='store'))continue;
  const event=eventsById.get(binding.eventId);
  const cta=event?.kind==='click'?componentsById.get(event.componentId):undefined;
  if(cta?.contract!=='native.button.v1')continue;
  if(!cta.prototype&&cta.parameters?.visible!==false){
   const buttons=storeButtonsByScene.get(cta.sceneId)??new Set();
   buttons.add(cta.id);
   storeButtonsByScene.set(cta.sceneId,buttons);
  }
  if(checkedCtaIds.has(cta.id))continue;
  checkedCtaIds.add(cta.id);
  let hasPressFeedback=false;
  for(let current=cta;current;current=componentsById.get(current.parentId)){
   ctaComponentIds.add(current.id);
   hasPressFeedback ||= pressFeedbackTargets.has(current.id);
  }
  const {presentation='flat',fill=buttonDefaults.fill.default,hoverFill=buttonDefaults.hoverFill.default,
   pressedFill=buttonDefaults.pressedFill.default}=cta.parameters??{};
  if(presentation==='flat'&&pressedFill===fill&&pressedFill===hoverFill&&!hasPressFeedback){
   blockers.push(issue('blocker','end-card-cta-no-press-feedback',cta.id,
    'Give the Store button a distinct pressed fill or press-feedback scale response.'));
  }
 }
 for(const [sceneId,buttons] of storeButtonsByScene){
  if(!endCardSceneIds.has(sceneId)||buttons.size<=1)continue;
  const relatedComponentIds=[...buttons];
  blockers.push(issue('blocker','end-card-multiple-store-ctas',relatedComponentIds[0],
   'Keep one visible Store button on each end card.',{relatedComponentIds,metrics:{sceneId}}));
 }
 const emitterIds=new Set(gameplay.filter(behavior=>behavior.kind==='emitter').map(behavior=>behavior.id));
 const winScenesWithEmitter=new Set();
 for(const binding of project.eventBindings??[]){
  const event=eventsById.get(binding.eventId);
  if(event?.kind==='sceneEnter'&&winEndCardSceneIds.has(event.sceneId)
   &&binding.actions?.some(action=>action.kind==='emit'&&emitterIds.has(action.behaviorId))){
   winScenesWithEmitter.add(event.sceneId);
  }
 }
 if(enforceEndCards){
  if(!hasStoreAction){
   blockers.push(issue('blocker','store-cta-missing',null,'Add a clear primary Store CTA button wired to a { kind: "store" } click action on every end card.',{detail:'Playable has no Store CTA click action bound to { kind: "store" }.'}));
  }
  if(winEndCardSceneIds.size===0&&!phaseInfo.hasPhaseWin){
   blockers.push(issue('blocker','end-card-win-missing',null,'Add a win end-card scene (role: "end-card", e.g. scene.win) reachable from gameplay with an artwork showcase, a visible payoff, and a clear Store CTA.',{detail:'Playable does not declare a win end-card scene or phase payoff outcome.'}));
  }
  if(lossEndCardSceneIds.size===0&&!phaseInfo.phaseTimeoutBinding){
   blockers.push(issue('blocker','end-card-loss-missing',null,'Add a lose or timeout end-card scene (role: "end-card", e.g. scene.timeout or scene.loss) reachable via a deadline timer or loss condition, with artwork, recovery copy, and a clear Store CTA.',{detail:'Playable does not declare a lose or timeout end-card scene or deadline outcome.'}));
  }
  const showcaseContracts=new Set(['native.image.v1','native.sprite.v1','native.walk-sprite.v1','native.path.v1','native.ellipse.v1','native.stage3d.v1']);
  for(const sceneId of winEndCardSceneIds){
   if(!reachableScenes.has(sceneId)){
    blockers.push(issue('blocker','end-card-win-unreachable',null,'Bind a gameplay event to { kind: "changeScene", sceneId } so players can reach the win end card.',{detail:`Win end-card scene ${sceneId} has no changeScene transition targeting it.`,metrics:{sceneId}}));
   }
   if(hasStoreAction&&!storeButtonsByScene.has(sceneId)){
    blockers.push(issue('blocker','end-card-win-cta-missing',null,'Add a clear Store CTA button wired to { kind: "store" } inside the win end-card scene.',{detail:`Win end-card scene ${sceneId} has no visible button wired to a store action.`,metrics:{sceneId}}));
   }
   const sceneComps=components.filter(c=>c.sceneId===sceneId&&!c.prototype&&c.parameters?.visible!==false);
   const sceneCompIds=new Set(sceneComps.map(c=>c.id));
   const hasVisualShowcase=sceneComps.some(c=>showcaseContracts.has(c.contract));
   const hasSceneMotion=winScenesWithEmitter.has(sceneId)||sceneComps.some(c=>c.contract==='native.stage3d.v1')||gameplay.some(b=>{
    if(!sceneCompIds.has(b.componentId))return false;
    if(b.kind==='path-agent')return true;
    return (b.kind==='animation'||b.kind==='animation-sequence')&&!ctaComponentIds.has(b.componentId);
   });
   if(!hasVisualShowcase||!hasSceneMotion){
    const missing=[];
    if(!hasVisualShowcase)missing.push('hero artwork, emblem/stars, or live diorama');
    if(!hasSceneMotion)missing.push('a visible payoff beyond the CTA');
    blockers.push(issue('blocker','end-card-too-basic',null,'Upgrade the win end card with game-specific hero artwork or live diorama and visible payoff motion such as a local burst, a hero animation, or live world motion.',{detail:`Win end-card scene ${sceneId} is too basic (missing ${missing.join(' and ')}).`,metrics:{sceneId,hasVisualShowcase,hasSceneMotion}}));
   }
  }
  for(const sceneId of lossEndCardSceneIds){
   if(!reachableScenes.has(sceneId)){
    blockers.push(issue('blocker','end-card-loss-unreachable',null,'Bind a deadline timer or loss condition to { kind: "changeScene", sceneId } so players can reach the lose/timeout end card.',{detail:`Lose/timeout end-card scene ${sceneId} has no changeScene transition targeting it.`,metrics:{sceneId}}));
   }
   if(hasStoreAction&&!storeButtonsByScene.has(sceneId)){
    blockers.push(issue('blocker','end-card-loss-cta-missing',null,'Add a clear Store CTA button wired to { kind: "store" } inside the lose/timeout end-card scene.',{detail:`Lose/timeout end-card scene ${sceneId} has no visible button wired to a store action.`,metrics:{sceneId}}));
   }
   const lossComps=components.filter(c=>c.sceneId===sceneId&&!c.prototype&&c.parameters?.visible!==false);
   const hasLossVisual=lossComps.some(c=>showcaseContracts.has(c.contract));
   if(!hasLossVisual){
    blockers.push(issue('blocker','end-card-too-basic',null,'Add game-specific artwork or a live diorama to the lose/timeout end card alongside brief recovery copy and the Store CTA.',{detail:`Lose/timeout end-card scene ${sceneId} is missing visual artwork or a live diorama.`,metrics:{sceneId,hasVisualShowcase:false}}));
   }
  }
 }
 // Enforce crisp end-card hero imagery (reject >2.0x upscaled low-resolution images on non-pixel end cards)
 const assetsById=new Map(assets.map(a=>[a.id,a]));
 for(const component of components){
  if(component.contract!=='native.image.v1'||component.parameters?.smoothing===false)continue;
  const onEndCard=endCardSceneIds.has(component.sceneId)||scenesById.get(component.sceneId)?.role==='end-card';
  if(!onEndCard)continue;
  const assetId=component.assetSlots?.[0]?.assetId;
  const asset=assetId?assetsById.get(assetId):undefined;
  if(!asset||!asset.mime?.startsWith('image/'))continue;
  const rawBytes=await bytesFor(asset,project);
  const dims=imageDimensions(rawBytes,asset.mime);
  if(!dims||dims.width<=0||dims.height<=0)continue;
  const renderW=Number(component.parameters?.width??0),renderH=Number(component.parameters?.height??0);
  const scaleX=renderW/dims.width,scaleY=renderH/dims.height;
  if(scaleX>2.0||scaleY>2.0){
   blockers.push(issue('blocker','end-card-hero-low-res',component.id,'Replace the upscaled low-resolution end-card image with crisp high-resolution artwork (>= 50% of rendered size).',{detail:`End-card image ${component.id} upscales ${dims.width}x${dims.height}px artwork to ${renderW}x${renderH}px (${Math.max(scaleX,scaleY).toFixed(1)}x).`,metrics:{componentId:component.id,assetId,intrinsicWidth:dims.width,intrinsicHeight:dims.height,renderWidth:renderW,renderHeight:renderH}}));
  }
 }
 // Inspect embedded 3D GLB assets, subNode bindings, and scene 3D budgets
 const glbAssets=assets.filter(asset=>asset.mime==='model/gltf-binary');
 const glbInfoById=new Map();
 let totalGlbDecodedTextureBytes=0;
 for(const asset of [...glbAssets].sort((a,b)=>a.id.localeCompare(b.id))){
  const rawBytes=await bytesFor(asset,project);
  if(!rawBytes)continue;
  try{
   const buf=Buffer.isBuffer(rawBytes)?rawBytes:Buffer.from(rawBytes);
   validateGlbHeader(buf,'E_MODEL_CORRUPT');
   const info=glbBudgetInfo(buf);
   glbInfoById.set(asset.id,info);
   totalGlbDecodedTextureBytes+=info.decodedTextureBytes;
  }catch(error){
   blockers.push(issue('blocker','model-glb-invalid',null,'Re-prepare or re-upload the 3D asset as a valid canonical glTF 2.0 binary (.glb).',{detail:`${asset.id}: ${error.message}`,metrics:{assetId:asset.id}}));
  }
 }
 const scene3dStats=new Map();
 for(const component of components){
  if(component.contract!=='native.mesh3d.v1')continue;
  const sourceSlot=component.assetSlots?.find(slot=>slot.slotId==='source');
  const info=sourceSlot?glbInfoById.get(sourceSlot.assetId):undefined;
  if(!info)continue;
  const requestedSubNode=component.parameters?.subNode;
  if(typeof requestedSubNode==='string'&&requestedSubNode.length>0&&!info.subNodes.includes(requestedSubNode)){
   blockers.push(issue('blocker','model-subnode-missing',component.id,'Update subNode to match a preserved named node in the GLB asset or remove subNode to render the whole model.',{detail:`Component ${component.id} requests subNode "${requestedSubNode}", which is not present in ${sourceSlot.assetId} (${info.subNodes.join(', ')||'no named nodes'}).`,metrics:{componentId:component.id,assetId:sourceSlot.assetId,subNode:requestedSubNode,availableSubNodes:info.subNodes}}));
  }
  for(const animBeh of (project.gameplay??[]).filter(b=>b.kind==='animate-3d'&&b.componentId===component.id)){
   const clip=animBeh.parameters?.clipName;
   if(typeof clip==='string'&&clip.length>0&&!(info.animations??[]).includes(clip)){
    blockers.push(issue('blocker','model-animation-missing',component.id,'Update animate-3d clipName to match an animation clip in the GLB asset or leave clipName empty for the default clip.',{detail:`Component ${component.id} requests animation clip "${clip}", which is not present in ${sourceSlot.assetId} (${(info.animations??[]).join(', ')||'no clips'}).`,metrics:{componentId:component.id,assetId:sourceSlot.assetId,clipName:clip,availableClips:info.animations??[]}}));
   }
  }
  if(!component.prototype&&component.parameters?.visible!==false){
   const st=scene3dStats.get(component.sceneId)??{triangles:0,drawCalls:0};
   st.triangles+=info.triangles;
   st.drawCalls+=info.drawCalls;
   scene3dStats.set(component.sceneId,st);
  }
 }
 for(const [sceneId,st] of scene3dStats.entries()){
  if(st.triangles>25000){
   warnings.push(issue('warning','scene3d-high-triangles',null,'Reduce 3D scene triangle count below 25,000 for smooth mobile WebView performance.',{detail:`Scene ${sceneId} references ~${st.triangles} triangles across GLB meshes.`,metrics:{sceneId,triangles:st.triangles}}));
  }
  if(st.drawCalls>40){
   warnings.push(issue('warning','scene3d-high-drawcalls',null,'Reduce 3D scene draw calls below 40 by merging materials or reducing separate GLB instances.',{detail:`Scene ${sceneId} issues ~${st.drawCalls} GLB draw calls.`,metrics:{sceneId,drawCalls:st.drawCalls}}));
  }
 }
 if(totalGlbDecodedTextureBytes>16*1024*1024){
  warnings.push(issue('warning','scene3d-high-vram',null,'Lower maxTextureSide on 3D models to keep decoded GLB texture VRAM under 16 MiB.',{detail:`Decoded GLB textures require ${(totalGlbDecodedTextureBytes/(1024*1024)).toFixed(1)} MiB across ${glbInfoById.size} model(s).`,metrics:{decodedTextureBytes:totalGlbDecodedTextureBytes}}));
 }
 const wavAssets=assets.filter(asset=>isAudioMime(asset.mime)),assetRoutes=new Map();
 for(const route of routes)if(route.valid){
  if(!assetRoutes.has(route.asset.id))assetRoutes.set(route.asset.id,[]);
  assetRoutes.get(route.asset.id).push({componentId:route.behavior.componentId,behaviorId:route.behavior.id,role:route.role});
 }
 let analyzeWav=options.analyzeWav??options.audioAnalysis?.analyzeAudio??options.audioAnalysis?.analyzeWav;
 let audioAnalyzed=0,audioFailed=0;
 if(wavAssets.length&&!analyzeWav){
  try{analyzeWav=await loadAnalyzer();}catch(error){if(!missingModule(error))throw error;}
 }
 for(const asset of [...wavAssets].sort((a,b)=>a.id.localeCompare(b.id))){
  const routeRows=assetRoutes.get(asset.id)??[{componentId:null,behaviorId:null}],bytes=await bytesFor(asset,project);
  if(!bytes){
   warnings.push(issue('warning','wav-analysis-unavailable',routeRows[0].componentId,'Supply audio bytes to the preflight API so acoustic checks can run.',{detail:`No bytes were available for ${asset.id}.`,metrics:{assetId:asset.id}}));
   continue;
  }
  if(!analyzeWav){
   warnings.push(issue('warning','wav-analysis-unavailable',routeRows[0].componentId,'Install audio-analysis.mjs with an exported analyzeWav(bytes) function.',{detail:`Acoustic analysis is unavailable for ${asset.id}.`,metrics:{assetId:asset.id}}));
   continue;
  }
  try{
   const analysis=await analyzeWav(bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),asset.mime);
   const defects=acousticDefects(asset,analysis,routeRows,routeRows.map(row=>row.role).filter(Boolean));
   audioAnalyzed++;blockers.push(...defects.blockers);warnings.push(...defects.warnings);
  }catch(error){
   audioFailed++;
   blockers.push(issue('blocker','audio-analysis-failed',routeRows[0].componentId,'Replace malformed or unsupported audio bytes with a bounded WAV or MP3 accepted by the asset pipeline.',{detail:`${asset.id}: ${error.message}`,metrics:{assetId:asset.id,code:error.code??null}}));
  }
 }
 const audioSkipped=wavAssets.length-audioAnalyzed-audioFailed;
 const analyzerStatus=!wavAssets.length?'not-applicable':!audioAnalyzed?'unavailable':audioSkipped||audioFailed?'partial':'available';
 return formatCreativeQaReport({scope:'static',blockers,warnings,checks:{assetLineage,audioAnalyzed,audioSkipped,audioFailed,audioBindings:audio.length,wavAssets:wavAssets.length,wavAnalysis:analyzerStatus,glbAssets:glbAssets.length,pixelTextComponents:pixelComponents.length,catalogMetadata:Boolean(catalog)}});
}

export const staticPreflight=runStaticPreflight;
export const preflight=runStaticPreflight;
