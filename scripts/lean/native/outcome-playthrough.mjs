import {CUBE_FACES} from './cube-maze.mjs';

// Observe the actual scene and author-defined progression without transferring
// a full simulation snapshot or embedded media across the browser boundary.
export function playbackProgress(state,elapsedMs){
 const variables=state?.variables??{};
 const phase=Object.entries(variables).find(([id])=>/(?:^|[._-])phase$/i.test(id))?.[1];
 const wave=Object.entries(variables).find(([id])=>/(?:^|[._-])wave$/i.test(id))?.[1];
 return {scene:state?.scene,phase:phase??wave??state?.scene,wave,elapsedMs,runtimeMs:Math.round((state?.time??0)*1000)};
}
export async function playToWin(page,project,session,{win,timeout}){
 const started=Date.now();
 const read=()=>page.evaluate(()=>{
  const state=globalThis.toraRuntime?.state?.();
  return {scene:state?.scene,variables:state?.variables,time:state?.time};
 });
 const winBindings=project.eventBindings.filter(binding=>binding.actions.some(action=>action.kind==='changeScene'&&win.includes(action.sceneId)));
 const arrival=project.events.some(event=>event.kind==='pathArrive'&&winBindings.some(binding=>binding.eventId===event.id));
 const maxDelay=Math.max(0,...winBindings.flatMap(binding=>binding.actions.map(action=>action.delaySeconds??0)));
 const stallMs=Math.max(arrival?6500:5000,maxDelay*1200+300);
 const deadline=Math.max(0,...project.gameplay.filter(b=>b.kind==='timer'&&/timeout|deadline/i.test(b.id)).map(b=>b.parameters.seconds));
 const limitMs=Math.min(120000,Math.max(45000,deadline*2000+stallMs));
 const result=state=>({available:win.includes(state.scene),required:true,mode:'real-play',progress:playbackProgress(state,Date.now()-started)});
 let lastKey,lastProgress=started;
 while(true){
  const state=await read(),now=Date.now();
  if(win.includes(state.scene)||timeout.includes(state.scene)||now-started>=limitMs)return result(state);
  const play=builtInPlaythrough(project,{sceneId:state.scene,winScenes:win});
  if(play){await play(page);return result(await read());}
  const target=await session.getPrimaryTarget(page,true);
  const key=JSON.stringify([state.scene,state.variables,target?.componentId]);
  if(key!==lastKey){lastProgress=now;lastKey=key;}
  if(now-lastProgress>=stallMs)return result(state);
  // Reloads, entrances and brief wave gaps can legitimately have no live target.
  if(target){
   await session.prepareClick(target,page);
   await session.click(target,page);
  }
  await page.waitForTimeout(target?180:90);
 }
}

// Trusted browser inputs for built-in demos whose mechanics require a specific gesture.
async function reachedScene(page,scene,timeout){
 return Boolean(await page.waitForFunction(id=>globalThis.toraRuntime?.state?.()?.scene===id,scene,{timeout}).catch(()=>null));
}

async function componentScreenPoints(page,project,ids){
 return page.evaluate(({project,ids})=>{
  const state=globalThis.toraRuntime?.state?.(),canvas=globalThis.document.querySelector('canvas');
  if(!state||!canvas)return {};
  const components=new Map(project.components.map(component=>[component.id,component])),layouts=new Map(project.gameplay.filter(behavior=>behavior.kind==='responsive-layout').map(behavior=>[behavior.componentId,behavior.parameters]));
  const multiply=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
  const local=component=>{
   const result=[...(state.components[component.id]?.transform??component.transform)],layout=layouts.get(component.id);
   if(layout&&state.viewport.landscape){
    result[4]+=layout.x-component.transform[4];result[5]+=layout.y-component.transform[5];
    result[0]*=layout.scaleX;result[1]*=layout.scaleX;result[2]*=layout.scaleY;result[3]*=layout.scaleY;
   }
   return result;
  };
  const world=component=>component.parentId?multiply(world(components.get(component.parentId)),local(component)):local(component);
  const rect=canvas.getBoundingClientRect(),scale=Math.min(rect.width/state.viewport.width,rect.height/state.viewport.height),ox=rect.left+(rect.width-state.viewport.width*scale)/2,oy=rect.top+(rect.height-state.viewport.height*scale)/2;
  return Object.fromEntries(ids.map(id=>{
   const component=components.get(id);if(!component)return [id,null];
   const visible=(state.components[id]?.parameters?.visible??component.parameters.visible)!==false;
   if(!visible)return [id,null];
   const matrix=world(component),width=state.components[id]?.parameters?.width??component.parameters.width,height=state.components[id]?.parameters?.height??component.parameters.height;
   return [id,{x:ox+(matrix[0]*width/2+matrix[2]*height/2+matrix[4])*scale,y:oy+(matrix[1]*width/2+matrix[3]*height/2+matrix[5])*scale}];
  }));
 },{project,ids});
}

