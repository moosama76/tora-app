import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {emptyProject,applyOperations} from '../../scripts/lean/native/document.mjs';
import {mountNative,layoutStandardText} from '../../scripts/lean/native/runtime.mjs';
import {settleFrame} from '../../scripts/lean/native/qa/browser-session.mjs';

const behavior=(id,componentId,kind,parameters)=>({kind:'putBehavior',behavior:{id,componentId,kind,parameters}});
const variable=(id,initial=0)=>({kind:'putVariable',variable:{id,label:id,type:'number',initial}});
function harness(operations,{globals={},assetData={}}={}){
 const prior=new Map(),set=(key,value)=>{prior.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});};
 let callback;
 set('requestAnimationFrame',fn=>{callback=fn;return 1;});set('cancelAnimationFrame',()=>{});
 set('document',{hidden:false,fonts:{ready:Promise.resolve(),add(){}},addEventListener(){},removeEventListener(){}});
 set('devicePixelRatio',1);
 for(const [key,value]of Object.entries(globals))set(key,value);
 const listeners=new Map(),fontAssignments=[];
 const ctx=new Proxy({globalAlpha:1,measureText:value=>({width:String(value).length*8}),fillText(){fontAssignments.push(ctx.font);}},{get:(target,key)=>key in target?target[key]:()=>{},set:(target,key,value)=>{target[key]=value;return true;}});
 const canvas={clientWidth:390,clientHeight:700,getContext:()=>ctx,addEventListener(type,listener){listeners.set(type,listener);},removeEventListener(type){listeners.delete(type);},setPointerCapture(){},releasePointerCapture(){},hasPointerCapture(){return false;},getBoundingClientRect(){return {left:0,top:0,width:this.clientWidth,height:this.clientHeight};}};
 const project=applyOperations(emptyProject({id:'deferred-runtime',name:'Deferred runtime'}),operations).project;
 for(const asset of project.assets)if(Object.hasOwn(assetData,asset.id))asset.data=assetData[asset.id];
 const runtime=mountNative(project,canvas);
 let now=100;
 return {runtime,fontAssignments,advance(seconds){for(let elapsed=0;elapsed<seconds*1000;elapsed+=1000/60){now+=1000/60;callback(now);}},event(type,x,y,pointerId=1){listeners.get(type)?.({clientX:x,clientY:y,pointerId,isTrusted:true});},close(){runtime.destroy();for(const [key,descriptor]of prior)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}};
}

test('embedded fonts decode synchronously, repaint, compose fallbacks, and inherit the parent button slot',async()=>{
 const faces=[];
 class FontFace{
  constructor(name,buffer){this.name=name;this.buffer=buffer;faces.push(this);}
  load(){return Promise.resolve(this);}
 }
 const added=[],fontData=Buffer.from([1,2,3,4]).toString('base64'),hash='sha256:'+'a'.repeat(64);
 const h=harness([
  {kind:'registerAsset',asset:{id:'font.brand',hash,mime:'font/woff2',bytes:4,rights:'Test font'}},
  {kind:'createComponent',component:{id:'cta',contract:'native.button.v1',assetSlots:[{slotId:'font',assetId:'font.brand'}]}},
  {kind:'createComponent',component:{id:'cta.label',contract:'native.text.v1',parentId:'cta',parameters:{text:'GO',fontFamily:'sans-serif'}}},
 ],{assetData:{'font.brand':fontData},globals:{FontFace,document:{hidden:false,fonts:{ready:Promise.resolve(),add(face){added.push(face);}},addEventListener(){},removeEventListener(){}}}});
 await Promise.resolve();
 assert.equal(faces.length,1);assert.equal(faces[0].name,'tora-font-font-brand');assert.deepEqual([...new Uint8Array(faces[0].buffer)],[1,2,3,4]);assert.deepEqual(added,faces);
 assert.ok(h.fontAssignments.some(font=>font.includes('"tora-font-font-brand", sans-serif')));
 const metrics=layoutStandardText({measureText:value=>({width:String(value).length*8})},'GO',{fontSize:20,fontWeight:700,fontFamily:'sans-serif',fontFaceName:'tora-font-font-brand',width:100,height:40});
 assert.equal(metrics.fontSize,20);h.close();
});

