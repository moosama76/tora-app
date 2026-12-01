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

export function builtInPlaythrough(project){
 const has=id=>project.gameplay.some(behavior=>behavior.id===id);
 if(has('ball.aim')&&has('h2.gate.osc')&&has('h3.ball.aim'))return page=>playMiniGolf(page);
 const controller=project.gameplay.find(behavior=>behavior.id==='fps.controller'&&behavior.kind==='fps-controller-3d');
 if(controller&&has('fps.drone.1.state')&&has('fps.drone.6.state'))return page=>playSkyBlaster(page,project,controller);
 if(has('team.drag')&&has('prototype.resident.collider'))return page=>playDingDang(page);
 return null;
}