async function playMatchBoard(page,project,behavior,{sceneId=project.base.startScene,winScenes=[],timeout=30000}={}){
 const boardId=behavior.componentId,deadline=Date.now()+timeout;
 while(Date.now()<deadline){
  const frame=await page.evaluate(id=>{
   const state=globalThis.toraRuntime?.state?.(),board=state?.match?.boards?.[id];
   return {scene:state?.scene,busy:board?.busy,move:board?.legalMoves?.[0]};
  },boardId);
  if(winScenes.includes(frame.scene))return true;
  if(frame.scene!==sceneId)return false;
  if(frame.busy||!frame.move){await page.waitForTimeout(100);continue;}
  const points=await componentScreenPoints(page,project,[frame.move.from,frame.move.to]);
  const from=points[frame.move.from],to=points[frame.move.to];if(!from||!to)return false;
  await page.mouse.click(from.x,from.y);await page.mouse.click(to.x,to.y);
  await page.waitForTimeout(180);
 }
 return false;
}

async function playTaggedDragDrop(page,project,{sceneId=project.base.startScene,winScenes=[],timeout=30000}={}){
 const deadline=Date.now()+timeout;
 const drags=project.gameplay.filter(behavior=>behavior.kind==='drag'&&behavior.parameters.tag&&project.components.some(component=>component.id===behavior.componentId&&component.sceneId===sceneId));
 const zones=project.gameplay.filter(behavior=>behavior.kind==='drop-zone'&&project.components.some(component=>component.id===behavior.componentId&&component.sceneId===sceneId));
 for(const drag of drags){
  const zone=zones.find(candidate=>candidate.parameters.acceptTags.includes(drag.parameters.tag));if(!zone)continue;
  const points=await componentScreenPoints(page,project,[drag.componentId,zone.componentId]),from=points[drag.componentId],to=points[zone.componentId];
  if(!from||!to)continue;
  await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(to.x,to.y,{steps:8});await page.mouse.up();
  await page.waitForTimeout(320);
  const scene=await page.evaluate(()=>globalThis.toraRuntime?.state?.()?.scene);
  if(winScenes.includes(scene))return true;
  if(scene!==sceneId||Date.now()>=deadline)return false;
 }
 return winScenes.length?reachedScene(page,winScenes[0],Math.min(3400,Math.max(1,deadline-Date.now()))):false;
}

async function playMiniGolf(page){
 // The first shot banks off the rail, the second crosses the moving gate,
 // and the third climbs the short ramp.
 const shots=[{dx:-54,dy:19,next:'scene.hole2'},{dx:-25,dy:34,next:'scene.hole3'},{dx:-34,dy:46,next:'scene.win'}];
 await page.waitForTimeout(1600);
 for(const [index,{dx,dy,next}] of shots.entries()){
  if(index===1){
   const positioned=await page.waitForFunction(()=>{
    const gate=globalThis.toraRuntime.state().physics3d.bodies.find(body=>body.id==='h2.gate');
    return gate&&gate.x>-.55&&gate.x<-.1&&gate.vx>0;
   },undefined,{timeout:6000}).catch(()=>null);
   if(!positioned)return false;
  }
  const {width,height}=page.viewportSize();
  const scale=Math.min(width/390,height/700),x=width/2+5*scale,y=height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+dx*scale,y+dy*scale,{steps:5});
  await page.mouse.up();
  if(!await reachedScene(page,next,14000))return false;
  await page.waitForTimeout(300);
 }
 return true;
}