test('merge grid performs real pointer merge and swap while animation sequences complete and reset cleanly',()=>{
 const operations=[
  variable('score'),variable('highest'),variable('occupied'),variable('complete'),
  {kind:'createComponent',component:{id:'board',contract:'native.group.v1',transform:[1,0,0,1,20,20],parameters:{width:200,height:150}}},
  {kind:'createComponent',component:{id:'tier.one',contract:'native.rectangle.v1',prototype:true,parameters:{width:40,height:40}}},
  {kind:'createComponent',component:{id:'tier.two',contract:'native.rectangle.v1',prototype:true,parameters:{width:40,height:40}}},
  {kind:'createComponent',component:{id:'actor',contract:'native.rectangle.v1'}},
  behavior('board.grid','board','merge-grid',{rows:2,columns:2,cellWidth:60,cellHeight:50,gapPx:4,maxTier:2,tierPrototypeIds:['tier.one','tier.two'],scoreVariableId:'score',highestTierVariableId:'highest',occupiedCountVariableId:'occupied'}),
  behavior('actor.sequence','actor','animation-sequence',{steps:[{property:'x',from:0,to:10,seconds:.1,easing:'linear'},{property:'opacity',to:1,seconds:.1,fromCurrent:true}],loop:false}),
  {kind:'putEvent',event:{id:'ev.enter',kind:'sceneEnter',sceneId:'scene.play'}},
  {kind:'putEvent',event:{id:'ev.merge',kind:'gridMerge',behaviorId:'board.grid'}},
  {kind:'putEvent',event:{id:'ev.max',kind:'gridMaxTier',behaviorId:'board.grid'}},
  {kind:'putEvent',event:{id:'ev.done',kind:'animationComplete',behaviorId:'actor.sequence'}},
  {kind:'putBinding',binding:{id:'bind.initial',eventId:'ev.enter',actions:[{kind:'spawnInGrid',behaviorId:'board.grid',tier:1},{kind:'spawnInGrid',behaviorId:'board.grid',tier:1}]}},
  {kind:'putBinding',binding:{id:'bind.again',eventId:'ev.merge',actions:[{kind:'spawnInGrid',behaviorId:'board.grid',tier:1}]}},
  {kind:'putBinding',binding:{id:'bind.animate',eventId:'ev.max',actions:[{kind:'animate',behaviorId:'actor.sequence'}]}},
  {kind:'putBinding',binding:{id:'bind.complete',eventId:'ev.done',actions:[{kind:'add',variableId:'complete',value:1}]}},
 ];
 const h=harness(operations);
 try{
  h.event('pointerdown',1,1);h.event('pointerup',1,1);
  let grid=h.runtime.state().grids['board.grid'];assert.equal(grid.occupiedCount,2);
  h.event('pointerdown',50,45);h.event('pointermove',114,45);h.event('pointerup',114,45);h.advance(.25);
  grid=h.runtime.state().grids['board.grid'];assert.equal(grid.cells.filter(Boolean).length,2);assert.equal(grid.highestTier,2);assert.equal(h.runtime.state().variables.score,2);assert.equal(h.runtime.state().variables.complete,1);
  assert.equal(h.runtime.state().animations,0);assert.equal(h.runtime.state().components.actor.transform[4],10);
  const lower=grid.cells.find(tile=>tile?.tier===1),higher=grid.cells.find(tile=>tile?.tier===2),point=tile=>({x:20+tile.column*64+30,y:20+tile.row*54+25});
  h.event('pointerdown',point(lower).x,point(lower).y);h.event('pointermove',point(higher).x,point(higher).y);h.event('pointerup',point(higher).x,point(higher).y);h.advance(.25);
  grid=h.runtime.state().grids['board.grid'];assert.equal(grid.cells[lower.index].tier,2);assert.equal(grid.cells[higher.index].tier,1);
  assert.ok(h.runtime.state().instances.every(instance=>Object.values(instance).every(value=>typeof value!=='number'||Number.isFinite(value))));
  h.runtime.restart();assert.equal(h.runtime.state().grids['board.grid'].occupiedCount,0);assert.equal(h.runtime.state().animations,0);
 }finally{h.close();}
});

