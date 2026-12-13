import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {readFile,writeFile,link,mkdir,mkdtemp,rm,lstat,unlink} from 'node:fs/promises';
import {resolve,dirname,relative,isAbsolute,extname} from 'node:path';
import {Buffer} from 'node:buffer';
import process from 'node:process';
import {check,exact,identifier} from './document.mjs';
import {hash} from './compiler.mjs';
import {validateMp3,validateToraMesh,validateWoff2} from './media-validate.mjs';
import {optimizeAudio,validateWav} from './audio-optimize.mjs';
import {mapWithConcurrency} from './concurrency.mjs';
import {requireNativeTool} from './native-bin.mjs';
const run=promisify(execFile);
const examples=resolve(import.meta.dirname,'../../../target/debug/examples');
export const nativeDecoderPath=resolve(examples,process.platform==='win32'?'inspect_native.exe':'inspect_native');
export const nativeOptimizerPath=resolve(examples,process.platform==='win32'?'optimize_native.exe':'optimize_native');
async function noLinks(path){let p=resolve(path);while(p!==dirname(p)){try{check(!(await lstat(p)).isSymbolicLink(),'E_NATIVE_ASSET_PATH');}catch(e){if(e.code!=='ENOENT')throw e;}p=dirname(p);}}
export async function safeFile(path){await noLinks(path);return readFile(path);}
export const modelSourceTypes = new Map([['model/gltf-binary','.glb'],['model/gltf+json','.gltf'],['model/obj','.obj']]);
const modelSourceLimit = 32*1024*1024;
export async function readUploadFile(root,path,maxBytes=8_000_000){
 check(typeof path==='string'&&path.length>0&&path.length<=4096&&!path.includes('\0'),'E_NATIVE_ASSET_PATH');
 const base=resolve(root),candidate=resolve(base,path),rel=relative(base,candidate);check(rel&&!rel.startsWith('..')&&!isAbsolute(rel),'E_NATIVE_ASSET_PATH');
 await noLinks(candidate);const info=await lstat(candidate);check(info.isFile()&&info.size>0&&info.size<=maxBytes,'E_NATIVE_ASSET_SIZE');return readFile(candidate);
}
export async function readOriginal(root,digest){check(/^sha256:[a-f0-9]{64}$/.test(digest),'E_NATIVE_ASSET_PATH');return safeFile(resolve(root,'sources/assets/originals',digest.slice(7)));}
async function writeContent(path,bytes,verifyExisting=existing=>check(hash(existing)===hash(bytes),'E_NATIVE_ASSET_HASH')){
 const temp=path+'.'+randomUUID()+'.tmp';
 try{
  await writeFile(temp,bytes,{flag:'wx'});
  try{await link(temp,path);}catch(error){
   if(error.code!=='EEXIST')throw error;
   verifyExisting(await safeFile(path));
  }
 }finally{await unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}
async function inspectImage(stage,file,mime){let decoded;try{const tool=requireNativeTool('inspect');decoded=JSON.parse((await run(tool.command,[...tool.prefixArgs,stage,file],{timeout:10000,maxBuffer:16384})).stdout)[0];}catch{throw Error('E_NATIVE_ASSET_DECODE');}check(decoded?.source_mime===mime,'E_NATIVE_ASSET_MIME');return decoded;}
const PNG_SIG=[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a];
const isPngBytes=b=>b.length>=24&&PNG_SIG.every((v,i)=>b[i]===v);
const isJpegBytes=b=>b.length>=4&&b[0]===0xff&&b[1]===0xd8&&b[2]===0xff;
const isWebpBytes=b=>b.length>=12&&String.fromCharCode(...b.subarray(0,4))==='RIFF'&&String.fromCharCode(...b.subarray(8,12))==='WEBP';
function webpDimensions(bytes){
 if(!isWebpBytes(bytes)||bytes.length<26)throw Error('E_NATIVE_ASSET_DECODE');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 check(view.getUint32(4,true)+8===bytes.length,'E_NATIVE_ASSET_DECODE');
 let offset=12,image=null,extended=null;
 while(offset<bytes.length){
  check(offset+8<=bytes.length,'E_NATIVE_ASSET_DECODE');
  const kind=String.fromCharCode(...bytes.subarray(offset,offset+4)),size=view.getUint32(offset+4,true),start=offset+8,end=start+size,padded=end+(size&1);
  check(end>=start&&padded>=end&&padded<=bytes.length&&(size%2===0||bytes[end]===0),'E_NATIVE_ASSET_DECODE');
  check(kind!=='ANIM'&&kind!=='ANMF','E_NATIVE_ASSET_MIME');
  check(kind!=='ICCP','E_NATIVE_ASSET_COLOR_PROFILE');
  if(kind==='VP8X'){
   check(offset===12&&size===10&&!extended,'E_NATIVE_ASSET_DECODE');
   const flags=bytes[start];check((flags&0x02)===0,'E_NATIVE_ASSET_MIME');check((flags&0x20)===0,'E_NATIVE_ASSET_COLOR_PROFILE');check((flags&0xc1)===0&&bytes[start+1]===0&&bytes[start+2]===0&&bytes[start+3]===0,'E_NATIVE_ASSET_DECODE');
   extended={width:1+bytes[start+4]+(bytes[start+5]<<8)+(bytes[start+6]<<16),height:1+bytes[start+7]+(bytes[start+8]<<8)+(bytes[start+9]<<16)};
  }else if(kind==='VP8 '||kind==='VP8L'){
   check(!image,'E_NATIVE_ASSET_DECODE');
   if(kind==='VP8L'){
    check(size>=5&&bytes[start]===0x2f&&(bytes[start+4]>>5)===0,'E_NATIVE_ASSET_DECODE');
    image={width:1+bytes[start+1]+((bytes[start+2]&0x3f)<<8),height:1+(bytes[start+2]>>6)+(bytes[start+3]<<2)+((bytes[start+4]&0x0f)<<10)};
   }else{
    check(size>=10&&bytes[start+3]===0x9d&&bytes[start+4]===0x01&&bytes[start+5]===0x2a,'E_NATIVE_ASSET_DECODE');
    image={width:view.getUint16(start+6,true)&0x3fff,height:view.getUint16(start+8,true)&0x3fff};
   }
  }
  offset=padded;
 }
 check(image&&(!extended||image.width===extended.width&&image.height===extended.height),'E_NATIVE_ASSET_DECODE');
 check(image.width>0&&image.height>0&&image.width<=16384&&image.height<=16384,'E_NATIVE_ASSET_DECODE');
 return image;
}
export function verifyImageSignature(bytes,mime){
 check(mime==='image/png'||mime==='image/jpeg'||mime==='image/webp','E_NATIVE_ASSET_MIME');
 check(bytes&&bytes.length>=24,'E_NATIVE_ASSET_DECODE');
 if(mime==='image/png'){
  if(!isPngBytes(bytes))throw Error(isJpegBytes(bytes)?'E_NATIVE_ASSET_MIME':'E_NATIVE_ASSET_DECODE');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  check(view.getUint32(8,false)===13&&bytes[12]===0x49&&bytes[13]===0x48&&bytes[14]===0x44&&bytes[15]===0x52,'E_NATIVE_ASSET_DECODE');
  const width=view.getUint32(16,false),height=view.getUint32(20,false);
  check(width>0&&height>0&&width<=16384&&height<=16384,'E_NATIVE_ASSET_DECODE');
  return {source_mime:'image/png',width,height};
 }
 if(mime==='image/webp'){
  if(!isWebpBytes(bytes))throw Error(isPngBytes(bytes)||isJpegBytes(bytes)?'E_NATIVE_ASSET_MIME':'E_NATIVE_ASSET_DECODE');
  return {source_mime:'image/webp',...webpDimensions(bytes)};
 }
 if(!isJpegBytes(bytes))throw Error(isPngBytes(bytes)||isWebpBytes(bytes)?'E_NATIVE_ASSET_MIME':'E_NATIVE_ASSET_DECODE');
 let i=2;
 while(i+3<bytes.length){
  if(bytes[i]!==0xff){throw Error('E_NATIVE_ASSET_DECODE');}
  while(i<bytes.length&&bytes[i]===0xff)i++;
  if(i>=bytes.length)break;
  const marker=bytes[i++];
  if(marker===0xd9||marker===0xda)break;
  if((marker>=0xd0&&marker<=0xd8)||marker===0x01)continue;
  if(i+1>=bytes.length)break;
  const len=(bytes[i]<<8)|bytes[i+1];
  check(len>=2&&i+len<=bytes.length,'E_NATIVE_ASSET_DECODE');
  if((marker>=0xc0&&marker<=0xc3)||(marker>=0xc5&&marker<=0xc7)||(marker>=0xc9&&marker<=0xcb)||(marker>=0xcd&&marker<=0xcf)){
   check(len>=7,'E_NATIVE_ASSET_DECODE');
   const height=(bytes[i+3]<<8)|bytes[i+4],width=(bytes[i+5]<<8)|bytes[i+6];
   check(width>0&&height>0&&width<=16384&&height<=16384,'E_NATIVE_ASSET_DECODE');
   return {source_mime:'image/jpeg',width,height};
  }
  i+=len;
 }
 throw Error('E_NATIVE_ASSET_DECODE');
}
async function runModelTool(kind,stage,args){
 const tool=requireNativeTool(kind);
 try{
  const {stdout}=await run(tool.command,[...tool.prefixArgs,stage,...args],{timeout:120000,maxBuffer:1048576});
  return JSON.parse(stdout);
 }catch(cause){
  throw Error(cause.stderr?.match(/E_[A-Z_0-9]+/)?.[0]??'E_NATIVE_ASSET_DECODE',{cause});
 }
}
export async function registerSourceFromFile(root,workspaceRoot,filePath,input,options={}){
 const extension=modelSourceTypes.get(input.mime);
 if(extension)check(extname(filePath).toLowerCase()===extension,'E_NATIVE_ASSET_MIME');
 const bytes=await readUploadFile(workspaceRoot,filePath,extension?modelSourceLimit:input.mime==='font/woff2'?2_000_000:8_000_000);
 const prepared=await options.preparedProvenance?.(workspaceRoot,filePath,bytes);
 const rights=prepared?.rights&&!prepared.provenance.includes('"studio-original"')?prepared.rights:input.rights;
 return registerSourceBytes(root,{...input,rights},bytes,{...options,...(prepared?{provenance:prepared.provenance,master:prepared.master}: {})});
}
export async function registerSource(root,input,options={}){
 check(typeof input.data==='string'&&input.data.length<=11184812&&/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.data),'E_NATIVE_ASSET');
 const bytes=Buffer.from(input.data,'base64');
 check(bytes.length<=8_000_000,'E_NATIVE_ASSET_SIZE');
 const {data,...metadata}=input;void data;
 return registerSourceBytes(root,metadata,bytes,options);
}
export async function registerSourceBytes(root,input,raw,options={}){
 check(exact(input,['id','mime','rights','optimize','preserveResolution','preferWebp','maxTextureSide','preserveGeometry','targetTriangles'])&&identifier(input.id)&&typeof input.rights==='string'&&input.rights.trim().length>0&&input.rights.length<=(input.mime==='font/woff2'?6144:2048),'E_NATIVE_ASSET');
 const provenanceText=options.provenance!==undefined?options.provenance:'Public API upload; content hash and decoded media verified by Tora.';
 check(typeof provenanceText==='string'&&provenanceText.length>0&&provenanceText.length<=2048,'E_NATIVE_ASSET');
 const optimize=input.optimize??'auto',preserveResolution=input.preserveResolution??false;
 check(['auto','lossless','none'].includes(optimize)&&typeof preserveResolution==='boolean','E_NATIVE_ASSET');
 check(input.preferWebp===undefined||input.preferWebp===true||input.preferWebp===false,'E_NATIVE_ASSET');
 check(input.preferWebp===undefined||['image/png','image/jpeg','image/webp'].includes(input.mime),'E_NATIVE_ASSET');
 const modelExt=modelSourceTypes.get(input.mime);
 check(modelExt||input.maxTextureSide===undefined&&input.preserveGeometry===undefined&&input.targetTriangles===undefined,'E_NATIVE_ASSET');
 const optimizable=Boolean(modelExt)||['image/png','image/jpeg','image/webp','audio/wav','audio/mpeg'].includes(input.mime);
 const original=options.master?.bytes??raw;
 const originalMime=options.master?'model/gltf-binary':input.mime;
 check(Buffer.isBuffer(original)&&original.length>0&&original.length<=(modelExt?modelSourceLimit:input.mime==='font/woff2'?2_000_000:optimizable?8_000_000:700_000),'E_NATIVE_ASSET_SIZE');
 const originalHash=hash(original),folder=resolve(root,'sources/assets'),originals=resolve(folder,'originals');
 if(options.master?.sha256)check(originalHash===options.master.sha256,'E_NATIVE_ASSET_HASH');
 await noLinks(folder);await mkdir(originals,{recursive:true});const stage=await mkdtemp(resolve(folder,'.decode-'));
 try{
  let bytes=original,mime=input.mime,optimization,imageOptimized=false;
  if(optimizable){
   await writeContent(resolve(originals,originalHash.slice(7)),original);
   if(modelExt){
    const modelOptions={mode:optimize,preserveResolution};
    if(input.maxTextureSide!==undefined)modelOptions.maxTextureSide=input.maxTextureSide;
    if(input.preserveGeometry!==undefined)modelOptions.preserveGeometry=input.preserveGeometry;
    if(input.targetTriangles!==undefined)modelOptions.targetTriangles=input.targetTriangles;
    let result;
    if(options.master&&input.optimize===undefined&&input.maxTextureSide===undefined&&input.preserveGeometry===undefined&&input.preserveResolution===undefined&&input.targetTriangles===undefined){
     bytes=raw;mime='model/gltf-binary';
     await writeFile(resolve(stage,'prepared.glb'),raw);
     result=await runModelTool('inspect-3d',stage,['prepared.glb']);
    }else{
     const name='input'+modelSourceTypes.get(originalMime);
     await writeFile(resolve(stage,name),original);
     result=await runModelTool('optimize-3d',stage,[name,'output.glb',JSON.stringify(modelOptions)]);
     bytes=await readFile(resolve(stage,'output.glb'));mime='model/gltf-binary';
    }
    optimization={...result,originalHash,originalMime,originalBytes:original.length,mode:optimize,options:modelOptions,savedBytes:original.length-bytes.length,savedPercent:Number(((original.length-bytes.length)*100/original.length).toFixed(1))};
    if(options.master?.dependencies){
     const manifest=Buffer.from(JSON.stringify(options.master.dependencies)),digest=hash(manifest);
     await writeContent(resolve(originals,digest.slice(7)),manifest);
     optimization.dependencyManifestHash=digest;
    }else if(options.dependencyManifestHash){
     const manifest=await readOriginal(root,options.dependencyManifestHash);
     check(hash(manifest)===options.dependencyManifestHash,'E_NATIVE_ASSET_HASH');
     optimization.dependencyManifestHash=options.dependencyManifestHash;
    }
   }else if(mime==='audio/wav'||mime==='audio/mpeg'){
    const result=await optimizeAudio(original,mime,{mode:optimize,stagingDir:stage});bytes=result.bytes;mime=result.mime;
    optimization={mode:optimize,originalHash,originalMime:input.mime,originalBytes:original.length,savedBytes:original.length-bytes.length,savedPercent:Number(((original.length-bytes.length)*100/original.length).toFixed(1)),operations:result.operations,encoder:result.encoder};
   }else{
    const sourceFile=originalHash.slice(7),outputFile='optimized';await writeFile(resolve(stage,sourceFile),original,{flag:'wx'});
    let result;
    try{const tool=requireNativeTool('optimize');result=JSON.parse((await run(tool.command,[...tool.prefixArgs,stage,sourceFile,outputFile,JSON.stringify({mode:optimize,preserveResolution,...(input.preferWebp||input.mime==='image/webp'?{allowWebp:true}:{})})],{timeout:60000,maxBuffer:1048576})).stdout);}catch(error){const code=error.stderr?.match(/E_[A-Z_]+/)?.[0],normalized=code==='E_NATIVE_ASSET_SIZE'||code==='E_ASSET_TOO_LARGE'?'E_NATIVE_ASSET_SIZE':'E_NATIVE_ASSET_DECODE';throw Error(normalized,{cause:error});}
    bytes=await readFile(resolve(stage,outputFile));mime=result.mime;
    check(typeof mime==='string'&&result.originalWidth>0&&result.originalHeight>0,'E_NATIVE_ASSET_DECODE');
    if(optimize!=='none')imageOptimized=true;
    optimization={mode:optimize,originalHash,originalMime:input.mime,originalBytes:original.length,savedBytes:original.length-bytes.length,savedPercent:Number(((original.length-bytes.length)*100/original.length).toFixed(1)),operations:result.operations,width:result.width,height:result.height,originalWidth:result.originalWidth,originalHeight:result.originalHeight};
   }
  }
  const deliveryLimit=mime==='font/woff2'?256_000:700_000;
  check(bytes.length>0&&bytes.length<=deliveryLimit,'E_NATIVE_ASSET_SIZE');
  const digest=hash(bytes),file=digest.slice(7);await writeContent(resolve(stage,file),bytes);
  if(mime==='audio/wav')validateWav(bytes);
  else if(mime==='audio/mpeg')validateMp3(bytes,'E_NATIVE_ASSET_DECODE');
  else if(mime==='model/tora-mesh')validateToraMesh(bytes,'E_NATIVE_ASSET_DECODE');
  else if(mime==='model/gltf-binary')check(Boolean(optimization),'E_NATIVE_ASSET_DECODE');
  else if(mime==='font/woff2')validateWoff2(bytes,'E_NATIVE_ASSET_DECODE');
  else{
   check(['image/png','image/jpeg','image/webp'].includes(mime),'E_NATIVE_ASSET_MIME');
   if(imageOptimized){
    const verified=verifyImageSignature(bytes,mime);
    if(optimization?.width&&optimization?.height)check(verified.width===optimization.width&&verified.height===optimization.height,'E_NATIVE_ASSET_DECODE');
   }else await inspectImage(stage,file,mime);
  }
  await writeContent(resolve(folder,file),bytes);
  const metadata={mime,bytes:bytes.length,...(optimization?{optimization}:{})},path=resolve(folder,file+'.json');
  await writeContent(path,JSON.stringify(metadata),bytes=>{
   const existing=JSON.parse(bytes.toString());
   check(existing.mime===metadata.mime&&existing.bytes===metadata.bytes,'E_NATIVE_ASSET_METADATA');
  });
  return {id:input.id,hash:digest,mime,bytes:bytes.length,rights:input.rights,provenance:provenanceText,...(optimization?{optimization}:{})};
 }finally{await rm(stage,{recursive:true,force:true});}
}
export async function lowerAssets(root,assets){
 return mapWithConcurrency(assets,8,async a=>{
  const metadata=JSON.parse((await safeFile(resolve(root,'sources/assets',a.hash.slice(7)+'.json'))).toString());check(metadata.mime===a.mime&&metadata.bytes===a.bytes,'E_NATIVE_ASSET_METADATA');
  const bytes=await safeFile(resolve(root,'sources/assets',a.hash.slice(7)));check(hash(bytes)===a.hash&&bytes.length===a.bytes,'E_NATIVE_ASSET_HASH');
  return {...a,data:bytes.toString('base64')};
 });
}

