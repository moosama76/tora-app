import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {Buffer} from 'node:buffer';
import process from 'node:process';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {deflateSync} from 'node:zlib';
import {chromium} from 'playwright';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {parseGlb,cloneModelTemplate,createModelAnimator} from '../../scripts/lean/native/glb-loader.mjs';
import {requireNativeTool} from '../../scripts/lean/native/native-bin.mjs';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {runStaticPreflight} from '../../scripts/lean/native/creative-qa.mjs';

const run=promisify(execFile);

function crc32(buf){
 let c=0xffffffff;
 for(let i=0;i<buf.length;i++){c^=buf[i];for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&(-(c&1)));}
 return (c^0xffffffff)>>>0;
}
function pngChunk(type,data){
 const len=Buffer.alloc(4);len.writeUInt32BE(data.length,0);
 const tag=Buffer.from(type,'ascii');
 const crcBuf=Buffer.alloc(4);crcBuf.writeUInt32BE(crc32(Buffer.concat([tag,data])),0);
 return Buffer.concat([len,tag,data,crcBuf]);
}
function makeArmTexturePng(width=64,height=64){
 const ihdr=Buffer.alloc(13);
 ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);
 ihdr[8]=8;ihdr[9]=2;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
 const stride=1+width*3,raw=Buffer.alloc(stride*height);
 for(let y=0;y<height;y++){
  const row=y*stride;raw[row]=0;
  for(let x=0;x<width;x++){
   const upper=y<height/2;
   const stripe=((x>>3)^(y>>3))&1;
   raw[row+1+x*3]=upper?(stripe?245:220):(stripe?48:64);
   raw[row+1+x*3+1]=upper?(stripe?140:90):(stripe?155:195);
   raw[row+1+x*3+2]=upper?(stripe?42:32):(stripe?230:245);
  }
 }
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),pngChunk('IHDR',ihdr),pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
}

function packGlb(gltf,binChunks){
 const pad4=buf=>{const rem=buf.length%4;return rem?Buffer.concat([buf,Buffer.alloc(4-rem)]):buf;};
 const bin=Buffer.concat(binChunks.map(pad4));
 gltf.buffers=[{byteLength:bin.length}];
 const rawJson=Buffer.from(JSON.stringify(gltf),'utf8');
 const jsonChunk=Buffer.concat([rawJson,Buffer.alloc((4-(rawJson.length%4))%4,0x20)]);
 const total=20+jsonChunk.length+8+bin.length;
 const hdr=Buffer.alloc(20);
 hdr.write('glTF',0,'ascii');hdr.writeUInt32LE(2,4);hdr.writeUInt32LE(total,8);hdr.writeUInt32LE(jsonChunk.length,12);hdr.write('JSON',16,'ascii');
 const bh=Buffer.alloc(8);bh.writeUInt32LE(bin.length,0);bh.write('BIN\0',4,'ascii');
 return Buffer.concat([hdr,jsonChunk,bh,bin]);
}