test('lane runner accepts drag input, crosses and hides gates, uploads crowd poses, and resets',()=>{
 const operations=[
  variable('count',1),variable('progress'),variable('lane',1),
  {kind:'createComponent',component:{id:'stage',contract:'native.stage3d.v1',parameters:{followTargetId:'player'}}},
  {kind:'createComponent',component:{id:'player',contract:'native.mesh3d.v1',parentId:'stage',parameters:{primitive:'box'}}},
  {kind:'createComponent',component:{id:'gate.add',contract:'native.mesh3d.v1',parentId:'stage',parameters:{primitive:'box',z:-2}}},
  behavior('stage.runner','stage','lane-runner-3d',{speed:10,trackLength:20,trackHalfWidth:3,controlMode:'drag-x',laneCount:3,lateralSpeed:20,dragSensitivity:.01,cameraOffsetX:0,cameraOffsetY:6,cameraOffsetZ:9,lookAheadZ:-10,progressVariableId:'progress',laneVariableId:'lane',finishZ:-20}),
  behavior('player.crowd','player','crowd-swarm-3d',{countVariableId:'count',maxVisualUnits:4,spacing:1,bobAmplitude:.1,bobFrequency:2,formation:'grid'}),
  behavior('gate.add.rules','gate.add','gate-3d',{op:'add',value:4,targetVariableId:'count',width:2,hideOnPass:true}),
 ];
 const h=harness(operations);
 try{
  h.event('pointerdown',100,200);h.event('pointermove',140,200);h.event('pointerup',140,200);h.advance(.3);
  let state=h.runtime.state();assert.equal(state.variables.count,5);assert.equal(state.physics3d.gates['gate.add'].passed,true);assert.equal(state.components['gate.add'].parameters.visible,false);assert.equal(state.physics3d.crowdSwarms['player.crowd'].instances.length,4);assert.ok(state.physics3d.laneRunner.stage.x>0);
  h.runtime.restart();state=h.runtime.state();assert.equal(state.variables.count,1);assert.equal(state.physics3d.laneRunner.stage.z,0);assert.equal(state.physics3d.gates['gate.add'].enabled,true);assert.equal(state.components['gate.add']?.parameters?.visible??true,true);
 }finally{h.close();}
});

test('Creative QA font settling returns even when document.fonts.ready never resolves',async()=>{
 const priorDoc=Object.getOwnPropertyDescriptor(globalThis,'document');
 const priorRaf=Object.getOwnPropertyDescriptor(globalThis,'requestAnimationFrame');
 const priorTimeout=Object.getOwnPropertyDescriptor(globalThis,'setTimeout');
 Object.defineProperty(globalThis,'document',{value:{fonts:{ready:new Promise(()=>{})}},configurable:true,writable:true});
 Object.defineProperty(globalThis,'requestAnimationFrame',{value:fn=>{fn(0);return 1;},configurable:true,writable:true});
 Object.defineProperty(globalThis,'setTimeout',{value:fn=>{fn();return 1;},configurable:true,writable:true});
 try{
  const page={waitForFunction:async()=>{},evaluate:async callback=>callback()};
  await settleFrame(page);
 }finally{
  if(priorDoc)Object.defineProperty(globalThis,'document',priorDoc);else delete globalThis.document;
  if(priorRaf)Object.defineProperty(globalThis,'requestAnimationFrame',priorRaf);else delete globalThis.requestAnimationFrame;
  if(priorTimeout)Object.defineProperty(globalThis,'setTimeout',priorTimeout);else delete globalThis.setTimeout;
 }
});
