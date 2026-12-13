import {contactOrigin3d,createStage3dManager} from '../stage-3d.mjs';
import {inverseMatrix} from '../../matrix.mjs';
import {stepPhysics3d,predictTrajectory3d,ground3d,resolveWallSlide3d} from '../physics-3d.mjs';
import {createCubeMazeState} from '../cube-maze.mjs';
import {createLaneRunner3d,createGate3d,createCrowdSwarm3d} from '../runner-3d.mjs';

export {contactOrigin3d};

export function createStage3dBridge({project,assets,onInvalidate,overrides}){
 return createStage3dManager(project,assets,onInvalidate,overrides);
}

export function findStage3dOf(c,object){
 let current=c;
 while(current){
  if(current.contract==='native.stage3d.v1')return current;
  current=current.parentId?object(current.parentId):undefined;
 }
 return undefined;
}

export function worldPose3d(c,{object,props,bodies3d}){
 const chain=[];
 for(let current=c;current&&current.contract==='native.mesh3d.v1';current=object(current.parentId))chain.push(current);
 let x=0,y=0,z=0,ry=0;
 for(let index=chain.length-1;index>=0;index--){
  const node=chain[index],body=bodies3d.get(node.id),parameters=props(node);
  const lx=body?body.x:(parameters.x??0),ly=body?(body.y??parameters.y??0):(parameters.y??0),lz=body?body.z:(parameters.z??0);
  const cos=Math.cos(ry),sin=Math.sin(ry);
  x+=lx*cos+lz*sin;y+=ly;z+=-lx*sin+lz*cos;ry+=parameters.ry??0;
 }
 return {x,y,z,ry};
}