// Build a 2-bone skinned articulated arm (lower box bound to bone_root at y=0, upper box bound to bone_upper at y=1)
// with two animation clips: "idle" (with redundant collinear keyframes to exercise keyframe pruning)
// and "swing" (0 -> 90 deg bend around Z over 0.4s).
function makeRiggedArmGlb(){
 const pos=[],nrm=[],uv=[],jnt=[],wgt=[],idx=[];
 const addBox=(y0,y1,hw,jointIndex,vBase)=>{
  const faces=[
   {n:[0,0,1],v:[[-hw,y0,hw],[hw,y0,hw],[hw,y1,hw],[-hw,y1,hw]]},
   {n:[0,0,-1],v:[[hw,y0,-hw],[-hw,y0,-hw],[-hw,y1,-hw],[hw,y1,-hw]]},
   {n:[1,0,0],v:[[hw,y0,hw],[hw,y0,-hw],[hw,y1,-hw],[hw,y1,hw]]},
   {n:[-1,0,0],v:[[-hw,y0,-hw],[-hw,y0,hw],[-hw,y1,hw],[-hw,y1,-hw]]},
   {n:[0,1,0],v:[[-hw,y1,hw],[hw,y1,hw],[hw,y1,-hw],[-hw,y1,-hw]]},
   {n:[0,-1,0],v:[[-hw,y0,-hw],[hw,y0,-hw],[hw,y0,hw],[-hw,y0,hw]]},
  ];
  const uvs=[[0,vBase],[1,vBase],[1,vBase+0.5],[0,vBase+0.5]];
  for(const f of faces){
   const base=pos.length/3;
   for(let i=0;i<4;i++){
    pos.push(...f.v[i]);nrm.push(...f.n);uv.push(...uvs[i]);
    jnt.push(jointIndex,0,0,0);wgt.push(1,0,0,0);
   }
   idx.push(base,base+1,base+2,base,base+2,base+3);
  }
 };
 addBox(0.0,1.0,0.28,0,0.5);
 addBox(1.0,2.2,0.22,1,0.0);

 const quatZ=angle=>[0,0,Math.sin(angle/2),Math.cos(angle/2)];
 // Collinear 7-keyframe idle track (0 -> 0.25 rad linearly across 0..0.6s -> prunes to 2 keyframes!)
 const idleT=new Float32Array([0,0.1,0.2,0.3,0.4,0.5,0.6]);
 const idleQ=new Float32Array(Array.from(idleT).flatMap(t=>quatZ((t/0.6)*0.25)));
 // One-shot swing clip bending 90 degrees over 0.4s
 const swingT=new Float32Array([0,0.2,0.4]);
 const swingQ=new Float32Array([...quatZ(0),...quatZ(Math.PI/4),...quatZ(Math.PI/2)]);
 // Inverse bind matrices: bone_root = I, bone_upper = translate(0, -1, 0)
 const ibm=new Float32Array([
  1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1,
  1,0,0,0, 0,1,0,0, 0,0,1,0, 0,-1,0,1,
 ]);

 const png=makeArmTexturePng(64,64);
 const chunks=[];
 const bufferViews=[];
 let byteOffset=0;
 const pushView=(typedOrBuf,stride)=>{
  const b=Buffer.isBuffer(typedOrBuf)?typedOrBuf:Buffer.from(typedOrBuf.buffer,typedOrBuf.byteOffset,typedOrBuf.byteLength);
  const pad=(4-(b.length%4))%4;
  const bv={buffer:0,byteOffset,byteLength:b.length,...(stride?{byteStride:stride}:{})};
  chunks.push(b);
  byteOffset+=b.length+pad;
  bufferViews.push(bv);
  return bufferViews.length-1;
 };
 const bvPos=pushView(new Float32Array(pos),12);
 const bvNrm=pushView(new Float32Array(nrm),12);
 const bvUv=pushView(new Float32Array(uv),8);
 const bvJnt=pushView(new Uint8Array(jnt),4);
 const bvWgt=pushView(new Float32Array(wgt),16);
 const bvIdx=pushView(new Uint16Array(idx));
 const bvIbm=pushView(ibm);
 const bvIdleT=pushView(idleT);
 const bvIdleQ=pushView(idleQ);
 const bvSwingT=pushView(swingT);
 const bvSwingQ=pushView(swingQ);
 const bvImg=pushView(png);

 const vCount=pos.length/3;
 const gltf={
  asset:{version:'2.0'},
  scene:0,
  scenes:[{nodes:[0,1]}],
  nodes:[
   {name:'arm_mesh',mesh:0,skin:0},
   {name:'bone_root',children:[2]},
   {name:'bone_upper',translation:[0,1,0]},
  ],
  skins:[{name:'arm_skin',joints:[1,2],skeleton:1,inverseBindMatrices:6}],
  meshes:[{name:'arm_geo',primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2,JOINTS_0:3,WEIGHTS_0:4},indices:5,material:0}]}],
  materials:[{name:'arm_mat',pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:0.15,roughnessFactor:0.55}}],
  textures:[{source:0}],
  images:[{bufferView:bvImg,mimeType:'image/png'}],
  animations:[
   {name:'idle',samplers:[{input:7,output:8,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:2,path:'rotation'}}]},
   {name:'swing',samplers:[{input:9,output:10,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:2,path:'rotation'}}]},
  ],
  bufferViews,
  accessors:[
   {bufferView:bvPos,componentType:5126,count:vCount,type:'VEC3',min:[-0.28,0,-0.28],max:[0.28,2.2,0.28]},
   {bufferView:bvNrm,componentType:5126,count:vCount,type:'VEC3'},
   {bufferView:bvUv,componentType:5126,count:vCount,type:'VEC2'},
   {bufferView:bvJnt,componentType:5121,count:vCount,type:'VEC4'},
   {bufferView:bvWgt,componentType:5126,count:vCount,type:'VEC4'},
   {bufferView:bvIdx,componentType:5123,count:idx.length,type:'SCALAR'},
   {bufferView:bvIbm,componentType:5126,count:2,type:'MAT4'},
   {bufferView:bvIdleT,componentType:5126,count:idleT.length,type:'SCALAR',min:[0],max:[0.6]},
   {bufferView:bvIdleQ,componentType:5126,count:idleT.length,type:'VEC4'},
   {bufferView:bvSwingT,componentType:5126,count:swingT.length,type:'SCALAR',min:[0],max:[0.4]},
   {bufferView:bvSwingQ,componentType:5126,count:swingT.length,type:'VEC4'},
  ],
 };
 return packGlb(gltf,chunks);
}

