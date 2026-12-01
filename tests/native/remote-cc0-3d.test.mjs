/* global document */
import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import process from 'node:process';
import {URL} from 'node:url';
import {chromium} from 'playwright';
import {RemoteCc0Fetcher} from '../../scripts/lean/native/remote-cc0-fetcher.mjs';
import {inspectMedia} from '../../scripts/lean/native/asset-catalog.mjs';
import {stageVerifiedCc0Assets} from '../../scripts/lean/native/cc0-staging.mjs';
import {prepAssets} from '../../scripts/lean/native/asset-prep.mjs';
import {readRevisionLineage} from '../../scripts/lean/native/asset-lineage.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {IntakeCreatorTools} from '../../scripts/lean/native/intake-creator-tools.mjs';
import {makeSimpleGlb,makePatternPng,makeRiggedArmGlb,makeObj,zip} from '../helpers/cc0-3d-fixtures.mjs';

const publicDns=async()=>[{address:'93.184.216.34',family:4}],response=(body,init={})=>new globalThis.Response(body,{status:200,...init}),cc0='CC0 1.0 Universal\nhttps://creativecommons.org/publicdomain/zero/1.0/',sha=value=>'sha256:'+createHash('sha256').update(value).digest('hex');
async function fixture(t){
 const root=await mkdtemp(resolve('reports/remote-cc0-3d-'));t.after(()=>rm(root,{recursive:true,force:true}));return {root,cacheRoot:resolve(root,'cache'),simple:makeSimpleGlb(),png:makePatternPng()};
}
function archiveFetcher(cacheRoot,archive,source='https://kenney.nl/assets/models'){
 return new RemoteCc0Fetcher({cacheRoot,lookup:publicDns,fetchImpl:async url=>url.endsWith('.zip')?response(archive):response(`<title>Models</title><p>CC0 1.0 Universal</p><a href="${new URL('/media/models.zip',source).href}">Download</a>`)});
}
async function serviceFixture(root,id){
 const store=new ProjectStore(resolve(root,'.tora/store'),{workspaceRoot:root}),service=new NativeService(store,new EditorState(store)),created=await service.create({id,name:id});return {service,created};
}

