import test from 'node:test';
import assert from 'node:assert/strict';
import {mountNative} from '../../scripts/lean/native/runtime.mjs';
import {emptyProject,applyOperations} from '../../scripts/lean/native/document.mjs';
import {computeJoystickVector} from '../../scripts/lean/native/interaction-gestures.mjs';
import {resolveWallSlide3d} from '../../scripts/lean/native/physics-3d.mjs';

function harness(operations){
 const prior=new Map(),set=(key,value)=>{prior.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});};
 let callback;set('requestAnimationFrame',fn=>{callback=fn;return 1;});set('cancelAnimationFrame',()=>{});set('document',{hidden:false,addEventListener(){},removeEventListener(){},createElement(){return {width:1,height:1,getContext:()=>null,addEventListener(){},removeEventListener(){}};}});set('devicePixelRatio',1);
 const listeners=new Map(),ctx=new Proxy({globalAlpha:1,measureText:text=>({width:String(text).length*10})},{get:(o,k)=>k in o?o[k]:()=>{}});
 const canvas={clientWidth:390,clientHeight:700,getContext:()=>ctx,addEventListener(type,listener){listeners.set(type,listener);},removeEventListener(type){listeners.delete(type);},setPointerCapture(){},releasePointerCapture(){},hasPointerCapture(){return false;},getBoundingClientRect(){return {left:0,top:0,width:390,height:700};}};
 const {project}=applyOperations(emptyProject({id:'fps-joystick-test',name:'FPS Joystick Test'}),operations),runtime=mountNative(project,canvas);let now=100;
 return {
  runtime,
  advance(seconds){for(let n=0;n<Math.ceil(seconds*60);n++){now+=1000/60;callback(now);}},
  event(type,x,y,pointerId=1,isPrimary=pointerId===1){listeners.get(type)?.({clientX:x,clientY:y,pointerId,isPrimary,isTrusted:true,button:0});},
  close(){runtime.destroy();for(const [key,descriptor]of prior)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];},
 };
}
const comp=(id,contract,parameters={},extra={})=>({kind:'createComponent',component:{id,contract,parameters,...extra}});
const behavior=(id,componentId,kind,parameters)=>({kind:'putBehavior',behavior:{id,componentId,kind,parameters}});
const binding=(id,event,actions,condition)=>({kind:'putBinding',binding:{id,event,actions,...(condition?{condition}:{})}});
const variable=(id,initial=0)=>({kind:'putVariable',variable:{id,label:id,type:'number',initial}});

test('computeJoystickVector applies deadzone, clamps to radius, and resolves wall sliding',()=>{
 const inside=computeJoystickVector({x:100,y:100},{x:104,y:100},50,.12);
 assert.equal(inside.magnitude,0);assert.equal(inside.nx,0);assert.equal(inside.ny,0);
 const full=computeJoystickVector({x:100,y:100},{x:220,y:100},50,.12);
 assert.equal(full.magnitude,1);assert.equal(full.nx,1);assert.equal(full.ny,0);assert.equal(full.knobX,150);
 const slid=resolveWallSlide3d(0,.2,.5,[{x:0,z:0,hx:1,hz:.5,angle:0}],10,10);
 assert.ok(slid.z>=.99,JSON.stringify(slid));
 const clamped=resolveWallSlide3d(25,-25,.5,[],10,10);
 assert.equal(clamped.x,9.5);assert.equal(clamped.z,-9.5);
});

test('2D virtual joystick writes axis variables, drives a 2D target, and resets on release and restart',()=>{
 const h=harness([
  variable('jx'),variable('jy'),variable('jmag'),variable('starts'),variable('ends'),
  comp('pad','native.group.v1',{width:140,height:140},{transform:[1,0,0,1,20,520]}),
  comp('hero','native.rectangle.v1',{width:40,height:40},{transform:[1,0,0,1,175,330]}),
  behavior('pad.stick','pad','virtual-joystick',{mode:'fixed',radiusPx:50,deadZone:.1,axisXVariableId:'jx',axisYVariableId:'jy',magnitudeVariableId:'jmag',moveComponentId:'hero',moveSpeed:200,orientToMove:true}),
  binding('start',{kind:'joystickStart',componentId:'pad'},[{kind:'add',variableId:'starts',value:1}]),
  binding('end',{kind:'joystickEnd',componentId:'pad'},[{kind:'add',variableId:'ends',value:1}]),
 ]);
 try{
  h.event('pointerdown',90,590,1,true);h.event('pointermove',140,590,1,true);h.advance(.25);
  let st=h.runtime.state();
  assert.equal(st.variables.starts,1);assert.equal(st.variables.jx,1);assert.equal(st.variables.jmag,1);
  assert.ok(st.components.hero.transform[4]>210,JSON.stringify(st.components.hero));
  h.event('pointerup',140,590,1,true);
  st=h.runtime.state();assert.equal(st.variables.ends,1);assert.equal(st.variables.jx,0);assert.equal(st.variables.jmag,0);
  h.runtime.restart();assert.equal(h.runtime.state().variables.starts,0);assert.deepEqual(h.runtime.state().diagnostics,[]);
 }finally{h.close();}
});