async function playSkyBlaster(page,project,controller){
 const stageId=controller.componentId;
 const targets=project.components.filter(component=>/^fps\.drone\.[1-6]$/.test(component.id));
 const {lookSensitivity,invertAimY}=controller.parameters;
 const {width,height}=page.viewportSize();
 const x=width/2,y=height/2;
 for(let attempt=0;attempt<52;attempt++){
  const target=await page.evaluate(({stageId,targets})=>{
   const state=globalThis.toraRuntime.state();
   if(state.scene==='scene.win'||state.variables['fps.won'])return {won:true};
   if(state.scene!=='scene.play')return null;
   const camera=state.physics3d.fps[stageId];
   const model=targets.map(component=>({...component.parameters,...state.components[component.id]?.parameters}))
    .filter(parameters=>parameters.visible);
   const directions=model.map(({x,y,z})=>{
    const dx=x-camera.x,dy=y-camera.y,dz=z-camera.z;
    return {yaw:Math.atan2(-dx,-dz),pitch:Math.atan2(dy,Math.hypot(dx,dz))};
   });
   directions.sort((a,b)=>Math.abs(a.yaw-camera.yaw)-Math.abs(b.yaw-camera.yaw));
   const nearest=directions[0];
   return nearest?{dx:camera.yaw-nearest.yaw,dy:camera.pitch-nearest.pitch,scale:Math.min(globalThis.innerWidth/state.viewport.width,globalThis.innerHeight/state.viewport.height)}:null;
  },{stageId,targets});
  if(target?.won)return reachedScene(page,'scene.win',2500);
  if(!target)return false;
  const sx=Math.max(-x+10,Math.min(x-10,target.dx*target.scale/lookSensitivity));
  const sy=Math.max(-y+10,Math.min(y-10,target.dy*target.scale/lookSensitivity*(invertAimY?-1:1)));
  await page.mouse.move(x,y);
  await page.mouse.down();
  if(Math.abs(sx)+Math.abs(sy)>1)await page.mouse.move(x+sx,y+sy,{steps:2});
  await page.mouse.up();
  await page.waitForTimeout(75);
 }
 return reachedScene(page,'scene.win',2500);
}

async function playDingDang(page){
 const {width,height}=page.viewportSize(),scale=Math.min(width/390,height/700);
 const screen=(x,y)=>[(width-390*scale)/2+x*scale,(height-700*scale)/2+y*scale];
 await page.mouse.move(...screen(141,610));
 await page.mouse.down();
 try{
  const deadline=Date.now()+27000;
  while(Date.now()<deadline){
   const state=await page.evaluate(()=>globalThis.toraRuntime.state());
   if(state.scene!=='scene.play')return state.scene==='scene.success';
   const residents=state.instances.filter(instance=>instance.prototypeId!=='prototype.hazard').sort((a,b)=>b.y-a.y);
   const next=residents[0];
   if(next){
    let desired=Math.max(0,Math.min(232,next.x+14-79));
    const blocked=state.instances.some(instance=>instance.prototypeId==='prototype.hazard'&&instance.y>430&&instance.x+28>desired+40&&instance.x<desired+118);
    if(blocked)desired=desired>130?0:232;
    await page.mouse.move(...screen(desired+25,610),{steps:2});
   }
   await page.waitForTimeout(80);
  }
  return false;
 }finally{await page.mouse.up();}
}