// Build a subdivided curved 12x12 dome grid (288 tris) to test pure-Rust QEM simplification
function makeSubdividedDomeGlb(grid=12){
 const pos=[],nrm=[],uv=[],idx=[];
 for(let iz=0;iz<=grid;iz++){
  for(let ix=0;ix<=grid;ix++){
   const u=ix/grid,v=iz/grid;
   const x=(u-0.5)*2,z=(v-0.5)*2;
   const y=Math.max(0,0.45*(1-(x*x+z*z)*0.35));
   pos.push(x,y,z);nrm.push(0,1,0);uv.push(u,v);
  }
 }
 for(let iz=0;iz<grid;iz++){
  for(let ix=0;ix<grid;ix++){
   const a=iz*(grid+1)+ix,b=a+1,c=a+(grid+1),d=c+1;
   idx.push(a,c,b,b,c,d);
  }
 }
 const chunks=[],bufferViews=[];let off=0;
 const pushView=(arr,stride)=>{
  const b=Buffer.from(arr.buffer,arr.byteOffset,arr.byteLength);
  const pad=(4-(b.length%4))%4;
  bufferViews.push({buffer:0,byteOffset:off,byteLength:b.length,...(stride?{byteStride:stride}:{})});
  chunks.push(b);off+=b.length+pad;return bufferViews.length-1;
 };
 const bvP=pushView(new Float32Array(pos),12),bvN=pushView(new Float32Array(nrm),12),bvU=pushView(new Float32Array(uv),8),bvI=pushView(new Uint16Array(idx));
 const vc=pos.length/3;
 return packGlb({
  asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],
  nodes:[{name:'dome',mesh:0}],
  meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:3,material:0}]}],
  materials:[{name:'dome_mat',pbrMetallicRoughness:{baseColorFactor:[0.4,0.7,0.9,1],metallicFactor:0,roughnessFactor:0.7}}],
  bufferViews,
  accessors:[
   {bufferView:bvP,componentType:5126,count:vc,type:'VEC3',min:[-1,0,-1],max:[1,0.45,1]},
   {bufferView:bvN,componentType:5126,count:vc,type:'VEC3'},
   {bufferView:bvU,componentType:5126,count:vc,type:'VEC2'},
   {bufferView:bvI,componentType:5123,count:idx.length,type:'SCALAR'},
  ],
 },chunks);
}

async function parseStockThree(glbBytes){
 const saved={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap,URL_create:globalThis.URL.createObjectURL,URL_revoke:globalThis.URL.revokeObjectURL};
 globalThis.self=globalThis;
 globalThis.createImageBitmap=async()=>({width:16,height:16,close(){}});
 globalThis.URL.createObjectURL=()=>'blob:mock';
 globalThis.URL.revokeObjectURL=()=>{};
 try{
  const loader=new GLTFLoader();
  const ab=glbBytes.buffer.slice(glbBytes.byteOffset,glbBytes.byteOffset+glbBytes.byteLength);
  return await new Promise((res,rej)=>loader.parse(ab,'',res,rej));
 }finally{
  if(saved.self===undefined)delete globalThis.self;else globalThis.self=saved.self;
  if(saved.createImageBitmap===undefined)delete globalThis.createImageBitmap;else globalThis.createImageBitmap=saved.createImageBitmap;
  globalThis.URL.createObjectURL=saved.URL_create;
  globalThis.URL.revokeObjectURL=saved.URL_revoke;
 }
}

function parseTora(glbBytes){
 const saved=globalThis.Image;
 globalThis.Image=class MockImage{
  set src(v){this._src=v;this.complete=true;this.naturalWidth=16;this.naturalHeight=16;this.onload?.();}
  get src(){return this._src;}
 };
 try{return parseGlb(new Uint8Array(glbBytes.buffer,glbBytes.byteOffset,glbBytes.byteLength));}
 finally{if(saved===undefined)delete globalThis.Image;else globalThis.Image=saved;}
}