test('FPS 3D supports simultaneous joystick movement, drag-look, wall collision, steer-3d, spawnAt3d, and raycast3d hits/occlusion',()=>{
 const h=harness([
  variable('kills'),variable('hits'),variable('misses'),
  comp('stage','native.stage3d.v1',{width:390,height:700,cameraFov:66,landscapeCameraFov:52,introLift:0},{order:-10}),
  comp('pillar','native.mesh3d.v1',{primitive:'box',x:0,y:1.5,z:2,sx:2,sy:3,sz:1,color:'#445566'},{parentId:'stage'}),
  behavior('pillar.phys','pillar','physics-3d',{mode:'static',radius:.5,hx:1,hz:.5,angle:0,friction:1,restitution:.5,maxSpeed:1,boundsX:12,boundsZ:12,ramp:false,restSpeed:.1,restDelaySeconds:.25}),
  comp('gun','native.mesh3d.v1',{primitive:'box',x:0,y:0,z:-.5,sx:.3,sy:.3,sz:.5,attachToCamera:true,color:'#222222'},{parentId:'stage'}),
  comp('bot','native.mesh3d.v1',{primitive:'group',x:0,y:1.5,z:-4},{parentId:'stage',prototype:true}),
  comp('bot.body','native.mesh3d.v1',{primitive:'box',x:0,y:0,z:0,sx:1.4,sy:1.4,sz:1.4,color:'#ef5b4c'},{parentId:'bot'}),
  behavior('bot.state','bot','instance-state',{hp:2,maxHp:2,value:1,tag:'bot',team:'enemy'}),
  behavior('bot.steer','bot','steer-3d',{mode:'chase-camera',speed:2,stopDistance:2.5,faceCamera:true,boundsX:12,boundsZ:12}),
  comp('joy','native.group.v1',{width:130,height:130},{transform:[1,0,0,1,20,520]}),
  behavior('joy.stick','joy','virtual-joystick',{mode:'fixed',radiusPx:50,deadZone:.1}),
  behavior('fps','stage','fps-controller-3d',{x:0,y:1.6,z:6,yaw:0,pitch:0,minPitch:-.6,maxPitch:.6,moveSpeed:5,lookSensitivity:.01,playerRadius:.5,boundsX:10,boundsZ:10,joystickBehaviorId:'joy.stick',lookMode:'drag'}),
  comp('fire','native.button.v1',{width:120,height:60},{transform:[1,0,0,1,240,560]}),
  binding('spawn',{kind:'sceneEnter',sceneId:'scene.play'},[{kind:'spawnAt3d',prototypeId:'bot',x:0,y:1.5,z:-4,count:1}]),
  binding('shoot',{kind:'click',componentId:'fire'},[{kind:'raycast3d',stageId:'stage',mode:'crosshair',maxDistance:50,targetTeam:'enemy'}]),
  binding('hit',{kind:'raycastHit3d',componentId:'bot'},[{kind:'add',variableId:'hits',value:1},{kind:'modifyInstanceState',target:'self',componentId:'bot',field:'hp',op:'sub',value:1}]),
  binding('miss',{kind:'raycastMiss3d',componentId:'stage'},[{kind:'add',variableId:'misses',value:1}]),
  binding('kill',{kind:'instanceDepleted',componentId:'bot'},[{kind:'add',variableId:'kills',value:1},{kind:'despawn',target:'self'}]),
 ]);
 try{
  h.advance(.05);
  assert.equal(h.runtime.state().instances.length,1);
  // 1. Enemy at (0,1.5,-4) is occluded by pillar at (0,1.5,2) -> shot must MISS (also ignores camera-attached gun!)
  h.event('pointerdown',300,590,1,true);h.event('pointerup',300,590,1,true);
  assert.equal(h.runtime.state().variables.hits,0);
  assert.equal(h.runtime.state().variables.misses,1);

  // 2. Multi-touch: hold pointer 1 on joystick (strafe right past pillar) + pointer 2 drag-look slightly left + pointer 3 tap FIRE!
  h.event('pointerdown',85,585,1,true);h.event('pointermove',135,585,1,true);
  h.advance(.6); // strafe right ~3m -> x ~ 3.0, clear of pillar (hx=1)
  const afterMove=h.runtime.state();
  assert.ok(afterMove.physics3d.fps.stage.x>2.2,JSON.stringify(afterMove.physics3d.fps));
  assert.equal(afterMove.input.joysticks['joy.stick'].active,true);

  // Drag look with secondary pointer 2 while joystick pointer 1 stays held
  h.event('pointerdown',280,240,2,false);h.event('pointermove',230,240,2,false); // dx=-50 -> yaw += 0.5 rad (look left toward enemy!)
  assert.ok(h.runtime.state().physics3d.fps.stage.yaw>.45);
  assert.equal(h.runtime.state().input.joysticks['joy.stick'].active,true);
  h.event('pointerup',230,240,2,false);
  h.event('pointerup',135,585,1,true);
  assert.equal(h.runtime.state().input.joysticks['joy.stick'].active,false);

  // Align camera straight at the steered enemy and fire two hits to deplete HP -> despawn!
  const botId=h.runtime.state().instances[0].id;
  const botPos=h.runtime.state().components[botId]?.parameters;
  assert.ok(botPos&&botPos.z>-4,'steer-3d should have moved bot toward player: '+JSON.stringify(botPos));
  // Aim directly at bot by steering yaw via look drag
  const fpsNow=h.runtime.state().physics3d.fps.stage;
  const desiredYaw=Math.atan2(-(botPos.x-fpsNow.x),-(botPos.z-fpsNow.z));
  const dx=(fpsNow.yaw-desiredYaw)/.01;
  h.event('pointerdown',200,200,3,false);h.event('pointermove',200+dx,200,3,false);h.event('pointerup',200+dx,200,3,false);

  h.event('pointerdown',300,590,4,false);h.event('pointerup',300,590,4,false);
  assert.equal(h.runtime.state().variables.hits,1);
  assert.equal(h.runtime.state().instances.length,1);
  h.event('pointerdown',300,590,5,false);h.event('pointerup',300,590,5,false);
  assert.equal(h.runtime.state().variables.hits,2);
  assert.equal(h.runtime.state().variables.kills,1);
  assert.equal(h.runtime.state().instances.length,0);
  // Next shot misses now that drone is despawned
  h.event('pointerdown',300,590,6,false);h.event('pointerup',300,590,6,false);
  assert.equal(h.runtime.state().variables.misses,2);
  assert.deepEqual(h.runtime.state().diagnostics,[]);
 }finally{h.close();}
});

