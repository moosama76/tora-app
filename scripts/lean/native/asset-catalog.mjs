import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import {fileURLToPath,URL} from 'node:url';
import {safeFile,verifyImageSignature} from './assets.mjs';
import {validateGlbHeader,validateMp3,validateToraMesh,validateWoff2} from './media-validate.mjs';

const workspaceRoot=fileURLToPath(new URL('../../../',import.meta.url));
const planPacks=['kenney-harvest','kenney-space-salvage','kenney-sports','kenney-racing','kenney-food-starter','tora-golf','tora-traffic'];
const legacyDemoSourceIds=new Set([
 ...planPacks,
 'kenney-tiny-farm','kenney-racing-pack','kenney-space-shooter-redux','kenney-sports-pack','kenney-food-kit',
 'kenney-minigolf-kit','kenney-isometric-city-collection',
 'kenney-interface-sounds','kenney-music-jingles','zane-little-flowerbed-fields',
 'tarush-singhal-happy-ukelele','3xblast-pop-punk-chiptune','mintodog-cozy-puzzle-jingle',
 'arcade-pop','casual-warm','cozy-warm',
]);
const mediaMimes=new Set(['image/png','image/jpeg','image/webp','audio/wav','audio/mpeg','font/woff2','model/tora-mesh','model/gltf-binary']);
const assetSources=new Set(['studio-assets','hybrid-free','free-licensed']);
const digest=bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex');

function packIdentity(value){
 try{
  const url=new URL(value);
  return url.host.replace(/^www\./,'')+decodeURIComponent(url.pathname).replace(/\/+$/,'');
 }catch{return null;}
}