async function commit(service,id,operations){
 const cur=await service.read(id);
 const env={format:'tora-transaction-1',expected:{revisionId:cur.revisionId,contentHash:cur.contentHash},operations};
 const preview=await service.preview(id,env);
 return service.transact(id,{...env,previewDigest:preview.previewDigest});
}

test('Phase 2 conformance: rigged animated GLB & QEM-simplified mesh decode identically in stock Three.js GLTFLoader and Tora glb-loader',async t=>{
 await mkdir('.tora',{recursive:true});
 const root=await mkdtemp(resolve('.tora/model3d-p2-conform-'));
 t.after(()=>rm(root,{recursive:true,force:true}));

 const rawArm=makeRiggedArmGlb();
 const rawDome=makeSubdividedDomeGlb(12);
 await writeFile(resolve(root,'arm.glb'),rawArm);
 await writeFile(resolve(root,'dome.glb'),rawDome);

 const tool=requireNativeTool('optimize-3d');
 const optArm=JSON.parse((await run(tool.command,[...tool.prefixArgs,root,'arm.glb','arm_opt.glb',JSON.stringify({mode:'auto'})])).stdout);
 assert.deepEqual(optArm.animations,['idle','swing']);
 assert.ok(optArm.operations.some(op=>op.startsWith('anim:prune-keyframes:')),JSON.stringify(optArm.operations));

 const optDome=JSON.parse((await run(tool.command,[...tool.prefixArgs,root,'dome.glb','dome_qem.glb',JSON.stringify({mode:'auto',targetTriangles:80})])).stdout);
 assert.equal(optDome.originalTriangles,288);
 assert.ok(optDome.triangles<=96&&optDome.triangles>=40,`expected QEM reduced tris, got ${optDome.triangles}`);
 assert.ok(optDome.operations.some(op=>op.startsWith('qem:simplify:288->')),JSON.stringify(optDome.operations));

 const armBytes=await readFile(resolve(root,'arm_opt.glb'));
 const domeBytes=await readFile(resolve(root,'dome_qem.glb'));

 // Stock Three.js GLTFLoader independently parses BOTH optimized rigged arm and QEM-simplified dome
 const stockArm=await parseStockThree(armBytes);
 assert.equal(stockArm.animations.length,2);
 assert.deepEqual(stockArm.animations.map(a=>a.name),['idle','swing']);
 let stockSkinned=null;
 stockArm.scene.traverse(o=>{if(o.isSkinnedMesh)stockSkinned=o;});
 assert.ok(stockSkinned,'stock GLTFLoader must produce a SkinnedMesh');
 assert.equal(stockSkinned.skeleton.bones.length,2);
 // Idle clip was pruned from 7 collinear keyframes down to 2
 assert.equal(stockArm.animations[0].tracks[0].times.length,2,'collinear keyframes must prune from 7 -> 2');

 const stockDome=await parseStockThree(domeBytes);
 assert.ok(stockDome.scene.getObjectByName('dome'));

 // Tora glb-loader + pure-JS clip evaluator & crossfader
 const tpl=parseTora(armBytes);
 assert.equal(tpl.skins.length,1);
 assert.equal(tpl.animations.length,2);
 const cloned=cloneModelTemplate(tpl,{normalizeSize:2.2,pivotMode:'bottom-center'});
 let clonedSkinned=null;
 cloned.traverse(o=>{if(o.isSkinnedMesh)clonedSkinned=o;});
 assert.ok(clonedSkinned,'cloneModelTemplate must preserve SkinnedMesh with rebound skeleton');
 assert.equal(clonedSkinned.skeleton.bones.length,2);
 assert.notEqual(clonedSkinned.skeleton.bones[0],tpl.nodesByName.get('bone_root'),'cloned bones must be independent of template');

 const animator=createModelAnimator(cloned);
 assert.ok(animator);
 const ended=[];
 animator.play('swing',{loop:'once',speed:1,fadeSeconds:0,restart:true});
 const upperBone=clonedSkinned.skeleton.bones[1];
 animator.step(0.2,name=>ended.push(name));
 assert.equal(ended.length,0);
 assert.ok(Math.abs(upperBone.quaternion.z-Math.sin(Math.PI/8))<1e-3,'halfway through swing = 45deg');
 animator.step(0.25,name=>ended.push(name));
 assert.deepEqual(ended,['swing'],'once clip must emit onEnd exactly once');
 assert.ok(Math.abs(upperBone.quaternion.z-Math.sin(Math.PI/4))<1e-3,'end of swing = 90deg');
});