test('receipt-qualified variants retain exact bytes and masters and supersede preview-only v1 receipts',async t=>{
 const {root,cacheRoot,simple,png}=await fixture(t),source='https://kenney.nl/assets/models',archive=zip([['License.txt',cc0],['Preview.png',png],['Models/car.glb',simple]]),legacyKey=createHash('sha256').update(source+'\0\0'+JSON.stringify('')).digest('hex'),legacyFolder=resolve(cacheRoot,legacyKey),packKey=createHash('sha256').update(source).digest('hex'),legacyInfo=inspectMedia(png,'image/png');
 await mkdir(resolve(legacyFolder,'files'),{recursive:true});await writeFile(resolve(legacyFolder,'archive.bin'),archive);await writeFile(resolve(legacyFolder,'files/000.png'),png);
 const legacyId='remote-'+createHash('sha256').update(source+'\0Preview.png').digest('hex').slice(0,32);
 await writeFile(resolve(legacyFolder,'receipt.json'),JSON.stringify({format:'tora-remote-cc0-1',packKey,packId:'',fileFilter:'',sourceId:'remote-'+packKey.slice(0,24),provider:'kenney',packTitle:'Models',author:'Kenney',license:'CC0-1.0',licenseEvidence:'archive:License.txt',archiveLicenseEntry:'License.txt',sourceUrl:source,archiveSha256:sha(archive),files:[{id:legacyId,source:'remote',sourceId:'remote-'+packKey.slice(0,24),path:'Preview.png',name:'Preview.png',kind:'sprite',styleFamily:'remote-'+packKey.slice(0,16),storedPath:'files/000.png',...legacyInfo}]}));
 const fetcher=archiveFetcher(cacheRoot,archive,source),origin=await fetcher.fetchPack({sourceUrl:source,kind:'mesh',pivotMode:'origin',targetTriangles:32}),bottom=await fetcher.fetchPack({sourceUrl:source,kind:'mesh',pivotMode:'bottom-center',targetTriangles:40});
 assert.notEqual(origin.files[0].id,bottom.files[0].id);assert.equal(origin.files[0].styleFamily,bottom.files[0].styleFamily);assert.notDeepEqual(origin.files[0].boundsMin,bottom.files[0].boundsMin);
 const origin40=await fetcher.fetchPack({sourceUrl:source,kind:'mesh',pivotMode:'origin',targetTriangles:40});
 assert.notEqual(origin.files[0].id,origin40.files[0].id);
 assert.equal(origin.files[0].masterSha256,origin40.files[0].masterSha256);
 const variants=[['origin_model',origin.files[0]],['bottom_model',bottom.files[0]],['origin_model_40',origin40.files[0]]];
 const cached=await fetcher.listCached({kind:'mesh',limit:40});
 assert.deepEqual(new Set(cached.map(file=>file.id)),new Set(variants.map(([,file])=>file.id)));
 assert.ok(!(await fetcher.listCached({limit:40})).some(file=>file.id===legacyId));
 const {service,created}=await serviceFixture(root,'variant-staging');
 const staged=await stageVerifiedCc0Assets({service,projectId:'variant-staging',expected:{revisionId:created.revisionId,contentHash:created.contentHash},items:variants.map(([assetId,file])=>({sourceId:file.id,assetId})),remoteFetcher:fetcher});
 const lineage=await readRevisionLineage(resolve(root,'.tora/store','variant-staging'),staged.revisionId);
 for(const [assetId,file] of variants){
  const asset=staged.assets.find(asset=>asset.id===assetId);
  assert.equal(asset.hash,file.sha256);
  assert.deepEqual(asset.optimization.boundsMin,file.boundsMin);
  assert.deepEqual(asset.optimization.boundsMax,file.boundsMax);
  assert.equal(lineage[assetId].masterAvailable,true);
  assert.equal(lineage[assetId].originalHash,file.masterSha256);
 }
});