test('stationary FPS uses direct 1:1 delta aim joystick (bounded to forward arc) and stops when held still',()=>{
 const h=harness([
  variable('hits'),
  comp('stage','native.stage3d.v1',{width:390,height:700,cameraFov:75,landscapeCameraFov:52,introLift:0},{order:-10}),
  comp('target','native.mesh3d.v1',{primitive:'box',x:4,y:1.6,z:2,sx:1.5,sy:1.5,sz:1.5,color:'#ef5b4c'},{parentId:'stage'}),
  behavior('target.state','target','instance-state',{hp:1,maxHp:1,value:1,tag:'drone',team:'enemy'}),
  comp('joy','native.group.v1',{width:150,height:150},{transform:[1,0,0,1,20,510]}),
  behavior('joy.stick','joy','virtual-joystick',{mode:'fixed',radiusPx:54,deadZone:0}),
  behavior('fps','stage','fps-controller-3d',{x:0,y:1.6,z:6,yaw:0,pitch:0,minYaw:-.9,maxYaw:.9,minPitch:-.5,maxPitch:.5,moveSpeed:0,lookSensitivity:.01,aimJoystickBehaviorId:'joy.stick',aimMode:'delta',lookMode:'none'}),
  comp('fire','native.button.v1',{width:120,height:60},{transform:[1,0,0,1,240,560]}),
  binding('shoot',{kind:'click',componentId:'fire'},[{kind:'raycast3d',stageId:'stage',mode:'crosshair',maxDistance:50,targetTeam:'enemy'}]),
  binding('hit',{kind:'raycastHit3d',componentId:'target'},[{kind:'add',variableId:'hits',value:1}]),
 ]);
 try{
  // Drag right by 78.5px at 0.01 rad/px -> exact -PI/4 yaw onto target at (+4, 1.6, +2)
  h.event('pointerdown',95,585,1,true);h.event('pointermove',173.5,585,1,true);
  const afterDrag=h.runtime.state().physics3d.fps.stage;
  assert.equal(afterDrag.x,0);assert.equal(afterDrag.y,1.6);assert.equal(afterDrag.z,6);
  assert.ok(Math.abs(afterDrag.yaw+Math.PI/4)<.01,JSON.stringify(afterDrag));
  // Holding still for 0.5s MUST NOT drift or keep spinning!
  h.advance(.5);
  assert.equal(h.runtime.state().physics3d.fps.stage.yaw,afterDrag.yaw);
  // Fire with pointer 2 while still holding aim joystick -> scores HIT!
  h.event('pointerdown',300,590,2,false);h.event('pointerup',300,590,2,false);
  assert.equal(h.runtime.state().variables.hits,1);
  // Large rightward drag clamps cleanly to minYaw (-0.9) and upward drag clamps to maxPitch (+0.5)
  h.event('pointermove',400,400,1,true);
  assert.equal(h.runtime.state().physics3d.fps.stage.yaw,-.9);
  assert.equal(h.runtime.state().physics3d.fps.stage.pitch,.5);
  // Releasing keeps aim right where player left it
  h.event('pointerup',400,400,1,true);
  assert.equal(h.runtime.state().physics3d.fps.stage.yaw,-.9);
  assert.equal(h.runtime.state().physics3d.fps.stage.z,6);
 }finally{h.close();}
});

