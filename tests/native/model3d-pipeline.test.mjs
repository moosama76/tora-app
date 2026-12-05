import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Buffer} from 'node:buffer';
import process from 'node:process';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {deflateSync} from 'node:zlib';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {hash} from '../../scripts/lean/native/compiler.mjs';
import {exportProjectFile,importProjectFile} from '../../scripts/lean/native/local-bundle.mjs';
import {createMcpServer} from '../../scripts/lean/native/mcp-server.mjs';
import {readRevisionLineage} from '../../scripts/lean/native/asset-lineage.mjs';
import {RemoteCc0Fetcher} from '../../scripts/lean/native/remote-cc0-fetcher.mjs';
import {stageVerifiedCc0Assets} from '../../scripts/lean/native/cc0-staging.mjs';
import {zip} from '../helpers/cc0-3d-fixtures.mjs';

const run=promisify(execFile);

function crc32(buf){
 let c=0xffffffff;
 for(let i=0;i<buf.length;i++){
  c^=buf[i];
  for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&(-(c&1)));
 }
 return (c^0xffffffff)>>>0;
}
function pngChunk(type,data){
 const len=Buffer.alloc(4);len.writeUInt32BE(data.length,0);
 const tag=Buffer.from(type,'ascii');
 const crcBuf=Buffer.alloc(4);crcBuf.writeUInt32BE(crc32(Buffer.concat([tag,data])),0);
 return Buffer.concat([len,tag,data,crcBuf]);
}
function makeRgbPng(width,height,{seed=1,level=6,checker=false}={}){
 const ihdr=Buffer.alloc(13);
 ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);
 ihdr[8]=8;ihdr[9]=2;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
 const stride=1+width*3,raw=Buffer.alloc(stride*height);
 let s=seed>>>0;
 for(let y=0;y<height;y++){
  const row=y*stride;raw[row]=0;
  for(let x=0;x<width;x++){
   if(checker){
    const odd=((x>>3)^(y>>3))&1;
    raw[row+1+x*3]=odd?220:50;
    raw[row+1+x*3+1]=odd?140:180;
    raw[row+1+x*3+2]=odd?40:210;
   }else{
    s=(Math.imul(s,1664525)+1013904223)>>>0;
    raw[row+1+x*3]=(s>>>16)&0xff;
    raw[row+1+x*3+1]=(s>>>8)&0xff;
    raw[row+1+x*3+2]=s&0xff;
   }
  }
 }
 return Buffer.concat([
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
  pngChunk('IHDR',ihdr),
  pngChunk('IDAT',deflateSync(raw,{level})),
  pngChunk('IEND',Buffer.alloc(0)),
 ]);
}