export async function storeVerifiedDeliveryAsset(root,{mime,bytes,expectedHash}){
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=(mime==='font/woff2'?256_000:700_000),'E_NATIVE_ASSET_SIZE');
 check(hash(bytes)===expectedHash,'E_NATIVE_ASSET_HASH');
 const folder=resolve(root,'sources/assets');
 await noLinks(folder);await mkdir(folder,{recursive:true});
 const stage=await mkdtemp(resolve(folder,'.import-'));
 try{
  if(mime==='model/tora-mesh')validateToraMesh(bytes,'E_NATIVE_ASSET_DECODE');
  else if(mime==='audio/mpeg')validateMp3(bytes,'E_NATIVE_ASSET_DECODE');
  else if(mime==='audio/wav')validateWav(bytes);
  else if(mime==='font/woff2')validateWoff2(bytes,'E_NATIVE_ASSET_DECODE');
  else{
   const name=mime==='model/gltf-binary'?'delivery.glb':'delivery';
   await writeFile(resolve(stage,name),bytes);
   if(mime==='model/gltf-binary')await runModelTool('inspect-3d',stage,[name]);
   else{
    check(mime==='image/jpeg'||mime==='image/png'||mime==='image/webp','E_NATIVE_ASSET_MIME');
    await inspectImage(stage,name,mime);
   }
  }
  const name=expectedHash.slice(7);
  await writeContent(resolve(folder,name),bytes);
  const metadata={mime,bytes:bytes.length,importedDeliveryOnly:true},metaPath=resolve(folder,name+'.json');
  try{await writeFile(metaPath,JSON.stringify(metadata),{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;const existing=JSON.parse((await safeFile(metaPath)).toString());check(existing.mime===metadata.mime&&existing.bytes===metadata.bytes,'E_NATIVE_ASSET_METADATA');}
 }finally{await rm(stage,{recursive:true,force:true});}
}