test('spawnAt3d fromTeam/fromComponentId spawns projectiles from live visible enemy gun barrels only and homes in 3D',()=>{
 const h=harness([
  comp('stage','native.stage3d.v1',{width:390,height:700,cameraFov:70,landscapeCameraFov:52,introLift:0},{order:-10}),
  behavior('fps','stage','fps-controller-3d',{x:0,y:1.6,z:6,yaw:0,pitch:0,moveSpeed:0,lookSensitivity:.01,lookMode:'none'}),
  comp('bot','native.mesh3d.v1',{primitive:'group',x:3,y:3.2,z:-4},{parentId:'stage'}),
  behavior('bot.state','bot','instance-state',{hp:2,maxHp:2,value:1,tag:'bot',team:'enemy'}),
  behavior('bot.steer','bot','steer-3d',{mode:'chase-camera',speed:2,stopDistance:2.5,faceCamera:true,boundsX:12,boundsZ:12}),
  comp('bolt','native.mesh3d.v1',{primitive:'sphere',x:0,y:0,z:0,sx:.2,sy:.2,sz:.6,color:'#ff2e63',unlit:true},{parentId:'stage',prototype:true}),
  behavior('bolt.steer','bolt','steer-3d',{mode:'chase-camera',speed:8,stopDistance:.2,faceCamera:true,boundsX:14,boundsZ:14}),
  comp('trigger','native.button.v1',{width:80,height:40},{transform:[1,0,0,1,10,10]}),
  comp('hide','native.button.v1',{width:80,height:40},{transform:[1,0,0,1,100,10]}),
  binding('fire.bolt',{kind:'click',componentId:'trigger'},[{kind:'spawnAt3d',prototypeId:'bolt',fromTeam:'enemy',offsetX:.5,offsetY:0,offsetZ:.4,count:1}]),
  binding('hide.bot',{kind:'click',componentId:'hide'},[{kind:'setComponent',componentId:'bot',key:'visible',value:false}]),
 ]);
 try{
  // Advance so steer-3d moves the bot and rotates it toward the camera
  h.advance(.5);
  const botPose=h.runtime.state().components.bot.parameters;
  // Trigger enemy shot -> bolt must spawn at bot's exact yaw-rotated gun barrel, NOT at origin or random coords!
  h.event('pointerdown',50,30,1,true);h.event('pointerup',50,30,1,true);
  const st1=h.runtime.state();
  assert.equal(st1.instances.length,1);
  const boltId=st1.instances[0].id;
  // Advance 1 tick so bolt moves along true 3D path from bot gun toward camera (y must descend from 3.2 toward 1.6!)
  const expectedX=botPose.x+.5*Math.cos(botPose.ry)+.4*Math.sin(botPose.ry);
  const expectedZ=botPose.z-.5*Math.sin(botPose.ry)+.4*Math.cos(botPose.ry);
  h.advance(.05);
  const boltAfter=h.runtime.state().components[boltId].parameters;
  assert.ok(Math.hypot(boltAfter.x-expectedX,boltAfter.z-expectedZ)<.6,`bolt should start from live bot barrel (${expectedX.toFixed(2)},${expectedZ.toFixed(2)}), got (${boltAfter.x.toFixed(2)},${boltAfter.z.toFixed(2)})`);
  assert.ok(boltAfter.y<3.2&&boltAfter.y>2.6,`homing bolt should descend in 3D from elevated bot y=3.2 toward camera, got y=${boltAfter.y}`);
  // Hide/kill bot -> subsequent enemy fire MUST NOT spawn any phantom bolt!
  h.event('pointerdown',140,30,2,true);h.event('pointerup',140,30,2,true);
  h.event('pointerdown',50,30,3,true);h.event('pointerup',50,30,3,true);
  assert.equal(h.runtime.state().instances.length,1,'hidden/dead enemy must never spawn phantom projectiles');
  assert.deepEqual(h.runtime.state().diagnostics,[]);
 }finally{h.close();}
});