function contained(root,path){
 const absolute=resolve(root,path);
 if(absolute!==resolve(root)&&!absolute.startsWith(resolve(root)+sep))throw Error('E_ASSET_PATH');
 return absolute;
}
function imageDimensions(bytes,mime){
 if(mime==='image/webp'){
  const {width,height}=verifyImageSignature(bytes,mime);return {width,height};
 }
 if(mime==='image/png'&&bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){
  return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
 }
 if(mime==='image/jpeg'&&bytes.length>=4&&bytes[0]===0xff&&bytes[1]===0xd8){
  let offset=2;
  while(offset+9<bytes.length){
   if(bytes[offset]!==0xff){offset++;continue;}
   const marker=bytes[offset+1];
   if([0xc0,0xc1,0xc2].includes(marker))return {height:bytes.readUInt16BE(offset+5),width:bytes.readUInt16BE(offset+7)};
   if(marker===0xd8||marker===0xd9||marker===0x01||(marker>=0xd0&&marker<=0xd7)){offset+=2;continue;}
   const length=bytes.readUInt16BE(offset+2);
   if(length<2)break;
   offset+=2+length;
  }
 }
 return null;
}
function wavMetadata(bytes){
 if(bytes.length<44||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')return {};
 let offset=12,rate=0,align=0,dataSize=0,channels=0;
 while(offset+8<=bytes.length){
  const type=bytes.toString('ascii',offset,offset+4),size=bytes.readUInt32LE(offset+4);
  if(offset+8+size>bytes.length)break;
  if(type==='fmt '&&size>=16){channels=bytes.readUInt16LE(offset+10);rate=bytes.readUInt32LE(offset+12);align=channels*bytes.readUInt16LE(offset+22)/8;}
  if(type==='data')dataSize=size;
  offset+=8+size+(size%2);
 }
 return rate&&align?{durationSec:dataSize/align/rate,sampleRate:rate,channels}:{};
}
export function inspectMedia(bytes,mime){
 const result={mime,bytes:bytes.length,sha256:digest(bytes)};
 if(mime==='image/png'||mime==='image/jpeg'||mime==='image/webp')Object.assign(result,imageDimensions(bytes,mime)??{});
 else if(mime==='audio/wav')Object.assign(result,wavMetadata(bytes));
 else if(mime==='audio/mpeg')Object.assign(result,validateMp3(bytes));
 else if(mime==='model/tora-mesh')Object.assign(result,validateToraMesh(bytes));
 else if(mime==='model/gltf-binary')Object.assign(result,validateGlbHeader(bytes));
 else if(mime==='font/woff2')Object.assign(result,validateWoff2(bytes));
 return result;
}
function mediaKind(mime){
 if(mime.startsWith('image/'))return 'sprite';
 if(mime.startsWith('audio/'))return 'audio';
 if(mime.startsWith('font/'))return 'font';
 return 'mesh';
}
function semanticTags(sourceId,path,file={}){
 const values=[sourceId,path,file.id,file.role,...(file.roles??[])].filter(Boolean).join(' ');
 return [...new Set(values.toLowerCase().replace(/[_./-]+/g,' ').split(/\s+/).filter(word=>word.length>1))].slice(0,32);
}
function compact(entry){
 const publicEntry={...entry};delete publicEntry.absolutePath;delete publicEntry.rights;delete publicEntry.licenseEvidence;return publicEntry;
}
export function assertAssetSourceAllowed(mode,source){
 if(!['studio','local','remote'].includes(source)||!assetSources.has(mode))throw Error('E_ASSET_SOURCE_DISALLOWED');
 const allowed=mode==='hybrid-free'||mode==='studio-assets'&&source==='studio'||mode==='free-licensed'&&source!=='studio';
 if(!allowed)throw Error('E_ASSET_SOURCE_DISALLOWED');
}
async function licenseIsCc0(root,source){
 if(source.license!=='CC0-1.0'||!source.author||!source.sourceUrl)return false;
 if(!source.licenseFile){
  return source.licenseUrl==='https://creativecommons.org/publicdomain/zero/1.0/';
 }
 try{
  const path=contained(root,source.licenseFile),bytes=await safeFile(path);
  if(source.licenseSha256&&digest(bytes)!==source.licenseSha256)return false;
  const text=bytes.toString('utf8');
  return /CC0|Creative Commons Zero|CC0 1\.0 Universal/i.test(text);
 }catch{return false;}
}

async function fontNotice(root,source){
 if(!source.author||!source.sourceUrl||!source.licenseFile||!source.files?.every(file=>file.mime==='font/woff2'))return;
 try{
  const bytes=await safeFile(contained(root,source.licenseFile));
  if(digest(bytes)!==source.licenseSha256||bytes.length>6144)return;
  const notice=bytes.toString('utf8');
  if(['Copyright','SIL OPEN FONT LICENSE Version 1.1','DEFINITIONS','PERMISSION & CONDITIONS','TERMINATION','DISCLAIMER'].every(part=>notice.includes(part)))return notice;
 }catch{/* Unavailable or unverifiable font packs stay out of discovery. */}
}

// Stable source identity is independent of how assets are ranked or filtered.
export function catalogAssetId(sourceId,sourceFile){
 return 'catalog-'+createHash('sha256').update(sourceId+'\0'+sourceFile).digest('hex').slice(0,32);
}

// Both authoring transports expose the same opt-in, counts and sourcing guidance.
export async function discoverAssets(catalog,fetcher,{includeLegacyDemos=false,...options}){
 const result=await fetcher.search({...options,excludeLegacyDemos:includeLegacyDemos!==true});
 const {advisory}=result;
 return {
  summary:catalog.summary({includeLegacyDemos}),online:result.online,
  ...(result.warning?{warning:result.warning}:{}),...(advisory?{advisory}:{}),...(result.credit?{credit:result.credit}:{}),
  assets:result.assets,cachedRemoteCount:result.cachedRemoteMatches?.length??0,remotePacks:result.remotePacks,
 };
}

export class AssetCatalog{
 constructor({root=workspaceRoot,catalogPath=resolve(root,'assets/free-assets/catalog.json'),packNames=planPacks}={}){
  this.root=resolve(root);this.catalogPath=catalogPath;this.packNames=packNames;this.entries=new Map();
  this.demoHashes=new Map();
  this.demoPacks=new Set();
 }
 // Suppress sample pack recommendations before download. This is separate
 // from identifying an individual demo file by provenance or hash.
 isDemoPack(url){return this.demoPacks.has(packIdentity(url));}
 rememberDemoPack(source){
  for(const url of [source.sourceUrl,...(source.packMirrors??[])]){
   const identity=packIdentity(url);
   if(identity)this.demoPacks.add(identity);
  }
 }
 legacyDemoSource(entry){
  let provenance=entry?.provenance;
  if(typeof provenance==='string'){
   try{provenance=JSON.parse(provenance);}catch{provenance=undefined;}
  }
  for(const item of [entry,provenance]){
   if(!item||typeof item!=='object')continue;
   if(legacyDemoSourceIds.has(item.sourceId))return item.sourceId;
   for(const hash of [item.hash,item.sha256,item.deliveryHash,item.masterSha256,item.sourceHash,item.processing?.sourceSha256,item.preparedFrom,item.originalHash]){
    if(this.demoHashes.has(hash))return this.demoHashes.get(hash);
   }
   if(item.legacyDemo===true||item.usageScope==='legacy-demo')return item.sourceId||'legacy-demo';
  }
 }
 isLegacyDemo(entry){return Boolean(this.legacyDemoSource(entry));}
 rememberDemo(sourceId,file){
  for(const hash of [file.sha256,file.processing?.sourceSha256,file.provenance?.sourceHash]){
   if(hash&&!this.demoHashes.has(hash))this.demoHashes.set(hash,sourceId);
  }
 }
 async addFile({source,file,packRoot,notice}){
  const inferred={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.wav':'audio/wav','.mp3':'audio/mpeg','.woff2':'font/woff2','.t3d':'model/tora-mesh','.glb':'model/gltf-binary'}[extname(file.file??'').toLowerCase()];file={...file,mime:file.mime??inferred};
  if(!mediaMimes.has(file.mime)||!file.file||!file.sha256&&!file.sourceHash)return;
  let absolutePath;
  try{absolutePath=contained(this.root,packRoot?resolve(packRoot,file.file):file.file);}catch{return;}
  const sourceFile=file.path??file.provenance?.sourceFile??file.processing?.sourceFile??file.file;
  const sourceId=source.id,styleFamily=file.provenance?.styleFamily??source.styleFamily??source.id;
  const catalogId=catalogAssetId(sourceId,sourceFile);
  if(this.entries.has(catalogId))return;
  let bytes,info;
  try{
   const details=await stat(absolutePath);if(!details.isFile()||details.size>(file.mime==='font/woff2'?256000:700000))return;
   bytes=await safeFile(absolutePath);info=inspectMedia(bytes,file.mime);
  }catch{return;}
  const declared=file.sha256??file.sourceHash;
  if(declared&&declared!==info.sha256)return;
  if(info.mime.startsWith('image/')&&(!info.width||!info.height))return;
  const legacyDemo=this.isLegacyDemo({...source,sourceId})||this.isLegacyDemo(file);
  const usageScope=legacyDemo?'legacy-demo':file.usageScope??source.usageScope??(file.mime==='font/woff2'?'reusable-font':'reusable');
  if(legacyDemo)this.rememberDemo(sourceId,{...file,sha256:info.sha256});
  const license=source.license??'CC0-1.0';
  const author=file.author??source.author,sourceUrl=file.sourceUrl??source.sourceUrl,licenseUrl=file.licenseUrl??source.licenseUrl;
  const entry={
   id:catalogId,source:'local',sourceId,packTitle:source.title??source.id,author,license,licenseUrl,
   licenseEvidence:source.licenseFile??sourceUrl,sourceUrl,sourceFile,name:sourceFile.split('/').pop(),
   kind:mediaKind(file.mime),styleFamily,legacyDemo,usageScope,tags:semanticTags(sourceId,sourceFile,file),absolutePath,rights:notice??file.rights??`${source.author}, ${license}. ${sourceUrl}`,
   provenance:{origin:notice?'local-ofl':'local-cc0',sourceId,sourceFile,sourceHash:info.sha256,author,license,licenseUrl,sourceUrl,styleFamily,usageScope,...(legacyDemo?{legacyDemo:true}:{}),...(notice?{licenseSha256:source.licenseSha256}:{})},
   ...info,
  };
  this.entries.set(catalogId,entry);
 }
 load(){return this.loading??=this.loadEntries();}
 async loadEntries(){
  let catalog;
  try{catalog=JSON.parse(await readFile(this.catalogPath,'utf8'));}catch{catalog={sources:[]};}
  for(const source of catalog.sources??[]){
   // The CLI ships the full catalog but only some demo files. Recognize
   // cached copies of omitted samples without making those samples stageable.
   if(this.isLegacyDemo({...source,sourceId:source.id})){
    this.rememberDemoPack(source);
    for(const file of source.files??[])this.rememberDemo(source.id,file);
   }
   const notice=source.license==='OFL-1.1'?await fontNotice(this.root,source):undefined;
   if(!notice&&!await licenseIsCc0(this.root,source))continue;
   for(const file of source.files??[])await this.addFile({source,file,notice});
  }
  for(const packName of this.packNames){
   let plan;
   try{plan=JSON.parse(await readFile(resolve(this.root,'assets',packName,'plan.json'),'utf8'));}catch{continue;}
   const packRoot=resolve(this.root,'assets',packName);
   if(Array.isArray(plan.assets)){
    const groups=new Map();
    for(const file of plan.assets){
     const provenance=file.provenance;
     if(!provenance)continue;
     if(!groups.has(provenance.sourceId))groups.set(provenance.sourceId,{...provenance,id:provenance.sourceId,title:provenance.sourceId,legacyDemo:true,usageScope:'legacy-demo',files:[]});
     groups.get(provenance.sourceId).files.push(file);
    }
    for(const source of groups.values()){
     this.rememberDemoPack(source);
     if(!await licenseIsCc0(this.root,source))continue;
     for(const file of source.files)await this.addFile({source,file:{...file,sha256:file.sha256??file.provenance.sourceHash},packRoot});
    }
   }
   if(plan.source&&Array.isArray(plan.files)&&await licenseIsCc0(this.root,plan.source)){
    this.rememberDemoPack(plan.source);
    for(const file of plan.files)await this.addFile({source:{...plan.source,legacyDemo:true,usageScope:'legacy-demo'},file});
   }
  }
  // Aliases can precede the known demo in a catalog. Mark them before paging.
  for(const entry of this.entries.values())if(!entry.legacyDemo&&this.isLegacyDemo(entry)){
   entry.legacyDemo=entry.provenance.legacyDemo=true;
   entry.usageScope=entry.provenance.usageScope='legacy-demo';
  }
  return this;
 }
 list({query='',kind,styleFamily,includeLegacyDemos=false,excludeLegacyDemos=includeLegacyDemos!==true,limit=40}={}){
  const words=String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return [...this.entries.values()].filter(entry=>
   (!kind||entry.kind===kind)&&(!styleFamily||entry.styleFamily===styleFamily)&&(!excludeLegacyDemos||!entry.legacyDemo)&&
   words.every(word=>(entry.name+' '+entry.tags.join(' ')+' '+entry.packTitle+' '+(entry.subNodes??[]).join(' ')+' '+(entry.animations??[]).join(' ')).toLowerCase().includes(word))
  ).sort((a,b)=>Number(Boolean(a.legacyDemo))-Number(Boolean(b.legacyDemo))||a.styleFamily.localeCompare(b.styleFamily)||a.name.localeCompare(b.name)).slice(0,Math.min(100,Math.max(1,limit))).map(compact);
 }
 get(ids){
  return ids.map(id=>{const entry=this.entries.get(id);if(!entry)throw Error('E_ASSET_NOT_FOUND');return entry;});
 }
 summary({includeLegacyDemos=false}={}){
  const entries=[...this.entries.values()].filter(entry=>includeLegacyDemos||!entry.legacyDemo),families=new Set(entries.filter(entry=>entry.kind==='sprite'||entry.kind==='mesh').map(entry=>entry.styleFamily));
  return {assets:entries.length,sprites:entries.filter(entry=>entry.kind==='sprite').length,audio:entries.filter(entry=>entry.kind==='audio').length,fonts:entries.filter(entry=>entry.kind==='font').length,meshes:entries.filter(entry=>entry.kind==='mesh').length,styleFamilies:[...families].sort()};
 }
 async bytes(id){
  const [entry]=this.get([id]),bytes=await safeFile(entry.absolutePath);
  if(digest(bytes)!==entry.sha256)throw Error('E_NATIVE_ASSET_HASH');
  return bytes;
 }
}