async function playVectorVault(page,orbitBehavior){
 const stageId=orbitBehavior.componentId;
 const sens=orbitBehavior.parameters.dragSensitivity??.0095;
 const {width,height}=page.viewportSize();
 const cx=width/2,cy=height/2;
 const orbitTo=async(targetYaw,targetPitch)=>{
  for(let step=0;step<4;step++){
   const cur=await page.evaluate(id=>{
    const st=globalThis.toraRuntime?.state?.();
    const o=st?.physics3d?.orbit?.[id];
    if(!o)return null;
    const scale=Math.min(globalThis.innerWidth/st.viewport.width,globalThis.innerHeight/st.viewport.height);
    return {yaw:o.targetYaw,pitch:o.targetPitch,scale};
   },stageId);
   if(!cur)return;
   const dyaw=targetYaw-cur.yaw,dpitch=targetPitch-cur.pitch;
   if(Math.abs(dyaw)<.18&&Math.abs(dpitch)<.18)break;
   const dx=Math.max(-cx+16,Math.min(cx-16,-dyaw*cur.scale/sens));
   const dy=Math.max(-cy+16,Math.min(cy-16,dpitch*cur.scale/sens));
   await page.mouse.move(cx,cy);
   await page.mouse.down();
   await page.mouse.move(cx+dx,cy+dy,{steps:6});
   await page.mouse.up();
   await page.waitForTimeout(220);
  }
 };
 const clickArrow=async id=>{
  const pt=await page.evaluate(arrowId=>{
   const st=globalThis.toraRuntime?.state?.();
   const pick=st?.physics3d?.pickable?.[arrowId];
   const canvas=globalThis.document.querySelector('canvas');
   if(!pick||!canvas)return null;
   const rect=canvas.getBoundingClientRect();
   const scale=Math.min(rect.width/st.viewport.width,rect.height/st.viewport.height);
   const ox=(rect.width-st.viewport.width*scale)/2,oy=(rect.height-st.viewport.height*scale)/2;
   return {x:rect.left+ox+pick.x*scale,y:rect.top+oy+pick.y*scale};
  },id);
  if(!pt)return false;
  await page.mouse.click(pt.x,pt.y);
  await page.waitForTimeout(320);
  return true;
 };
 const faces=[
  {yaw:0.35,pitch:0.25,arrows:['arrow.f.r','arrow.f.l']},
  {yaw:1.57,pitch:0.20,arrows:['arrow.r.t','arrow.r.b']},
  {yaw:0.35,pitch:1.18,arrows:['arrow.t.b','arrow.t.f']},
  {yaw:-1.57,pitch:0.20,arrows:['arrow.l.b','arrow.l.t']},
  {yaw:-3.14,pitch:0.20,arrows:['arrow.b.l','arrow.b.r']},
  {yaw:0.35,pitch:-1.18,arrows:['arrow.d.r','arrow.d.l']},
 ];
 for(const face of faces){
  await orbitTo(face.yaw,face.pitch);
  for(const id of face.arrows){
   const state=await page.evaluate(()=>globalThis.toraRuntime?.state?.()?.scene);
   if(state==='scene.win')return true;
   if(state!=='scene.play')return false;
   await clickArrow(id);
  }
 }
 return reachedScene(page,'scene.win',2500);
}