test('full-bleed stage3d preserves scene z-order above background rectangles and below foreground UI',()=>{
 const prior=new Map(),set=(key,value)=>{prior.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});};
 set('requestAnimationFrame',()=>1);set('cancelAnimationFrame',()=>{});set('document',{hidden:false,addEventListener(){},removeEventListener(){},createElement(){return {width:1,height:1,getContext:()=>null,addEventListener(){},removeEventListener(){}};}});set('devicePixelRatio',1);
 const draws=[];
 const ctxTarget={fillStyle:'',globalAlpha:1,measureText:text=>({width:String(text).length*10}),fill(){draws.push({op:'fill',style:this.fillStyle});},fillRect(x,y,w,h){draws.push({op:'fillRect',style:this.fillStyle,x,y,w,h});}};
 const ctx=new Proxy(ctxTarget,{get:(o,k)=>k in o?o[k]:()=>{}});
 const canvas={clientWidth:768,clientHeight:1024,getContext:()=>ctx,addEventListener(){},removeEventListener(){},setPointerCapture(){},releasePointerCapture(){},hasPointerCapture(){return false;},getBoundingClientRect(){return {left:0,top:0,width:768,height:1024};}};
 const {project}=applyOperations(emptyProject({id:'zorder-3d-test',name:'ZOrder 3D Test'}),[
  comp('bg.wrap','native.group.v1',{width:390,height:700},{order:0}),
  comp('bg.rect','native.rectangle.v1',{width:390,height:700,fill:'#112233'},{parentId:'bg.wrap',order:1}),
  comp('stage.wrap','native.group.v1',{width:390,height:700},{order:2}),
  comp('stage3d','native.stage3d.v1',{width:390,height:700,skyColor:'#445566',introLift:0},{parentId:'stage.wrap',order:3}),
  comp('ui.card','native.rectangle.v1',{width:200,height:80,fill:'#aabbcc'},{transform:[1,0,0,1,95,40],order:4}),
 ]);
 const runtime=mountNative(project,canvas);
 try{
  const bgIdx=draws.findIndex(d=>d.op==='fill'&&d.style==='#112233');
  const stageIdx=draws.findIndex((d,i)=>i>0&&d.op==='fillRect'&&d.style==='#445566'&&d.x<-1&&d.w>395);
  const uiIdx=draws.findIndex(d=>d.op==='fill'&&d.style==='#aabbcc');
  assert.ok(bgIdx>=0,'background rectangle should draw');
  assert.ok(stageIdx>bgIdx,`full-bleed stage3d must draw ABOVE prior background rectangle (bg=${bgIdx}, stage=${stageIdx})`);
  assert.ok(uiIdx>stageIdx,`foreground UI must draw ABOVE full-bleed stage3d (stage=${stageIdx}, ui=${uiIdx})`);
 }finally{
  runtime.destroy();
  for(const [key,descriptor]of prior)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
 }
});

test('anchored controls in full-bleed 3D scenes pin to physical screen edges and bottom without audit overflow',()=>{
 const prior=new Map(),set=(key,value)=>{prior.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});};
 set('requestAnimationFrame',()=>1);set('cancelAnimationFrame',()=>{});set('document',{hidden:false,addEventListener(){},removeEventListener(){},createElement(){return {width:1,height:1,getContext:()=>null,addEventListener(){},removeEventListener(){}};}});set('devicePixelRatio',1);
 const ctx=new Proxy({globalAlpha:1,measureText:text=>({width:String(text).length*10})},{get:(o,k)=>k in o?o[k]:()=>{}});
 const canvas={clientWidth:844,clientHeight:390,getContext:()=>ctx,addEventListener(){},removeEventListener(){},setPointerCapture(){},releasePointerCapture(){},hasPointerCapture(){return false;},getBoundingClientRect(){return {left:0,top:0,width:844,height:390};}};
 const {project}=applyOperations(emptyProject({id:'bleed-anchor-test',name:'Bleed Anchor Test'}),[
  comp('stage.wrap','native.group.v1',{width:390,height:700},{order:0}),
  behavior('stage.wrap.layout','stage.wrap','responsive-layout',{x:0,y:0,scaleX:700/390,scaleY:390/700}),
  comp('stage3d','native.stage3d.v1',{width:390,height:700,skyColor:'#241c4a',introLift:0},{parentId:'stage.wrap',order:1}),
  comp('fire.wrap','native.group.v1',{width:128,height:128},{transform:[1,0,0,1,250,556],order:2}),
  behavior('fire.wrap.layout','fire.wrap','responsive-layout',{x:560,y:246,scaleX:1,scaleY:1,anchor:'bottom-right',respectSafeArea:false,marginX:12,marginY:16}),
  comp('fire.btn','native.button.v1',{width:114,height:114},{parentId:'fire.wrap',transform:[1,0,0,1,7,7],order:3}),
 ]);
 const runtime=mountNative(project,canvas);
 try{
  const auditWide=runtime.auditSceneLayout();
  assert.equal(auditWide.defects.filter(d=>d.severity==='blocker').length,0,JSON.stringify(auditWide.defects));
  const auditVpWide=runtime.auditViewport(['fire.btn']);
  assert.equal(auditVpWide.ok,true,JSON.stringify(auditVpWide));
  canvas.clientWidth=430;canvas.clientHeight=932;canvas.getBoundingClientRect=()=>({left:0,top:0,width:430,height:932});
  const auditTall=runtime.auditSceneLayout();
  assert.equal(auditTall.defects.filter(d=>d.severity==='blocker').length,0,JSON.stringify(auditTall.defects));
 }finally{
  runtime.destroy();
  for(const [key,descriptor]of prior)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
 }
});

