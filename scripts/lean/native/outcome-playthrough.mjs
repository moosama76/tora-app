import {CUBE_FACES} from './cube-maze.mjs';

// Trusted browser inputs for built-in demos whose mechanics require a specific gesture.
async function reachedScene(page,scene,timeout){
 return Boolean(await page.waitForFunction(id=>globalThis.toraRuntime?.state?.()?.scene===id,scene,{timeout}).catch(()=>null));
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

export function builtInPlaythrough(project,{sceneId=project.base.startScene,winScenes=[]}={}){
 const has=id=>project.gameplay.some(behavior=>behavior.id===id);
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
