import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {deflateSync} from 'node:zlib';
import {chromium} from 'playwright';
import {ProjectStore} from '../../scripts/lean/project-store.mjs';
import {EditorState} from '../../scripts/lean/editor-state.mjs';
import {NativeService} from '../../scripts/lean/native/service.mjs';
import {prepAssets} from '../../scripts/lean/native/asset-prep.mjs';
import {runStaticPreflight} from '../../scripts/lean/native/creative-qa.mjs';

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
function makePatternPng(width,height,[r1,g1,b1],[r2,g2,b2]){
 const ihdr=Buffer.alloc(13);
 ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);
 ihdr[8]=8;ihdr[9]=2;ihdr[10]=0;ihdr[11]=0;ihdr[12]=0;
 const stride=1+width*3,raw=Buffer.alloc(stride*height);
 for(let y=0;y<height;y++){
  const row=y*stride;raw[row]=0;
  for(let x=0;x<width;x++){
   const odd=((x>>3)^(y>>3))&1;
   raw[row+1+x*3]=odd?r1:r2;
   raw[row+1+x*3+1]=odd?g1:g2;
   raw[row+1+x*3+2]=odd?b1:b2;
  }
 }
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),pngChunk('IHDR',ihdr),pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
}

function boxObjPart(name,cx,cy,cz,hx,hy,hz,vBase){
 const verts=[
  [cx-hx,cy-hy,cz+hz],[cx+hx,cy-hy,cz+hz],[cx+hx,cy+hy,cz+hz],[cx-hx,cy+hy,cz+hz],
  [cx-hx,cy-hy,cz-hz],[cx+hx,cy-hy,cz-hz],[cx+hx,cy+hy,cz-hz],[cx-hx,cy+hy,cz-hz],
 ];
 const lines=[`o ${name}`];
 for(const [x,y,z] of verts)lines.push(`v ${x} ${y} ${z}`);
 const faces=[
  [1,2,3,4],[6,5,8,7],[5,1,4,8],[2,6,7,3],[4,3,7,8],[5,6,2,1],
 ];
 for(const [a,b,c,d] of faces){
  lines.push(`f ${vBase+a}/1 ${vBase+b}/2 ${vBase+c}/3`);
  lines.push(`f ${vBase+a}/1 ${vBase+c}/3 ${vBase+d}/4`);
 }
 return lines.join('\n');
}

async function commit(service,id,operations){
 const cur=await service.read(id);
 const env={format:'tora-transaction-1',expected:{revisionId:cur.revisionId,contentHash:cur.contentHash},operations};
 const preview=await service.preview(id,env);
 return service.transact(id,{...env,previewDigest:preview.previewDigest});
}