test('looping audio trims MP3 padding with seamless equal-power crossfade while one-shot ending stingers play once',async()=>{
 const prior=new Map(),set=(key,value)=>{prior.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});};
 const sources=[];
 class MockBuffer{
  constructor(channels,length,sampleRate){this.numberOfChannels=channels;this.length=length;this.sampleRate=sampleRate;this.duration=length/sampleRate;this.ch=Array.from({length:channels},()=>new Float32Array(length));}
  getChannelData(c){return this.ch[c];}
 }
 class MockAudio{
  constructor(){this.state='running';this.currentTime=0;this.destination={};}
  resume(){return Promise.resolve();}
  suspend(){return Promise.resolve();}
  close(){return Promise.resolve();}
  createBuffer(c,l,sr){return new MockBuffer(c,l,sr);}
  decodeAudioData(_buf,ok){
   const b=new MockBuffer(1,22000,10000),d=b.getChannelData(0);
   for(let i=1000;i<21000;i++)d[i]=Math.sin((i-1000)*.1)*.5;
   ok?.(b);return Promise.resolve(b);
  }
  createBufferSource(){const s={loop:false,buffer:null,playbackRate:{value:1},stopped:false,connect(){},disconnect(){},start(){},stop(){this.stopped=true;}};sources.push(s);return s;}
  createGain(){return {gain:{value:1,setTargetAtTime(){},setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}};}
 }
 set('AudioContext',MockAudio);set('requestAnimationFrame',()=>1);set('cancelAnimationFrame',()=>{});set('document',{hidden:false,addEventListener(){},removeEventListener(){},createElement(){return {width:1,height:1,getContext:()=>null,addEventListener(){},removeEventListener(){}};}});set('devicePixelRatio',1);
 const listeners=new Map(),ctx=new Proxy({globalAlpha:1,measureText:text=>({width:String(text).length*10})},{get:(o,k)=>k in o?o[k]:()=>{}});
 const canvas={clientWidth:390,clientHeight:700,getContext:()=>ctx,addEventListener(t,fn){listeners.set(t,fn);},removeEventListener(){},setPointerCapture(){},releasePointerCapture(){},hasPointerCapture(){return false;},getBoundingClientRect(){return {left:0,top:0,width:390,height:700};}};
 const {project}=applyOperations(emptyProject({id:'audio-loop-test',name:'Audio Loop Test'}),[
  {kind:'registerAsset',asset:{id:'a.amb',hash:'sha256:'+'1'.repeat(64),mime:'audio/mpeg',bytes:3,rights:'CC0',provenance:'test'}},
  {kind:'registerAsset',asset:{id:'a.win',hash:'sha256:'+'2'.repeat(64),mime:'audio/mpeg',bytes:3,rights:'CC0',provenance:'test'}},
  {kind:'createScene',scene:{id:'scene.win',label:'Win',role:'end-card'}},
  comp('play','native.button.v1',{width:120,height:80},{transform:[1,0,0,1,40,100]}),
  comp('go','native.button.v1',{width:120,height:80},{transform:[1,0,0,1,200,100]}),
  comp('sfx.amb.host','native.group.v1',{width:4,height:4},{assetSlots:[{slotId:'source',assetId:'a.amb'}]}),
  comp('sfx.win.host','native.group.v1',{width:4,height:4},{assetSlots:[{slotId:'source',assetId:'a.win'}]}),
  behavior('sfx.amb','sfx.amb.host','audio',{bus:'music',role:'ambient',loop:true,volume:.2,frequency:220,seconds:1}),
  behavior('sfx.win','sfx.win.host','audio',{bus:'stinger',role:'win',loop:false,volume:.3,frequency:440,seconds:.4}),
  binding('play.amb',{kind:'click',componentId:'play'},[{kind:'playAudio',behaviorId:'sfx.amb'}]),
  binding('go.win',{kind:'click',componentId:'go'},[{kind:'changeScene',sceneId:'scene.win'}]),
  binding('win.enter',{kind:'sceneEnter',sceneId:'scene.win'},[{kind:'playAudio',behaviorId:'sfx.win'}]),
 ]);
 project.assets[0].data='AAAA';
 project.assets[1].data='AAAA';
 const runtime=mountNative(project,canvas);
 try{
  listeners.get('pointerdown')?.({clientX:80,clientY:140,pointerId:1,isPrimary:true,isTrusted:true,button:0});
  listeners.get('pointerup')?.({clientX:80,clientY:140,pointerId:1,isPrimary:true,isTrusted:true,button:0});
  for(let i=0;i<10&&!sources.length;i++)await Promise.resolve();
  assert.equal(sources[0].loop,true,'ambient music must loop');
  assert.ok(sources[0].buffer.length<20000,'looping audio trims MP3 silence padding and crossfades');
  const out=sources[0].buffer.getChannelData(0);
  assert.ok(Math.abs(out[0]-out[out.length-1])<.1,'loop seam must be continuous');
  listeners.get('pointerdown')?.({clientX:240,clientY:140,pointerId:2,isPrimary:true,isTrusted:true,button:0});
  listeners.get('pointerup')?.({clientX:240,clientY:140,pointerId:2,isPrimary:true,isTrusted:true,button:0});
  for(let i=0;i<10&&sources.length<2;i++)await Promise.resolve();
  assert.equal(runtime.state().scene,'scene.win');
  assert.equal(sources[1].loop,false,'ending stinger must play once and not loop');
 }finally{
  runtime.destroy();
  for(const [key,descriptor]of prior)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
 }
});