export function createStage3dBehavior(host){
 const {project,byId,object,behaviorOn,props,rawProps,overrides,bodies3d,oscillations3d,projected3d,projected3dBounds,resolvedAnchors3d,fpsStates,orbitStates,cubeMazes,fullBleed3dIds,uiAnchors3d,stage3dMgr,targetsFor,visible,viewport,instanceState,initializeInstanceState,runtimeNodes,instanceEngine,diagnose,emit,instanceEvent,joysticks,anchorBounds,world,point,reducedMotion,ctx}=host;
 function body3dState(c,behavior){
  let body=bodies3d.get(c.id);if(body)return body;
  const p=props(c),stageComp=findStage3dOf(c,object);
  const fitted={};
  if(behavior.parameters.fitColliderFromModel&&stageComp&&stage3dMgr){
   stage3dMgr.getStage(stageComp);
   const mb=stage3dMgr.modelBoundsFor(c.id);
   if(mb){
    const hx=Math.max(.02,mb.width*Math.abs(p.sx??1)*.5);
    const hz=Math.max(.02,mb.depth*Math.abs(p.sz??1)*.5);
    fitted.hx=hx;fitted.hz=hz;fitted.radius=Math.max(.02,Math.max(hx,hz));
   }
  }
  body={id:c.id,sourceId:behavior.componentId,stageId:stageComp?.id,x:p.x??0,y:p.y??0,z:p.z??0,vx:0,vy:0,vz:0,spin:0,atRest:true,captured:false,captureElapsed:0,airborne:false,restElapsed:0,movingTime:0,lastSafe:{x:p.x??0,y:p.y??0,z:p.z??0},...behavior.parameters,...fitted};
  bodies3d.set(c.id,body);return body;
 }
 const laneRunners=new Map(),crowdSwarms=new Map(),projectiles3d=new Map(),arrived3d=new Set();
 let laneInput;
 function resetCombat3d(){projectiles3d.clear();arrived3d.clear();}
 function gateBehaviorForRunner(stageComp){
  return project.gameplay.filter(behavior=>behavior.kind==='gate-3d'&&byId.get(behavior.componentId)?.sceneId===host.getScene()&&findStage3dOf(byId.get(behavior.componentId),object)?.id===stageComp.id);
 }
 function ensureLaneRunner(behavior){
  let runner=laneRunners.get(behavior.componentId);
  if(runner)return runner;
  const stageComp=byId.get(behavior.componentId),target=object(stageComp.parameters.followTargetId);
  if(!stageComp||!target)return undefined;
  const variableOptions={
   getVariable:id=>host.getVariables()[id]??0,
   setVariable:(id,value)=>{
    if(!id)return;
    const vars=host.getVariables(),prev=vars[id];
    vars[id]=value;
    if(prev!==value)emit({kind:'variableChange',variableId:id});
   },
  };
  const gates=gateBehaviorForRunner(stageComp).map(gateBehavior=>{
   const component=byId.get(gateBehavior.componentId);
   return createGate3d(gateBehavior,{...component,parameters:props(component)},variableOptions);
  });
  runner=createLaneRunner3d(behavior,{target,gates,...variableOptions});
  laneRunners.set(stageComp.id,runner);
  for(const swarmBehavior of project.gameplay.filter(item=>item.kind==='crowd-swarm-3d'&&findStage3dOf(byId.get(item.componentId),object)?.id===stageComp.id)){
   if(!crowdSwarms.has(swarmBehavior.id))crowdSwarms.set(swarmBehavior.id,createCrowdSwarm3d(swarmBehavior,variableOptions));
  }
  return runner;
 }
 function activeLaneRunner(stageId){
  const behavior=project.gameplay.find(item=>item.kind==='lane-runner-3d'&&item.componentId===stageId&&byId.get(stageId)?.sceneId===host.getScene());
  return behavior?ensureLaneRunner(behavior):undefined;
 }
 function runnerPoseFor(stageComp){
  const runner=activeLaneRunner(stageComp?.id);
  if(!runner)return undefined;
  const target=object(byId.get(stageComp.id)?.parameters.followTargetId);
  return {runnerComponentId:runner.state.runnerComponentId,x:runner.state.x,y:props(target).y??0,z:runner.state.z,camera:runner.camera()};
 }
 function syncGateVisibility(stageComp){
  const runner=activeLaneRunner(stageComp.id);
  if(!runner)return;
  for(const gate of runner.snapshot().gates){
   const component=byId.get(gate.id);if(!component)continue;
   const current=overrides.get(component.id)??{transform:[...component.transform],parameters:{}};
   current.parameters.visible=component.parameters.visible!==false&&!gate.hidden;
   overrides.set(component.id,current);
  }
 }
 function syncLaneCrowds(stageComp){
  const runner=activeLaneRunner(stageComp.id);
  if(!runner||!stage3dMgr)return;
  for(const behavior of project.gameplay.filter(item=>item.kind==='crowd-swarm-3d'&&findStage3dOf(byId.get(item.componentId),object)?.id===stageComp.id)){
   const swarm=crowdSwarms.get(behavior.id)??createCrowdSwarm3d(behavior,{getVariable:id=>host.getVariables()[id]??0});
   crowdSwarms.set(behavior.id,swarm);
   stage3dMgr.getStage(stageComp);
   stage3dMgr.syncCrowdSwarm3d(stageComp.id,behavior.componentId,swarm.update(runner.state,host.getTime()),behavior.parameters.maxVisualUnits??48);
  }
 }
 function stepLaneRunners(dt){
  for(const behavior of project.gameplay.filter(item=>item.kind==='lane-runner-3d'&&byId.get(item.componentId)?.sceneId===host.getScene())){
   const runner=ensureLaneRunner(behavior);if(!runner)continue;
   runner.step(dt);
   for(const event of runner.drainEvents())emit(event);
   const stageComp=byId.get(behavior.componentId);
   syncGateVisibility(stageComp);syncLaneCrowds(stageComp);
  }
 }
 function resetLaneFeatures(){
  for(const [id]of crowdSwarms){
   const behavior=project.gameplay.find(item=>item.id===id),stageComp=behavior&&findStage3dOf(byId.get(behavior.componentId),object);
   if(stageComp)stage3dMgr?.removeCrowdSwarm3d(stageComp.id,behavior.componentId);
  }
  laneRunners.clear();crowdSwarms.clear();laneInput=undefined;
  for(const behavior of project.gameplay.filter(item=>item.kind==='lane-runner-3d'&&byId.get(item.componentId)?.sceneId===host.getScene())){
   const stageComp=byId.get(behavior.componentId);
   ensureLaneRunner(behavior);syncGateVisibility(stageComp);syncLaneCrowds(stageComp);
  }
 }
 function beginLaneRunnerInput(event,pointer,chain){
  if(laneInput)return false;
  const behavior=project.gameplay.find(item=>item.kind==='lane-runner-3d'&&byId.get(item.componentId)?.sceneId===host.getScene());
  if(!behavior)return false;
  const stageComp=byId.get(behavior.componentId);
  const blocksRunner=chain.some(component=>{
   if(component.id===stageComp.id)return false;
   if(component.contract==='native.button.v1'&&props(component).enabled)return true;
   const targetId=component.prototypeId??component.id;
   if(project.events.some(ev=>ev.kind==='click'&&ev.componentId===targetId))return true;
   return project.gameplay.some(b=>b.componentId===targetId&&['drag','match-tile','virtual-joystick','swipe-input','hold-charge','draw-stroke','erase-mask'].includes(b.kind));
  });
  if(blocksRunner)return false;
  const runner=ensureLaneRunner(behavior);
  if(!runner)return false;
  laneInput={pointerId:event.pointerId,lastX:pointer.x,startX:pointer.x,swiped:false,behavior};
  host.canvas.setPointerCapture?.(event.pointerId);
  return true;
 }
 function moveLaneRunnerInput(event,pointer,trusted){
  if(!laneInput||laneInput.pointerId!==event.pointerId)return false;
  if(!trusted||!host.isRunning())return true;
  const runner=ensureLaneRunner(laneInput.behavior),mode=laneInput.behavior.parameters.controlMode;
  if(mode==='drag-x')runner.dragBy(pointer.x-laneInput.lastX);
  else if(!laneInput.swiped&&Math.abs(pointer.x-laneInput.startX)>=24){
   laneInput.swiped=runner.swipe(pointer.x<laneInput.startX?'left':'right')||laneInput.swiped;
   for(const ev of runner.drainEvents())emit(ev);
  }
  laneInput.lastX=pointer.x;
  return true;
 }
 function endLaneRunnerInput(pointerId,cancel=false,pointer=undefined,trusted=true){
  if(!laneInput||(pointerId!==undefined&&laneInput.pointerId!==pointerId))return false;
  const input=laneInput;laneInput=undefined;
  if(!cancel&&trusted&&host.isRunning()&&input.behavior.parameters.controlMode!=='drag-x'&&!input.swiped){
   const endX=Number.isFinite(pointer?.x)?pointer.x:input.lastX;
   const delta=endX-input.startX;
   if(Math.abs(delta)>=24){
    const runner=ensureLaneRunner(input.behavior);
    runner.swipe(delta<0?'left':'right');
    for(const ev of runner.drainEvents())emit(ev);
   }
  }
  try{if(host.canvas.hasPointerCapture?.(input.pointerId))host.canvas.releasePointerCapture?.(input.pointerId);}catch{/* Capture may already be released. */}
  return true;
 }
 function laneRunnerSnapshot(){
  return Object.fromEntries([...laneRunners].filter(([id])=>byId.get(id)?.sceneId===host.getScene()).map(([id,runner])=>[id,runner.snapshot()]));
 }
 function gateSnapshot(){
  const result={};
  for(const runner of laneRunners.values())for(const gate of runner.snapshot().gates)result[gate.id]=gate;
  return result;
 }
 function crowdSnapshot(){
  const result={};
  for(const [id,swarm]of crowdSwarms){
   const behavior=project.gameplay.find(item=>item.id===id),stageComp=behavior&&findStage3dOf(byId.get(behavior.componentId),object),runner=stageComp&&activeLaneRunner(stageComp.id);
   if(runner)result[id]=swarm.snapshot(runner.state,host.getTime());
  }
  return result;
 }
 function collect3d(){
  const bodies=[],walls=[],zones=[];
  if(!stage3dMgr)return {bodies,walls,zones};
  for(const behavior of project.gameplay.filter(item=>item.kind==='physics-3d')){
   const source=byId.get(behavior.componentId);if(!source||source.sceneId!==host.getScene()||!visible(source))continue;
   const body=body3dState(source,behavior);
   if(body.mode==='dynamic')bodies.push(body);
   else walls.push(body);
  }
  for(const behavior of project.gameplay.filter(item=>item.kind==='capture-zone-3d')){
   const source=byId.get(behavior.componentId);if(!source||source.sceneId!==host.getScene()||!visible(source))continue;
   const p=props(source);
   zones.push({id:source.id,sourceId:source.id,x:p.x??0,y:p.y??0,z:p.z??0,...behavior.parameters});
  }
  return {bodies,walls,zones};
 }
 function tick3d(dt){
  if(!stage3dMgr)return;
  stepLaneRunners(dt);
  for(const behavior of project.gameplay.filter(item=>item.kind==='oscillate-3d')){
   const source=byId.get(behavior.componentId);if(!source||source.sceneId!==host.getScene())continue;
   let st=oscillations3d.get(source.id);if(!st){const p=props(source);st={x:p.x??0,y:p.y??0,z:p.z??0};oscillations3d.set(source.id,st);}
   const bp=behavior.parameters,arg=host.getTime()*bp.angularSpeed+bp.phase,offset=Math.sin(arg)*bp.amplitude,vel=Math.cos(arg)*bp.amplitude*bp.angularSpeed;
   const body=bodies3d.get(source.id)??(behaviorOn('physics-3d',source.id)?body3dState(source,behaviorOn('physics-3d',source.id)):undefined);
   // A bob or sway owns only its axis. Preserve simultaneous travel and physics.
   const axis=bp.axis,position=st[axis]+offset;
   if(body){body[axis]=position;body['v'+axis]=vel;}
   else{
    const o=overrides.get(source.id)??{transform:[...source.transform],parameters:{}};
    o.parameters[axis]=position;
    overrides.set(source.id,o);
   }
  }
  const {bodies,walls,zones}=collect3d();
  stepPhysics3d({bodies,walls,zones,dt,onEvent:(kind,body,other)=>{
   const payload={kind,componentId:body.sourceId};if(other)payload.otherId=other.sourceId;emit(payload);
  }});
  for(const body of bodies)if(body.captured)body.captureElapsed=(body.captureElapsed??0)+dt;
  tickFps3d(dt,walls);
  tickProjectiles3d(dt);
  tickOrbit3d(dt);
  stage3dMgr.stepAnimations(dt,(compId,sourceId,clipName)=>{
   emit({kind:'modelAnimationEnd',componentId:sourceId,...(compId!==sourceId?{selfInstanceId:compId,instanceId:compId}:{}),clipName});
  });
 }
 function ensureOrbitState(behavior){
  let st=orbitStates.get(behavior.componentId);
  if(!st){
   const p=behavior.parameters,stage=viewport(),minD=p.minDistance??3,maxD=p.maxDistance??16;
   const baseDist=stage.landscape?(p.landscapeDistance??p.distance):p.distance;
   const dist=Math.max(minD,Math.min(maxD,baseDist));
   st={behavior,targetX:p.targetX,targetY:p.targetY,targetZ:p.targetZ,yaw:p.yaw,pitch:p.pitch,targetYaw:p.yaw,targetPitch:p.pitch,distance:dist,targetDistance:dist,zoomFactor:1,dragging:false};
   orbitStates.set(behavior.componentId,st);
  }
  return st;
 }
 function initOrbitControllers(){
  for(const behavior of project.gameplay.filter(b=>b.kind==='orbit-3d'&&byId.get(b.componentId)?.sceneId===host.getScene()))ensureOrbitState(behavior);
 }
 function orbitPoseFor(stageComp){
  const st=orbitStates.get(stageComp.id);if(!st)return undefined;
  const p=st.behavior.parameters,stage=viewport(),minD=p.minDistance??3,maxD=p.maxDistance??16;
  const baseDist=stage.landscape?(p.landscapeDistance??p.distance):p.distance;
  const desired=Math.max(minD,Math.min(maxD,baseDist*st.zoomFactor));
  if(st.lastLandscape!==undefined&&st.lastLandscape!==stage.landscape)st.distance=desired;
  st.lastLandscape=stage.landscape;
  st.targetDistance=desired;
  return {targetX:st.targetX,targetY:st.targetY,targetZ:st.targetZ,yaw:st.yaw,pitch:st.pitch,distance:st.distance};
 }
 function ensureCubeMaze(behavior){
  let maze=cubeMazes.get(behavior.componentId);
  if(!maze){
   maze=createCubeMazeState(behavior);
   cubeMazes.set(behavior.componentId,maze);
   const p=behavior.parameters;
   if(p.clearedVariableId)host.getVariables()[p.clearedVariableId]=0;
   if(p.totalVariableId)host.getVariables()[p.totalVariableId]=maze.total;
  }
  return maze;
 }
 function initCubeMazes(){
  for(const behavior of project.gameplay.filter(b=>b.kind==='cube-maze-3d'&&byId.get(b.componentId)?.sceneId===host.getScene()))ensureCubeMaze(behavior);
 }
 function stageHas3dMeshes(stageId){
  return project.components.some(c=>c.contract==='native.mesh3d.v1'&&!c.prototype&&findStage3dOf(c,object)?.id===stageId);
 }
 function cubeMazePoseFor(stageComp){
  const orbitBeh=behaviorOn('orbit-3d',stageComp.id);
  if(orbitBeh){
   const st=ensureOrbitState(orbitBeh),op=orbitBeh.parameters,stage=viewport();
   const baseDist=stage.landscape?(op.landscapeDistance??op.distance):op.distance;
   return {yaw:-st.yaw,pitch:st.pitch,zoom:baseDist/Math.max(.1,st.distance)};
  }
  return {yaw:-.57,pitch:.40,zoom:1};
 }
 function applyCubeMazeResult(stageComp,maze,res){
  if(!res)return false;
  const p=maze.behavior.parameters;
  if(p.clearedVariableId){
   const old=host.getVariables()[p.clearedVariableId];
   host.getVariables()[p.clearedVariableId]=res.removed;
   if(old!==res.removed)emit({kind:'variableChange',variableId:p.clearedVariableId});
  }
  if(res.kind==='release'){
   emit({kind:'cubePathRelease',componentId:stageComp.id});
   if(res.complete)emit({kind:'cubeMazeComplete',componentId:stageComp.id});
  }else if(res.kind==='blocked'){
   emit({kind:'cubePathBlocked',componentId:stageComp.id});
  }
  return true;
 }
 function tapCubeMazeAt(stageComp,p){
  const mazeBeh=behaviorOn('cube-maze-3d',stageComp.id);
  if(!mazeBeh)return false;
  const maze=ensureCubeMaze(mazeBeh),rect=maze.lastStageRect;
  let local;
  if(rect?.fullBleed){local={x:p.x-rect.x,y:p.y-rect.y};}
  else{local=point(inverseMatrix(rect?.m??world(stageComp)),p.x,p.y);}
  return applyCubeMazeResult(stageComp,maze,maze.tap(local.x,local.y,host.getAmbientTime(),reducedMotion?.matches));
 }
 function tickOrbit3d(dt){
  for(const behavior of project.gameplay.filter(b=>b.kind==='orbit-3d')){
   const stageComp=byId.get(behavior.componentId);if(!stageComp||stageComp.sceneId!==host.getScene())continue;
   const st=ensureOrbitState(behavior),p=behavior.parameters,stage=viewport(),minD=p.minDistance??3,maxD=p.maxDistance??16;
   const baseDist=stage.landscape?(p.landscapeDistance??p.distance):p.distance;
   st.targetDistance=Math.max(minD,Math.min(maxD,baseDist*st.zoomFactor));
   if(p.autoRotateSpeed&&!st.dragging&&!reducedMotion?.matches&&dt>0)st.targetYaw+=p.autoRotateSpeed*dt;
   const damp=p.damping??12;
   if(damp<=0||reducedMotion?.matches||dt<=0){
    st.yaw=st.targetYaw;st.pitch=st.targetPitch;st.distance=st.targetDistance;
   }else{
    const alpha=1-Math.exp(-damp*dt);
    st.yaw+=(st.targetYaw-st.yaw)*alpha;
    st.pitch+=(st.targetPitch-st.pitch)*alpha;
    st.distance+=(st.targetDistance-st.distance)*alpha;
   }
  }
  for(const [stageId,maze]of cubeMazes){
   if(byId.get(stageId)?.sceneId===host.getScene())maze.step(host.getAmbientTime(),reducedMotion?.matches);
  }
 }
 function stage3dNdc(stageComp,p){
  const sp=props(stageComp),m=world(stageComp),sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
  const prev=stage3dMgr.getStage(stageComp),useBleed=Boolean(prev?.isFullBleed&&prev.lastWidth>0&&prev.lastHeight>0);
  const {entry}=stage3dMgr.syncStage(stageComp,{time:host.getTime(),ambientTime:host.getAmbientTime(),propsOf:props,bodies3d,fpsPose:fpsStates.get(stageComp.id),orbitPose:orbitPoseFor(stageComp),instances3d:live3dInstances(stageComp.id),aimLocked:Boolean(host.getAiming3d()),runnerPose:runnerPoseFor(stageComp),groundFn:ground3d,worldWidth:useBleed?prev.lastWidth:sp.width*sx,worldHeight:useBleed?prev.lastHeight:sp.height*sy,designHeight:useBleed?prev.lastDesignH:sp.height*sy});
  let ndcX,ndcY;
  if(useBleed){
   ndcX=(p.x-prev.lastX)/Math.max(1,prev.lastWidth)*2-1;
   ndcY=1-(p.y-prev.lastY)/Math.max(1,prev.lastHeight)*2;
  }else{
   const local=point(inverseMatrix(m),p.x,p.y);
   ndcX=local.x/Math.max(1,sp.width)*2-1;
   ndcY=1-local.y/Math.max(1,sp.height)*2;
  }
  return {entry,ndcX,ndcY};
 }
 function pickMesh3dAt(stageComp,p){
  if(!stage3dMgr||!stageComp||stageComp.sceneId!==host.getScene())return null;
  const {entry,ndcX,ndcY}=stage3dNdc(stageComp,p);
  const hit=entry.pickNode?.(ndcX,ndcY);
  if(!hit)return null;
  return object(hit.nodeId)??object(hit.rootId)??null;
 }
 function emitMesh3dClick(stageComp,p,pointerId){
  if(behaviorOn('cube-maze-3d',stageComp.id)){
   tapCubeMazeAt(stageComp,p);
   if(project.events.some(event=>event.kind==='click'&&event.componentId===stageComp.id)){
    emit({kind:'click',componentId:stageComp.id,targetId:stageComp.id,pointerId});
   }
   return;
  }
  const picked=pickMesh3dAt(stageComp,p);
  if(picked){
   const meshChain=[];
   for(let cur=picked;cur&&cur.contract==='native.mesh3d.v1';cur=cur.parentId?object(cur.parentId):undefined)meshChain.push(cur);
   for(const c of meshChain)emit({kind:'click',componentId:c.prototypeId??c.id,instanceId:c.instanceId,...(c.instanceId?{selfInstanceId:c.instanceId}:{}),targetId:c.id,pointerId});
  }
  if(project.events.some(event=>event.kind==='click'&&event.componentId===stageComp.id)){
   emit({kind:'click',componentId:stageComp.id,targetId:stageComp.id,pointerId});
  }
 }
 function ensureFpsState(behavior){
  let st=fpsStates.get(behavior.componentId);
  if(!st){const p=behavior.parameters;st={behavior,x:p.x,y:p.y,z:p.z,yaw:p.yaw,pitch:p.pitch,bobPhase:0,bob:0};fpsStates.set(behavior.componentId,st);}
  return st;
 }
 function initFpsControllers(){
  for(const behavior of project.gameplay.filter(b=>b.kind==='fps-controller-3d'&&byId.get(b.componentId)?.sceneId===host.getScene()))ensureFpsState(behavior);
 }
 function live3dInstances(stageId){
  const list=[];
  for(const node of runtimeNodes.values())if(node.contract==='native.mesh3d.v1'&&findStage3dOf(node,object)?.id===stageId)list.push(node);
  return list;
 }
 function applyFpsLookDelta(behavior,dx,dy){
  const fps=ensureFpsState(behavior),fp=behavior.parameters,sens=fp.lookSensitivity,inv=fp.invertAimY?-1:1;
  let yaw=fps.yaw-dx*sens;
  if(fp.minYaw!==undefined&&fp.maxYaw!==undefined)yaw=Math.max(fp.minYaw,Math.min(fp.maxYaw,yaw));
  fps.yaw=yaw;
  fps.pitch=Math.max(fp.minPitch??-.75,Math.min(fp.maxPitch??.75,fps.pitch-dy*sens*inv));
 }
 function tickFps3d(dt,walls){
  for(const behavior of project.gameplay.filter(b=>b.kind==='fps-controller-3d')){
   const stageComp=byId.get(behavior.componentId);if(!stageComp||stageComp.sceneId!==host.getScene())continue;
   const fps=ensureFpsState(behavior),p=behavior.parameters;
   const aimJoy=p.aimJoystickBehaviorId?joysticks.get(p.aimJoystickBehaviorId):undefined;
   if(aimJoy&&p.aimMode==='rate'&&aimJoy.magnitude>1e-4&&dt>0){
    const turn=p.aimTurnSpeed??1.8,invert=p.invertAimY?-1:1;
    let yaw=fps.yaw-aimJoy.nx*turn*dt;
    if(p.minYaw!==undefined&&p.maxYaw!==undefined)yaw=Math.max(p.minYaw,Math.min(p.maxYaw,yaw));
    fps.yaw=yaw;
    fps.pitch=Math.max(p.minPitch??-.75,Math.min(p.maxPitch??.75,fps.pitch-aimJoy.ny*turn*invert*dt));
   }
   const joy=p.joystickBehaviorId?joysticks.get(p.joystickBehaviorId):undefined;
   const mx=joy?joy.nx:Number(p.moveXVariableId?host.getVariables()[p.moveXVariableId]:0);
   const my=joy?joy.ny:Number(p.moveYVariableId?host.getVariables()[p.moveYVariableId]:0);
   const mag=Math.min(1,Math.hypot(mx,my));
   if(mag>1e-4&&p.moveSpeed>0&&dt>0){
    const forward=-my,right=mx,fx=-Math.sin(fps.yaw),fz=-Math.cos(fps.yaw),rx=Math.cos(fps.yaw),rz=-Math.sin(fps.yaw);
    const step=p.moveSpeed*dt,stageWalls=walls.filter(w=>w.stageId===stageComp.id);
    const next=resolveWallSlide3d(fps.x+(fx*forward+rx*right)*step,fps.z+(fz*forward+rz*right)*step,p.playerRadius??.45,stageWalls,p.boundsX??12,p.boundsZ??12);
    fps.x=next.x;fps.z=next.z;
    fps.bobPhase+=dt*10*mag;
    fps.bob=reducedMotion?.matches?0:Math.sin(fps.bobPhase)*(p.bobAmplitude??.04)*mag;
   }else{
    fps.bob*=Math.max(0,1-12*dt);
   }
  }
  for(const behavior of project.gameplay.filter(b=>b.kind==='steer-3d')){
   const source=byId.get(behavior.componentId);if(!source||source.sceneId!==host.getScene())continue;
   const p=behavior.parameters;
   const inferredTargetMode=p.targetMode??(p.targetComponentId?'component':p.targetTeam?'nearest-team':['approach','orbit'].includes(p.mode)?'point':'camera');
   for(const c of targetsFor(source)){
    if(!visible(c))continue;
    const stageComp=findStage3dOf(c,object);if(!stageComp)continue;
    const mp=props(c),cx=mp.x??0,cy=mp.y??0,cz=mp.z??0;
    let targetPos=null;
    if(inferredTargetMode==='camera'){
     const fps=fpsStates.get(stageComp.id);
     if(fps)targetPos={x:fps.x,y:fps.y-.14,z:fps.z};
     else if(p.mode!=='patrol')continue;
    }else if(inferredTargetMode==='component'){
     const tc=p.targetComponentId?object(p.targetComponentId):undefined;
     if(!tc||!visible(tc))continue;
     targetPos=worldPose3d(tc,{object,props,bodies3d});
    }else if(inferredTargetMode==='nearest-team'){
     const wantTeam=p.targetTeam??'player';
     let best=null,bestD=Infinity;
     for(const n of [...project.components,...host.getInstances()]){
      if(n.id===c.id||n.contract!=='native.mesh3d.v1'||n.sceneId!==host.getScene()||n.prototype||!visible(n))continue;
      const st=instanceState(n);
      if(!st||st.hp<=0||st.team!==wantTeam)continue;
      const pose=worldPose3d(n,{object,props,bodies3d}),d=Math.hypot(pose.x-cx,pose.z-cz);
      if(d<bestD){bestD=d;best=pose;}
     }
     if(!best)continue;
     targetPos=best;
    }else{
     targetPos={x:p.targetX??0,y:p.targetY??cy,z:p.targetZ??0};
    }
    const tx=targetPos?.x??cx,ty=targetPos?.y??cy,tz=targetPos?.z??cz;
    const dx=tx-cx,dz=tz-cz,dist=Math.hypot(dx,dz),stop=p.stopDistance??2.5;
    let nx=cx,ny=cy,nz=cz;
    const homingBolt=p.mode==='chase-camera'&&inferredTargetMode==='camera'&&stop<=.5;
    const arriveKey=behavior.id+':'+c.id;
    if((p.mode==='chase-camera'||p.mode==='approach')&&dist>stop&&dist>1e-4){
     const step=Math.min(dist-stop,p.speed*dt);nx+=dx/dist*step;nz+=dz/dist*step;
     if(homingBolt)ny+=(ty-cy)*(step/dist);
    }else if((p.mode==='chase-camera'||p.mode==='approach')&&dist<=stop+.05){
     if(!arrived3d.has(arriveKey)){arrived3d.add(arriveKey);emit(instanceEvent('arrive3d',c));}
    }else if((p.mode==='strafe-camera'||p.mode==='orbit')&&dist>1e-4){
     const txDir=-dz/dist,tzDir=dx/dist;
     if(p.mode==='orbit'&&dist>stop+.35){
      const radial=Math.min(dist-stop,p.speed*dt*.65);
      nx+=(dx/dist)*radial+txDir*p.speed*dt*.75;
      nz+=(dz/dist)*radial+tzDir*p.speed*dt*.75;
     }else{
      nx+=txDir*p.speed*dt;nz+=tzDir*p.speed*dt;
      if(p.mode==='orbit'&&stop>0){
       const nd=Math.hypot(nx-tx,nz-tz);
       if(nd>1e-4){nx=tx+(nx-tx)/nd*stop;nz=tz+(nz-tz)/nd*stop;}
      }
     }
    }else if(p.mode==='patrol'){nx+=Math.cos(host.getTime()*1.5)*p.speed*dt;}
    const stageWalls=homingBolt?[]:walls.filter(w=>w.stageId===stageComp.id&&w.id!==c.id);
    const resolved=homingBolt?{x:nx,z:nz}:resolveWallSlide3d(nx,nz,.45,stageWalls,p.boundsX??12,p.boundsZ??12);
    const o=overrides.get(c.id)??{transform:[...c.transform],parameters:{}};
    o.parameters.x=resolved.x;if(homingBolt)o.parameters.y=ny;o.parameters.z=resolved.z;
    const moveDx=resolved.x-cx,moveDz=resolved.z-cz,yawOff=p.yawOffset??0;
    if(p.orientToMove&&Math.hypot(moveDx,moveDz)>1e-4)o.parameters.ry=Math.atan2(moveDx,moveDz)+yawOff;
    else if(p.faceCamera!==false&&targetPos)o.parameters.ry=Math.atan2(tx-resolved.x,tz-resolved.z)+yawOff;
    overrides.set(c.id,o);
   }
  }
 }
 function launchAction3d(a,event={}){
  const proto=byId.get(a.prototypeId);
  if(!proto||!proto.prototype||proto.contract!=='native.mesh3d.v1'||proto.sceneId!==host.getScene())return;
  const beh=behaviorOn('projectile-3d',proto.id)?.parameters??{};
  const fromMode=a.fromMode??(a.fromComponentId?'component':'self');
  let sx,sy,sz,fromNode=null;
  if(fromMode==='self'||fromMode==='other'){
   const eid=fromMode==='other'?event.otherInstanceId:(event.selfInstanceId??event.instanceId);
   fromNode=(eid?object(eid):undefined)??(fromMode==='self'&&event.targetId?object(event.targetId):undefined)??(a.fromComponentId?object(a.fromComponentId):undefined);
   if(!fromNode&&fromMode==='self'&&event.componentId)fromNode=object(event.componentId);
   if(!fromNode||fromNode.contract!=='native.mesh3d.v1'||!visible(fromNode))return;
   const pose=worldPose3d(fromNode,{object,props,bodies3d});
   const co=Math.cos(pose.ry),si=Math.sin(pose.ry),ox=a.offsetX??0,oy=a.offsetY??0,oz=a.offsetZ??0;
   sx=pose.x+ox*co+oz*si;sy=pose.y+oy;sz=pose.z-ox*si+oz*co;
  }else if(fromMode==='component'){
   const src=a.fromComponentId?byId.get(a.fromComponentId):undefined;
   const candidates=src&&src.sceneId===host.getScene()?targetsFor(src).filter(n=>visible(n)&&(instanceState(n)?.hp??1)>0):[];
   fromNode=candidates[0];
   if(!fromNode||fromNode.contract!=='native.mesh3d.v1')return;
   const pose=worldPose3d(fromNode,{object,props,bodies3d});
   const co=Math.cos(pose.ry),si=Math.sin(pose.ry),ox=a.offsetX??0,oy=a.offsetY??0,oz=a.offsetZ??0;
   sx=pose.x+ox*co+oz*si;sy=pose.y+oy;sz=pose.z-ox*si+oz*co;
  }else{
   sx=(a.x??0)+(a.offsetX??0);sy=(a.y??0)+(a.offsetY??0);sz=(a.z??0)+(a.offsetZ??0);
  }
  const targetMode=a.targetMode??(a.targetComponentId?'component':a.targetTeam?'nearest-team':a.targetX!==undefined||a.targetZ!==undefined?'point':'self');
  let targetNode=null,tx=a.targetX??0,ty=a.targetY??0,tz=a.targetZ??0;
  if(targetMode==='self'||targetMode==='other'){
   const eid=targetMode==='other'?event.otherInstanceId:(event.selfInstanceId??event.instanceId);
   targetNode=(eid?object(eid):undefined)??(targetMode==='self'&&event.targetId?object(event.targetId):undefined)??(event.componentId?object(event.componentId):undefined);
   if(!targetNode||targetNode.contract!=='native.mesh3d.v1')return;
   const pose=worldPose3d(targetNode,{object,props,bodies3d});
   tx=pose.x;ty=pose.y+.35;tz=pose.z;
  }else if(targetMode==='component'){
   const tc=a.targetComponentId?byId.get(a.targetComponentId):undefined;
   const list=tc&&tc.sceneId===host.getScene()?targetsFor(tc).filter(n=>visible(n)):[];
   targetNode=list.find(n=>(instanceState(n)?.hp??1)>0);
   if(!targetNode||targetNode.contract!=='native.mesh3d.v1')return;
   const pose=worldPose3d(targetNode,{object,props,bodies3d});
   tx=pose.x;ty=pose.y+.35;tz=pose.z;
  }else if(targetMode==='nearest-team'){
   const wantTeam=a.targetTeam??beh.targetTeam??'enemy';
   let best=null,bestD=Infinity;
   for(const n of [...project.components,...host.getInstances()]){
    if(n.id===fromNode?.id||n.contract!=='native.mesh3d.v1'||n.sceneId!==host.getScene()||n.prototype||!visible(n))continue;
    const st=instanceState(n);
    if(!st||st.hp<=0||(wantTeam!=='any'&&st.team!==wantTeam))continue;
    const pose=worldPose3d(n,{object,props,bodies3d}),d=Math.hypot(pose.x-sx,pose.z-sz);
    if(d<bestD){bestD=d;best={node:n,pose};}
   }
   if(!best)return;
   targetNode=best.node;tx=best.pose.x;ty=best.pose.y+.35;tz=best.pose.z;
  }
  const node=spawnPrototype3d(proto.id,sx,sy,sz);
  if(!node)return;
  const speed=Math.max(.5,a.speed??beh.speed??14);
  const arcHeight=Math.max(0,a.arcHeight??beh.arcHeight??2);
  const horizDist=Math.hypot(tx-sx,tz-sz);
  const duration=Math.max(.08,horizDist/speed);
  projectiles3d.set(node.id,{
   id:node.id,node,fromId:fromNode?.id,start:{x:sx,y:sy,z:sz},targetId:targetNode?.id,targetPos:{x:tx,y:ty,z:tz},
   speed,arcHeight,homing:Boolean(beh.homing),hitRadius:beh.hitRadius??.8,
   maxLifetime:beh.maxLifetimeSeconds??5,targetTeam:a.targetTeam??beh.targetTeam??'any',
   damage:beh.damage??1,despawnOnHit:beh.despawnOnHit!==false,orientToVelocity:beh.orientToVelocity!==false,
   elapsed:0,duration,pendingDespawn:false,
  });
 }
 function tickProjectiles3d(dt){
  for(const [id,proj]of [...projectiles3d]){
   if(proj.pendingDespawn){
    projectiles3d.delete(id);
    host.despawn?.(id);
    continue;
   }
   const node=object(id);
   if(!node||!runtimeNodes.has(id)){projectiles3d.delete(id);continue;}
   proj.elapsed+=dt;
   if(proj.homing&&proj.targetId){
    const liveTarget=object(proj.targetId);
    if(liveTarget&&visible(liveTarget)&&(instanceState(liveTarget)?.hp??1)>0){
     const pose=worldPose3d(liveTarget,{object,props,bodies3d});
     proj.targetPos={x:pose.x,y:pose.y+.35,z:pose.z};
    }
   }
   const u=Math.min(1,proj.elapsed/Math.max(.05,proj.duration));
   const prevPose=worldPose3d(node,{object,props,bodies3d});
   const nx=proj.start.x+(proj.targetPos.x-proj.start.x)*u;
   const nz=proj.start.z+(proj.targetPos.z-proj.start.z)*u;
   const ny=proj.start.y+(proj.targetPos.y-proj.start.y)*u+4*proj.arcHeight*u*(1-u);
   const o=overrides.get(id)??{transform:[...node.transform],parameters:{}};
   o.parameters.x=nx;o.parameters.y=ny;o.parameters.z=nz;
   if(proj.orientToVelocity){
    const vx=nx-prevPose.x,vy=ny-prevPose.y,vz=nz-prevPose.z;
    if(Math.hypot(vx,vz)>1e-4)o.parameters.ry=Math.atan2(vx,vz);
    if(Math.hypot(vx,vy,vz)>1e-4)o.parameters.rx=-Math.atan2(vy,Math.max(1e-4,Math.hypot(vx,vz)));
   }
   overrides.set(id,o);
   let hitTarget=null;
   if(proj.targetId){
    const tc=object(proj.targetId);
    if(tc&&visible(tc)&&(instanceState(tc)?.hp??1)>0){
     const tp=worldPose3d(tc,{object,props,bodies3d});
     const d=Math.hypot(nx-tp.x,ny-(tp.y+.35),nz-tp.z);
     if(d<=proj.hitRadius)hitTarget=tc;
    }
   }
   if(!hitTarget&&proj.targetTeam!=='any'){
    for(const n of [...project.components,...host.getInstances()]){
     if(n.id===id||n.id===proj.fromId||n.contract!=='native.mesh3d.v1'||n.sceneId!==host.getScene()||n.prototype||!visible(n))continue;
     const st=instanceState(n);
     if(!st||st.hp<=0||st.team!==proj.targetTeam)continue;
     const tp=worldPose3d(n,{object,props,bodies3d});
     if(Math.hypot(nx-tp.x,ny-(tp.y+.35),nz-tp.z)<=proj.hitRadius){hitTarget=n;break;}
    }
   }
   if(hitTarget||u>=1){
    if(hitTarget&&proj.damage>0&&instanceState(hitTarget))host.modifyInstance?.(hitTarget,'hp','sub',proj.damage);
    if(hitTarget)emit(instanceEvent('projectileHit3d',node,hitTarget));
    if(proj.despawnOnHit){
     o.parameters.visible=false;o.parameters.opacity=0;overrides.set(id,o);
     proj.pendingDespawn=true;
    }else{
     projectiles3d.delete(id);
    }
    continue;
   }
   if(proj.elapsed>=proj.maxLifetime){
    projectiles3d.delete(id);
    host.despawn?.(id);
   }
  }
 }
 function draw3dHpBars(){
  if(!stage3dMgr)return;
  for(const behavior of project.gameplay.filter(b=>b.kind==='instance-state'&&b.parameters.showHpBar)){
   const source=byId.get(behavior.componentId);
   if(!source||source.contract!=='native.mesh3d.v1'||source.sceneId!==host.getScene())continue;
   const bp=behavior.parameters;
   const bw=bp.hpBarWidth??54,bh=bp.hpBarHeight??7,offY=bp.hpBarOffsetY??-12;
   for(const c of targetsFor(source)){
    if(!visible(c))continue;
    const st=instanceState(c);
    if(!st||st.hp<=0||st.maxHp<=0)continue;
    if(!bp.showHpBarWhenFull&&st.hp>=st.maxHp)continue;
    const proj=projectMeshBoundsToStage(c);
    if(!proj||proj.behindCamera)continue;
    const ratio=Math.max(0,Math.min(1,st.hp/st.maxHp));
    const cx=proj.anchors.top.x,cy=proj.anchors.top.y+offY;
    const x=cx-bw/2,y=cy-bh/2,r=Math.min(bh/2,3);
    ctx.save();
    ctx.fillStyle=bp.hpBarBgColor??'#1b120ecc';
    ctx.beginPath();
    if(typeof ctx.roundRect==='function')ctx.roundRect(x-1.5,y-1.5,bw+3,bh+3,r+1);
    else ctx.rect(x-1.5,y-1.5,bw+3,bh+3);
    ctx.fill();
    ctx.fillStyle=bp.hpBarColor??(ratio>.5?'#5ee06a':ratio>.25?'#f5b841':'#e85046');
    const fw=Math.max(2,bw*ratio);
    ctx.beginPath();
    if(typeof ctx.roundRect==='function')ctx.roundRect(x,y,fw,bh,r);
    else ctx.rect(x,y,fw,bh);
    ctx.fill();
    if(bp.hpBarBorderColor){
     ctx.strokeStyle=bp.hpBarBorderColor;ctx.lineWidth=1.2;
     ctx.beginPath();
     if(typeof ctx.roundRect==='function')ctx.roundRect(x-1,y-1,bw+2,bh+2,r+1);
     else ctx.rect(x-1,y-1,bw+2,bh+2);
     ctx.stroke();
    }
    ctx.restore();
   }
  }
 }
 function spawnAction3d(a){
  const count=Math.max(1,Math.min(16,Math.floor(a.count??1)));
  if(a.fromComponentId!==undefined||a.fromTeam!==undefined){
   let emitters=[];
   if(a.fromComponentId!==undefined){
    const src=byId.get(a.fromComponentId);
    if(src&&src.sceneId===host.getScene())emitters=targetsFor(src).filter(n=>visible(n)&&(instanceState(n)?.hp??1)>0);
   }else{
    const seen=new Set();
    for(const n of [...project.components,...host.getInstances()]){
     if(n.contract!=='native.mesh3d.v1'||n.sceneId!==host.getScene()||n.prototype||seen.has(n.id)||!visible(n))continue;
     const st=instanceState(n);
     if(st&&st.hp>0&&(a.fromTeam==='any'||st.team===a.fromTeam)){seen.add(n.id);emitters.push(n);}
    }
   }
   if(!emitters.length)return;
   const ox=a.offsetX??0,oy=a.offsetY??0,oz=a.offsetZ??0;
   for(let i=0;i<count;i++){
    const em=emitters[(host.nextEmitter3dCursor())%emitters.length],pose=worldPose3d(em,{object,props,bodies3d});
    const co=Math.cos(pose.ry),si=Math.sin(pose.ry);
    const jx=a.jitterX?(instanceEngine.rng.next()*2-1)*a.jitterX:0,jz=a.jitterZ?(instanceEngine.rng.next()*2-1)*a.jitterZ:0;
    spawnPrototype3d(a.prototypeId,pose.x+ox*co+oz*si+jx,pose.y+oy,pose.z-ox*si+oz*co+jz);
   }
   return;
  }
  for(let index=0;index<count;index++){const jx=a.jitterX?(instanceEngine.rng.next()*2-1)*a.jitterX:0,jz=a.jitterZ?(instanceEngine.rng.next()*2-1)*a.jitterZ:0;spawnPrototype3d(a.prototypeId,a.x+jx,a.y,a.z+jz);}
 }
 function spawnPrototype3d(prototypeId,x,y,z){
  if(host.getInstances().length>=128){diagnose('Instance budget exhausted');return;}
  const proto=byId.get(prototypeId),size=id=>1+project.components.filter(c=>c.parentId===id).reduce((sum,c)=>sum+size(c.id),0);
  if(runtimeNodes.size+size(proto.id)>4096){diagnose('Runtime node budget exhausted');return;}
  const rootId='instance.'+(host.nextSerial());
  function cloneNode(source,parentId){const id=source.id===proto.id?rootId:rootId+':'+source.id,node={...source,id,runtimeId:id,instanceId:rootId,prototypeId:source.id,prototype:false,parentId,transform:[...source.transform],parameters:{...source.parameters},spawnTime:host.getTime()};runtimeNodes.set(id,node);for(const child of project.components.filter(c=>c.parentId===source.id))cloneNode(child,id);return node;}
  const root=cloneNode(proto,proto.parentId);root.parameters.x=x;root.parameters.y=y;root.parameters.z=z;host.getInstances().push(root);initializeInstanceState(root);return root;
 }
 function performRaycast3d(a){
  if(!stage3dMgr)return;
  const stageComp=byId.get(a.stageId);if(!stageComp||stageComp.sceneId!==host.getScene())return;
  stage3dMgr.triggerRecoil?.(stageComp.id);
  const p=props(stageComp),m=world(stageComp),sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
  const prev=stage3dMgr.getStage(stageComp),useBleed=Boolean(prev?.isFullBleed&&prev.lastWidth>0&&prev.lastHeight>0);
  const {entry}=stage3dMgr.syncStage(stageComp,{time:host.getTime(),ambientTime:host.getAmbientTime(),propsOf:props,bodies3d,fpsPose:fpsStates.get(stageComp.id),orbitPose:orbitPoseFor(stageComp),instances3d:live3dInstances(stageComp.id),aimLocked:Boolean(host.getAiming3d()),runnerPose:runnerPoseFor(stageComp),groundFn:ground3d,worldWidth:useBleed?prev.lastWidth:p.width*sx,worldHeight:useBleed?prev.lastHeight:p.height*sy,designHeight:useBleed?prev.lastDesignH:p.height*sy});
  let ndcX=0,ndcY=0;
  if(a.mode==='pointer'){
   if(useBleed){
    ndcX=(host.getLastPointer().x-prev.lastX)/Math.max(1,prev.lastWidth)*2-1;
    ndcY=1-(host.getLastPointer().y-prev.lastY)/Math.max(1,prev.lastHeight)*2;
   }else{
    const local=point(inverseMatrix(m),host.getLastPointer().x,host.getLastPointer().y);
    ndcX=local.x/Math.max(1,p.width)*2-1;ndcY=1-local.y/Math.max(1,p.height)*2;
   }
  }
  const occluders=new Set(project.gameplay.filter(b=>b.kind==='physics-3d'&&b.parameters.mode!=='dynamic').map(b=>b.componentId));
  const team=a.targetTeam??'any';
  const isTarget=id=>{
   const c=object(id);if(!c||!visible(c))return false;
   if(team!=='any')return instanceState(c)?.team===team;
   return Boolean(instanceState(c))||!occluders.has(c.prototypeId??c.id);
  };
  const hitResult=entry.raycast(ndcX,ndcY,a.maxDistance??80,{isTarget,isOccluder:id=>occluders.has(id)});
  if(hitResult){const target=object(hitResult.id);if(target)emit(instanceEvent('raycastHit3d',target,stageComp));}
  else emit({kind:'raycastMiss3d',componentId:stageComp.id});
 }
 function projectMeshBoundsToStage(c,stageInfo){
  if(!stage3dMgr||!c||c.contract!=='native.mesh3d.v1')return null;
  const stageComp=stageInfo?.stageComp??findStage3dOf(c,object);if(!stageComp)return null;
  const entry=stageInfo?.entry??stage3dMgr.getStage(stageComp);
  const fullBleed=stageInfo?stageInfo.fullBleed:Boolean(entry?.isFullBleed);
  const localW=stageInfo?(fullBleed?stageInfo.worldWidth:stageInfo.stageWidth):(entry?.lastWidth??0);
  const localH=stageInfo?(fullBleed?stageInfo.worldHeight:stageInfo.stageHeight):(entry?.lastHeight??0);
  if(!entry||localW<=0||localH<=0)return null;
  const raw=entry.projectNodeBounds?.(c.id,localW,localH);
  if(!raw)return null;
  const toStage=pt=>{
   if(fullBleed){const ox=stageInfo?stageInfo.drawX:(entry.lastX??0),oy=stageInfo?stageInfo.drawY:(entry.lastY??0);return {x:ox+pt.x,y:oy+pt.y};}
   const sm=stageInfo?.m??world(stageComp);
   return point(sm,pt.x,pt.y);
  };
  if(raw.behindCamera){
   return {id:c.id,stageId:stageComp.id,visible:raw.visible,behindCamera:true,localBounds:raw,stageLocalWidth:localW,stageLocalHeight:localH,stageEntry:entry,bounds:{left:0,right:0,top:0,bottom:0,width:0,height:0,centerX:0,centerY:0},anchors:{center:{x:0,y:0},top:{x:0,y:0},bottom:{x:0,y:0}}};
  }
  const corners=[[raw.left,raw.top],[raw.right,raw.top],[raw.right,raw.bottom],[raw.left,raw.bottom]].map(([x,y])=>toStage({x,y}));
  const left=Math.min(...corners.map(pt=>pt.x)),right=Math.max(...corners.map(pt=>pt.x)),top=Math.min(...corners.map(pt=>pt.y)),bottom=Math.max(...corners.map(pt=>pt.y));
  const bounds={left,right,top,bottom,width:Math.max(0,right-left),height:Math.max(0,bottom-top),centerX:(left+right)/2,centerY:(top+bottom)/2};
  const anchors={center:toStage(raw.anchors.center),top:toStage(raw.anchors.top),bottom:toStage(raw.anchors.bottom)};
  return {id:c.id,stageId:stageComp.id,visible:raw.visible,behindCamera:false,localBounds:raw,stageLocalWidth:localW,stageLocalHeight:localH,stageEntry:entry,bounds,anchors};
 }
 function syncStagesAndAnchors3d(stage){
  resolvedAnchors3d.clear();
  projected3dBounds.clear();
  if(!stage3dMgr)return;
  const activeAnchors=[];
  for(const [compId,cfg]of uiAnchors3d){
   const comp=byId.get(compId);
   if(comp&&comp.sceneId===host.getScene())activeAnchors.push({comp,cfg});
  }
  if(!activeAnchors.length)return;
  const stageInfos=new Map();
  for(const stageComp of project.components){
   if(stageComp.contract!=='native.stage3d.v1'||stageComp.sceneId!==host.getScene()||stageComp.prototype||!visible(stageComp))continue;
   const fullBleed=Boolean(fullBleed3dIds.has(stageComp.id)&&host.getRenderBleed());
   const m=world(stageComp),sp=rawProps(stageComp),sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
   const worldWidth=fullBleed?host.getRenderBleed().w:sp.width*sx,worldHeight=fullBleed?host.getRenderBleed().h:sp.height*sy;
   const drawX=fullBleed?host.getRenderBleed().x:0,drawY=fullBleed?host.getRenderBleed().y:0;
   const designHeight=fullBleed?stage.height:sp.height*sy;
   const {entry}=stage3dMgr.syncStage(stageComp,{time:host.getTime(),ambientTime:host.getAmbientTime(),propsOf:rawProps,bodies3d,fpsPose:fpsStates.get(stageComp.id),orbitPose:orbitPoseFor(stageComp),instances3d:live3dInstances(stageComp.id),aimLocked:Boolean(host.getAiming3d()),runnerPose:runnerPoseFor(stageComp),groundFn:ground3d,worldWidth,worldHeight,designHeight});
   Object.assign(entry,{lastX:drawX,lastY:drawY,lastWidth:fullBleed?worldWidth:sp.width,lastHeight:fullBleed?worldHeight:sp.height,lastDesignH:designHeight,isFullBleed:fullBleed});
   stageInfos.set(stageComp.id,{stageComp,entry,m,fullBleed,drawX,drawY,worldWidth,worldHeight,stageWidth:sp.width,stageHeight:sp.height});
  }
  const boundsRect=anchorBounds(stage);
  const rawVisible=node=>{for(let cur=node;cur;cur=cur.parentId?object(cur.parentId):undefined){const rp=rawProps(cur);if(!rp.visible||rp.opacity<=0)return false;}return true;};
  for(const {comp,cfg}of activeAnchors){
   const ownerVisible=rawVisible(comp),targetComp=object(cfg.targetId),stageComp=targetComp?findStage3dOf(targetComp,object):undefined;
   const stageInfo=stageComp?stageInfos.get(stageComp.id):undefined;
   const runner=activeLaneRunner(stageComp?.id),allGates=runner?.snapshot().gates??[],upcomingGates=allGates.filter(gate=>gate.enabled&&!gate.hidden&&gate.z<=runner.state.z+.5),nearestGateZ=upcomingGates.length?Math.max(...upcomingGates.map(gate=>gate.z)):undefined;
   const isGateComp=allGates.some(gate=>gate.id===targetComp?.id),gate=upcomingGates.find(gate=>gate.id===targetComp?.id),targetVisible=Boolean(targetComp&&stageInfo&&rawVisible(targetComp)&&(!isGateComp||(gate&&(nearestGateZ===undefined||gate.z>=nearestGateZ-.001))));
   const proj=targetComp&&stageInfo?projectMeshBoundsToStage(targetComp,stageInfo):null;
   const behindCamera=Boolean(!proj||proj.behindCamera);
   let clippedFraction=1,offscreen=true;
   if(proj&&!proj.behindCamera){
    const tb=proj.bounds;
    const interW=Math.max(0,Math.min(tb.right,boundsRect.right)-Math.max(tb.left,boundsRect.left));
    const interH=Math.max(0,Math.min(tb.bottom,boundsRect.bottom)-Math.max(tb.top,boundsRect.top));
    if(tb.width<.5&&tb.height<.5){
     const insidePt=tb.centerX>=boundsRect.left&&tb.centerX<=boundsRect.right&&tb.centerY>=boundsRect.top&&tb.centerY<=boundsRect.bottom;
     clippedFraction=insidePt?0:1;offscreen=!insidePt;
    }else{
     const area=Math.max(1,tb.width*tb.height);
     clippedFraction=Math.max(0,Math.min(1,1-(interW*interH)/area));
     offscreen=interW<=0||interH<=0;
    }
   }
   const baseP=rawProps(comp);
   let fittedWidth,fittedHeight,groupScaleX,groupScaleY;
   if(proj&&!proj.behindCamera&&cfg.fitToProjectedBounds){
    const pad=cfg.paddingPx??10,minSz=cfg.minSizePx??48,maxSz=cfg.maxSizePx??260;
    let rw=proj.bounds.width+pad*2,rh=proj.bounds.height+pad*2;
    if(cfg.squareBounds){const side=Math.max(rw,rh);rw=side;rh=side;}
    fittedWidth=Math.max(minSz,Math.min(maxSz,rw));
    fittedHeight=Math.max(minSz,Math.min(maxSz,rh));
    if(comp.contract==='native.group.v1'&&baseP.width>0&&baseP.height>0){
     groupScaleX=fittedWidth/baseP.width;
     groupScaleY=fittedHeight/baseP.height;
    }
   }
   const effW=fittedWidth??baseP.width,effH=fittedHeight??baseP.height;
   const anchorPt=proj&&!proj.behindCamera?(proj.anchors[cfg.anchor??'center']??{x:proj.bounds.centerX,y:proj.bounds.centerY}):null;
   let cx=anchorPt?anchorPt.x+(cfg.offsetX??0):0,cy=anchorPt?anchorPt.y+(cfg.offsetY??0):0;
   const offscreenMode=cfg.offscreen??'hide';
   if(anchorPt&&offscreenMode==='clamp'){
    const halfW=effW/2,halfH=effH/2;
    cx=Math.max(boundsRect.left+halfW,Math.min(boundsRect.right-halfW,cx));
    cy=Math.max(boundsRect.top+halfH,Math.min(boundsRect.bottom-halfH,cy));
   }
   let overlayVisible=ownerVisible;
   if((cfg.syncVisibility!==false)&&!targetVisible)overlayVisible=false;
   if(behindCamera)overlayVisible=false;
   if(offscreenMode==='hide'&&offscreen)overlayVisible=false;
   const entry={
    componentId:comp.id,targetId:cfg.targetId,stageId:stageComp?.id??null,config:cfg,
    ownerHiddenByAuthor:!ownerVisible,targetVisible,visible:overlayVisible,behindCamera,offscreen,clippedFraction,
    targetBounds:proj&&!proj.behindCamera?proj.bounds:null,
    localBounds:proj?.localBounds??null,stageLocalWidth:proj?.stageLocalWidth??0,stageLocalHeight:proj?.stageLocalHeight??0,stageEntry:proj?.stageEntry??null,
    anchorPoint:anchorPt,cx,cy,width:effW,height:effH,fittedWidth,fittedHeight,groupScaleX,groupScaleY,
    showHighlight:Boolean(cfg.showHighlight&&overlayVisible&&proj&&!proj.behindCamera),
   };
   resolvedAnchors3d.set(comp.id,entry);
   if(proj&&!proj.behindCamera){
    projected3dBounds.set(cfg.targetId,{...proj.bounds,visible:targetVisible,behindCamera:false,offscreen,clippedFraction:Number(clippedFraction.toFixed(3))});
   }
  }
  const gateAnchors=activeAnchors.map(({comp})=>resolvedAnchors3d.get(comp.id)).filter(anchor=>anchor?.visible&&behaviorOn('gate-3d',anchor.targetId)).sort((a,b)=>a.cx-b.cx);
  for(let index=0;index+1<gateAnchors.length;index++){
   const left=gateAnchors[index],right=gateAnchors[index+1],required=(left.width+right.width)/2+4,delta=right.cx-left.cx;
   if(Math.abs(delta)>=required||Math.abs(left.cy-right.cy)>=Math.max(left.height,right.height))continue;
   const direction=delta<0?-1:1,adjust=(required-Math.abs(delta))/2;
   left.cx=Math.max(boundsRect.left+left.width/2,left.cx-direction*adjust);
   right.cx=Math.min(boundsRect.right-right.width/2,right.cx+direction*adjust);
  }
 }
 function drawAnchor3dHighlight(anchor){
  if(!anchor?.showHighlight||!anchor.targetBounds)return;
  const tb=anchor.targetBounds,cfg=anchor.config,pad=cfg.paddingPx??10,minSz=cfg.minSizePx??48,maxSz=cfg.maxSizePx??260;
  let w=Math.max(minSz,Math.min(maxSz,tb.width+pad*2)),h=Math.max(minSz,Math.min(maxSz,tb.height+pad*2));
  if(cfg.squareBounds){const side=Math.max(w,h);w=side;h=side;}
  const cx=tb.centerX,cy=tb.centerY,style=cfg.highlightStyle??'pulse-ring',col=cfg.highlightColor??'#fff0bd';
  if(style==='none')return;
  const pulse=(style==='pulse-ring'||style==='reticle')&&!reducedMotion?.matches?Math.sin(host.getAmbientTime()*4.2):0;
  const wave=style==='pulse-ring'&&!reducedMotion?.matches?(host.getAmbientTime()*.9)%1:0;
  ctx.save();
  if(style==='box'||style==='reticle'){
   const grow=style==='reticle'?1+pulse*.04:1;
   const halfW=(w/2)*grow,halfH=(h/2)*grow,l=cx-halfW,t=cy-halfH,r=cx+halfW,b=cy+halfH,arm=Math.max(8,Math.min(18,Math.min(w,h)*.28));
   const drawBrackets=(strokeStyle,lineWidth)=>{
    ctx.strokeStyle=strokeStyle;ctx.lineWidth=lineWidth;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();
    ctx.moveTo(l,t+arm);ctx.lineTo(l,t);ctx.lineTo(l+arm,t);
    ctx.moveTo(r-arm,t);ctx.lineTo(r,t);ctx.lineTo(r,t+arm);
    ctx.moveTo(r,b-arm);ctx.lineTo(r,b);ctx.lineTo(r-arm,b);
    ctx.moveTo(l+arm,b);ctx.lineTo(l,b);ctx.lineTo(l,b-arm);
    if(style==='reticle'){
     const tick=Math.max(4,Math.min(9,Math.min(w,h)*.14));
     ctx.moveTo(cx-tick,cy);ctx.lineTo(cx+tick,cy);
     ctx.moveTo(cx,cy-tick);ctx.lineTo(cx,cy+tick);
    }
    ctx.stroke();
   };
   drawBrackets('#00000077',5.5);
   drawBrackets(col,2.6);
  }else{
   const rx=Math.max(22,(w/2)*(1+pulse*.035)),ry=Math.max(22,(h/2)*(1+pulse*.035));
   if(style==='pulse-ring'&&!reducedMotion?.matches){
    ctx.save();
    ctx.globalAlpha*=.48*(1-wave);
    ctx.strokeStyle=col;ctx.lineWidth=2.5;
    ctx.beginPath();ctx.ellipse(cx,cy,rx*(1+wave*.18),ry*(1+wave*.18),0,0,Math.PI*2);ctx.stroke();
    ctx.restore();
   }
   ctx.save();
   ctx.globalAlpha*=.1;
   ctx.fillStyle=col;
   ctx.beginPath();ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2);ctx.fill();
   ctx.restore();
   ctx.strokeStyle='#00000066';ctx.lineWidth=5.5;
   ctx.beginPath();ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2);ctx.stroke();
   ctx.strokeStyle=col;ctx.lineWidth=3;
   ctx.beginPath();ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2);ctx.stroke();
  }
  ctx.restore();
 }
 function project3dToStage(compId){
  if(!stage3dMgr)return null;
  const c=object(compId);if(!c||c.contract!=='native.mesh3d.v1')return null;
  const stageComp=findStage3dOf(c,object);if(!stageComp)return null;
  const entry=stage3dMgr.getStage(stageComp);if(!entry||!entry.lastWidth||!entry.lastHeight)return null;
  const box=entry.projectNodeBounds?.(c.id,entry.lastWidth,entry.lastHeight);
  if(box&&!box.behindCamera){
   const pt=box.anchors?.center??{x:box.centerX,y:box.centerY};
   return entry.isFullBleed?{x:entry.lastX+pt.x,y:entry.lastY+pt.y}:point(world(stageComp),pt.x,pt.y);
  }
  const body=bodies3d.get(c.id),p=props(c);
  const local=entry.project({x:body?body.x:(p.x??0),y:body?body.y:(p.y??0),z:body?body.z:(p.z??0)},entry.lastWidth,entry.lastHeight);
  return entry.isFullBleed?{x:entry.lastX+local.x,y:entry.lastY+local.y}:point(world(stageComp),local.x,local.y);
 }
 function aim3dVelocity(){
  if(!host.getAiming3d()||!stage3dMgr)return {vx:0,vz:0,power:0,pull:0};
  const stageComp=byId.get(host.getAiming3d().stageId),entry=stage3dMgr.getStage(stageComp),body=bodies3d.get(host.getAiming3d().targetId),bp=host.getAiming3d().behavior.parameters;
  if(!entry||!body||!entry.lastWidth||!entry.lastHeight)return {vx:0,vz:0,power:0,pull:0};
  let sLocal,cLocal;
  if(entry.isFullBleed){
   sLocal={x:host.getAiming3d().start.x-entry.lastX,y:host.getAiming3d().start.y-entry.lastY};
   cLocal={x:host.getAiming3d().current.x-entry.lastX,y:host.getAiming3d().current.y-entry.lastY};
  }else{
   const inv=inverseMatrix(world(stageComp));
   sLocal=point(inv,host.getAiming3d().start.x,host.getAiming3d().start.y);cLocal=point(inv,host.getAiming3d().current.x,host.getAiming3d().current.y);
  }
  const pull=Math.hypot(host.getAiming3d().current.x-host.getAiming3d().start.x,host.getAiming3d().current.y-host.getAiming3d().start.y);
  const a=entry.unproject(sLocal.x,sLocal.y,entry.lastWidth,entry.lastHeight,body.y);
  const b=entry.unproject(cLocal.x,cLocal.y,entry.lastWidth,entry.lastHeight,body.y);
  if(!a||!b)return {vx:0,vz:0,power:0,pull};
  let vx=(a.x-b.x)*bp.dragScale,vz=(a.z-b.z)*bp.dragScale;
  const speed=Math.hypot(vx,vz);
  if(speed>bp.maxSpeed){vx*=bp.maxSpeed/speed;vz*=bp.maxSpeed/speed;}
  return {vx,vz,power:Math.min(1,Math.hypot(vx,vz)/Math.max(.001,bp.maxSpeed)),pull};
 }
 function updateAim3d(p){
  if(!host.getAiming3d()||!stage3dMgr)return;
  host.getAiming3d().current=p;
  const launch=aim3dVelocity(),bp=host.getAiming3d().behavior.parameters;
  host.getAiming3d().power=launch.power;
  if(bp.powerVariableId)host.getVariables()[bp.powerVariableId]=launch.power;
  const stageComp=byId.get(host.getAiming3d().stageId),entry=stage3dMgr.getStage(stageComp),body=bodies3d.get(host.getAiming3d().targetId);
  if(entry&&body&&bp.showTrajectory&&launch.pull>=bp.minPullPx){
   const {walls,zones}=collect3d();
   entry.setGuide(predictTrajectory3d({body,walls,zones,vx:launch.vx,vz:launch.vz,dots:bp.trajectoryDots}));
  }else entry?.setGuide([]);
 }
 function pickableMesh3dSnapshot(){
  const result={};
  if(!stage3dMgr)return result;
  const clickMeshIds=new Set(project.events.filter(ev=>ev.kind==='click'&&byId.get(ev.componentId)?.contract==='native.mesh3d.v1').map(ev=>ev.componentId));
  if(!clickMeshIds.size)return result;
  const stageBounds=anchorBounds(viewport()),syncedStages=new Map();
  for(const id of clickMeshIds){
   const authored=byId.get(id);
   if(!authored||authored.sceneId!==host.getScene())continue;
   const liveList=targetsFor(authored).filter(c=>visible(c)&&(instanceState(c)?.hp??1)>0);
   for(const comp of liveList){
    const stageComp=findStage3dOf(comp,object);if(!stageComp||!visible(stageComp))continue;
    let stInfo=syncedStages.get(stageComp.id);
    if(!stInfo){
     const sp=props(stageComp),m=world(stageComp),sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[2],m[3]);
     const prev=stage3dMgr.getStage(stageComp),useBleed=Boolean(prev?.isFullBleed&&prev.lastWidth>0&&prev.lastHeight>0);
     const {entry}=stage3dMgr.syncStage(stageComp,{time:host.getTime(),ambientTime:host.getAmbientTime(),propsOf:props,bodies3d,fpsPose:fpsStates.get(stageComp.id),orbitPose:orbitPoseFor(stageComp),instances3d:live3dInstances(stageComp.id),aimLocked:Boolean(host.getAiming3d()),runnerPose:runnerPoseFor(stageComp),groundFn:ground3d,worldWidth:useBleed?prev.lastWidth:sp.width*sx,worldHeight:useBleed?prev.lastHeight:sp.height*sy,designHeight:useBleed?prev.lastDesignH:sp.height*sy});
     stInfo={entry,sp,inv:inverseMatrix(m),useBleed,prev};
     syncedStages.set(stageComp.id,stInfo);
    }
    const proj=projectMeshBoundsToStage(comp);
    if(!proj||proj.behindCamera)continue;
    const pt=proj.anchors.center;
    if(pt.x<stageBounds.left||pt.x>stageBounds.right||pt.y<stageBounds.top||pt.y>stageBounds.bottom)continue;
    let ndcX,ndcY;
    if(stInfo.useBleed){
     ndcX=(pt.x-stInfo.prev.lastX)/Math.max(1,stInfo.prev.lastWidth)*2-1;
     ndcY=1-(pt.y-stInfo.prev.lastY)/Math.max(1,stInfo.prev.lastHeight)*2;
    }else{
     const local=point(stInfo.inv,pt.x,pt.y);
     ndcX=local.x/Math.max(1,stInfo.sp.width)*2-1;
     ndcY=1-local.y/Math.max(1,stInfo.sp.height)*2;
    }
    const hit=stInfo.entry.pickNode?.(ndcX,ndcY,200,true);
    const picked=hit?object(hit.nodeId)??object(hit.rootId)??null:null;
    if(!picked)continue;
    let matches=false;
    for(let cur=picked;cur;cur=cur.parentId?object(cur.parentId):undefined){if(cur.id===comp.id){matches=true;break;}}
    if(matches){
     const row={x:pt.x,y:pt.y,width:proj.bounds.width,height:proj.bounds.height,...(comp.instanceId?{instanceId:comp.id}:{})};
     result[comp.id]=row;
     if(!result[authored.id])result[authored.id]=row;
    }
   }
  }
  return result;
 }
 function physics3dSnapshot(){
  return {
   bodies:[...bodies3d.values()].map(b=>({id:b.id,sourceId:b.sourceId,x:b.x,y:b.y,z:b.z,vx:b.vx,vy:b.vy,vz:b.vz,atRest:Boolean(b.atRest),captured:Boolean(b.captured),airborne:Boolean(b.airborne)})),
   aiming:host.getAiming3d()?{componentId:host.getAiming3d().sourceId,pointerId:host.getAiming3d().pointerId,power:host.getAiming3d().power}:null,
   projected:Object.fromEntries(projected3d),
   projectedBounds:Object.fromEntries(projected3dBounds),
   fps:Object.fromEntries([...fpsStates].map(([id,s])=>[id,{x:s.x,y:s.y,z:s.z,yaw:s.yaw,pitch:s.pitch}])),
   orbit:Object.fromEntries([...orbitStates].map(([id,s])=>[id,{yaw:s.yaw,pitch:s.pitch,targetYaw:s.targetYaw,targetPitch:s.targetPitch,distance:s.distance,dragging:Boolean(s.dragging)}])),
   pickable:pickableMesh3dSnapshot(),
   projectiles:[...projectiles3d.values()].filter(p=>!p.pendingDespawn).map(p=>({id:p.id,prototypeId:p.node.prototypeId,targetId:p.targetId??null,elapsed:p.elapsed})),
   laneRunner:laneRunnerSnapshot(),gates:gateSnapshot(),crowdSwarms:crowdSnapshot(),
   cubeMaze:Object.fromEntries([...cubeMazes].filter(([id])=>byId.get(id)?.sceneId===host.getScene()).map(([id,maze])=>{
    const r=maze.lastStageRect;
    const toStage=r?.fullBleed?(x,y)=>({x:r.x+x,y:r.y+y}):r?.m?(x,y)=>point(r.m,x,y):(x,y)=>({x,y});
    return [id,{...maze.snapshot(toStage),...(r?{center:toStage(r.w/2,r.h/2)}:{})}];
   })),
  };
 }

 return {body3dState,collect3d,tick3d,ensureOrbitState,initOrbitControllers,orbitPoseFor,ensureCubeMaze,initCubeMazes,stageHas3dMeshes,cubeMazePoseFor,applyCubeMazeResult,tapCubeMazeAt,tickOrbit3d,stage3dNdc,pickMesh3dAt,emitMesh3dClick,ensureFpsState,initFpsControllers,live3dInstances,applyFpsLookDelta,tickFps3d,spawnAction3d,spawnPrototype3d,launchAction3d,draw3dHpBars,resetCombat3d,performRaycast3d,projectMeshBoundsToStage,syncStagesAndAnchors3d,drawAnchor3dHighlight,project3dToStage,aim3dVelocity,updateAim3d,pickableMesh3dSnapshot,physics3dSnapshot,runnerPoseFor,resetLaneFeatures,beginLaneRunnerInput,moveLaneRunnerInput,endLaneRunnerInput};
}
