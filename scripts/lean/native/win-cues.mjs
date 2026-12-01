import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {PACKAGE_ROOT} from '../runtime-paths.mjs';
import {lowerAssets} from './assets.mjs';
import {loadCatalog} from './catalog-cache.mjs';
import {check,exact} from './document.mjs';
import {isAudioMime} from './media-validate.mjs';
import {stageAudio} from './review-agent-tools.mjs';

export const winCueCatalog = Object.freeze({
 'arcade-rise': Object.freeze({catalogId:'kenney-music-jingles/audio/victory.wav',label:'Arcade rise'}),
 'arcade-fanfare': Object.freeze({catalogId:'kenney-music-jingles/arcade-pop/win.wav',label:'Arcade fanfare'}),
});

async function catalogCue(key){
 check(Object.hasOwn(winCueCatalog,key),'E_NATIVE_ARGUMENT');
 const catalogId=winCueCatalog[key].catalogId;
 const cue=(await loadCatalog()).audioFiles.find(item=>item.catalogId===catalogId);
 check(cue?.source.license==='CC0-1.0','E_NATIVE_NOT_FOUND');
 return cue;
}

export async function winCuePreview(key){
 const {file}=await catalogCue(key);
 const bytes=await readFile(resolve(PACKAGE_ROOT,file.file));
 check('sha256:'+createHash('sha256').update(bytes).digest('hex')===file.sha256,'E_NATIVE_HASH');
 return {bytes,mime:file.mime};
}

function projectTracks(project){
 const used=new Set(project.eventBindings.flatMap(binding=>binding.actions
  .filter(action=>action.kind==='playAudio').map(action=>action.behaviorId)));
 const routes=project.gameplay.filter(behavior=>behavior.kind==='audio');
 const winRoutes=routes.filter(({id,parameters})=>used.has(id)&&!parameters.loop&&['win','victory'].includes(parameters.role));
 if(winRoutes.length!==1)return;
 const win=winRoutes[0];
 if(routes.some(route=>route.id!==win.id&&route.componentId===win.componentId))return;
 const assetFor=route=>{
  const component=project.components.find(item=>item.id===route.componentId);
  const assetId=component?.assetSlots.find(slot=>slot.slotId==='source')?.assetId;
  return project.assets.find(asset=>asset.id===assetId&&isAudioMime(asset.mime));
 };
 const current=assetFor(win);
 if(!current)return;
 const music=routes.find(({id,parameters})=>used.has(id)&&parameters.bus==='music'&&parameters.loop);
 const backing=music&&assetFor(music);
 return {win,current,...(backing?{music,backing}:{})};
}

function matchesCue(asset,file){
 if(asset.hash===file.sha256)return true;
 if(!asset.provenance?.startsWith('{'))return false;
 try{return JSON.parse(asset.provenance).sourceHash===file.sha256;}catch{return false;}
}

export async function projectWinCueChoices(project){
 const tracks=projectTracks(project);
 if(!tracks)return;
 const choices=await Promise.all(Object.entries(winCueCatalog).map(async ([key,choice])=>{
  const {file}=await catalogCue(key);
  return {key,label:choice.label,current:matchesCue(tracks.current,file)};
 }));
 return {choices,volume:tracks.win.parameters.volume,duckMusic:tracks.win.parameters.bus==='stinger',
  ...(tracks.music?{musicVolume:tracks.music.parameters.volume}:{})};
}

export async function projectWinCueTrack(service,id,track){
 check(track==='music'||track==='current','E_NATIVE_ARGUMENT');
 const {project}=await service.read(id),tracks=projectTracks(project);
 const ref=track==='music'?tracks?.backing:tracks?.current;
 check(ref,'E_NATIVE_NOT_FOUND');
 const [asset]=await lowerAssets(resolve(service.store.root,id),[ref]);
 return {bytes:Buffer.from(asset.data,'base64'),mime:asset.mime};
}

export async function replaceProjectWinCue(service,id,body){
 check(exact(body,['expected','key'])&&exact(body.expected,['revisionId','contentHash'])&&typeof body.key==='string','E_NATIVE_ARGUMENT');
 const {project,revisionId,contentHash}=await service.read(id);
 check(body.expected.revisionId===revisionId&&body.expected.contentHash===contentHash,'E_NATIVE_STALE');
 const tracks=projectTracks(project);
 check(tracks,'E_NATIVE_NOT_FOUND');
 const cue=await catalogCue(body.key);
 if(matchesCue(tracks.current,cue.file))return {revisionId,contentHash};
 const existing=project.assets.find(asset=>asset.hash===cue.file.sha256&&isAudioMime(asset.mime));
 let assetId=existing?.id??'catalog.win.'+body.key;
 let sequence=1;
 while(!existing&&(project.assets.some(asset=>asset.id===assetId)||project.tombstones.includes(assetId)))assetId='catalog.win.'+body.key+'.'+sequence++;
 const imports=existing?[]:await stageAudio(service,id,[{catalogId:cue.catalogId,assetId}],{optimize:'none'});
 const operations=[...imports,{kind:'replaceAsset',id:tracks.win.componentId,assetId}];
 const envelope={format:'tora-transaction-1',expected:body.expected,operations};
 const preview=await service.preview(id,envelope);
 const committed=await service.transact(id,{...envelope,previewDigest:preview.previewDigest});
 return {revisionId:committed.revisionId,contentHash:committed.contentHash};
}