test('FPS tap-anywhere fires on press anywhere outside joystick while still supporting drag-look',()=>{
 const h=harness([
  variable('shots'),
  comp('stage','native.stage3d.v1',{width:390,height:700,cameraFov:70,landscapeCameraFov:52,introLift:0},{order:-10}),
  comp('reticle','native.rectangle.v1',{width:40,height:40},{transform:[1,0,0,1,175,330],order:1}),
  comp('joy','native.group.v1',{width:140,height:140},{transform:[1,0,0,1,10,520],order:2}),
  behavior('joy.stick','joy','virtual-joystick',{mode:'fixed',radiusPx:60,deadZone:0}),
  behavior('fps','stage','fps-controller-3d',{x:0,y:1.6,z:6,yaw:0,pitch:0,moveSpeed:0,lookSensitivity:.01,aimJoystickBehaviorId:'joy.stick',aimMode:'delta',lookMode:'drag'}),
  binding('shoot',{kind:'click',componentId:'stage'},[{kind:'add',variableId:'shots',value:1}]),
 ]);
 try{
  // Pressing inside joystick must NOT misfire
  h.event('pointerdown',60,580,1,true);
  h.event('pointermove',90,580,1,true);
  assert.equal(h.runtime.state().variables.shots,0);
  // Pressing on center reticle (or anywhere outside joystick) fires immediately AND supports drag-look
  h.event('pointerdown',195,350,2,false);
  assert.equal(h.runtime.state().variables.shots,1);
  h.event('pointerup',195,350,2,false);
  h.event('pointerup',90,580,1,true);
  // Pressing open sky fires and dragging turns camera
  const yawBefore=h.runtime.state().physics3d.fps.stage.yaw;
  h.event('pointerdown',300,200,3,true);
  assert.equal(h.runtime.state().variables.shots,2);
  h.event('pointermove',340,200,3,true);
  h.event('pointerup',340,200,3,true);
  assert.notEqual(h.runtime.state().physics3d.fps.stage.yaw,yawBefore);
 }finally{h.close();}
});

test('virtual-joystick, fps-controller-3d, raycast3d, and spawnAt3d reject invalid targets',()=>{
 assert.throws(()=>applyOperations(emptyProject({id:'bad-joy',name:'Bad joy'}),[comp('stage','native.stage3d.v1'),behavior('stage.joy','stage','virtual-joystick',{mode:'fixed',radiusPx:50,deadZone:.1})]),/E_NATIVE_PROPERTY/);
 assert.throws(()=>applyOperations(emptyProject({id:'bad-fps',name:'Bad fps'}),[comp('box','native.rectangle.v1'),behavior('box.fps','box','fps-controller-3d',{x:0,y:1.6,z:0,yaw:0,pitch:0,moveSpeed:5,lookSensitivity:.005})]),/E_NATIVE_PHYSICS/);
 assert.throws(()=>applyOperations(emptyProject({id:'bad-aim-joy',name:'Bad aim joy'}),[comp('stage','native.stage3d.v1'),behavior('stage.fps','stage','fps-controller-3d',{x:0,y:1.6,z:0,yaw:0,pitch:0,moveSpeed:0,lookSensitivity:.005,aimJoystickBehaviorId:'missing'})]),/E_NATIVE_REFERENCE/);
 assert.throws(()=>applyOperations(emptyProject({id:'bad-ray',name:'Bad ray'}),[comp('box','native.rectangle.v1'),binding('b',{kind:'click',componentId:'box'},[{kind:'raycast3d',stageId:'box'}])]),/E_NATIVE_PHYSICS/);
 assert.throws(()=>applyOperations(emptyProject({id:'bad-spawn3d',name:'Bad spawn3d'}),[comp('box','native.rectangle.v1',{},{prototype:true}),binding('b',{kind:'sceneEnter',sceneId:'scene.play'},[{kind:'spawnAt3d',prototypeId:'box',x:0,y:0,z:0}])]),/E_NATIVE_PROTOTYPE/);
});