function makeTexturedGlb(pngBytes,nodeName='prop_root'){
 const positions=new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0]);
 const normals=new Float32Array([0,0,1, 0,0,1, 0,0,1, 0,0,1]);
 const uvs=new Float32Array([0,0, 1,0, 1,1, 0,1]);
 const indices=new Uint16Array([0,1,2, 0,2,3]);
 const posBuf=Buffer.from(positions.buffer),nrmBuf=Buffer.from(normals.buffer),uvBuf=Buffer.from(uvs.buffer),idxBuf=Buffer.from(indices.buffer);
 const pad4=buf=>{const rem=buf.length%4;return rem?Buffer.concat([buf,Buffer.alloc(4-rem)]):buf;};
 const bPos=pad4(posBuf),bNrm=pad4(nrmBuf),bUv=pad4(uvBuf),bIdx=pad4(idxBuf),bImg=pad4(pngBytes);
 const offPos=0,offNrm=offPos+bPos.length,offUv=offNrm+bNrm.length,offIdx=offUv+bUv.length,offImg=offIdx+bIdx.length;
 const bin=Buffer.concat([bPos,bNrm,bUv,bIdx,bImg]);
 const gltf={
  asset:{version:'2.0'},
  scene:0,
  scenes:[{nodes:[0]}],
  nodes:[{name:nodeName,mesh:0}],
  meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:3,material:0}]}],
  materials:[{name:'mat_main',pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:0,roughnessFactor:0.8}}],
  textures:[{source:0}],
  images:[{bufferView:4,mimeType:'image/png'}],
  buffers:[{byteLength:bin.length}],
  bufferViews:[
   {buffer:0,byteOffset:offPos,byteLength:posBuf.length,byteStride:12},
   {buffer:0,byteOffset:offNrm,byteLength:nrmBuf.length,byteStride:12},
   {buffer:0,byteOffset:offUv,byteLength:uvBuf.length,byteStride:8},
   {buffer:0,byteOffset:offIdx,byteLength:idxBuf.length},
   {buffer:0,byteOffset:offImg,byteLength:pngBytes.length},
  ],
  accessors:[
   {bufferView:0,componentType:5126,count:4,type:'VEC3',min:[0,0,0],max:[1,1,0]},
   {bufferView:1,componentType:5126,count:4,type:'VEC3'},
   {bufferView:2,componentType:5126,count:4,type:'VEC2'},
   {bufferView:3,componentType:5123,count:6,type:'SCALAR'},
  ],
 };
 const rawJson=Buffer.from(JSON.stringify(gltf),'utf8');
 const jsonPad=(4-(rawJson.length%4))%4;
 const jsonChunk=Buffer.concat([rawJson,Buffer.alloc(jsonPad,0x20)]);
 const total=20+jsonChunk.length+8+bin.length;
 const header=Buffer.alloc(20);
 header.write('glTF',0,'ascii');
 header.writeUInt32LE(2,4);
 header.writeUInt32LE(total,8);
 header.writeUInt32LE(jsonChunk.length,12);
 header.write('JSON',16,'ascii');
 const binHeader=Buffer.alloc(8);
 binHeader.writeUInt32LE(bin.length,0);
 binHeader.write('BIN\0',4,'ascii');
 return Buffer.concat([header,jsonChunk,binHeader,bin]);
}

async function mcpCall(server,id,name,args){
 const res=await server.dispatch({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}});
 const text=res.result.content[0].text;
 return {isError:Boolean(res.result.isError),payload:JSON.parse(text)};
}

async function initMcp(server){
 await server.dispatch({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}});
 await server.dispatch({jsonrpc:'2.0',method:'notifications/initialized'});
 const brief=await mcpCall(server,2,'tora_brief',{packs:['3d']});
 assert.equal(brief.isError,false);
}

async function commit(service,id,operations){
 const cur=await service.read(id);
 const env={format:'tora-transaction-1',expected:{revisionId:cur.revisionId,contentHash:cur.contentHash},operations};
 const preview=await service.preview(id,env);
 return service.transact(id,{...env,previewDigest:preview.previewDigest});
}