test('Playwright WebGL2 renders multi-part GLB under strict CSP with subNode selection, setAsset swap, spawnAt3d, and raycast3d',async t=>{
 await mkdir('.tora',{recursive:true});
 const root=await mkdtemp(resolve('.tora/model3d-runtime-'));
 t.after(()=>rm(root,{recursive:true,force:true}));

 const srcDir=resolve(root,'kit');
 await mkdir(srcDir,{recursive:true});
 await writeFile(resolve(srcDir,'albedo.png'),makePatternPng(64,64,[240,120,40],[40,165,220]));
 await writeFile(resolve(srcDir,'kit.mtl'),'newmtl hull\nKd 1.0 1.0 1.0\nmap_Kd albedo.png\n');
 await writeFile(resolve(srcDir,'kit.obj'),[
  'mtllib kit.mtl','usemtl hull',
  'vt 0 0','vt 1 0','vt 1 1','vt 0 1',
  boxObjPart('turret_base',0,0.5,0,0.8,0.5,0.8,0),
  boxObjPart('turret_barrel',0,1.4,0.4,0.3,0.3,1.1,8),
 ].join('\n')+'\n');

 await writeFile(resolve(srcDir,'crate.png'),makePatternPng(64,64,[70,220,90],[25,110,45]));
 await writeFile(resolve(srcDir,'crate.mtl'),'newmtl crate\nKd 1.0 1.0 1.0\nmap_Kd crate.png\n');
 await writeFile(resolve(srcDir,'crate.obj'),[
  'mtllib crate.mtl','usemtl crate',
  'vt 0 0','vt 1 0','vt 1 1','vt 0 1',
  boxObjPart('crate_box',0,0.6,0,0.7,0.6,0.7,0),
 ].join('\n')+'\n');

 const prepped=await prepAssets({
  workspaceRoot:root,
  items:[
   {filePath:'kit/kit.obj',outputPrefix:'turret_kit',maxTextureSide:128,rights:'Test fixture'},
   {filePath:'kit/crate.obj',outputPrefix:'crate_kit',maxTextureSide:128,rights:'Test fixture'},
  ],
 });
 assert.equal(prepped.outputs.length,2);

 const store=new ProjectStore(resolve(root,'.tora/store'),{workspaceRoot:root});
 const service=new NativeService(store,new EditorState(store));
 service.qaRunner=async()=>({ok:true,blockers:[],warnings:[]});
 const id='model3d-runtime-proof';
 const created=await service.create({id,name:'Model 3D Runtime Proof'});
 const uploaded=await service.uploadBatch(id,{
  expected:{revisionId:created.revisionId,contentHash:created.contentHash},
  assets:[
   {id:'turret_kit',mime:'model/gltf-binary',rights:'Test fixture'},
   {id:'crate_kit',mime:'model/gltf-binary',rights:'Test fixture'},
  ],
 },{workspaceRoot:root,filePaths:prepped.outputs.map(o=>o.filePath)});
 assert.equal(uploaded.assets.length,2);

 await commit(service,id,[
  {kind:'putVariable',variable:{id:'hits',label:'Hits',type:'number',initial:0}},
  {kind:'putVariable',variable:{id:'swaps',label:'Swaps',type:'number',initial:0}},
  {kind:'createComponent',component:{
   id:'stage',contract:'native.stage3d.v1',sceneId:'scene.play',order:-10,
   parameters:{width:390,height:700,skyColor:'#1d2b3a',toneMapping:'aces',shadowsEnabled:true,envIntensity:0.9,cameraX:0,cameraY:3.2,cameraZ:7.5,lookAtX:0,lookAtY:1.0,lookAtZ:0,cameraFov:48,introLift:0},
  }},
  {kind:'createComponent',component:{
   id:'part_base',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',
   parameters:{primitive:'model',subNode:'turret_base',pivotMode:'bottom-center',normalizeSize:2.0,x:-1.5,y:0,z:0,castShadow:true,receiveShadow:true},
   assetSlots:[{slotId:'source',assetId:'turret_kit'}],
  }},
  {kind:'createComponent',component:{
   id:'part_barrel',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',
   parameters:{primitive:'model',subNode:'turret_barrel',pivotMode:'center',normalizeSize:1.8,x:1.5,y:1.0,z:0,tintColor:'#ffe082',castShadow:true},
   assetSlots:[{slotId:'source',assetId:'turret_kit'}],
  }},
  {kind:'createComponent',component:{
   id:'swap_prop',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',
   parameters:{primitive:'model',pivotMode:'bottom-center',normalizeSize:2.4,x:0,y:0,z:1.2},
   assetSlots:[{slotId:'source',assetId:'turret_kit'}],
  }},
  {kind:'createComponent',component:{
   id:'enemy_proto',contract:'native.mesh3d.v1',sceneId:'scene.play',parentId:'stage',prototype:true,
   parameters:{primitive:'model',subNode:'turret_barrel',pivotMode:'center',normalizeSize:1.6,x:0,y:1.6,z:-2},
   assetSlots:[{slotId:'source',assetId:'turret_kit'}],
  }},
  {kind:'putBehavior',behavior:{id:'enemy.state',componentId:'enemy_proto',kind:'instance-state',parameters:{hp:1,maxHp:1,value:1,tag:'enemy',team:'enemy'}}},
  {kind:'putBehavior',behavior:{id:'fps',componentId:'stage',kind:'fps-controller-3d',parameters:{x:0,y:1.6,z:6,yaw:0,pitch:0,moveSpeed:0,lookSensitivity:0.008,lookMode:'none'}}},
  {kind:'createComponent',component:{
   id:'swap_btn',contract:'native.button.v1',sceneId:'scene.play',transform:[1,0,0,1,20,600],
   parameters:{width:160,height:64,fill:'#3b82f6'},
  }},
  {kind:'createComponent',component:{
   id:'fire_btn',contract:'native.button.v1',sceneId:'scene.play',transform:[1,0,0,1,210,600],
   parameters:{width:160,height:64,fill:'#ef4444'},
  }},
  {kind:'putBinding',binding:{
   id:'spawn_enemy',event:{kind:'sceneEnter',sceneId:'scene.play'},
   actions:[{kind:'spawnAt3d',prototypeId:'enemy_proto',x:0,y:1.6,z:-2,count:1}],
  }},
  {kind:'putBinding',binding:{
   id:'do_swap',event:{kind:'click',componentId:'swap_btn'},
   actions:[
    {kind:'setAsset',componentId:'swap_prop',slotId:'source',assetId:'crate_kit'},
    {kind:'add',variableId:'swaps',value:1},
   ],
  }},
  {kind:'putBinding',binding:{
   id:'do_fire',event:{kind:'click',componentId:'fire_btn'},
   actions:[{kind:'raycast3d',stageId:'stage',mode:'crosshair',maxDistance:40,targetTeam:'enemy'}],
  }},
  {kind:'putBinding',binding:{
   id:'on_hit',event:{kind:'raycastHit3d',componentId:'enemy_proto'},
   actions:[{kind:'add',variableId:'hits',value:1}],
  }},
 ]);

 const head=await service.read(id);
 const exported=await service.export(id,{revisionId:head.revisionId,target:'standalone-browser-draft'});

 // Static preflight check: valid project passes 3D checks, bogus subNode triggers blocker
 const embeddedProject=JSON.parse(exported.html.match(/<script\b[^>]*\bid=["']project["'][^>]*>([\s\S]*?)<\/script>/i)[1]);
 const staticOk=await runStaticPreflight(embeddedProject);
 assert.equal(staticOk.blockers.filter(b=>b.defectKind.startsWith('model-')).length,0,JSON.stringify(staticOk.blockers));
 const brokenProject=JSON.parse(JSON.stringify(embeddedProject));
 brokenProject.components.find(c=>c.id==='part_base').parameters.subNode='nonexistent_node';
 const staticBad=await runStaticPreflight(brokenProject);
 assert.ok(staticBad.blockers.some(b=>b.defectKind==='model-subnode-missing'),JSON.stringify(staticBad.blockers));

 // Real Playwright Chromium WebGL2 render under strict CSP (no fetch, no blob:, no external requests)
 const browser=await chromium.launch({headless:true});
 t.after(()=>browser.close());
 const context=await browser.newContext({viewport:{width:390,height:700}});
 const page=await context.newPage();
 const pageErrors=[],consoleErrors=[],externalRequests=[];
 page.on('pageerror',err=>pageErrors.push(err.message));
 page.on('console',msg=>{if(msg.type()==='error')consoleErrors.push(msg.text());});
 await context.route('**/*',route=>{
  const reqUrl=route.request().url();
  if(reqUrl==='http://tora.local/playable.html'){
   return route.fulfill({
    status:200,
    contentType:'text/html; charset=utf-8',
    headers:{'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;"},
    body:exported.html,
   });
  }
  externalRequests.push(reqUrl);
  return route.abort();
 });

 await page.goto('http://tora.local/playable.html',{waitUntil:'load'});
 await page.waitForFunction(()=>globalThis.toraRuntime&&(globalThis.toraRuntime.state()?.model3d?.texturesPending??0)===0,{timeout:10000});
 await page.evaluate(()=>new Promise(r=>globalThis.requestAnimationFrame(()=>globalThis.requestAnimationFrame(r))));

 const initialState=await page.evaluate(()=>globalThis.toraRuntime.state());
 assert.equal(initialState.model3d.texturesPending,0);
 assert.equal(initialState.model3d.textureErrors,0);
 assert.equal(initialState.instances.length,1,'spawnAt3d should spawn the GLB prototype');
 assert.deepEqual(initialState.diagnostics,[]);

 // Confirm rendered WebGL2 frame has distinct non-background pixels in the 3D viewport center
 const beforePng=await page.screenshot({type:'png'});
 const uniqueColors=await page.evaluate(()=>{
  const c=globalThis.document.querySelector('canvas');
  const ctx=c.getContext('2d');
  const data=ctx.getImageData(0,0,c.width,Math.floor(c.height*0.75)).data;
  const set=new Set();
  for(let i=0;i<data.length;i+=16)set.add(`${data[i]>>3},${data[i+1]>>3},${data[i+2]>>3}`);
  return set.size;
 });
 assert.ok(uniqueColors>=8,`expected shaded textured 3D pixels, got only ${uniqueColors} quantized colors`);

 // Click swap button -> setAsset swaps GLB source at runtime and changes canvas output
 await page.mouse.click(100,632);
 await page.waitForFunction(()=>globalThis.toraRuntime.state().variables.swaps===1&&globalThis.toraRuntime.state().model3d.texturesPending===0,{timeout:5000});
 await page.evaluate(()=>new Promise(r=>globalThis.requestAnimationFrame(()=>globalThis.requestAnimationFrame(r))));
 const afterSwapPng=await page.screenshot({type:'png'});
 assert.notEqual(Buffer.compare(beforePng,afterSwapPng),0,'setAsset GLB swap must visibly update rendered canvas');

 // Click fire button -> raycast3d hits spawned GLB prototype
 await page.mouse.click(290,632);
 await page.waitForFunction(()=>globalThis.toraRuntime.state().variables.hits===1,{timeout:5000});

 assert.deepEqual(externalRequests,[],'strict CSP must make zero external or blob requests');
 assert.deepEqual(pageErrors,[],'zero pageerror expected');
 assert.deepEqual(consoleErrors,[],'zero console errors expected');
});
