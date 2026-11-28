/** Rust-backed faithful mechanical sprite & 3D model preparation with hash-bound provenance receipts. */
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {basename,dirname,extname,isAbsolute,relative,resolve,sep} from 'node:path';
import {promisify} from 'node:util';
import {check} from './document.mjs';
import {hash} from './compiler.mjs';
import {readUploadFile,safeFile} from './assets.mjs';
import {resolveCc0SourceItem} from './cc0-staging.mjs';
import {mapWithConcurrency} from './concurrency.mjs';
import {requireNativeTool} from './native-bin.mjs';
import {assertStorePath} from './store-path.mjs';
import {resolvePreparedAssetsRoot,resolveWorkspaceRoot} from '../runtime-paths.mjs';

const run=promisify(execFile);
const PREP_MANIFEST_FORMAT='tora-prepared-assets-1';
const IMAGE_MIMES=new Set(['image/png','image/jpeg']);
const MODEL_EXTS=new Map([['.glb','model/gltf-binary'],['.gltf','model/gltf+json'],['.obj','model/obj']]);
const MODEL_MAX_SOURCE=32*1024*1024;

function inferAssetMime(path,bytes){
 if(bytes.length>=12&&bytes[0]===0x67&&bytes[1]===0x6c&&bytes[2]===0x54&&bytes[3]===0x46)return 'model/gltf-binary';
 if(bytes.length>=8&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47)return 'image/png';
 if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
 const ext=extname(path).toLowerCase();
 if(MODEL_EXTS.has(ext))return MODEL_EXTS.get(ext);
 if(ext==='.png')return 'image/png';
 if(ext==='.jpg'||ext==='.jpeg')return 'image/jpeg';
 throw Error('E_NATIVE_ASSET_MIME');
}

function compactProvenanceJson(payload){
 const full=JSON.stringify(payload);
 if(full.length<=2048)return full;
 const trimmed={...payload,prepOperations:(payload.prepOperations??[]).slice(0,4)};
 const medium=JSON.stringify(trimmed);
 if(medium.length<=2048)return medium;
 delete trimmed.licenseEvidence;
 delete trimmed.prepOperations;
 return JSON.stringify(trimmed).slice(0,2048);
}

function normalizeImagePrepOptions(item,index){
 const opts={
  outputPrefix:item.outputPrefix??`prep_${String(index).padStart(2,'0')}`,
 };
 if(item.crop!==undefined)opts.crop=item.crop;
 if(item.trim!==undefined)opts.trim=Boolean(item.trim);
 if(item.alphaThreshold!==undefined)opts.alphaThreshold=item.alphaThreshold;
 if(item.paddingPx!==undefined)opts.paddingPx=item.paddingPx;
 if(item.resize!==undefined)opts.resize=item.resize;
 if(item.maxSide!==undefined)opts.maxSide=item.maxSide;
 if(item.allowDeform!==undefined)opts.allowDeform=Boolean(item.allowDeform);
 if(item.sliceGrid!==undefined)opts.sliceGrid=item.sliceGrid;
 return opts;
}

function normalizeModelPrepOptions(item,index){
 const opts={
  outputPrefix:item.outputPrefix??`model_${String(index).padStart(2,'0')}`,
  emitLosslessMaster:true,
 };
 if(item.mode!==undefined)opts.mode=item.mode;
 if(item.maxTextureSide!==undefined)opts.maxTextureSide=item.maxTextureSide;
 if(item.preserveGeometry!==undefined)opts.preserveGeometry=Boolean(item.preserveGeometry);
 if(item.preserveResolution!==undefined)opts.preserveResolution=Boolean(item.preserveResolution);
 if(item.preserveNamedNodes!==undefined)opts.preserveNamedNodes=Boolean(item.preserveNamedNodes);
 if(item.preserveNodes!==undefined)opts.preserveNodes=item.preserveNodes;
 if(item.targetTriangles!==undefined)opts.targetTriangles=item.targetTriangles;
 if(item.targetBytes!==undefined)opts.targetBytes=item.targetBytes;
 if(item.targetHeightMeters!==undefined)opts.targetHeightMeters=item.targetHeightMeters;
 if(item.pivotMode!==undefined)opts.pivotMode=item.pivotMode;
 if(item.upAxis!==undefined)opts.upAxis=item.upAxis;
 return opts;
}