test('MCP filePath uploads a >8 MiB raw GLB without Base64 inflation and prep_assets handles textured multi-file OBJ',async t=>{
 await mkdir('.tora',{recursive:true});
 const root=await mkdtemp(resolve('.tora/model3d-mcp-'));
 t.after(()=>rm(root,{recursive:true,force:true}));

 // 1750x1750 uncompressed-deflate PNG -> ~9.2 MiB valid GLB (exceeds 8 MiB inline Base64 cap!)
 const hugePng=makeRgbPng(1750,1750,{level:0,checker:true});
 const hugeGlb=makeTexturedGlb(hugePng,'tower_hero');
 assert.ok(hugeGlb.length>8_500_000,`expected >8.5 MiB raw GLB, got ${hugeGlb.length}`);
 await writeFile(resolve(root,'huge.glb'),hugeGlb);

 // Multi-file textured OBJ+MTL+PNG kit
 const kitDir=resolve(root,'kit');
 await mkdir(kitDir,{recursive:true});
 await writeFile(resolve(kitDir,'albedo.png'),makeRgbPng(128,128,{checker:true}));
 await writeFile(resolve(kitDir,'kit.mtl'),'newmtl alloy\nKd 1.0 1.0 1.0\nmap_Kd albedo.png\n');
 await writeFile(resolve(kitDir,'kit.obj'),[
  'mtllib kit.mtl','usemtl alloy',
  'vt 0 0','vt 1 0','vt 1 1','vt 0 1','vn 0 1 0',
  'o turret_base','v 0 0 0','v 1 0 0','v 1 0 1','v 0 0 1','f 1/1/1 2/2/1 3/3/1','f 1/1/1 3/3/1 4/4/1',
  'o turret_barrel','v 0 1 0','v 0.4 1 0','v 0.4 1 2','v 0 1 2','f 5/1/1 6/2/1 7/3/1','f 5/1/1 7/3/1 8/4/1',
 ].join('\n')+'\n');

 const server=createMcpServer({workspaceRoot:root,storeRoot:resolve(root,'.tora/store')});
 t.after(()=>server.close());
 await initMcp(server);

 const created=await mcpCall(server,3,'tora_create',{id:'model-upload-test',name:'Model Upload Test'});
 assert.equal(created.isError,false);
 let expected=created.payload.expected;

 // 1. >8 MiB GLB via workspace filePath succeeds and optimizes <= 700 KB
 const upHuge=await mcpCall(server,4,'tora_upload_assets',{
  id:'model-upload-test',expected,items:[{filePath:'huge.glb',
  asset:{id:'huge_tower',mime:'model/gltf-binary',rights:'Test fixture'}}],
 });
 assert.equal(upHuge.isError,false,JSON.stringify(upHuge.payload));
 assert.equal(upHuge.payload.status,'UPLOADED');
 assert.equal(upHuge.payload.assets[0].mime,'model/gltf-binary');
 assert.ok(upHuge.payload.assets[0].bytes<=700_000);
 assert.equal(upHuge.payload.assets[0].optimization.originalBytes,hugeGlb.length);
 assert.deepEqual(upHuge.payload.assets[0].optimization.subNodes,['tower_hero']);
 expected=upHuge.payload.expected;

 // Inline Base64 for >8 MiB GLB is still rejected
 const upHugeInline=await mcpCall(server,5,'tora_upload_assets',{
  id:'model-upload-test',expected,
  items:[{asset:{id:'huge_inline',mime:'model/gltf-binary',data:hugeGlb.toString('base64'),rights:'Test fixture'}}],
 });
 assert.equal(upHugeInline.isError,true);
 assert.ok(['E_NATIVE_ASSET','E_NATIVE_ASSET_SIZE'].includes(upHugeInline.payload.code),JSON.stringify(upHugeInline.payload));

 // 2. Raw multi-file OBJ uploaded directly rejects E_MODEL_EXTERNAL_DEPS
 const upRawObj=await mcpCall(server,6,'tora_upload_assets',{
  id:'model-upload-test',expected,
  items:[{filePath:'kit/kit.obj',asset:{id:'raw_obj',mime:'model/obj',rights:'Test fixture'}}],
 });
 assert.equal(upRawObj.isError,true);
 assert.equal(upRawObj.payload.code,'E_MODEL_EXTERNAL_DEPS');

 // 3. Directory-aware prep_assets -> upload_assets preserves subNodes, lossless master, and dependency manifest
 const prepped=await mcpCall(server,7,'tora_prep_assets',{
  items:[{filePath:'kit/kit.obj',outputPrefix:'turret',maxTextureSide:128,rights:'Test fixture'}],
 });
 assert.equal(prepped.isError,false,JSON.stringify(prepped.payload));
 assert.deepEqual(prepped.payload.outputs[0].subNodes,['turret_base','turret_barrel']);
 assert.ok(prepped.payload.outputs[0].dependencies.length>=2);

 const upKit=await mcpCall(server,8,'tora_upload_assets',{
  id:'model-upload-test',expected,
  items:[{filePath:prepped.payload.outputs[0].filePath,asset:{id:'turret_kit',mime:'model/gltf-binary',rights:'Test fixture'}}],
 });
 assert.equal(upKit.isError,false,JSON.stringify(upKit.payload));
 const lineage=await readRevisionLineage(resolve(root,'.tora/store','model-upload-test'),upKit.payload.expected.revisionId);
 assert.equal(lineage.turret_kit.masterAvailable,true);
 assert.ok(lineage.turret_kit.dependencyManifestHash);
});