test('3D projectiles distinguish real contact, homing, missed endpoints and removed targets',()=>{
 for(const scenario of ['stationary','moved','hidden','homing','empty','expired']){
  const launch={kind:'launch3d',prototypeId:'ball',fromMode:'point',x:0,y:1,z:5,
   ...(scenario==='empty'?{targetMode:'point',targetX:4,targetY:1,targetZ:0}:{targetComponentId:'target'})};
  const actions=[launch];
  if(['moved','homing'].includes(scenario))actions.push({kind:'setComponent',componentId:'target',key:'x',value:5});
  if(scenario==='hidden')actions.push({kind:'setComponent',componentId:'target',key:'visible',value:false});
  const h=harness([
   variable('hits'),variable('depleted'),
   comp('stage','native.stage3d.v1',{width:390,height:700}),
   comp('target','native.mesh3d.v1',{primitive:'box',x:0,y:0,z:0},{parentId:'stage'}),
   comp('ball','native.mesh3d.v1',{primitive:'sphere'},{parentId:'stage',prototype:true}),
   behavior('target.hp','target','instance-state',{hp:1,maxHp:1,team:'enemy',tag:'ship',value:0}),
   behavior('flight','ball','projectile-3d',{speed:10,arcHeight:1,hitRadius:.1,homing:scenario==='homing',maxLifetimeSeconds:scenario==='expired'?.1:2}),
   binding('launch',{kind:'sceneEnter',sceneId:'scene.play'},actions),
   binding('count',{kind:'projectileHit3d',componentId:'ball'},[{kind:'add',variableId:'hits',value:1}]),
   binding('damage',{kind:'instanceDepleted',componentId:'target'},[{kind:'add',variableId:'depleted',value:1}]),
  ]);
  try{
   h.advance(.24);
   assert.equal(h.runtime.state().variables.hits,0,scenario);
   h.advance(1);
   const {variables,diagnostics,instances}=h.runtime.state(),expected=Number(['stationary','homing'].includes(scenario));
   assert.deepEqual(diagnostics,[],scenario);
   assert.equal(variables.hits,expected,scenario);
   assert.equal(variables.depleted,expected,scenario);
   assert.equal(instances.length,0,scenario);
  }finally{h.close();}
 }
});

test('manual timers pause, resume, reset and return to authored defaults on restart',()=>{
 const click=componentId=>({kind:'click',componentId});
 const h=harness([
  variable('fired'),
  ...['play','pause','reset'].map((id,i)=>comp(id,'native.button.v1',{width:70,height:60},{transform:[1,0,0,1,20+100*i,30]})),
  behavior('alarm','play','timer',{seconds:.6,repeat:false,autoplay:false}),
  ...['startTimer','stopTimer','resetTimer'].map((kind,i)=>binding('control'+i,click(['play','pause','reset'][i]),[{kind,behaviorId:'alarm'}])),
  binding('count',{kind:'timer',behaviorId:'alarm'},[{kind:'add',variableId:'fired',value:1}]),
 ]);
 const tap=x=>{h.event('pointerdown',x,50);h.event('pointerup',x,50);};
 const count=()=>h.runtime.state().variables.fired;
 try{
  h.advance(.8);assert.equal(count(),0);
  tap(40);h.advance(.35);tap(140);h.advance(.7);assert.equal(count(),0);
  tap(40);h.advance(.35);assert.equal(count(),1);
  tap(40);h.advance(.33);tap(240);h.advance(.35);assert.equal(count(),1);
  h.advance(.4);assert.equal(count(),2);
  tap(40);h.runtime.restart();h.advance(1);assert.equal(count(),0);
 }finally{h.close();}
});

test('bobbing does not undo travel or override other coordinates of the mesh',()=>{
 const h=harness([
  comp('stage','native.stage3d.v1',{width:390,height:700}),
  comp('ship','native.mesh3d.v1',{x:1,y:2,z:-4},{parentId:'stage'}),
  behavior('bob','ship','oscillate-3d',{axis:'y',amplitude:.2,angularSpeed:2,phase:0}),
  behavior('arrival','ship','animation-sequence',{loop:false,steps:[{property:'z',from:-4,to:0,seconds:.3,easing:'linear'}]}),
  binding('start',{kind:'sceneEnter',sceneId:'scene.play'},[{kind:'animate',behaviorId:'arrival'}]),
 ]);
 try{
  h.advance(.6);
  const p=h.runtime.state().components.ship.parameters;
  assert.ok(p.y>2);
  assert.equal(p.z,0);
 }finally{h.close();}
});

test('transparent controls opt in to each styled paint effect explicitly',()=>{
 const {project}=applyOperations(emptyProject({id:'invisible-button',name:'Control'}),[
  comp('hit','native.button.v1',{fill:'#00000000',stroke:'#00000000'}),
  comp('badge','native.rectangle.v1',{gradientTo:'#c9aa00',shadowColor:'#26420044'}),
 ]);
 const [hit,badge]=project.components;
 for(const key of ['innerStroke','shadowColor','gradientTo'])assert.equal(hit.parameters[key],undefined);
 assert.equal(badge.parameters.gradientTo,'#c9aa00');
 assert.equal(badge.parameters.shadowColor,'#26420044');
});