async function playCubeMaze(page,maze,orbit,sceneId,winScenes,winTimeout){
 const stageId=maze.componentId,paths=maze.parameters.paths,op=orbit?.parameters;
 const read=()=>page.evaluate(id=>{
  const runtime=globalThis.toraRuntime,state=runtime.state(),maze=state.physics3d?.cubeMaze?.[id];
  if(!maze)return {scene:state.scene};
  const rect=globalThis.document.querySelector('canvas').getBoundingClientRect();
  const scale=Math.min(rect.width/state.viewport.width,rect.height/state.viewport.height);
  const ox=rect.left+(rect.width-state.viewport.width*scale)/2,oy=rect.top+(rect.height-state.viewport.height*scale)/2;
  const arrows=maze.arrows.filter(arrow=>!arrow.blocked).map(arrow=>({x:ox+arrow.x*scale,y:oy+arrow.y*scale}));
  return {scene:state.scene,removed:maze.removed,total:maze.total,arrows,orbit:state.physics3d.orbit[id],scale};
 },stageId);
 const drain=async()=>{
  // A successful tap must advance the puzzle. Re-read projected hit points after each input.
  let frame=await read();
  for(let i=0;i<paths.length&&frame.scene===sceneId&&frame.arrows?.length;i++){
   const arrow=frame.arrows[0],previous=frame.removed;
   await page.mouse.click(arrow.x,arrow.y);
   frame=await read();
   if(frame.removed===previous)break;
  }
  return frame;
 };
 let frame=await drain();
 if(op&&frame.scene===sceneId&&frame.removed<paths.length){
  // Use the rendered stage center even when no face is pickable.
  const drag=await page.evaluate(id=>{
   const {viewport,physics3d}=globalThis.toraRuntime.state();
   const center=physics3d?.cubeMaze?.[id]?.center;
   if(!center)return null;
   const rect=globalThis.document.querySelector('canvas').getBoundingClientRect();
   const scale=Math.min(rect.width/viewport.width,rect.height/viewport.height);
   const x=rect.left+(rect.width-viewport.width*scale)/2+center.x*scale;
   const y=rect.top+(rect.height-viewport.height*scale)/2+center.y*scale;
   return {x,y,left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom};
  },stageId);
  if(!drag)return false;
  const faces=new Set(paths.map(path=>path.face));
  for(const face of CUBE_FACES.filter(face=>faces.has(face.id))){
   const [nx,ny,nz]=face.n;
   const targetPitch=Math.max(op.minPitch??-1.35,Math.min(op.maxPitch??1.35,Math.asin(ny)));
   // A vertical normal has no preferred yaw. Other yaw targets wrap to the shortest gesture.
   const targetYaw=nx||nz?Math.atan2(nx,nz):frame.orbit?.targetYaw;
   for(let gesture=0;gesture<32&&frame.orbit;gesture++){
    const angle=targetYaw-frame.orbit.targetYaw;
    const yaw=Math.atan2(Math.sin(angle),Math.cos(angle)),pitch=targetPitch-frame.orbit.targetPitch;
    const pixels=frame.scale/(op.dragSensitivity??.0085);
    const dx=Math.max(drag.left+1-drag.x,Math.min(drag.right-1-drag.x,-yaw*pixels));
    const dy=Math.max(drag.top+1-drag.y,Math.min(drag.bottom-1-drag.y,pitch*pixels));
    if(Math.hypot(dx,dy)<(op.dragThresholdPx??7)*frame.scale||Math.max(Math.abs(yaw),Math.abs(pitch))<.025)break;
    await page.mouse.move(drag.x,drag.y);
    await page.mouse.down();
    await page.mouse.move(drag.x+dx,drag.y+dy,{steps:4});
    await page.mouse.up();
    const previous=frame;
    frame=await read();
    if(frame.scene!==sceneId||frame.orbit?.targetYaw===previous.orbit.targetYaw&&frame.orbit?.targetPitch===previous.orbit.targetPitch)break;
   }
   if(frame.scene!==sceneId)break;
   if(op.damping!==0){
    await page.waitForFunction(id=>{
     const camera=globalThis.toraRuntime.state().physics3d?.orbit[id];
     return !camera||Math.abs(camera.targetYaw-camera.yaw)+Math.abs(camera.targetPitch-camera.pitch)<.1;
    },stageId,{timeout:1000}).catch(()=>null);
   }
   frame=await drain();
   if(frame.scene!==sceneId||frame.removed===paths.length)break;
  }
 }
 if(winScenes.includes(frame.scene))return true;
 if(frame.scene!==sceneId||frame.removed!==paths.length)return false;
 return Boolean(await page.waitForFunction(ids=>ids.includes(globalThis.toraRuntime.state().scene),winScenes,{timeout:winTimeout}).catch(()=>null));
}

export async function playLaneRunner3d(page,project,runner,{sceneId=project.base.startScene,winScenes=[],timeout=30000}={}){
 const stageId=runner.componentId,p=runner.parameters;
 const gates=project.gameplay.filter(behavior=>behavior.kind==='gate-3d').map(behavior=>({behavior,component:project.components.find(component=>component.id===behavior.componentId)})).filter(item=>item.component?.sceneId===sceneId);
 const deadline=Date.now()+timeout;
 let pointerDown=false;
 const pointer={x:page.viewportSize().width/2,y:page.viewportSize().height*.72};
 try{
  while(Date.now()<deadline){
   const frame=await page.evaluate(id=>{
    const state=globalThis.toraRuntime?.state?.(),pose=state?.physics3d?.laneRunner?.[id];
    if(!state||!pose)return {scene:state?.scene};
    return {scene:state.scene,pose,variables:state.variables,viewport:state.viewport,gateStates:state.physics3d?.gates??{}};
   },stageId);
   if(winScenes.includes(frame.scene))return true;
   if(frame.scene!==sceneId||!frame.pose)return false;
   if(frame.pose.finished&&!winScenes.length)return true;
   const upcoming=gates.filter(({component})=>component.parameters.z<frame.pose.z&&frame.gateStates[component.id]?.enabled!==false&&Math.abs(component.parameters.z-frame.pose.z)<Math.max(30,p.speed*3));
   upcoming.sort((a,b)=>b.component.parameters.z-a.component.parameters.z);
   const plane=upcoming[0]?.component.parameters.z;
   const choices=upcoming.filter(item=>Math.abs(item.component.parameters.z-plane)<.001).map(item=>{
    const gp=item.behavior.parameters,current=Number(frame.variables[gp.targetVariableId]??0);
    let after=gp.op==='add'?current+gp.value:gp.op==='sub'?current-gp.value:gp.op==='mul'?current*gp.value:current/gp.value;
    after=Math.max(gp.minResult??-Infinity,after);
    return {...item,after};
   }).sort((a,b)=>b.after-a.after||a.component.id.localeCompare(b.component.id));
   const target=choices[0],desiredX=target?.component.parameters.x??0;
   if(p.controlMode==='swipe-lanes'){
    const count=p.laneCount,desiredLane=count===1?0:Math.round((desiredX+p.trackHalfWidth)/(2*p.trackHalfWidth)*(count-1));
    const delta=Math.max(-1,Math.min(1,desiredLane-frame.pose.lane));
    if(delta){
     await page.mouse.move(pointer.x,pointer.y);await page.mouse.down();
     await page.mouse.move(pointer.x+delta*70,pointer.y,{steps:4});await page.mouse.up();
    }
   }else{
    if(!pointerDown){await page.mouse.move(pointer.x,pointer.y);await page.mouse.down();pointerDown=true;}
    const scale=Math.min(page.viewportSize().width/frame.viewport.width,page.viewportSize().height/frame.viewport.height);
    const dx=(desiredX-frame.pose.x)/(p.dragSensitivity??.01)*scale;
    pointer.x=Math.max(4,Math.min(page.viewportSize().width-4,pointer.x+dx));
    await page.mouse.move(pointer.x,pointer.y,{steps:2});
   }
   await page.waitForTimeout(60);
  }
  return winScenes.length?reachedScene(page,winScenes[0],250):false;
 }finally{if(pointerDown)await page.mouse.up();}
}