test('fresh-store editable bundle import preserves non-default lossless GLB hash, lineage disambiguates identical delivery hashes, and delivery-fallback works post-import',async t=>{
 await mkdir('.tora',{recursive:true});
 const root=await mkdtemp(resolve('.tora/model3d-bundle-'));
 t.after(()=>rm(root,{recursive:true,force:true}));

 const storeA=new ProjectStore(resolve(root,'.tora/store-a'),{workspaceRoot:root});
 const serviceA=new NativeService(storeA,new EditorState(storeA));
 serviceA.qaRunner=async()=>({ok:true,blockers:[],warnings:[]});

 const id='lossless-bundle-test';
 const created=await serviceA.create({id,name:'Lossless Bundle Test'});

 // Two DISTINCT source masters (same 128x128 RGB pixels encoded at zlib level 0 vs level 9) that optimize to the EXACT SAME delivery hash!
 const masterA=makeTexturedGlb(makeRgbPng(128,128,{level:0,checker:true}),'part_one');
 const masterB=makeTexturedGlb(makeRgbPng(128,128,{level:9,checker:true}),'part_one');
 assert.notEqual(hash(masterA),hash(masterB),'masters must have distinct original hashes');
 await writeFile(resolve(root,'master-a.glb'),masterA);
 await writeFile(resolve(root,'master-b.glb'),masterB);

 // Upload both with default auto optimization + a third asset uploaded with non-default lossless optimization
 const losslessSrc=makeTexturedGlb(makeRgbPng(128,128,{seed:42,level:6}),'hero_lossless');
 await writeFile(resolve(root,'lossless.glb'),losslessSrc);

 const up1=await serviceA.uploadBatch(id,{
  expected:{revisionId:created.revisionId,contentHash:created.contentHash},
  assets:[
   {id:'asset_a',mime:'model/gltf-binary',rights:'Test fixture'},
   {id:'asset_b',mime:'model/gltf-binary',rights:'Test fixture'},
   {id:'hero_lossless',mime:'model/gltf-binary',optimize:'lossless',rights:'Test fixture'},
  ],
 },{workspaceRoot:root,filePaths:['master-a.glb','master-b.glb','lossless.glb']});

 const recA=up1.assets.find(a=>a.id==='asset_a');
 const recB=up1.assets.find(a=>a.id==='asset_b');
 const recLossless=up1.assets.find(a=>a.id==='hero_lossless');
 assert.equal(recA.hash,recB.hash,'both masters optimize to identical delivery hash');
 assert.notEqual(recA.optimization.originalHash,recB.optimization.originalHash);

 // Verify per-revision lineage disambiguates useOriginal for asset_a vs asset_b despite identical delivery hash
 const cur1=await serviceA.read(id);
 const restored=await serviceA.uploadBatch(id,{
  expected:{revisionId:cur1.revisionId,contentHash:cur1.contentHash},
  assets:[
   {id:'asset_a',mime:'model/gltf-binary',useOriginal:true,optimize:'none',rights:'Test fixture'},
   {id:'asset_b',mime:'model/gltf-binary',useOriginal:true,optimize:'none',rights:'Test fixture'},
  ],
 });
 const restA=restored.assets.find(a=>a.id==='asset_a');
 const restB=restored.assets.find(a=>a.id==='asset_b');
 assert.equal(restA.optimization.originalHash,hash(masterA),'asset_a must resolve masterA, not colliding receipt');
 assert.equal(restB.optimization.originalHash,hash(masterB),'asset_b must resolve masterB, not colliding receipt');
 assert.notEqual(restA.hash,restB.hash,'none-mode restore keeps distinct raw master bytes');

 // Wire hero_lossless into a 3D scene and export editable .tora.json bundle
 await commit(serviceA,id,[
  {kind:'createComponent',component:{id:'stage',contract:'native.stage3d.v1',sceneId:'scene.play',parameters:{width:390,height:700}}},
  {kind:'createComponent',component:{id:'hero',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',parameters:{primitive:'model',subNode:'hero_lossless'},assetSlots:[{slotId:'source',assetId:'hero_lossless'}]}},
 ]);
 const bundleText=await exportProjectFile(serviceA,id);

 // Import into a COMPLETELY FRESH Store B — must NOT re-optimize or break the lossless GLB hash!
 const storeB=new ProjectStore(resolve(root,'.tora/store-b'),{workspaceRoot:root});
 const serviceB=new NativeService(storeB,new EditorState(storeB));
 serviceB.qaRunner=async()=>({ok:true,blockers:[],warnings:[]});
 const imported=await importProjectFile(serviceB,bundleText);
 const headB=await serviceB.read(imported.projectId);
 const importedLossless=headB.project.assets.find(a=>a.id==='hero_lossless');
 assert.equal(importedLossless.hash,recLossless.hash,'fresh-store import must preserve exact non-default lossless GLB hash');
 assert.equal(importedLossless.bytes,recLossless.bytes);

 // Fresh store renders and exports cleanly, and re-exported bundle keeps the exact same hash
 const renderedB=await serviceB.render(imported.projectId,headB.revisionId);
 assert.equal(renderedB.assets.find(a=>a.id==='hero_lossless').hash,recLossless.hash);
 const exportedB=await serviceB.export(imported.projectId,{revisionId:headB.revisionId,target:'standalone-browser-draft'});
 assert.ok(exportedB.html.includes(recLossless.hash));
 const reExportedBundle=JSON.parse(await exportProjectFile(serviceB,imported.projectId));
 assert.equal(reExportedBundle.project.assets.find(a=>a.id==='hero_lossless').hash,recLossless.hash);

 // Imported delivery-only bundle rejects useOriginal:true cleanly with E_ASSET_ORIGINAL_UNAVAILABLE
 await assert.rejects(
  serviceB.upload(imported.projectId,{
   expected:{revisionId:headB.revisionId,contentHash:headB.contentHash},
   asset:{id:'hero_lossless',mime:'model/gltf-binary',useOriginal:true,rights:'Test fixture'},
  }),
  /E_ASSET_ORIGINAL_UNAVAILABLE/,
 );
});

test('Meta budget fitting uses staged CC0 masters and checks the exact fitted artifact',async t=>{
 await mkdir('.tora',{recursive:true});
 const root=await mkdtemp(resolve('.tora/model3d-fit-'));
 t.after(()=>rm(root,{recursive:true,force:true}));

 const store=new ProjectStore(resolve(root,'.tora/store'),{workspaceRoot:root});
 const service=new NativeService(store,new EditorState(store));
 let lastQaHtml=null;
 service.qaRunner=async({html})=>{
  lastQaHtml=html;
  return {ok:true,format:'tora-creative-qa-1',blockers:[],warnings:[]};
 };

 const id='meta-fit-proof';
 const created=await service.create({id,name:'Meta Fit Proof',androidUrl:'https://play.google.com/store/apps/details?id=com.playablelab.metafit'});

 // Two lossless 512x512 textured GLBs (~500 KB each -> ~1.35 MB Base64 + 840 KB native-3d.js ≈ 2.2 MB > 2.0 MB Meta cap!)
 const glb1=makeTexturedGlb(makeRgbPng(440,440,{seed:11,level:1}),'hull_a');
 const glb2=makeTexturedGlb(makeRgbPng(440,440,{seed:29,level:1}),'hull_b');
 assert.ok(glb1.length>450_000&&glb1.length<690_000,`glb1 size=${glb1.length}`);
 assert.ok(glb2.length>450_000&&glb2.length<690_000,`glb2 size=${glb2.length}`);
 const archive=zip([['License.txt','CC0 1.0 Universal'],['hull_a.glb',glb1],['hull_b.glb',glb2]]);
 const fetcher=new RemoteCc0Fetcher({
  workspaceRoot:root,
  lookup:async()=>[{address:'93.184.216.34',family:4}],
  fetchImpl:async()=>new globalThis.Response(archive),
 });
 const receipt=await fetcher.fetchPack({sourceUrl:'https://kenney.nl/media/models.zip',kind:'mesh',mode:'none'});
 const staged=await stageVerifiedCc0Assets({
  service,projectId:id,remoteFetcher:fetcher,
  expected:{revisionId:created.revisionId,contentHash:created.contentHash},
  items:receipt.files.map(file=>({sourceId:file.id,assetId:file.name.replace(/\.glb$/,'')})),
 });
 assert.equal(staged.assets.length,2);
 const lineage=await readRevisionLineage(resolve(store.root,id),staged.revisionId);
 for(const file of receipt.files){
  const assetId=file.name.replace(/\.glb$/,'');
  assert.equal(lineage[assetId].originalHash,file.masterSha256);
  assert.equal(lineage[assetId].deliveryHash,file.sha256);
 }

 await commit(service,id,[
  {kind:'createComponent',component:{id:'stage',contract:'native.stage3d.v1',sceneId:'scene.play',parameters:{width:390,height:700}}},
  {kind:'createComponent',component:{id:'mesh_a',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',parameters:{primitive:'model',subNode:'hull_a',x:-1},assetSlots:[{slotId:'source',assetId:'hull_a'}]}},
  {kind:'createComponent',component:{id:'mesh_b',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',parameters:{primitive:'model',subNode:'hull_b',x:1},assetSlots:[{slotId:'source',assetId:'hull_b'}]}},
 ]);

 const head=await service.read(id);
 const storedHashes=head.project.assets.map(a=>a.hash);

 // 1. Ordinary Meta export MUST fail E_UPLOAD_SIZE with structured budget ledger
 await assert.rejects(
  service.export(id,{revisionId:head.revisionId,target:'meta-audience-playable'}),
  err=>{
   assert.equal(err.message,'E_UPLOAD_SIZE');
   assert.equal(err.detail?.target,'meta-audience-playable');
   assert.equal(err.detail?.canFitTargetBudget,true);
   assert.ok(err.detail?.budget?.totalBytes>2_000_000);
   assert.ok(err.detail?.budget?.models3dBytes>900_000);
   return true;
  },
 );

 // 2. Opt-in fitTargetBudget:true succeeds on Meta, passes QA on exact fitted HTML, and passes Rust packer check!
 const fitted=await service.export(id,{revisionId:head.revisionId,target:'meta-audience-playable',fitTargetBudget:true});
 assert.ok(fitted.manifest.bytes<=2_000_000,`fitted bytes=${fitted.manifest.bytes}`);
 assert.equal(fitted.manifest.budgetOptimization?.fitTargetBudget,true);
 assert.ok(fitted.manifest.budgetOptimization.steps.length>=1);
 assert.ok(fitted.manifest.budgetOptimization.steps.some(step=>step.kind==='model'&&step.source==='master'));
 assert.equal(fitted.manifest.sourceContentHash,head.contentHash);
 assert.notDeepEqual(fitted.manifest.assetHashes,storedHashes,'manifest.assetHashes must report delivered fitted hashes');
 assert.equal(fitted.creativeQa.artifactHash,fitted.manifest.artifactHash,'QA receipt hash MUST equal delivered artifact hash');
 assert.equal(fitted.manifest.creativeQa.artifactHash,fitted.manifest.artifactHash);
 assert.ok(lastQaHtml,'QA runner must execute on fitted HTML');
 assert.equal(hash(Buffer.from(lastQaHtml,'utf8')),fitted.manifest.artifactHash,'QA inspected the EXACT delivered fitted bytes');

 // Stored revision MUST remain unchanged (non-mutating!)
 const headAfter=await service.read(id);
 assert.deepEqual(headAfter.project.assets.map(a=>a.hash),storedHashes);

 // Verify fitted HTML passes the Rust packer / artifact checker!
 const metaHtmlPath=resolve(root,'index.html');
 await writeFile(metaHtmlPath,fitted.html);
 const playableBin=resolve(process.cwd(),'target/debug/playable');
 const checkRes=await run(playableBin,['artifact','check',metaHtmlPath,'--network','meta-audience-playable','--json']).catch(e=>e);
 const checkOut=JSON.parse(checkRes.stdout);
 assert.equal(checkOut.technicalStatus,'PASS',JSON.stringify(checkOut));

 // 3. Ordinary Meta export STILL fails E_UPLOAD_SIZE (cache keys isolate fitted vs unfitted!)
 await assert.rejects(
  service.export(id,{revisionId:head.revisionId,target:'meta-audience-playable'}),
  /E_UPLOAD_SIZE/,
 );

 // 4. Also verify delivery-only imported bundle can still fit via delivery-fallback without ENOENT
 const bundleText=await exportProjectFile(service,id);
 const storeB=new ProjectStore(resolve(root,'.tora/store-b'),{workspaceRoot:root});
 const serviceB=new NativeService(storeB,new EditorState(storeB));
 serviceB.qaRunner=async()=>({ok:true,format:'tora-creative-qa-1',blockers:[],warnings:[]});
 const imp=await importProjectFile(serviceB,bundleText);
 const impHead=await serviceB.read(imp.projectId);
 const fittedFallback=await serviceB.export(imp.projectId,{revisionId:impHead.revisionId,target:'meta-audience-playable',fitTargetBudget:true});
 assert.ok(fittedFallback.manifest.bytes<=2_000_000);
 assert.ok(fittedFallback.manifest.budgetOptimization.steps.every(s=>s.source==='delivery-fallback'));
});