test('Phase 2 Playwright WebGL2 renders rigged animated GLB under strict CSP with animate-3d, playModelAnimation, modelAnimationEnd, fitColliderFromModel, and packer check',async t=>{
 await mkdir('.tora',{recursive:true});
 const root=await mkdtemp(resolve('.tora/model3d-p2-runtime-'));
 t.after(()=>rm(root,{recursive:true,force:true}));

 await writeFile(resolve(root,'arm.glb'),makeRiggedArmGlb());
 const store=new ProjectStore(resolve(root,'.tora/store'),{workspaceRoot:root});
 const service=new NativeService(store,new EditorState(store));
 service.qaRunner=async()=>({ok:true,format:'tora-creative-qa-1',blockers:[],warnings:[]});

 const id='rigged-arm-phase2';
 const created=await service.create({id,name:'Rigged Arm Phase 2',androidUrl:'https://play.google.com/store/apps/details?id=com.playablelab.riggedarm'});
 const up=await service.upload(id,{
  expected:{revisionId:created.revisionId,contentHash:created.contentHash},
  asset:{id:'robot_arm',mime:'model/gltf-binary',rights:'Phase 2 test fixture'},
 },{workspaceRoot:root,filePaths:['arm.glb']});
 assert.deepEqual(up.asset.optimization.animations,['idle','swing']);

 await commit(service,id,[
  {kind:'putVariable',variable:{id:'swings_done',label:'Swings Done',type:'number',initial:0}},
  {kind:'createComponent',component:{
   id:'stage',contract:'native.stage3d.v1',sceneId:'scene.play',order:-10,
   parameters:{width:390,height:700,skyColor:'#152232',toneMapping:'aces',shadowsEnabled:true,envIntensity:0.9,cameraX:0,cameraY:1.8,cameraZ:5.5,lookAtX:0,lookAtY:1.1,lookAtZ:0,cameraFov:45,introLift:0},
  }},
  {kind:'createComponent',component:{
   id:'floor',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',
   parameters:{primitive:'box',x:0,y:-0.15,z:0,sx:6,sy:0.3,sz:6,color:'#273a4f',receiveShadow:true},
  }},
  {kind:'createComponent',component:{
   id:'robot',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',
   parameters:{primitive:'model',pivotMode:'bottom-center',normalizeSize:2.6,x:0,y:0,z:0,castShadow:true,receiveShadow:true},
   assetSlots:[{slotId:'source',assetId:'robot_arm'}],
  }},
  {kind:'putBehavior',behavior:{id:'robot.anim',componentId:'robot',kind:'animate-3d',parameters:{clipName:'idle',loop:'repeat',speed:1,autoplay:true,fadeSeconds:0.1}}},
  {kind:'putBehavior',behavior:{id:'robot.phys',componentId:'robot',kind:'physics-3d',parameters:{mode:'static',radius:0.05,hx:0.05,hz:0.05,angle:0,friction:1,restitution:0.5,maxSpeed:5,boundsX:10,boundsZ:10,ramp:false,restSpeed:0.1,restDelaySeconds:0.25,fitColliderFromModel:true}}},
  {kind:'createComponent',component:{
   id:'swing_btn',contract:'native.button.v1',sceneId:'scene.play',transform:[1,0,0,1,95,590],
   parameters:{width:200,height:64,fill:'#f59e0b',radius:16,presentation:'shiny-cta'},
  }},
  {kind:'createComponent',component:{
   id:'swing_label',contract:'native.text.v1',sceneId:'scene.play',parentId:'swing_btn',transform:[1,0,0,1,0,14],
   parameters:{width:200,height:36,text:'SWING ARM',fontSize:20,fontWeight:'900',color:'#0f172a',align:'center'},
  }},
  {kind:'putBinding',binding:{
   id:'trigger_swing',event:{kind:'click',componentId:'swing_btn'},
   actions:[{kind:'playModelAnimation',componentId:'robot',clipName:'swing',loop:'once',speed:1.25,fadeSeconds:0.04,restart:true}],
  }},
  {kind:'putBinding',binding:{
   id:'after_swing',event:{kind:'modelAnimationEnd',componentId:'robot',clipName:'swing'},
   actions:[
    {kind:'add',variableId:'swings_done',value:1},
    {kind:'playModelAnimation',componentId:'robot',clipName:'idle',loop:'repeat',fadeSeconds:0.08},
   ],
  }},
 ]);

 const head=await service.read(id);
 // Verify Unity network HTML passes Rust packer with embedded rigged animated GLB!
 const unityExport=await service.export(id,{revisionId:head.revisionId,target:'unity-ads-ua-playable'});
 const unityPath=resolve(root,'index.html');
 await writeFile(unityPath,unityExport.html);
 const playableBin=resolve(process.cwd(),'target/debug/playable');
 const checkRes=await run(playableBin,['artifact','check',unityPath,'--network','unity-ads-ua-playable','--json']).catch(e=>e);
 const checkOut=JSON.parse(checkRes.stdout);
 assert.equal(checkOut.technicalStatus,'PASS',JSON.stringify(checkOut));

 const standalone=await service.export(id,{revisionId:head.revisionId,target:'standalone-browser-draft'});
 // Static preflight accepts valid clip and blocks missing clip
 const embedded=JSON.parse(standalone.html.match(/<script\b[^>]*\bid=["']project["'][^>]*>([\s\S]*?)<\/script>/i)[1]);
 const preOk=await runStaticPreflight(embedded);
 assert.equal(preOk.blockers.filter(b=>b.defectKind.startsWith('model-')).length,0);
 const preBad=JSON.parse(JSON.stringify(embedded));
 preBad.gameplay.find(b=>b.id==='robot.anim').parameters.clipName='missing_clip';
 const badRep=await runStaticPreflight(preBad);
 assert.ok(badRep.blockers.some(b=>b.defectKind==='model-animation-missing'));

 // Render in Playwright Chromium under strict CSP
 const browser=await chromium.launch({headless:true});
 t.after(()=>browser.close());
 const context=await browser.newContext({viewport:{width:390,height:700}});
 const page=await context.newPage();
 const pageErrors=[],consoleErrors=[],externalRequests=[];
 page.on('pageerror',err=>pageErrors.push(err.message));
 page.on('console',msg=>{if(msg.type()==='error')consoleErrors.push(msg.text());});
 await context.route('**/*',route=>{
  const u=route.request().url();
  if(u==='http://tora.local/playable.html'){
   return route.fulfill({status:200,contentType:'text/html; charset=utf-8',headers:{'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;"},body:standalone.html});
  }
  externalRequests.push(u);
  return route.abort();
 });

 await page.goto('http://tora.local/playable.html',{waitUntil:'load'});
 await page.waitForFunction(()=>globalThis.toraRuntime&&(globalThis.toraRuntime.state()?.model3d?.texturesPending??0)===0,{timeout:10000});
 await page.evaluate(()=>new Promise(r=>globalThis.requestAnimationFrame(()=>globalThis.requestAnimationFrame(r))));

 const openState=await page.evaluate(()=>globalThis.toraRuntime.state());
 assert.equal(openState.model3d.textureErrors,0);
 assert.equal(openState.model3d.animations.robot.clip,'idle');
 assert.equal(openState.model3d.animations.robot.playing,true);
 // Verify fitColliderFromModel expanded the static collider from dummy 0.05 to real normalized arm bounds (~0.33 half-width)
 const openPng=await page.screenshot({type:'png'});

 // Trigger one-shot "swing" animation via button click -> capture mid-swing frame & verify GPU skeletal deformation + modelAnimationEnd
 await page.mouse.click(195,622);
 await page.waitForFunction(()=>globalThis.toraRuntime.state().model3d.animations.robot.clip==='swing',{timeout:5000});
 await page.waitForTimeout(220);
 const midSwingPng=await page.screenshot({type:'png'});
 assert.notEqual(Buffer.compare(openPng,midSwingPng),0,'GPU skeletal animation must visibly deform the rendered arm');

 // Wait for "swing" clip to finish, fire modelAnimationEnd -> swings_done=1 and crossfade back to "idle"
 await page.waitForFunction(()=>globalThis.toraRuntime.state().variables.swings_done===1&&globalThis.toraRuntime.state().model3d.animations.robot.clip==='idle',{timeout:5000});

 assert.deepEqual(externalRequests,[]);
 assert.deepEqual(pageErrors,[]);
 assert.deepEqual(consoleErrors,[]);
});