test('real Quaternius catalog links fail closed for Drive and expose rigged GLB animations from direct ZIPs',async t=>{
 const {root,cacheRoot}=await fixture(t),rigged=makeRiggedArmGlb(),archive=zip([['License.txt',cc0],['Rigged/arm.glb',rigged]]),drivePage='<title>Modular Dungeon</title><a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0</a><button onclick="window.open(\'https://drive.google.com/drive/folders/pack\',\'_blank\');">Download</button>';
 const fetchImpl=async url=>{
  if(url==='https://quaternius.com/')return response('<a href="/packs/modulardungeon.html"><img alt="Modular dungeon kit"></a>');
  if(url.endsWith('modulardungeon.html'))return response(drivePage);
  if(url.endsWith('rigged.html'))return response('<title>Rigged Arm</title><p>CC0 1.0</p><a href="https://quaternius.com/downloads/rigged.zip">ZIP</a>');
  if(url.endsWith('rigged.zip'))return response(archive);
  return response('',{status:503});
 },fetcher=new RemoteCc0Fetcher({cacheRoot,lookup:publicDns,fetchImpl}),searched=await fetcher.search({query:'dungeon',kind:'mesh',includeRemote:true});
 assert.equal(searched.remotePacks[0].sourceUrl,'https://quaternius.com/packs/modulardungeon.html');assert.equal(searched.remotePacks[0].kindHint,'mesh');
 await assert.rejects(fetcher.fetchPack({sourceUrl:'https://quaternius.com/packs/modulardungeon.html',kind:'mesh'}),error=>{assert.equal(error.message,'E_REMOTE_ASSET_ORIGIN');assert.equal(error.detail.externalDownloadUrl,'https://drive.google.com/drive/folders/pack');assert.equal(error.detail.downloadMode,'manual-workspace-import');assert.match(error.detail.guidance,/tora_prep_assets/);return true;});
 const receipt=await fetcher.fetchPack({sourceUrl:'https://quaternius.com/packs/rigged.html',kind:'mesh'});assert.deepEqual(receipt.files[0].animations,['idle','swing']);assert.ok(receipt.files[0].subNodes.includes('bone_upper'));assert.equal(receipt.provider,'quaternius');assert.equal(receipt.author,'Quaternius');
 const {service,created}=await serviceFixture(root,'remote-rigged-render'),staged=await stageVerifiedCc0Assets({service,projectId:'remote-rigged-render',expected:{revisionId:created.revisionId,contentHash:created.contentHash},items:[{sourceId:receipt.files[0].id,assetId:'robot_asset'}],remoteFetcher:fetcher});
 assert.equal(staged.assets[0].hash,receipt.files[0].sha256);
 const envelope={format:'tora-transaction-1',expected:{revisionId:staged.revisionId,contentHash:staged.contentHash},operations:[
  {kind:'createComponent',component:{id:'stage',contract:'native.stage3d.v1',sceneId:'scene.play',order:-10,parameters:{width:390,height:700,skyColor:'#152232',toneMapping:'aces',shadowsEnabled:true,envIntensity:.9,cameraX:-.35,cameraY:1.8,cameraZ:6.8,lookAtX:-.35,lookAtY:1.1,lookAtZ:0,cameraFov:45,introLift:0}}},
  {kind:'createComponent',component:{id:'robot',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',parameters:{primitive:'model',subNode:'rig_root',pivotMode:'bottom-center',normalizeSize:2.6,x:0,y:0,z:0,castShadow:true,receiveShadow:true},assetSlots:[{slotId:'source',assetId:'robot_asset'}]}},
  {kind:'putBehavior',behavior:{id:'robot.anim',componentId:'robot',kind:'animate-3d',parameters:{clipName:'swing',loop:'repeat',speed:1,autoplay:true,fadeSeconds:0}}},
 ]},preview=await service.preview('remote-rigged-render',envelope);await service.transact('remote-rigged-render',{...envelope,previewDigest:preview.previewDigest});
 const artifact=await service.build('remote-rigged-render',(await service.read('remote-rigged-render')).project,'standalone-browser-draft'),browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const evidenceDir=process.env.TORA_CC0_RENDER_EVIDENCE;
 if(evidenceDir)await mkdir(evidenceDir,{recursive:true});
 const context=await browser.newContext({viewport:{width:390,height:700},...(evidenceDir?{recordVideo:{dir:evidenceDir,size:{width:390,height:700}}}:{})});
 try{
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await context.route('**/*',route=>route.request().url()==='http://tora.local/playable.html'?route.fulfill({
   status:200,contentType:'text/html',body:artifact.html,
   headers:{'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;"},
  }):route.abort());
  await page.goto('http://tora.local/playable.html');
  await page.waitForFunction(()=>{
   const model=globalThis.toraRuntime?.state().model3d;
   return model?.texturesPending===0&&model.animations.robot?.playing;
  });
  const snapshot=async filename=>{
   const png=await page.screenshot({type:'png',...(evidenceDir?{path:resolve(evidenceDir,filename)}:{})});
   const colors=await page.evaluate(()=>{
    const canvas=document.querySelector('canvas'),data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data,colors=new Set();
    for(let index=0;index<data.length;index+=40)colors.add(`${data[index]},${data[index+1]},${data[index+2]},${data[index+3]}`);
    return colors.size;
   });
   assert.ok(colors>20,'packaged canvas should contain the textured model');
   return png;
  };
  const first=await snapshot('arm-start.png');
  await page.waitForTimeout(180);
  const second=await snapshot('arm-motion.png');
  assert.notEqual(Buffer.compare(first,second),0,'animation must visibly deform the model');
  const state=await page.evaluate(()=>globalThis.toraRuntime.state());
  assert.equal(state.model3d.textureErrors,0);
  assert.equal(state.model3d.animations.robot.clip,'swing');
  assert.deepEqual(state.diagnostics,[]);
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
});

test('nearest-ancestor licenses accept scoped CC0 and isolate restricted models',async t=>{
 const {cacheRoot,simple}=await fixture(t),archive=zip([['License.txt',cc0],['Models/good.glb',simple],['Restricted/License.txt','CC BY-NC 4.0'],['Restricted/bad.glb',simple]]),fetcher=archiveFetcher(cacheRoot,archive),receipt=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/models',kind:'mesh'});
 assert.deepEqual(receipt.files.map(file=>file.path),['Models/good.glb']);assert.deepEqual(receipt.skippedModels.map(item=>item.path),['Restricted/bad.glb']);assert.equal(receipt.skippedModels[0].code,'E_ASSET_LICENSE_UNVERIFIED');
 const second=await fixture(t),mixed=zip([['License.txt','MIT License'],['Models/License.txt',cc0],['Models/good.glb',simple],['Other/bad.glb',simple]]),mixedReceipt=await archiveFetcher(second.cacheRoot,mixed).fetchPack({sourceUrl:'https://kenney.nl/assets/models',kind:'mesh'});
 assert.deepEqual(mixedReceipt.files.map(file=>file.path),['Models/good.glb']);assert.deepEqual(mixedReceipt.skippedModels.map(item=>item.path),['Other/bad.glb']);
});

test('dependency paths inherit their own directory license and same-directory conflicts fail closed',async t=>{
 const {cacheRoot,png}=await fixture(t),model=makeObj({texture:'../Restricted/tex.png'}),archive=zip([['License.txt',cc0],['Models/prop.obj',model.obj],['Models/prop.mtl',model.mtl],['Restricted/License.txt','CC BY-NC 4.0'],['Restricted/tex.png',png]]),fetcher=archiveFetcher(cacheRoot,archive);
 await assert.rejects(fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/models',kind:'mesh'}),error=>{assert.equal(error.message,'E_REMOTE_ASSET_NO_SUPPORTED_MEDIA');assert.equal(error.detail.skippedModels[0].code,'E_ASSET_LICENSE_UNVERIFIED');return true;});
 const conflict=zip([['License.txt','MIT License'],['LICENSE-ASSETS.txt',cc0],['Models/good.glb',makeSimpleGlb()]]),conflictFetcher=archiveFetcher(cacheRoot,conflict);
 await assert.rejects(conflictFetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/conflict',kind:'mesh'}),/E_REMOTE_ASSET_NO_SUPPORTED_MEDIA/);
});

test('unsafe model dependency paths are isolated without discarding valid models',async t=>{
 const {cacheRoot,simple}=await fixture(t),unsafe=makeObj({texture:'../../escape.png'}),archive=zip([['License.txt',cc0],['Models/good.glb',simple],['Models/bad.obj',unsafe.obj],['Models/prop.mtl',unsafe.mtl]]),receipt=await archiveFetcher(cacheRoot,archive).fetchPack({sourceUrl:'https://kenney.nl/assets/models',kind:'mesh'});
 assert.deepEqual(receipt.files.map(file=>file.path),['Models/good.glb']);assert.deepEqual(receipt.skippedModels.map(item=>item.path),['Models/bad.obj']);assert.equal(receipt.skippedModels[0].code,'E_MODEL_EXTERNAL_DEPS');
});

test('2K textured GLB masters, unsupported cameras, origin pivot, and invalid preserve pivot',async t=>{
 const {cacheRoot,simple}=await fixture(t),large=makeSimpleGlb(makePatternPng(2048,2048)),unsupported=makeSimpleGlb(null,{cameras:true}),archive=zip([['License.txt',cc0],['Models/good.glb',simple],['Models/large.glb',large],['Models/unsupported.glb',unsupported]]),fetcher=archiveFetcher(cacheRoot,archive),receipt=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/models',kind:'mesh',maxTextureSide:256,pivotMode:'origin'});
 assert.equal(receipt.files.length,2);assert.deepEqual(receipt.skippedModels.map(item=>item.path),['Models/unsupported.glb']);assert.equal(receipt.skippedModels[0].code,'E_MODEL_UNSUPPORTED');
 const cached=await fetcher.listCached({kind:'mesh'});assert.deepEqual(cached.map(file=>file.skippedModels),[receipt.skippedModels,receipt.skippedModels]);
 const largeFile=receipt.files.find(file=>file.path==='Models/large.glb');assert.ok(largeFile.masterSha256);assert.ok(largeFile.decodedTextureBytes<=256*256*4);assert.deepEqual(receipt.files.find(file=>file.path==='Models/good.glb').boundsMin,[0,0,0]);
 await assert.rejects(fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/models',kind:'mesh',pivotMode:'preserve'}),/E_NATIVE_ARGUMENT/);
});

test('useOriginal re-optimization retains the staged dependency manifest lineage',async t=>{
 const {root,cacheRoot}=await fixture(t),png=makePatternPng(256,256),model=makeObj(),archive=zip([['License.txt',cc0],['Models/prop.obj',model.obj],['Models/prop.mtl',model.mtl],['Models/prop.png',png]]),fetcher=archiveFetcher(cacheRoot,archive),receipt=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/assets/models',kind:'mesh',maxTextureSide:256}),{service,created}=await serviceFixture(root,'lineage-staging'),staged=await stageVerifiedCc0Assets({service,projectId:'lineage-staging',expected:{revisionId:created.revisionId,contentHash:created.contentHash},items:[{sourceId:receipt.files[0].id,assetId:'prop'}],remoteFetcher:fetcher}),projectRoot=resolve(root,'.tora/store','lineage-staging'),before=await readRevisionLineage(projectRoot,staged.revisionId);
 assert.ok(before.prop.dependencyManifestHash);assert.equal(before.prop.masterAvailable,true);
 const uploaded=await service.upload('lineage-staging',{expected:{revisionId:staged.revisionId,contentHash:staged.contentHash},asset:{id:'prop',mime:'model/gltf-binary',rights:'Kenney, CC0-1.0. https://kenney.nl/assets/models',useOriginal:true,maxTextureSide:128}}),after=await readRevisionLineage(projectRoot,uploaded.revisionId);
 assert.equal(after.prop.masterAvailable,true);assert.equal(after.prop.dependencyManifestHash,before.prop.dependencyManifestHash);assert.equal(after.prop.originalHash,before.prop.originalHash);assert.notEqual(after.prop.deliveryHash,before.prop.deliveryHash);
 const reRegistered=await service.upload('lineage-staging',{expected:{revisionId:uploaded.revisionId,contentHash:uploaded.contentHash},asset:{id:'prop',mime:'model/gltf-binary',rights:'CC0-1.0',sourceHash:before.prop.originalHash,maxTextureSide:64}});
 assert.equal((await readRevisionLineage(projectRoot,reRegistered.revisionId)).prop.dependencyManifestHash,before.prop.dependencyManifestHash);
 const prepared=await prepAssets({workspaceRoot:root,items:[{sourceId:receipt.files[0].id,pivotMode:'origin',maxTextureSide:128}],remoteFetcher:fetcher});
 assert.deepEqual(prepared.outputs[0].dependencies,receipt.files[0].dependencies);
 const rePrepared=await service.upload('lineage-staging',{expected:{revisionId:reRegistered.revisionId,contentHash:reRegistered.contentHash},asset:{id:'prop',mime:'model/gltf-binary',rights:'test'}},{workspaceRoot:root,filePaths:[prepared.outputs[0].filePath]});
 assert.equal((await readRevisionLineage(projectRoot,rePrepared.revisionId)).prop.dependencyManifestHash,before.prop.dependencyManifestHash);
 const catalog={load:async()=>{},get:()=>[]};
 const tools=new IntakeCreatorTools(service,null,{assetSource:'free-licensed',projectId:'lineage-staging',assets:[]},{catalog,fetcher});
 const byok=await tools.stageAssets({remoteAssetIds:[receipt.files[0].id]});
 const byokHead=await service.read('lineage-staging'),byokLineage=(await readRevisionLineage(projectRoot,byokHead.revisionId))[receipt.files[0].id];
 assert.equal(byok.staged[0].hash,receipt.files[0].sha256);
 assert.equal(byokLineage.originalHash,receipt.files[0].masterSha256);
 assert.equal(byokLineage.dependencyManifestHash,before.prop.dependencyManifestHash);
 assert.deepEqual(await tools.stageAssets({remoteAssetIds:[receipt.files[0].id]}),byok);
 const remoteItems=[{sourceId:receipt.files[0].id,assetId:'tiny-prop',maxTextureSide:32}];
 const tiny=await tools.stageAssets({remoteItems});
 assert.notEqual(tiny.staged[0].hash,byok.staged[0].hash);
 const tinyHead=await service.read('lineage-staging'),tinyLineage=(await readRevisionLineage(projectRoot,tinyHead.revisionId))['tiny-prop'];
 assert.equal(tinyLineage.originalHash,before.prop.originalHash);
 assert.equal(tinyLineage.dependencyManifestHash,before.prop.dependencyManifestHash);
 assert.deepEqual(await tools.stageAssets({remoteItems}),tiny);
 await assert.rejects(tools.stageAssets({remoteItems:[{...remoteItems[0],maxTextureSide:64}]}),/E_ASSET_DUPLICATE_ID/);
});

test('BYOK list_assets compacts 40 detailed meshes adaptively below 24 KB',async t=>{
 const {root,cacheRoot}=await fixture(t),{service}=await serviceFixture(root,'byok-stress');
 const model=makeRiggedArmGlb({detailedNames:true});
 const archive=zip([['License.txt',cc0],...Array.from({length:40},(_,index)=>[`Models/mesh-${index}.glb`,model])]);
 const catalog={load:async()=>{},list:()=>[],get:()=>[],summary:()=>({assets:0,sprites:0,audio:0,meshes:0,styleFamilies:[]})};
 const fetcher=new RemoteCc0Fetcher({catalog,cacheRoot,lookup:publicDns,fetchImpl:async url=>url.endsWith('.zip')?response(archive):response('<title>Models</title>')});
 const receipt=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/media/models.zip',kind:'mesh',maxFiles:40});
 assert.equal(receipt.files.length,40);
 const tools=new IntakeCreatorTools(service,null,{assetSource:'free-licensed',projectId:'byok-stress',assets:[]},{catalog,fetcher});
 const listed=await tools.listAssets({kind:'mesh',includeRemote:true}),bytes=Buffer.byteLength(JSON.stringify(listed));
 assert.ok(bytes<24_000,`bytes=${bytes}`);
 assert.equal(listed.truncated,true);
 assert.ok(listed.assets.length>0&&listed.assets.length<40);
 assert.ok(listed.assets.every(asset=>asset.id.startsWith('remote-')&&asset.subNodes.length===6&&asset.subNodeCount===20&&asset.animations.length===4&&asset.animationCount===6));
 assert.equal(listed.fallbackLocalMatches,undefined);
 const id=listed.assets[0].id,staged=await tools.stageAssets({remoteAssetIds:[id]});
 assert.equal(staged.staged[0].hash,receipt.files.find(file=>file.id===id).sha256);
});

test('BYOK fetch_remote_pack bounds oversized remaining paths and native diagnostics',async t=>{
 const {root}=await fixture(t),{service}=await serviceFixture(root,'byok-diagnostics'),receipt={format:'tora-remote-cc0-2',sourceId:'remote-pack',sourceUrl:'https://kenney.nl/assets/models',files:[],remainingModelPaths:Array.from({length:64},(_,index)=>`${index}-`+'x'.repeat(512)),skippedModels:Array.from({length:16},(_,index)=>({path:`model-${index}.glb`,code:'E_MODEL_CORRUPT',reason:'x'.repeat(4000)}))},fetcher={fetchPackWithFallback:async()=>receipt},tools=new IntakeCreatorTools(service,null,{assetSource:'free-licensed',projectId:'byok-diagnostics',assets:[]},{fetcher}),result=await tools.fetchRemotePack({sourceUrl:'https://kenney.nl/assets/models'});
 assert.ok(Buffer.byteLength(JSON.stringify(result))<24_000);assert.equal(result.truncated,true);assert.ok(result.remainingModelPaths.length<64);assert.ok(result.skippedModels.length<16);assert.ok(result.skippedModels.every(item=>item.reason.length<=240));
});
