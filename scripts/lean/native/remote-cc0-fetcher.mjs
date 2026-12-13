/* global AbortController */
import {Buffer} from 'node:buffer';
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,readdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {lookup as dnsLookup} from 'node:dns/promises';
import {request as httpsRequest} from 'node:https';
import {isIP} from 'node:net';
import {dirname,extname,resolve} from 'node:path';
import {URL} from 'node:url';
import {setTimeout,clearTimeout} from 'node:timers';
import {promisify} from 'node:util';
import {inflateRawSync} from 'node:zlib';
import {registerSource,safeFile} from './assets.mjs';
import {AssetCatalog,inspectMedia} from './asset-catalog.mjs';
import {fetchProviderPack,isProviderTransfer,polyHavenCredit,polyHavenLicenseEvidence,providerForSource,searchInstruments,searchKayKit,searchPolyHaven,verifyInstrumentArchive,verifyPolyHavenEvidence} from './cc0-providers.mjs';
import {mapWithConcurrency} from './concurrency.mjs';
import {validateGlbHeader} from './media-validate.mjs';
import {requireNativeTool} from './native-bin.mjs';
import {assertStorePath} from './store-path.mjs';
import {PACKAGE_ROOT,resolveRemoteCacheRoot} from '../runtime-paths.mjs';