export async function prepAssets({workspaceRoot,items,catalog,remoteFetcher}){
 check(Array.isArray(items)&&items.length>=1&&items.length<=16,'E_PREP_ARGUMENT');
 const ws=resolveWorkspaceRoot(workspaceRoot);
 const prepRoot=resolvePreparedAssetsRoot(ws);
 await assertStorePath(prepRoot);
 await mkdir(prepRoot,{recursive:true});
 await assertStorePath(prepRoot);

 const batchId='prep-'+randomUUID().slice(0,12);
 const batchDir=resolve(prepRoot,batchId);
 await mkdir(batchDir,{recursive:true});

 const manifestEntries={};
 const outputs=[];
 const usedFiles=new Set();

 try{
  const preparedItems=await mapWithConcurrency(items,4,async(item,index)=>{
   check(item&&typeof item==='object','E_PREP_ARGUMENT');
   const hasFile=typeof item.filePath==='string'&&item.filePath.length>0;
   const hasSource=typeof item.sourceId==='string'&&item.sourceId.length>0;
   check(hasFile!==hasSource,'E_PREP_ARGUMENT');

   let bytes,mime,rights,provenance,sourceFile;
   if(hasFile){
    const isModelExt=MODEL_EXTS.has(extname(item.filePath).toLowerCase());
    bytes=await readUploadFile(ws,item.filePath,isModelExt?MODEL_MAX_SOURCE:8_000_000);
    mime=inferAssetMime(item.filePath,bytes);
    sourceFile=item.filePath;
    rights=typeof item.rights==='string'&&item.rights.trim().length>0
     ?item.rights.trim()
     :'Studio original upload faithfully prepared via Tora.';
    provenance={
     origin:'studio-original',
     sourceFile:item.filePath,
     sourceHash:hash(bytes),
     ...(typeof item.styleFamily==='string'&&item.styleFamily.trim()?{styleFamily:item.styleFamily.trim()}:{}),
    };
   }else{
    const src=await resolveCc0SourceItem(item.sourceId,{catalog,remoteFetcher});
    check(IMAGE_MIMES.has(src.mime)||src.mime==='model/gltf-binary','E_NATIVE_ASSET_MIME');
    bytes=src.bytes;
    mime=src.mime;
    sourceFile=src.provenance?.sourceFile??item.sourceId;
    rights=src.rights;
    provenance={...src.provenance};
   }

   if(mime.startsWith('model/')){
    const tool=requireNativeTool('prep-3d');
    const stage=await mkdtemp(resolve(prepRoot,'.stage3d-'));
    try{
     const opts=normalizeModelPrepOptions(item,index);
     let cliRoot=ws,inRel,outDirRel;
     if(hasFile){
      inRel=relative(ws,resolve(ws,item.filePath)).split(sep).join('/');
      outDirRel=relative(ws,stage).split(sep).join('/');
      check(!outDirRel.startsWith('..')&&!isAbsolute(outDirRel),'E_ASSET_PATH');
     }else{
      cliRoot=stage;
      inRel='input.glb';
      outDirRel='out';
      await writeFile(resolve(stage,inRel),bytes,{flag:'wx'});
     }
     let report;
     try{
      const {stdout}=await run(tool.command,[...tool.prefixArgs,cliRoot,inRel,outDirRel,JSON.stringify(opts)],{timeout:120000,maxBuffer:2*1024*1024});
      report=JSON.parse(stdout);
     }catch(error){
      const code=error.stderr?.match(/E_[A-Z_0-9]+/)?.[0]??'E_PREP_FAILED';
      throw Error(code,{cause:error});
     }
     const outDirAbs=resolve(cliRoot,outDirRel);
     const masterBytes=report.master?await readFile(resolve(outDirAbs,report.master.file)):null;
     const itemFiles=[];
     for(const out of report.outputs??[]){
      const outBytes=await readFile(resolve(outDirAbs,out.file));
      itemFiles.push({
       kind:'model',
       mime:'model/gltf-binary',
       file:out.file,
       bytes:outBytes,
       bytesLen:out.bytesLen??outBytes.length,
       sha256:out.sha256,
       triangles:out.triangles,
       vertices:out.vertices,
       drawCalls:out.drawCalls,
       materials:out.materials,
       textures:out.textures,
       subNodes:out.subNodes,
       animations:out.animations??[],
       boundsMin:out.boundsMin,
       boundsMax:out.boundsMax,
       geometryBytes:out.geometryBytes,
       textureBytes:out.textureBytes,
       decodedTextureBytes:out.decodedTextureBytes,
       operations:out.operations,
       warnings:out.warnings,
       sourceHash:report.sourceSha256,
       sourceFile,
       rights,
       provenance,
       dependencies:report.dependencies??[],
       master:report.master&&masterBytes?{file:report.master.file,sha256:report.master.sha256,bytes:masterBytes}:null,
      });
     }
     return itemFiles;
    }finally{
     await rm(stage,{recursive:true,force:true});
    }
   }

   const tool=requireNativeTool('prep');
   const stage=await mkdtemp(resolve(prepRoot,'.stage-'));
   try{
    const ext=mime==='image/jpeg'?'.jpg':'.png';
    const inName='input'+ext;
    await writeFile(resolve(stage,inName),bytes,{flag:'wx'});
    const opts=normalizeImagePrepOptions(item,index);
    let report;
    try{
     const {stdout}=await run(tool.command,[...tool.prefixArgs,stage,inName,'out',JSON.stringify(opts)],{timeout:60000,maxBuffer:2*1024*1024});
     report=JSON.parse(stdout);
    }catch(error){
     const code=error.stderr?.match(/E_[A-Z_]+/)?.[0]??'E_PREP_FAILED';
     throw Error(code,{cause:error});
    }
    const itemFiles=[];
    for(const out of report.outputs??[]){
     const outBytes=await readFile(resolve(stage,'out',out.file));
     itemFiles.push({
      kind:'image',
      mime:'image/png',
      file:out.file,
      bytes:outBytes,
      width:out.width,
      height:out.height,
      bytesLen:out.bytesLen??outBytes.length,
      sha256:out.sha256,
      hasAlpha:out.hasAlpha,
      operations:out.operations,
      sourceHash:report.sourceSha256,
      sourceFile,
      rights,
      provenance,
     });
    }
    return itemFiles;
   }finally{
    await rm(stage,{recursive:true,force:true});
   }
  });

  for(const group of preparedItems){
   for(const entry of group){
    const ext=entry.kind==='model'?'.glb':'.png';
    let finalName=entry.file;
    if(usedFiles.has(finalName)){
     const stem=finalName.replace(/\.(?:png|glb)$/i,'');
     let n=2;
     while(usedFiles.has(`${stem}_${n}${ext}`))n++;
     finalName=`${stem}_${n}${ext}`;
    }
    usedFiles.add(finalName);
    const outPath=resolve(batchDir,finalName);
    await writeFile(outPath,entry.bytes,{flag:'wx'});
    let masterFile=null;
    if(entry.master){
     masterFile=finalName.replace(/\.glb$/i,'.master.glb');
     if(usedFiles.has(masterFile)){
      const stem=masterFile.replace(/\.master\.glb$/i,'');
      let n=2;
      while(usedFiles.has(`${stem}_${n}.master.glb`))n++;
      masterFile=`${stem}_${n}.master.glb`;
     }
     usedFiles.add(masterFile);
     await writeFile(resolve(batchDir,masterFile),entry.master.bytes,{flag:'wx'});
    }
    const relPath=relative(ws,outPath).split(sep).join('/');
    manifestEntries[finalName]={
     outputSha256:entry.sha256,
     sourceHash:entry.sourceHash,
     sourceFile:entry.sourceFile,
     operations:entry.operations,
     rights:entry.rights,
     provenance:entry.provenance,
     ...(masterFile?{masterFile,masterSha256:entry.master.sha256,dependencies:entry.dependencies}:{}),
    };
    if(entry.kind==='model'){
     outputs.push({
      filePath:relPath,
      file:finalName,
      mime:'model/gltf-binary',
      bytes:entry.bytesLen,
      sha256:entry.sha256,
      triangles:entry.triangles,
      vertices:entry.vertices,
      drawCalls:entry.drawCalls,
      materials:entry.materials,
      textures:entry.textures,
      subNodes:entry.subNodes,
      animations:entry.animations,
      boundsMin:entry.boundsMin,
      boundsMax:entry.boundsMax,
      geometryBytes:entry.geometryBytes,
      textureBytes:entry.textureBytes,
      decodedTextureBytes:entry.decodedTextureBytes,
      dependencies:entry.dependencies,
      operations:entry.operations,
      warnings:entry.warnings,
      rights:entry.rights,
      styleFamily:entry.provenance?.styleFamily??null,
      sourceHash:entry.sourceHash,
     });
    }else{
     outputs.push({
      filePath:relPath,
      file:finalName,
      mime:'image/png',
      width:entry.width,
      height:entry.height,
      bytes:entry.bytesLen,
      sha256:entry.sha256,
      hasAlpha:entry.hasAlpha,
      operations:entry.operations,
      rights:entry.rights,
      styleFamily:entry.provenance?.styleFamily??null,
      sourceHash:entry.sourceHash,
     });
    }
   }
  }

  const manifest={format:PREP_MANIFEST_FORMAT,batchId,entries:manifestEntries};
  await writeFile(resolve(batchDir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {status:'PREPARED',batchId,outputs};
 }catch(error){
  await rm(batchDir,{recursive:true,force:true}).catch(()=>{});
  throw error;
 }
}

export async function resolvePreparedProvenance(workspaceRoot,filePath,bytes){
 if(typeof filePath!=='string'||!filePath.length)return null;
 const ws=resolveWorkspaceRoot(workspaceRoot);
 const prepRoot=resolvePreparedAssetsRoot(ws);
 const candidate=resolve(ws,filePath);
 const relToPrep=relative(prepRoot,candidate);
 if(!relToPrep||relToPrep.startsWith('..')||isAbsolute(relToPrep))return null;

 await assertStorePath(candidate);
 const batchDir=dirname(candidate);
 const manifestPath=resolve(batchDir,'manifest.json');
 await assertStorePath(manifestPath);
 let manifest;
 try{
  manifest=JSON.parse((await safeFile(manifestPath)).toString('utf8'));
 }catch{
  throw Error('E_PREP_PROVENANCE_MISMATCH');
 }
 if(manifest?.format!==PREP_MANIFEST_FORMAT||!manifest.entries||typeof manifest.entries!=='object'){
  throw Error('E_PREP_PROVENANCE_MISMATCH');
 }
 const entry=manifest.entries[basename(candidate)];
 if(!entry||typeof entry.outputSha256!=='string')throw Error('E_PREP_PROVENANCE_MISMATCH');
 if(hash(bytes)!==entry.outputSha256)throw Error('E_PREP_PROVENANCE_MISMATCH');

 let master;
 if(entry.masterFile){
  const masterPath=resolve(batchDir,entry.masterFile);
  await assertStorePath(masterPath);
  const masterBytes=await safeFile(masterPath);
  if(hash(masterBytes)!==entry.masterSha256)throw Error('E_PREP_PROVENANCE_MISMATCH');
  master={bytes:masterBytes,sha256:entry.masterSha256,dependencies:entry.dependencies??[]};
 }

 const mergedProvenance={
  ...(entry.provenance&&typeof entry.provenance==='object'?entry.provenance:{}),
  preparedFrom:entry.sourceHash,
  preparedOutputHash:entry.outputSha256,
  prepOperations:entry.operations,
 };
 return {
  rights:entry.rights,
  provenance:compactProvenanceJson(mergedProvenance),
  styleFamily:entry.provenance?.styleFamily??null,
  ...(master?{master}:{}),
 };
}