export function builtInPlaythrough(project,{sceneId=project.base.startScene,winScenes=[]}={}){
 const has=id=>project.gameplay.some(behavior=>behavior.id===id);
 const matchBoard=project.gameplay.find(behavior=>behavior.kind==='match-board'&&project.components.some(component=>component.id===behavior.componentId&&component.sceneId===sceneId));
 if(matchBoard)return page=>playMatchBoard(page,project,matchBoard,{sceneId,winScenes});
 const taggedDrag=project.gameplay.some(behavior=>behavior.kind==='drag'&&behavior.parameters.tag&&project.components.some(component=>component.id===behavior.componentId&&component.sceneId===sceneId)&&project.gameplay.some(zone=>zone.kind==='drop-zone'&&zone.parameters.acceptTags.includes(behavior.parameters.tag)&&project.components.some(component=>component.id===zone.componentId&&component.sceneId===sceneId)));
 if(taggedDrag)return page=>playTaggedDragDrop(page,project,{sceneId,winScenes});
 const laneRunner=project.gameplay.find(behavior=>behavior.kind==='lane-runner-3d'&&project.components.some(component=>component.id===behavior.componentId&&component.sceneId===sceneId));
 if(laneRunner)return page=>playLaneRunner3d(page,project,laneRunner,{sceneId,winScenes});
 if(has('ball.aim')&&has('h2.gate.osc')&&has('h3.ball.aim'))return page=>playMiniGolf(page);
 const controller=project.gameplay.find(behavior=>behavior.id==='fps.controller'&&behavior.kind==='fps-controller-3d');
 if(controller&&has('fps.drone.1.state')&&has('fps.drone.6.state'))return page=>playSkyBlaster(page,project,controller);
 const cubeMaze=project.gameplay.find(behavior=>behavior.kind==='cube-maze-3d'&&project.components.some(c=>c.id===behavior.componentId&&c.sceneId===sceneId));
 if(cubeMaze&&winScenes.length){
  const orbit=project.gameplay.find(behavior=>behavior.kind==='orbit-3d'&&behavior.componentId===cubeMaze.componentId);
  const winDelays=project.eventBindings.flatMap(binding=>binding.actions.filter(a=>a.kind==='changeScene'&&winScenes.includes(a.sceneId)).map(a=>a.delaySeconds??0));
  const timeout=Math.max(2500,Math.max(0,...winDelays)*1200+300);
  return page=>playCubeMaze(page,cubeMaze,orbit,sceneId,winScenes,timeout);
 }
 const orbit=project.gameplay.find(behavior=>behavior.id==='vault.orbit'&&behavior.kind==='orbit-3d');
 if(orbit&&has('arrow.f.r.slide')&&has('arrow.d.l.slide'))return page=>playVectorVault(page,orbit);
 if(has('team.drag')&&has('prototype.resident.collider'))return page=>playDingDang(page);
 return null;
}