const run=promisify(execFile);
const legacyAdvisory='Legacy demo assets are samples for existing projects. Choose fresh, theme-specific visuals, sound and music for new work.';
const cachedAdvisory='Cached files can come from a different project. Search for the intended theme or sound, then check the match before staging.';
const emptyAdvisory='No reusable matches. Try a different search, use a rights-cleared workspace asset, or design original visuals and audio for this theme.';
const maxZipBytes=64_000_000,maxSingleModelBytes=32_000_000,maxSingleBytes=8_000_000,maxPageBytes=2_000_000,maxUncompressedBytes=64_000_000,maxZipEntries=4096,maxArchiveDeclaredBytes=512_000_000;
const archiveRootPrefix='archive-root/';
const mediaExtensions=new Map([
 ['.png','image/png'],['.jpg','image/jpeg'],['.jpeg','image/jpeg'],['.wav','audio/wav'],['.mp3','audio/mpeg'],['.ogg','audio/ogg'],
 ['.glb','model/gltf-binary'],['.gltf','model/gltf+json'],['.obj','model/obj'],
]);
const modelExtensions=new Set(['.glb','.gltf','.obj']);
const companionExtensions=new Set(['.mtl','.bin','.png','.jpg','.jpeg']);
const recoverableModelErrors=new Set(['E_MODEL_UNSUPPORTED','E_MODEL_CORRUPT','E_MODEL_BOUNDS','E_MODEL_GRAPH','E_MODEL_TEXTURE','E_MODEL_EXTERNAL_DEPS','E_NATIVE_ASSET_SIZE','E_NATIVE_ASSET_DECODE','E_NATIVE_ASSET_MIME','E_ASSET_LICENSE_UNVERIFIED','E_ASSET_READ','E_ASSET_TOO_LARGE','E_ASSET_PATH']);
const crcTable=Array.from({length:256},(_,n)=>{
 let value=n;for(let bit=0;bit<8;bit++)value=value&1?0xedb88320^(value>>>1):value>>>1;return value>>>0;
});
function crc32(bytes){
 let crc=0xffffffff;for(const byte of bytes)crc=crcTable[(crc^byte)&0xff]^(crc>>>8);return (crc^0xffffffff)>>>0;
}
function sha256Hex(value){return createHash('sha256').update(value).digest('hex');}
function sha256Prefixed(value){return 'sha256:'+sha256Hex(value);}
function remoteId(value){return 'remote-'+sha256Hex(value).slice(0,32);}
function computePackKey(sourceHref){return sha256Hex(sourceHref);}
function computeCacheKey(sourceHref,packId,fileFilter){return sha256Hex(sourceHref+'\0'+(packId??'')+'\0'+JSON.stringify(fileFilter??''));}
function computeCacheKeyV2(sourceHref,packId,fileFilter,{fileFilters=[],kind,modelOptions}={}){return sha256Hex('v2\0'+sourceHref+'\0'+(packId??'')+'\0'+JSON.stringify({fileFilter:fileFilter??'',fileFilters,kind:kind??null,modelOptions}));}
function cleanPath(name){
 if(typeof name!=='string'||!name||name.length>512||name.includes('\0')||/[<>:"\\|?*]/.test(name))throw Error('E_REMOTE_ASSET_ARCHIVE');
 const parts=name.split('/');
 if(parts.some(part=>!part||part==='.'||part==='..'||/[. ]$/.test(part)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw Error('E_REMOTE_ASSET_ARCHIVE');
 return name;
}
function isLicensePath(name){return /(?:^|\/)(?:license|copying)(?:[-_][^/.]+)*(?:\.txt|\.md)?$/i.test(name);}
function isZip(bytes){return bytes.length>=4&&[0x04034b50,0x06054b50].includes(bytes.readUInt32LE(0));}
export function readZipEntries(archive,entryFilter,metadataOnly=false){
 if(archive.length<22||archive.length>maxZipBytes)throw Error('E_REMOTE_ASSET_ARCHIVE');
 let eocd=-1;
 for(let offset=archive.length-22;offset>=Math.max(0,archive.length-65_557);offset--){
  if(archive.readUInt32LE(offset)===0x06054b50&&offset+22+archive.readUInt16LE(offset+20)===archive.length){eocd=offset;break;}
 }
 if(eocd<0)throw Error('E_REMOTE_ASSET_ARCHIVE');
 const count=archive.readUInt16LE(eocd+10),centralSize=archive.readUInt32LE(eocd+12),centralOffset=archive.readUInt32LE(eocd+16);
 if(count>maxZipEntries||count===0xffff||centralOffset===0xffffffff||centralSize===0xffffffff||centralOffset+centralSize>eocd)throw Error('E_REMOTE_ASSET_ARCHIVE_LIMIT');
 if(archive.readUInt16LE(eocd+4)||archive.readUInt16LE(eocd+6)||archive.readUInt16LE(eocd+8)!==count)throw Error('E_REMOTE_ASSET_ARCHIVE');
 const centralEnd=centralOffset+centralSize,entries=[],paths=new Map();let offset=centralOffset,total=0;
 for(let index=0;index<count;index++){
  if(offset+46>centralEnd||archive.readUInt32LE(offset)!==0x02014b50)throw Error('E_REMOTE_ASSET_ARCHIVE');
  const flags=archive.readUInt16LE(offset+8),method=archive.readUInt16LE(offset+10),expectedCrc=archive.readUInt32LE(offset+16),compressedSize=archive.readUInt32LE(offset+20),uncompressedSize=archive.readUInt32LE(offset+24);
  const nameLength=archive.readUInt16LE(offset+28),extraLength=archive.readUInt16LE(offset+30),commentLength=archive.readUInt16LE(offset+32),externalAttributes=archive.readUInt32LE(offset+38),localOffset=archive.readUInt32LE(offset+42);
  if(offset+46+nameLength+extraLength+commentLength>centralEnd||compressedSize===0xffffffff||uncompressedSize===0xffffffff||localOffset===0xffffffff)throw Error('E_REMOTE_ASSET_ARCHIVE_LIMIT');
  const rawName=archive.toString('utf8',offset+46,offset+46+nameLength),unixMode=(externalAttributes>>>16)&0xffff;
  if(flags&1||![0,8].includes(method)||(unixMode&0o170000)===0o120000)throw Error('E_REMOTE_ASSET_ARCHIVE');
  total+=uncompressedSize;if(total>maxArchiveDeclaredBytes)throw Error('E_REMOTE_ASSET_ARCHIVE_LIMIT');
  offset+=46+nameLength+extraLength+commentLength;
  const trimmed=rawName.replace(/\/+$/,'');
  if(!trimmed&&rawName.endsWith('/')&&uncompressedSize===0)continue;
  const name=cleanPath(trimmed);
  if(rawName.endsWith('/')&&uncompressedSize===0)continue;
  const pathKey=name.normalize('NFC').toLowerCase();
  if(rawName.endsWith('/')||paths.has(pathKey))throw Error('E_REMOTE_ASSET_ARCHIVE');
  paths.set(pathKey,name);
  entries.push({name,flags,method,expectedCrc,compressedSize,uncompressedSize,localOffset});
 }
 if(offset!==centralEnd)throw Error('E_REMOTE_ASSET_ARCHIVE');
 const directories=new Map();
 for(const path of paths.values()){
  for(let dir=parentPath(path);dir;dir=parentPath(dir)){
   const dirKey=dir.normalize('NFC').toLowerCase(),previous=directories.get(dirKey);
   if(paths.has(dirKey)||previous!==undefined&&previous!==dir)throw Error('E_REMOTE_ASSET_ARCHIVE');
   directories.set(dirKey,dir);
  }
 }
 const selected=entryFilter?entries.filter(entry=>entryFilter(entry.name)):entries;
 if(metadataOnly)return selected;
 if(selected.reduce((sum,entry)=>sum+entry.uncompressedSize,0)>maxUncompressedBytes)throw Error('E_REMOTE_ASSET_ARCHIVE_LIMIT');
 return selected.map(entry=>{
  if(entry.localOffset+30>centralOffset||archive.readUInt32LE(entry.localOffset)!==0x04034b50)throw Error('E_REMOTE_ASSET_ARCHIVE');
  const nameStart=entry.localOffset+30,nameEnd=nameStart+archive.readUInt16LE(entry.localOffset+26),start=nameEnd+archive.readUInt16LE(entry.localOffset+28),end=start+entry.compressedSize;
  if(end>centralOffset||archive.toString('utf8',nameStart,nameEnd)!==entry.name||archive.readUInt16LE(entry.localOffset+6)!==entry.flags||archive.readUInt16LE(entry.localOffset+8)!==entry.method)throw Error('E_REMOTE_ASSET_ARCHIVE');
  let bytes;
  try{bytes=entry.method===0?archive.subarray(start,end):inflateRawSync(archive.subarray(start,end),{maxOutputLength:entry.uncompressedSize+1});}catch{throw Error('E_REMOTE_ASSET_ARCHIVE');}
  if(bytes.length!==entry.uncompressedSize||crc32(bytes)!==entry.expectedCrc)throw Error('E_REMOTE_ASSET_ARCHIVE');
  return {...entry,bytes};
 });
}
function isPublicAddress(address){
 const family=typeof address==='string'?isIP(address):0;
 if(family===6){
  const [first,second]=address.split(':').map(part=>Number.parseInt(part||'0',16));
  return first>=0x2000&&first<0x4000&&first!==0x2002&&first!==0x3fff&&!(first===0x2001&&(second<0x200||second===0xdb8))&&!address.includes('%');
 }
 if(family!==4)return false;
 const [a,b,c]=address.split('.').map(Number);
 return !(a===0||a===10||a===127||a>=224||a===100&&b>=64&&b<=127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0&&(c===0||c===2))||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
}
function requestPublicUrl(url,{addresses,headers,signal}){
 return new Promise((resolve,reject)=>{
  const request=httpsRequest(url,{headers,signal,agent:false,lookup(_host,options,callback){
   const matches=addresses.filter(item=>!options.family||item.family===options.family);
   if(!matches.length){callback(Error('E_REMOTE_ASSET_ORIGIN'));return;}
   if(options.all)callback(null,matches);else callback(null,matches[0].address,matches[0].family);
  }},body=>{
   const status=body.statusCode;
   resolve({status,ok:status>=200&&status<300,headers:{get:name=>body.headers[name]},body,cancel:()=>body.destroy()});
  });
  request.once('error',reject);request.end();
 });
}
function deriveProvider(value){
 const host=new URL(value).hostname.toLowerCase();
 if(host==='kenney.nl'||host.endsWith('.kenney.nl'))return 'kenney';
 if(host==='quaternius.com'||host.endsWith('.quaternius.com'))return 'quaternius';
 const provider=providerForSource(new URL(value));
 if(provider)return provider;
 return 'opengameart';
}
export function assertRemoteUrl(value,mode='source'){
 let url;try{url=new URL(value);}catch{throw Error('E_REMOTE_ASSET_ORIGIN');}
 const host=url.hostname.toLowerCase();
 const allowed=url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&(mode==='transfer'?isProviderTransfer(url):
  host==='kenney.nl'||host.endsWith('.kenney.nl')||
  host==='quaternius.com'||host.endsWith('.quaternius.com')||
  host==='opengameart.org'||host.endsWith('.opengameart.org')||
  mode==='source'&&providerForSource(url)
 );
 if(!allowed||isIP(host))throw Error('E_REMOTE_ASSET_ORIGIN');
 return url;
}
function htmlText(html,pattern){const match=pattern.exec(html);return match?.[1]?.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim();}
function anchorLinks(html,base){
 return [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>(?:\s*<div\b[^>]*class=["']PackText["'][^>]*>([^<]+))?/gi)].map(match=>{
  const anchorText=match[2].replace(/<img\b[^>]*\balt=["']([^"']*)["'][^>]*>/gi,' $1 ').replace(/<[^>]+>/g,' ');
  const text=(anchorText+' '+(match[3]??'')).replace(/&(?:amp|nbsp);/g,' ').replace(/\s+/g,' ').trim();
  try{return {href:new URL(match[1].replace(/&amp;/g,'&'),base).href,text,attachment:/^<a\b[^>]*\sdownload(?:\s|=|>)/i.test(match[0])};}catch{return null;}
 }).filter(Boolean);
}
function verifyCc0Evidence(text){
 const cc0=/\bCC0(?:\s|&nbsp;|<|\/|-)*1\.0\b|\bCreative Commons Zero\b|(?:^|[\s<"'(]|https?:\/\/)(?:www\.)?creativecommons\.org\/publicdomain\/zero\/1\.0(?=[/"'\s<]|$)/i;
 const conflictingLicense=/\b(?:Non[ -]?Commercial|CC[ -]+BY\b|GNU GPL|GPL v\d|MIT License)\b|creativecommons\.org\/licenses\/(?:by|by-nc|by-sa|by-nd)\//i;
 const restrictions=text.replace(/^\s*Commercial and non-commercial use\.\s*$/gim,'');
 if(!cc0.test(text)||conflictingLicense.test(restrictions))throw Error('E_ASSET_LICENSE_UNVERIFIED');
}
function verifyPageLicense(provider,pageHtml){
 const licenseIcons=provider==='opengameart'?[...pageHtml.matchAll(/<div\s+class=["']license-icon["']>[\s\S]*?<\/a>/gi)]:[];
 if(licenseIcons.length){for(const icon of licenseIcons)verifyCc0Evidence(icon[0]);}
 else if(provider==='opengameart'&&/field-name-field-art-licenses/.test(pageHtml))throw Error('E_ASSET_LICENSE_UNVERIFIED');
 else verifyCc0Evidence(pageHtml);
}
function mimeFor(path){return mediaExtensions.get(extname(path).toLowerCase());}
function mediaKindFor(path){const mime=mimeFor(path);return mime?.startsWith('model/')?'mesh':mime?.startsWith('image/')?'sprite':mime?'audio':null;}
function decodePath(path){try{return decodeURIComponent(path);}catch{return path;}}
function fileMatches(path,filter){
 if(!filter||Array.isArray(filter)&&!filter.length)return true;const values=Array.isArray(filter)?filter:[filter];return values.some(value=>path.toLowerCase().includes(String(value).toLowerCase().slice(0,128)));
}
function deriveAuthor(provider,pageHtml,legacy=false){
 if(provider==='kenney')return 'Kenney';
 if(provider==='quaternius')return 'Quaternius';
 if(provider==='kaykit')return 'Kay Lousberg';
 if(provider==='meta-open-sound')return 'Meta';
 const fallback=htmlText(pageHtml,/(?:submitted by|author)[\s\S]{0,200}?>([A-Za-z0-9 _.-]{2,80})</i)??'OpenGameArt contributor';
 return legacy?fallback:htmlText(pageHtml,/<span[^>]+class=["']username["'][^>]*>[\s\S]{0,300}?<a[^>]*>([^<]+)/i)??fallback;
}
function parentPath(path){const index=path.lastIndexOf('/');return index<0?'':path.slice(0,index);}
function buildLicenseIndex(entries){
 const index=new Map();
 for(const entry of entries.filter(item=>isLicensePath(item.name))){const dir=parentPath(entry.name).normalize('NFC').toLowerCase();if(!index.has(dir))index.set(dir,[]);index.get(dir).push(entry);}
 return index;
}
function resolveScopedLicense(filePath,licenseIndex,{provider,pageHtmlVerified,isArchive=true}={}){
 let dir=parentPath(filePath).normalize('NFC').toLowerCase();
 while(true){
  const entries=licenseIndex.get(dir);
  if(entries?.length){
   for(const entry of entries)verifyCc0Evidence(entry.bytes.toString('utf8'));
   return entries.map(entry=>entry.name).sort()[0];
  }
  if(!dir)break;
  dir=parentPath(dir);
 }
 if(pageHtmlVerified&&(!isArchive||provider!=='kenney'))return 'page.html';
 throw Error('E_ASSET_LICENSE_UNVERIFIED');
}
function externalDownloadError(externalDownloadUrl,provider){
 const error=Error('E_REMOTE_ASSET_ORIGIN');error.detail={externalDownloadUrl,provider,downloadMode:'manual-workspace-import',guidance:'Download this CC0 pack manually into your workspace and run tora_prep_assets / tora_upload_assets.'};return error;
}
function isExternalHttps(url){
 if(url.protocol!=='https:'||url.username||url.password||url.port||isIP(url.hostname.replace(/^\[|\]$/g,'')))return false;
 try{assertRemoteUrl(url.href,'html');return false;}catch{return true;}
}
function abortError(signal,cause){return Error(signal?.aborted?'E_BUILD_CANCELLED':'E_REMOTE_ASSET_TIMEOUT',{cause});}
async function abortableLookup(lookup,signal,requestSignal){
 if(requestSignal.aborted)throw abortError(signal);
 let onAbort;
 const abort=new Promise((_,reject)=>{onAbort=()=>reject(abortError(signal));requestSignal.addEventListener('abort',onAbort,{once:true});});
 try{return await Promise.race([lookup(),abort]);}finally{requestSignal.removeEventListener('abort',onAbort);}
}
function normalizeModelFetchOptions(input){
 if(input.includeLegacyDemos!==undefined&&typeof input.includeLegacyDemos!=='boolean')throw Error('E_NATIVE_ARGUMENT');
 const kind=input.kind===undefined?null:input.kind;
 if(input.kind!==undefined&&!['sprite','audio','mesh'].includes(kind))throw Error('E_NATIVE_ARGUMENT');
 const fileFilters=input.fileFilters===undefined?[]:input.fileFilters;
 if(!Array.isArray(fileFilters)||fileFilters.length>64||fileFilters.some(value=>typeof value!=='string'||!value.length||value.length>128))throw Error('E_NATIVE_ARGUMENT');
 if(input.fileFilter!==undefined&&typeof input.fileFilter!=='string')throw Error('E_NATIVE_ARGUMENT');
 if(input.packId!==undefined&&typeof input.packId!=='string')throw Error('E_NATIVE_ARGUMENT');
 const options={mode:input.mode===undefined?'auto':input.mode,preserveNamedNodes:input.preserveNamedNodes===undefined?true:input.preserveNamedNodes};
 if(!['auto','lossless','none'].includes(options.mode)||typeof options.preserveNamedNodes!=='boolean')throw Error('E_NATIVE_ARGUMENT');
 const integer=(name,min,max)=>{if(input[name]===undefined)return;if(!Number.isInteger(input[name])||input[name]<min||input[name]>max)throw Error('E_NATIVE_ARGUMENT');options[name]=input[name];};
 integer('maxTextureSide',16,1024);integer('targetTriangles',32,50000);integer('targetBytes',4096,700000);integer('maxFiles',1,64);
 if(input.targetHeightMeters!==undefined){if(typeof input.targetHeightMeters!=='number'||!Number.isFinite(input.targetHeightMeters)||input.targetHeightMeters<.01||input.targetHeightMeters>1000)throw Error('E_NATIVE_ARGUMENT');options.targetHeightMeters=input.targetHeightMeters;}
 if(input.pivotMode!==undefined){if(!['origin','center','bottom-center'].includes(input.pivotMode))throw Error('E_NATIVE_ARGUMENT');options.pivotMode=input.pivotMode;}
 if(input.upAxis!==undefined){if(!['auto','y','z'].includes(input.upAxis))throw Error('E_NATIVE_ARGUMENT');options.upAxis=input.upAxis;}
 for(const name of ['preserveGeometry','preserveResolution']){if(input[name]!==undefined){if(typeof input[name]!=='boolean')throw Error('E_NATIVE_ARGUMENT');options[name]=input[name];}}
 return {kind,fileFilters,modelOptions:options};
}
function publicModelOptions(options){const result={...options};delete result.maxFiles;return result;}
function modelCliOptions(options){return {...publicModelOptions(options),outputPrefix:'model',emitLosslessMaster:true};}
function modelRank(path){return ({'.glb':0,'.gltf':1,'.obj':2})[extname(path).toLowerCase()]??99;}
function previewPath(path){return /(?:^|\/)(?:preview\.png|sample\.png)$/i.test(path)||/(?:^|\/)previews\//i.test(path);}
function compactFile(file){
 const {storedPath,masterStoredPath,...metadata}=file;void storedPath;void masterStoredPath;return metadata;
}

export class RemoteCc0Fetcher{
 constructor({root,workspaceRoot,cacheRoot,fetchImpl,lookup=async host=>dnsLookup(host,{all:true,verbatim:true}),catalog}={}){
  const catalogRoot=root??PACKAGE_ROOT;
  this.cacheRoot=resolve(cacheRoot??(root?resolve(root,'.tora/remote-asset-cache'):resolveRemoteCacheRoot(workspaceRoot)));
  this.fetchImpl=fetchImpl;this.lookup=lookup;this.catalog=catalog??new AssetCatalog({root:catalogRoot});
 }
 async assertPublicHost(url){
  let addresses;try{addresses=await this.lookup(url.hostname);}catch(error){throw Error('E_REMOTE_ASSET_FETCH',{cause:error});}
  const resolved=(Array.isArray(addresses)?addresses:[addresses]).map(item=>item?.address??item);
  if(!resolved.length||resolved.some(address=>!isPublicAddress(address)))throw Error('E_REMOTE_ASSET_ORIGIN');
  return resolved.map(address=>({address,family:isIP(address)}));
 }
 async download(value,{maxBytes=maxSingleBytes,signal,referer,manualProvider,providerTransfer=false}={}){
  let url=assertRemoteUrl(value,providerTransfer?'transfer':'html');const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),maxBytes>maxPageBytes?45_000:15_000);
  const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)abort();
  try{
   for(let redirects=0;redirects<=5;redirects++){
    const addresses=await abortableLookup(()=>this.assertPublicHost(url),signal,controller.signal);
    const headers={'User-Agent':providerTransfer?'Tora-CC0-Asset-Fetcher/2.0':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Tora-CC0-Asset-Fetcher/2.0'};
    if(referer)headers.Referer=referer;
    let response;
    try{response=this.fetchImpl?await this.fetchImpl(url.href,{redirect:'manual',signal:controller.signal,headers}):await requestPublicUrl(url,{addresses,headers,signal:controller.signal});}
    catch(error){throw controller.signal.aborted?abortError(signal,error):Error('E_REMOTE_ASSET_FETCH',{cause:error});}
    const cancel=async()=>{if(response.cancel)response.cancel();else await response.body?.cancel().catch(()=>{});};
    if([301,302,303,307,308].includes(response.status)){
     const location=response.headers.get('location');await cancel();
     if(providerTransfer||!location||redirects===5)throw Error('E_REMOTE_ASSET_ORIGIN');
     let next;try{next=new URL(location,url);}catch{throw Error('E_REMOTE_ASSET_ORIGIN');}
     if(manualProvider&&isExternalHttps(next))throw externalDownloadError(next.href,manualProvider);
     url=assertRemoteUrl(next.href,'html');continue;
    }
    if(!response.ok){await cancel();throw Error('E_REMOTE_ASSET_FETCH');}
    const declared=Number(response.headers.get('content-length')??0);if(declared>maxBytes){await cancel();throw Error('E_REMOTE_ASSET_SIZE');}
    const chunks=[];let size=0;
    try{
     for await(const chunk of response.body??[]){size+=chunk.length;if(size>maxBytes)throw Error('E_REMOTE_ASSET_SIZE');chunks.push(chunk);}
    }catch(error){if(error.message==='E_REMOTE_ASSET_SIZE')throw error;throw controller.signal.aborted?abortError(signal,error):Error('E_REMOTE_ASSET_FETCH',{cause:error});}
    if(controller.signal.aborted)throw abortError(signal);
    return {bytes:Buffer.concat(chunks),contentType:response.headers.get('content-type')??'',finalUrl:url.href};
   }
   throw Error('E_REMOTE_ASSET_ORIGIN');
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
 }
 async cached(key){
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))return null;
  try{await assertStorePath(this.cacheRoot);}catch{return null;}
  let receipt;try{receipt=JSON.parse((await safeFile(resolve(this.cacheRoot,key,'receipt.json'))).toString('utf8'));}catch{return null;}
  if(!['tora-remote-cc0-1','tora-remote-cc0-2'].includes(receipt?.format)||receipt.license!=='CC0-1.0'||!Array.isArray(receipt.files))return null;
  const v2=receipt.format==='tora-remote-cc0-2';
  try{
   const source=assertRemoteUrl(receipt.sourceUrl),expectedCacheKey=v2?computeCacheKeyV2(source.href,receipt.packId??'',receipt.fileFilter??'',{fileFilters:receipt.fileFilters??[],kind:receipt.kind??null,modelOptions:receipt.cacheModelOptions??receipt.modelOptions}):computeCacheKey(source.href,receipt.packId??'',receipt.fileFilter??'');
   if(expectedCacheKey!==key)return null;
   const expectedPackKey=computePackKey(source.href),expectedProvider=deriveProvider(source.href),expectedSourceId='remote-'+expectedPackKey.slice(0,24),expectedStyleFamily='remote-'+expectedPackKey.slice(0,16);
   if(receipt.provider!==expectedProvider||receipt.sourceId!==expectedSourceId)return null;
   if(receipt.packKey&&receipt.packKey!==expectedPackKey)return null;
   const archive=await safeFile(resolve(this.cacheRoot,key,'archive.bin'));
   if(sha256Prefixed(archive)!==receipt.archiveSha256)return null;
   let pageHtml='',pageHtmlVerified=false;
   if(receipt.pageSha256){
    const pageBytes=await safeFile(resolve(this.cacheRoot,key,'page.html'));if(sha256Prefixed(pageBytes)!==receipt.pageSha256)return null;
    pageHtml=pageBytes.toString('utf8');
    if(expectedProvider==='polyhaven'){
     const {author,title}=verifyPolyHavenEvidence(source,pageHtml);
     if(author!==receipt.author||title!==receipt.packTitle||receipt.licenseEvidence!==polyHavenLicenseEvidence||receipt.credit!==polyHavenCredit)return null;
    }else verifyPageLicense(expectedProvider,pageHtml);
    pageHtmlVerified=true;
   }
   if(expectedProvider==='polyhaven'&&!pageHtmlVerified||['kaykit','meta-open-sound'].includes(expectedProvider)&&pageHtmlVerified)return null;
   if(expectedProvider!=='polyhaven'&&deriveAuthor(expectedProvider,pageHtml,!v2)!==receipt.author)return null;
   const isArchive=isZip(archive),archivePaths=isArchive?new Set(readZipEntries(archive,undefined,true).map(entry=>entry.name)):null;
   if(providerForSource(source)&&(!v2||!isArchive))return null;
   // Recover the original hash even for older receipts. Delivery SHA alone
   // misses demo aliases after image, audio, or model normalization.
   const paths=new Set(receipt.files.map(file=>file.path));
   const originals=isArchive?readZipEntries(archive,name=>expectedProvider==='meta-open-sound'||isLicensePath(name)||paths.has(name)):[];
   if(expectedProvider==='meta-open-sound')verifyInstrumentArchive(source,originals);
   const licenseIndex=buildLicenseIndex(originals);
   const sourceHashes=new Map(originals.map(entry=>[entry.name,sha256Prefixed(entry.bytes)]));
   await this.catalog.load();
   if(!v2){
    let verifiedEvidence=pageHtmlVerified;
    if(receipt.archiveLicenseEntry){
     const entries=readZipEntries(archive,name=>name===receipt.archiveLicenseEntry);if(entries.length!==1)return null;
     verifyCc0Evidence(entries[0].bytes.toString('utf8'));verifiedEvidence=true;
    }else if(expectedProvider==='kenney'&&isArchive)return null;
    if(!verifiedEvidence)return null;
   }else if(!pageHtmlVerified&&!licenseIndex.size)return null;
   for(const file of receipt.files){
    if(!/^files\/\d{3}\.(?:png|jpg|wav|mp3|glb)$/.test(file.storedPath))return null;
    if(file.styleFamily!==expectedStyleFamily||file.sourceId!==expectedSourceId)return null;
    if(cleanPath(file.path)!==file.path||isArchive&&!archivePaths.has(file.path))return null;
    const sourceHash=isArchive?sourceHashes.get(file.path):receipt.archiveSha256;
    if(file.sourceHash&&file.sourceHash!==sourceHash)return null;
    file.sourceHash=sourceHash;
    if(this.catalog.isLegacyDemo?.(file)){file.legacyDemo=true;file.usageScope='legacy-demo';}
    const isModel=file.kind==='mesh',expectedId=remoteId(source.href+'\0'+file.path+(isModel?'\0'+key:''));
    if(file.id!==expectedId)return null;
    const binding=resolveScopedLicense(file.path,licenseIndex,{provider:expectedProvider,pageHtmlVerified,isArchive});
    if(v2){
     if(binding!==file.licenseEntry)return null;
     if(isModel&&!file.dependencies?.some(dependency=>dependency.path===file.path))return null;
     for(const dependency of file.dependencies??[]){
      if(cleanPath(dependency.path)!==dependency.path||(isArchive?!archivePaths.has(dependency.path):dependency.path!==file.path))return null;
      resolveScopedLicense(dependency.path,licenseIndex,{provider:expectedProvider,pageHtmlVerified,isArchive});
     }
    }
    const expectedKind=file.mime.startsWith('image/')?'sprite':file.mime.startsWith('audio/')?'audio':file.mime==='model/gltf-binary'?'mesh':null;
    const bytes=await safeFile(resolve(this.cacheRoot,key,file.storedPath));if(expectedKind!==file.kind||inspectMedia(bytes,file.mime).sha256!==file.sha256)return null;
    if(isModel){
     if(!file.masterStoredPath||!/^masters\/\d{3}\.master\.glb$/.test(file.masterStoredPath)||!file.masterSha256)return null;
     const master=await safeFile(resolve(this.cacheRoot,key,file.masterStoredPath));
     validateGlbHeader(master,'E_MODEL_CORRUPT',maxSingleModelBytes);
     if(sha256Prefixed(master)!==file.masterSha256)return null;
    }
   }
   if(receipt.files.some(file=>file.legacyDemo))receipt.advisory=legacyAdvisory;
   return {...receipt,cacheKey:key,cached:true};
  }catch{return null;}
 }
 async normalize({path,bytes,mime,temp,rights,signal}){
  if(bytes.length===0||bytes.length>maxSingleBytes)return null;
  if(mime==='image/png'||mime==='image/jpeg'){
   const id=remoteId(path+sha256Hex(bytes).slice(0,16));
   try{
    const registered=await registerSource(temp,{id,mime,data:bytes.toString('base64'),rights});
    const outBytes=await readFile(resolve(temp,'sources/assets',registered.hash.slice(7)));
    return {bytes:outBytes,mime:registered.mime};
   }catch(error){
    if(['E_NATIVE_ASSET_DECODE','E_NATIVE_ASSET_SIZE','E_NATIVE_ASSET_MIME'].includes(error.message))return null;
    throw error;
   }
  }
  let normalized=bytes,outputMime=mime,inputPath=resolve(temp,'input'+extname(path).toLowerCase());
  await writeFile(inputPath,bytes);
  if(mime==='audio/ogg'||bytes.length>700000){
   outputMime='audio/wav';const outputPath=resolve(temp,'output.wav'),args=['-v','error','-y','-protocol_whitelist','file',...(mime==='audio/ogg'?['-f','ogg']:[]),'-i',inputPath,'-t','120','-ac','1','-ar','44100','-c:a','pcm_s16le',outputPath];
   try{await run('ffmpeg',args,{timeout:15000,maxBuffer:16384,signal});normalized=await readFile(outputPath);}
   catch(error){
    if(signal?.aborted)throw abortError(signal,error);
    if(error.code!=='ENOENT'||mime!=='audio/ogg'||bytes.toString('ascii',0,4)!=='OggS')return null;
    // Some supported workstations use GStreamer without ffmpeg. Pin the
    // demuxer and decoder, keep the path local, and cap the output stream.
    const decoder=bytes.subarray(0,80).includes('OpusHead')?'opusdec':'vorbisdec';
    const pipeline=['-q','filesrc','location=input.ogg','!','oggdemux','!',decoder,'!','audioconvert','!','audioresample','!','audio/x-raw,format=S16LE,channels=1,rate=44100','!','lamemp3enc','target=bitrate','bitrate=96','cbr=true','!','fdsink','fd=1'];
    try{
     const result=await run('gst-launch-1.0',pipeline,{cwd:temp,encoding:'buffer',timeout:15000,maxBuffer:700000,signal});
     normalized=result.stdout;outputMime='audio/mpeg';
    }catch(cause){if(signal?.aborted)throw abortError(signal,cause);return null;}
   }
  }
  if(normalized.length>maxSingleBytes)return null;
  const id=remoteId(path+sha256Hex(normalized).slice(0,16));
  try{
   const registered=await registerSource(temp,{id,mime:outputMime,data:normalized.toString('base64'),rights});
   const outBytes=await readFile(resolve(temp,'sources/assets',registered.hash.slice(7)));
   return {bytes:outBytes,mime:registered.mime};
  }catch(error){
   if(['E_NATIVE_ASSET_DECODE','E_NATIVE_ASSET_SIZE','E_NATIVE_ASSET_MIME'].includes(error.message))return null;
   throw error;
  }
 }
 async persist(key,receipt,archive,pageHtml,files){
  await assertStorePath(this.cacheRoot);await mkdir(this.cacheRoot,{recursive:true});await assertStorePath(this.cacheRoot);
  const folder=resolve(this.cacheRoot,key),temporary=resolve(this.cacheRoot,'.staging-'+randomUUID());
  await mkdir(resolve(temporary,'files'),{recursive:true});await mkdir(resolve(temporary,'masters'),{recursive:true});
  try{
   await writeFile(resolve(temporary,'archive.bin'),archive,{flag:'wx'});if(pageHtml)await writeFile(resolve(temporary,'page.html'),pageHtml,{flag:'wx'});
   const publicFiles=[];
   for(let index=0;index<files.length;index++){
    const file=files[index],extension=file.kind==='mesh'?'.glb':file.mime==='image/png'?'.png':file.mime==='image/jpeg'?'.jpg':file.mime==='audio/wav'?'.wav':'.mp3',storedPath='files/'+String(index).padStart(3,'0')+extension;
    await writeFile(resolve(temporary,storedPath),file.data,{flag:'wx'});
    const metadata={...file};delete metadata.data;
    if(file.kind==='mesh'){
     const masterStoredPath='masters/'+String(index).padStart(3,'0')+'.master.glb';await writeFile(resolve(temporary,masterStoredPath),file.masterBytes,{flag:'wx'});delete metadata.masterBytes;metadata.masterStoredPath=masterStoredPath;
    }
    publicFiles.push({...metadata,storedPath});
   }
   const finalReceipt={...receipt,cacheKey:key,files:publicFiles};await writeFile(resolve(temporary,'receipt.json'),JSON.stringify(finalReceipt),{flag:'wx'});
   try{await rename(temporary,folder);}catch(error){await rm(temporary,{recursive:true,force:true});if(error.code!=='EEXIST'&&error.code!=='ENOTEMPTY')throw error;}
   const verified=await this.cached(key);
   if(!verified)throw Error('E_REMOTE_ASSET_CACHE');
   return verified;
  }finally{await rm(temporary,{recursive:true,force:true});}
 }
 async resolveDownload(source,first,kind,filters,signal){
  const firstUrl=new URL(first.finalUrl);
  if(isZip(first.bytes)||mimeFor(firstUrl.pathname)&&!first.contentType.includes('text/html'))return {archive:first.bytes,pageHtml:'',downloadUrl:first.finalUrl};
  if(/\.zip$/i.test(firstUrl.pathname))throw Error('E_REMOTE_ASSET_ARCHIVE');
  const pageHtml=first.bytes.toString('utf8'),provider=deriveProvider(source.href);
  verifyPageLicense(provider,pageHtml);
  const anchors=anchorLinks(pageHtml,first.finalUrl),onclick=[...pageHtml.matchAll(/<(?:a|button)\b[^>]*\bonclick=["'][^<>]*?window\.open\(\s*(['"])([^'"]+)\1[^<>]*>([\s\S]*?)<\/(?:a|button)>/gi)]
   .flatMap(match=>{try{return [{href:new URL(match[2].replace(/&amp;/g,'&'),first.finalUrl).href,text:match[3].replace(/<[^>]+>/g,' '),attachment:false}];}catch{return [];}});
  const all=[...anchors,...onclick],allowlisted=[];
  for(const link of all){try{allowlisted.push({...link,url:assertRemoteUrl(link.href,'html')});}catch{continue;}}
  let selected=allowlisted.find(link=>/\.zip$/i.test(link.url.pathname))?.href;
  if(!selected&&provider==='kenney'){
   const downloadId=htmlText(pageHtml,/data-download-id=["']([a-z0-9]+)["']/i);
   if(downloadId){
    const endpoint='https://kenney.nl/download-link/'+downloadId,response=await this.download(endpoint,{maxBytes:maxPageBytes,signal,referer:source.href,manualProvider:provider});
    let url;try{url=new URL(JSON.parse(response.bytes.toString('utf8')).url,first.finalUrl);}catch(error){throw Error('E_REMOTE_ASSET_FETCH',{cause:error});}
    if(isExternalHttps(url))throw externalDownloadError(url.href,provider);
    selected=assertRemoteUrl(url.href,'html').href;
   }
  }
  if(!selected){
   const direct=allowlisted.filter(({url})=>{const mediaKind=mediaKindFor(url.pathname);return mediaKind&&(!kind||mediaKind===kind)&&fileMatches(decodePath(url.pathname).split('/').pop(),filters);});
   selected=(direct.find(link=>link.attachment)??direct.find(link=>mediaKindFor(link.url.pathname)==='mesh')??direct[0])?.href;
  }
  if(!selected){
   const external=all.find(({href,text,attachment})=>{const url=new URL(href);return isExternalHttps(url)&&(attachment||/\bdownload\b/i.test(text)||/\.zip$/i.test(url.pathname)||Boolean(mimeFor(url.pathname))||url.hostname==='drive.google.com');});
   if(external)throw externalDownloadError(external.href,provider);
   throw Error('E_REMOTE_ASSET_NOT_FOUND');
  }
  const path=new URL(selected).pathname,isModel=modelExtensions.has(extname(path).toLowerCase()),isZipPath=/\.zip$/i.test(path),downloaded=await this.download(selected,{maxBytes:isZipPath?maxZipBytes:isModel?maxSingleModelBytes:maxSingleBytes,signal,referer:source.href,manualProvider:provider});
  if(isZipPath&&!isZip(downloaded.bytes))throw Error('E_REMOTE_ASSET_ARCHIVE');
  return {archive:downloaded.bytes,pageHtml,downloadUrl:mimeFor(new URL(downloaded.finalUrl).pathname)?downloaded.finalUrl:selected};
 }
 async prepModel({entry,index,temp,key,source,sourceId,styleFamily,licenseEntry,licenseScope,stagedEntries,modelOptions,signal}){
  const tool=requireNativeTool('prep-3d'),inputRel=archiveRootPrefix+entry.name,outRel='out-'+index;
  let report;
  try{const {stdout}=await run(tool.command,[...tool.prefixArgs,temp,inputRel,outRel,JSON.stringify(modelCliOptions(modelOptions))],{timeout:120000,maxBuffer:4*1024*1024,signal});report=JSON.parse(stdout);}
  catch(error){if(signal?.aborted)throw abortError(signal,error);if(error.code==='ENOENT'||error.code==='EACCES')throw Error('E_NATIVE_BIN_UNAVAILABLE',{cause:error});const code=error.stderr?.match(/E_[A-Z_0-9]+/)?.[0]??'E_NATIVE_ASSET_DECODE';throw Error(code,{cause:error});}
  const dependencies=(report.dependencies??[]).map(dependency=>{
   if(!dependency.path.startsWith(archiveRootPrefix))throw Error('E_MODEL_EXTERNAL_DEPS');
   const path=dependency.path.slice(archiveRootPrefix.length),source=stagedEntries.get(path);
   if(!source||dependency.bytes!==source.bytes.length||dependency.sha256!==sha256Prefixed(source.bytes))throw Error('E_MODEL_EXTERNAL_DEPS');
   return {...dependency,path};
  });
  const reportedPaths=dependencies.map(dependency=>dependency.path);
  try{for(const path of reportedPaths)resolveScopedLicense(path,licenseScope.index,licenseScope);}
  catch(error){error.dependencyPaths=reportedPaths;throw error;}
  const output=report.outputs?.[0];if(!output)throw Error('E_NATIVE_ASSET_DECODE');
  const bytes=await readFile(resolve(temp,outRel,output.file)),masterBytes=report.master?await readFile(resolve(temp,outRel,report.master.file)):null;
  if(!masterBytes||bytes.length>700000||masterBytes.length>maxSingleModelBytes)throw Error('E_NATIVE_ASSET_SIZE');
  const info=inspectMedia(bytes,'model/gltf-binary'),masterSha256=sha256Prefixed(masterBytes);
  if(masterSha256!==report.master.sha256||info.sha256!==output.sha256)throw Error('E_NATIVE_ASSET_DECODE');
  return {
   id:remoteId(source.href+'\0'+entry.name+'\0'+key),source:'remote',sourceId,sourceHash:sha256Prefixed(entry.bytes),path:entry.name,name:entry.name.split('/').pop(),kind:'mesh',styleFamily,tags:entry.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean),data:bytes,...info,
   triangles:output.triangles,vertices:output.vertices,drawCalls:output.drawCalls,materials:output.materials,textures:output.textures,subNodes:output.subNodes??[],animations:output.animations??[],boundsMin:output.boundsMin,boundsMax:output.boundsMax,geometryBytes:output.geometryBytes,textureBytes:output.textureBytes,decodedTextureBytes:output.decodedTextureBytes,operations:output.operations??[],warnings:output.warnings??[],dependencies,licenseEntry,masterBytes,masterSha256,modelOptions:publicModelOptions(modelOptions),
  };
 }
 async fetchPack(input){
  const {sourceUrl,packId,fileFilter,signal}=input,source=assertRemoteUrl(sourceUrl),normalized=normalizeModelFetchOptions(input),{kind,fileFilters,modelOptions}=normalized;
  if(signal?.aborted)throw abortError(signal);
  modelOptions.maxFiles??=kind==='sprite'||kind==='audio'?100:32;
  const mediaMaxFiles=input.maxFiles??100,filters=fileFilters.length?fileFilters:fileFilter;
  const key=computeCacheKeyV2(source.href,packId,fileFilter,normalized),packKey=computePackKey(source.href),cached=await this.cached(key);
  if(signal?.aborted)throw abortError(signal);
  if(cached)return cached;
  const provider=deriveProvider(source.href);
  let resolved;
  if(providerForSource(source)){
   resolved=await fetchProviderPack(source,{
    download:(url,options)=>this.download(url,{maxBytes:maxPageBytes,...options,providerTransfer:true,signal}),
    kind,verifyCc0Evidence,matches:name=>fileMatches(name,filters),filtered:Boolean(filters?.length),maxFiles:mediaMaxFiles,maxZipBytes,
   });
   if(!isZip(resolved.archive))throw Error('E_REMOTE_ASSET_ARCHIVE');
  }else{
   const sourcePathExt=extname(source.pathname).toLowerCase(),first=await this.download(source.href,{maxBytes:sourcePathExt==='.zip'?maxZipBytes:modelExtensions.has(sourcePathExt)?maxSingleModelBytes:mimeFor(source.pathname)?maxSingleBytes:maxPageBytes,signal});
   resolved=await this.resolveDownload(source,first,kind,filters,signal);
  }
  const {archive,pageHtml}=resolved,author=provider==='polyhaven'?verifyPolyHavenEvidence(source,pageHtml).author:deriveAuthor(provider,pageHtml);
  const title=resolved.title??htmlText(pageHtml,/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)??htmlText(pageHtml,/<title>([^<]+)/i)??source.pathname.split('/').filter(Boolean).pop()??'CC0 pack';
  const pageHtmlVerified=Boolean(pageHtml),isArchive=isZip(archive);
  let entries,licenseIndex=new Map(),allModels=[],standalone=[],companions=[];
  if(isArchive){
   const directory=readZipEntries(archive,undefined,true),licenses=directory.filter(entry=>isLicensePath(entry.name));
   if(!licenses.length&&(provider==='kenney'||!pageHtmlVerified))throw Error('E_ASSET_LICENSE_UNVERIFIED');
   const candidates=directory.filter(entry=>mediaKindFor(entry.name)==='mesh'&&fileMatches(entry.name,filters)&&kind!=='sprite'&&kind!=='audio'),groups=new Map();
   for(const entry of candidates){const stem=entry.name.slice(0,-extname(entry.name).length).toLowerCase();if(!groups.has(stem))groups.set(stem,[]);groups.get(stem).push(entry);}
   allModels=[...groups.values()].map(group=>group.sort((a,b)=>modelRank(a.name)-modelRank(b.name))[0]).sort((a,b)=>a.name.localeCompare(b.name));
   if(allModels.length)companions=directory.filter(entry=>entry.uncompressedSize<=maxSingleModelBytes&&companionExtensions.has(extname(entry.name).toLowerCase()));
   standalone=directory.filter(entry=>{
    const mediaKind=mediaKindFor(entry.name);
    return mediaKind&&mediaKind!=='mesh'&&(!kind||mediaKind===kind)&&fileMatches(entry.name,filters)&&entry.uncompressedSize<=maxSingleBytes&&!(allModels.length&&previewPath(entry.name));
   }).slice(0,mediaMaxFiles);
   const modelEntries=allModels.slice(0,modelOptions.maxFiles).filter(entry=>entry.uncompressedSize<=maxSingleModelBytes);
   const wanted=new Set([...licenses,...companions,...modelEntries,...standalone].map(entry=>entry.name));
   entries=readZipEntries(archive,name=>wanted.has(name));
   licenseIndex=buildLicenseIndex(entries.filter(entry=>isLicensePath(entry.name)));
   const archiveHasCc0=[...licenseIndex.values()].flat().some(entry=>{try{verifyCc0Evidence(entry.bytes.toString('utf8'));return true;}catch{return false;}});
   if(licenses.length&&!archiveHasCc0&&(licenseIndex.has('')||provider==='kenney'||!pageHtmlVerified))throw Error('E_ASSET_LICENSE_UNVERIFIED');
  }else{
   const path=new URL(resolved.downloadUrl).pathname,mediaKind=mediaKindFor(path);if(!mediaKind)throw Error('E_REMOTE_ASSET_MIME');
   const entry={name:cleanPath(decodePath(path.split('/').pop())),bytes:archive};
   if((!kind||kind===mediaKind)&&fileMatches(entry.name,filters)){
    if(mediaKind==='mesh')allModels=[entry];else standalone=[entry];
   }
   entries=[entry];
   if(!pageHtmlVerified)throw Error('E_ASSET_LICENSE_UNVERIFIED');
  }
  const sourceId='remote-'+packKey.slice(0,24),styleFamily='remote-'+packKey.slice(0,16),licenseScope={index:licenseIndex,provider,pageHtmlVerified,isArchive};
  await assertStorePath(this.cacheRoot);await mkdir(this.cacheRoot,{recursive:true});await assertStorePath(this.cacheRoot);
  const temp=await mkdtemp(resolve(this.cacheRoot,'.verify-')),files=[];
  let skippedModels;
  try{
   const byName=new Map(entries.map(entry=>[entry.name,entry])),models=allModels.slice(0,modelOptions.maxFiles),stagedEntries=new Map();
   for(const descriptor of [...models,...companions]){
    if(signal?.aborted)throw abortError(signal);
    const entry=byName.get(descriptor.name);if(!entry)continue;
    const target=resolve(temp,archiveRootPrefix+entry.name);await mkdir(dirname(target),{recursive:true});await writeFile(target,entry.bytes,{flag:'wx'});stagedEntries.set(entry.name,entry);
   }
   const prepared=await mapWithConcurrency(models,4,async(descriptor,index)=>{
    try{
     if(signal?.aborted)throw abortError(signal);
     const licenseEntry=resolveScopedLicense(descriptor.name,licenseIndex,licenseScope),entry=stagedEntries.get(descriptor.name);
     if(!entry)throw Error('E_NATIVE_ASSET_SIZE');
     return {file:await this.prepModel({entry,index,temp,key,source,sourceId,styleFamily,licenseEntry,licenseScope,stagedEntries,modelOptions,signal})};
    }catch(error){
     if(!recoverableModelErrors.has(error.message))throw error;
     const code=['E_ASSET_READ','E_ASSET_TOO_LARGE','E_ASSET_PATH'].includes(error.message)?'E_MODEL_EXTERNAL_DEPS':error.message;
     const reason=error.cause?.stderr?.replaceAll(temp,'archive').trim().slice(0,512)||error.message;
     return {skipped:{path:descriptor.name,code,reason},dependencyPaths:error.dependencyPaths??[]};
    }
   });
   files.push(...prepared.flatMap(result=>result.file?[result.file]:[]));
   skippedModels=prepared.flatMap(result=>result.skipped?[result.skipped]:[]);
   const dependencyPaths=new Set(prepared.flatMap(result=>result.dependencyPaths??result.file.dependencies.map(dependency=>dependency.path)));
   for(const descriptor of standalone){
    if(signal?.aborted)throw abortError(signal);
    const entry=byName.get(descriptor.name),originalMime=mimeFor(entry.name);if(dependencyPaths.has(entry.name))continue;
    try{
     const licenseEntry=resolveScopedLicense(entry.name,licenseIndex,licenseScope),rights=`${author}, CC0-1.0. ${source.href}`,normalizedMedia=await this.normalize({path:entry.name,bytes:entry.bytes,mime:originalMime,temp,rights,signal});if(!normalizedMedia)continue;
     const info=inspectMedia(normalizedMedia.bytes,normalizedMedia.mime),id=remoteId(source.href+'\0'+entry.name);
     files.push({id,source:'remote',sourceId,sourceHash:sha256Prefixed(entry.bytes),path:entry.name,name:entry.name.split('/').pop(),kind:info.mime.startsWith('image/')?'sprite':'audio',styleFamily,tags:entry.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean),data:normalizedMedia.bytes,...info,licenseEntry});
    }catch(error){if(error.message!=='E_ASSET_LICENSE_UNVERIFIED')throw error;}
   }
  }finally{await rm(temp,{recursive:true,force:true});}
  if(signal?.aborted)throw abortError(signal);
  if(!files.length){const error=Error('E_REMOTE_ASSET_NO_SUPPORTED_MEDIA');error.detail={skippedModels};throw error;}
  const totalMatchingModels=allModels.length,truncated=totalMatchingModels>modelOptions.maxFiles,remainingModelPaths=allModels.slice(modelOptions.maxFiles,modelOptions.maxFiles+64).map(entry=>entry.name),licenseEvidence=provider==='polyhaven'?polyHavenLicenseEvidence:[pageHtml?'page:'+source.href:'',...new Set(files.map(file=>file.licenseEntry==='page.html'?'':'archive:'+file.licenseEntry))].filter(Boolean).join('; ');
  const receipt={
   format:'tora-remote-cc0-2',packKey,packId:packId??'',fileFilter:fileFilter??'',fileFilters,kind,modelOptions:publicModelOptions(modelOptions),cacheModelOptions:modelOptions,sourceId,provider,packTitle:title,author,license:'CC0-1.0',licenseEvidence,
   ...(provider==='polyhaven'?{credit:polyHavenCredit}:{}),
   ...(pageHtml?{pageSha256:sha256Prefixed(Buffer.from(pageHtml,'utf8'))}:{}),sourceUrl:source.href,fetchedAt:new Date().toISOString(),archiveSha256:sha256Prefixed(archive),files,skippedModels,totalMatchingModels,truncated,remainingModelPaths,
  };
  return this.persist(key,receipt,archive,pageHtml,files);
 }
 async listCached({query='',kind,styleFamily,includeLegacyDemos=false,excludeLegacyDemos=includeLegacyDemos!==true,limit=40}={}){
  if(typeof includeLegacyDemos!=='boolean'||typeof excludeLegacyDemos!=='boolean')throw Error('E_NATIVE_ARGUMENT');
  if(kind==='font')return [];
  try{await assertStorePath(this.cacheRoot);}catch{return [];}
  let dirs;try{dirs=await readdir(this.cacheRoot);}catch(e){if(e.code==='ENOENT')return [];throw e;}
  const receipts=[];for(const key of dirs.sort()){if(/^[a-f0-9]{64}$/.test(key)){const receipt=await this.cached(key);if(receipt)receipts.push(receipt);}}
  receipts.sort((a,b)=>(b.format==='tora-remote-cc0-2')-(a.format==='tora-remote-cc0-2')||a.cacheKey.localeCompare(b.cacheKey));
  const v2Packs=new Set(receipts.filter(receipt=>receipt.format==='tora-remote-cc0-2').map(receipt=>receipt.packKey)),byId=new Map();
  for(const receipt of receipts){
   if(receipt.format==='tora-remote-cc0-1'&&v2Packs.has(receipt.packKey??computePackKey(receipt.sourceUrl)))continue;
   const samplePack=this.catalog.isDemoPack?.(receipt.sourceUrl);
   if(excludeLegacyDemos&&samplePack)continue;
   for(const file of receipt.files){
    if(byId.has(file.id)||excludeLegacyDemos&&file.legacyDemo)continue;
    byId.set(file.id,{...compactFile(file),source:'remote',sourceId:receipt.sourceId,packTitle:receipt.packTitle,author:receipt.author,license:receipt.license,sourceUrl:receipt.sourceUrl,cached:true,...(samplePack?{legacyDemoPack:true}:{}),...(receipt.credit?{credit:receipt.credit}:{}),...(receipt.skippedModels?.length?{skippedModels:receipt.skippedModels}:{})});
   }
  }
  const words=String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return [...byId.values()].filter(entry=>
   (!kind||entry.kind===kind)&&(!styleFamily||entry.styleFamily===styleFamily)&&
   words.every(word=>(entry.name+' '+(entry.tags??[]).join(' ')+' '+entry.packTitle+' '+entry.sourceId+' '+(entry.subNodes??[]).join(' ')+' '+(entry.animations??[]).join(' ')).toLowerCase().includes(word))
  ).sort((a,b)=>Number(Boolean(a.legacyDemo))-Number(Boolean(b.legacyDemo))||a.styleFamily.localeCompare(b.styleFamily)||a.name.localeCompare(b.name)).slice(0,Math.min(100,Math.max(1,limit)));
 }
 async getCachedFile(remoteAssetId){
  if(typeof remoteAssetId!=='string'||!remoteAssetId.startsWith('remote-'))return null;
  try{await assertStorePath(this.cacheRoot);}catch{return null;}
  let dirs;try{dirs=await readdir(this.cacheRoot);}catch(e){if(e.code==='ENOENT')return null;throw e;}
  const receipts=[];for(const key of dirs.sort()){if(/^[a-f0-9]{64}$/.test(key)){const receipt=await this.cached(key);if(receipt)receipts.push(receipt);}}
  receipts.sort((a,b)=>(b.format==='tora-remote-cc0-2')-(a.format==='tora-remote-cc0-2'));
  for(const receipt of receipts){
   const file=receipt.files.find(entry=>entry.id===remoteAssetId);if(!file)continue;
   const bytes=await safeFile(resolve(this.cacheRoot,receipt.cacheKey,file.storedPath));if(inspectMedia(bytes,file.mime).sha256!==file.sha256)continue;
   let master;
   if(file.kind==='mesh'){
    const masterBytes=await safeFile(resolve(this.cacheRoot,receipt.cacheKey,file.masterStoredPath));
    if(sha256Prefixed(masterBytes)!==file.masterSha256)continue;
    master={bytes:masterBytes,sha256:file.masterSha256,dependencies:file.dependencies};
   }
   return {receipt,file,bytes,...(master?{master}:{})};
  }
  return null;
 }
 async search({query,includeRemote=false,kind,styleFamily,includeLegacyDemos=false,excludeLegacyDemos=includeLegacyDemos!==true,limit=40,signal}={}){
  if(signal?.aborted)throw abortError(signal);
  if(typeof includeLegacyDemos!=='boolean'||typeof excludeLegacyDemos!=='boolean')throw Error('E_NATIVE_ARGUMENT');
  await this.catalog.load();
  const options={query,kind,styleFamily,excludeLegacyDemos,limit};
  const localMatches=this.catalog.list(options),cachedRemoteMatches=await this.listCached(options);
  const allLocal=[...cachedRemoteMatches,...localMatches];
  const sample=entry=>entry.legacyDemo||entry.legacyDemoPack;
  const reusable=allLocal.filter(entry=>!sample(entry)),samples=excludeLegacyDemos?[]:allLocal.filter(sample);
  const fallbackLocalMatches=[...reusable,...samples].slice(0,Math.min(100,Math.max(1,limit)));
  const unscopedCache=cachedRemoteMatches.length>0&&!String(query??'').trim()&&!styleFamily;
  const advisory=samples.length?legacyAdvisory:!reusable.length?emptyAdvisory:unscopedCache?cachedAdvisory:undefined;
  const result={online:false,assets:fallbackLocalMatches,cachedRemoteMatches,remotePacks:[],fallbackLocalMatches,...(advisory?{advisory}:{})};
  if(signal?.aborted)throw abortError(signal);
  if(!includeRemote||kind==='font')return result;
  const searchText=String(query??'').trim(),words=searchText.toLowerCase().split(/\s+/).filter(Boolean);
  const mesh=kind==='mesh';
  const category={mesh:'3D',audio:'Audio',sprite:'2D'}[kind];
  const artTypes=({mesh:[10],audio:[12,13],sprite:[9,14]}[kind]??[]).map(id=>'&field_art_type_tid%5B%5D='+id).join('');
  const sources=[
   ...(mesh||kind===undefined?[{provider:'quaternius',url:'https://quaternius.com/',match:href=>/^https:\/\/(?:www\.)?quaternius\.com\/packs\/[a-z0-9_-]+\.html$/i.test(href)}]:[]),
   {provider:'kenney',url:`https://kenney.nl/assets${category?'/category:'+category:''}?search=${encodeURIComponent(searchText)}`,match:href=>/^https:\/\/(?:www\.)?kenney\.nl\/assets\/[a-z0-9-]+\/?$/i.test(href)},
   {provider:'opengameart',url:`https://opengameart.org/art-search-advanced?keys=${encodeURIComponent(searchText)}${artTypes}&field_art_licenses_tid%5B%5D=4`,match:href=>/^https:\/\/(?:www\.)?opengameart\.org\/content\/[a-z0-9-]+\/?$/i.test(href)},
   ...(!kind||mesh?[{provider:'polyhaven',type:'models'}]:[]),
   ...(!kind||kind==='sprite'?[{provider:'polyhaven',type:'textures'}]:[]),
  ];
  const pages=await mapWithConcurrency(sources,5,async source=>{
   try{
    if(source.provider==='polyhaven'){
     const download=url=>this.download(url,{maxBytes:maxPageBytes,signal,providerTransfer:true});
     return {packs:await searchPolyHaven(download,searchText,source.type)};
    }
    const page=await this.download(source.url,{maxBytes:maxPageBytes,signal}),html=page.bytes.toString('utf8');
    const packs=[],seen=new Set();
    // OpenGameArt also links navigation (including the FAQ) under /content/.
    const rows=source.provider==='opengameart'
     ?[...html.matchAll(/<span\b[^>]*class=["']art-preview-title["'][^>]*>([\s\S]*?)<\/span>/gi)].map(match=>match[1]).join('\n')
     :html;
    for(const anchor of anchorLinks(rows,page.finalUrl)){
     const clean=anchor.href.split('#')[0],haystack=(clean+' '+anchor.text).toLowerCase();
     if(!source.match(clean)||seen.has(clean)||source.provider==='quaternius'&&!words.every(word=>haystack.includes(word)))continue;
     const legacyDemoPack=this.catalog.isDemoPack?.(clean);
     if(excludeLegacyDemos&&legacyDemoPack)continue;
     seen.add(clean);packs.push({sourceUrl:clean,provider:source.provider,kindHint:source.provider==='quaternius'?'mesh':kind,...(legacyDemoPack?{legacyDemoPack:true}:{})});
     if(packs.length>=6)break;
    }
    return {packs};
   }catch(error){if(error.message==='E_BUILD_CANCELLED')throw error;return {failed:source.provider,packs:[]};}
  });
  if(signal?.aborted)throw abortError(signal);
  if(pages.every(page=>page.failed))return {...result,warning:'Remote CC0 sources are unavailable. Showing verified local matches.'};
  const failures=[...new Set(pages.map(page=>page.failed).filter(Boolean))];
  if(failures.length)result.warning=`Some remote CC0 sources were unavailable (${failures.join(', ')}). Showing available packs and local CC0 matches.`;
  const candidates=[...pages.flatMap(page=>page.packs),...(!kind||mesh?searchKayKit(words):[]),...(!kind||kind==='audio'?searchInstruments(words):[])];
  const remotePacks=candidates.map(pack=>({...pack,license:'CC0-1.0',licenseVerified:false,isRemotePack:true}));
  if(remotePacks.some(pack=>pack.credit))result.credit=polyHavenCredit;
  if(remotePacks.some(sample))result.advisory=legacyAdvisory;
  else if(remotePacks.length&&result.advisory===emptyAdvisory)delete result.advisory;
  const assets=unscopedCache?[...remotePacks,...reusable,...samples]:[...reusable,...remotePacks,...samples];
  return {...result,online:true,assets,remotePacks};
 }
 async fetchPackWithFallback(options){
  try{return await this.fetchPack(options);}catch(error){
   if(!['E_REMOTE_ASSET_FETCH','E_REMOTE_ASSET_NOT_FOUND','E_REMOTE_ASSET_TIMEOUT'].includes(error.message))throw error;
   const query=options.fileFilter??options.fileFilters?.[0],kind=options.kind;
   const {fallbackLocalMatches,advisory}=await this.search({query,kind,signal:options.signal,excludeLegacyDemos:options.includeLegacyDemos!==true});
   return {online:false,warning:'Remote asset could not be downloaded. Showing verified local CC0 matches.',error:error.message,fallbackLocalMatches,files:[],...(advisory?{advisory}:{})};
  }
 }
}
