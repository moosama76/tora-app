async function prepareTimeout(page){
 const points=await page.evaluate(()=>{
  const state=globalThis.toraRuntime?.state?.(),canvas=globalThis.document.querySelector('canvas'),embedded=globalThis.document.getElementById('project');
  if(!state||!canvas||!embedded)return null;
  const current=JSON.parse(embedded.textContent),ship=current.components.find(item=>item.id==='salvage.ship'),drag=current.gameplay.find(item=>item.id==='salvage.rules');
  const responsive=current.gameplay.find(item=>item.id==='salvage.playfield.layout.responsive')?.parameters,alternate=state.viewport.landscape&&responsive?responsive:{x:0,y:0,scaleX:1,scaleY:1};
  const rect=canvas.getBoundingClientRect(),scale=Math.min(rect.width/state.viewport.width,rect.height/state.viewport.height);
  const point=x=>({x:rect.left+(rect.width-state.viewport.width*scale)/2+(alternate.x+alternate.scaleX*(x+32))*scale,y:rect.top+(rect.height-state.viewport.height*scale)/2+(alternate.y+alternate.scaleY*(ship.transform[5]+32))*scale});
  return {from:point((state.components['salvage.ship']?.transform??ship.transform)[4]),to:point(drag.parameters.minX)};
 });
 if(!points)throw Error('E_SALVAGE_TIMEOUT_INPUT');
 await page.mouse.move(points.from.x,points.from.y);await page.mouse.down();await page.mouse.move(points.to.x,points.to.y,{steps:4});await page.mouse.up();
 const x=await page.evaluate(()=>globalThis.toraRuntime.state().components['salvage.ship'].transform[4]);
 if(x>30)throw Error('E_SALVAGE_TIMEOUT_CLAMP');
}
function validateTimeout(state){
 return state?.variables?.['salvage.phase']==='cta'&&state.variables['salvage.catches']<3&&state.components['salvage.reward.title']?.parameters?.text==='TIME IS UP!'&&state.components['salvage.timeout.caption']?.parameters?.visible===true;
}

async function playToEndCard(page,project){
 const deadline=Date.now()+20000;
 const target=await page.evaluate(()=>{
  const state=globalThis.toraRuntime?.state?.(),canvas=globalThis.document.querySelector('canvas'),project=JSON.parse(globalThis.document.getElementById('project').textContent),ship=project.components.find(item=>item.id==='salvage.ship');
  if(!state||!canvas||!ship)return null;
  const responsive=project.gameplay.find(behavior=>behavior.id==='salvage.playfield.layout.responsive')?.parameters,alternate=state.viewport.landscape&&responsive?responsive:{x:0,y:0,scaleX:1,scaleY:1};
  const rect=canvas.getBoundingClientRect(),scale=Math.min(rect.width/state.viewport.width,rect.height/state.viewport.height);
  return {x:rect.left+(rect.width-state.viewport.width*scale)/2+(alternate.x+alternate.scaleX*(ship.transform[4]+32))*scale,y:rect.top+(rect.height-state.viewport.height*scale)/2+(alternate.y+alternate.scaleY*(ship.transform[5]+32))*scale};
 });
 if(!target)return {available:false};
 await page.mouse.move(target.x,target.y);await page.mouse.down();
 try{
  while(Date.now()<deadline){
   const status=await page.evaluate(({landscape})=>{
    const state=globalThis.toraRuntime?.state?.(),canvas=globalThis.document.querySelector('canvas'),project=JSON.parse(globalThis.document.getElementById('project').textContent);
    if(!state||!canvas)return {done:false};
    if(state.variables['salvage.phase']==='cta')return {done:true};
    const cores=state.instances.filter(instance=>instance.prototypeId.startsWith('salvage.core')).sort((a,b)=>b.y-a.y),core=cores[0];
    if(!core)return {done:false};
    const responsive=project.gameplay.find(behavior=>behavior.id===core.prototypeId+'.responsive')?.parameters;
    const alternate=landscape&&responsive?responsive:{x:0,y:0,scaleX:1,scaleY:1},rect=canvas.getBoundingClientRect(),stage=state.viewport,scale=Math.min(rect.width/stage.width,rect.height/stage.height);
    return {done:false,x:rect.left+(rect.width-stage.width*scale)/2+(alternate.x+alternate.scaleX*(core.x+24))*scale,y:rect.top+(rect.height-stage.height*scale)/2+(alternate.y+alternate.scaleY*(core.y+24))*scale};
   },{landscape:project.base.width<project.base.height&&target.x>0&&(await page.viewportSize()).width>(await page.viewportSize()).height});
   if(status.done)return {available:true,mode:'real-play'};
   if(status.x!==undefined){
    const current=await page.evaluate(()=>{const state=globalThis.toraRuntime.state(),canvas=globalThis.document.querySelector('canvas'),project=JSON.parse(globalThis.document.getElementById('project').textContent),ship=project.components.find(item=>item.id==='salvage.ship'),transform=state.components['salvage.ship']?.transform??ship.transform,responsive=project.gameplay.find(behavior=>behavior.id==='salvage.playfield.layout.responsive')?.parameters,alternate=state.viewport.landscape&&responsive?responsive:{x:0,y:0,scaleX:1,scaleY:1},rect=canvas.getBoundingClientRect(),scale=Math.min(rect.width/state.viewport.width,rect.height/state.viewport.height);return {x:rect.left+(rect.width-state.viewport.width*scale)/2+(alternate.x+alternate.scaleX*(transform[4]+32))*scale,y:rect.top+(rect.height-state.viewport.height*scale)/2+(alternate.y+alternate.scaleY*(transform[5]+32))*scale};});
    await page.mouse.move(status.x,current.y,{steps:2});
   }
   await page.waitForTimeout(45);
  }
 }finally{await page.mouse.up();}
 const phase=await page.evaluate(()=>globalThis.toraRuntime?.state?.()?.variables?.['salvage.phase']);
 if(phase==='payoff'){
  try{await page.waitForFunction(()=>globalThis.toraRuntime?.state?.()?.variables?.['salvage.phase']==='cta',undefined,{timeout:5000});return {available:true,mode:'real-play'};}catch{return {available:false};}
 }
 return {available:phase==='cta',mode:'real-play'};
}


export const salvageQaAdapter=Object.freeze({
 id:'star-salvage',matches:index=>Boolean(index.behavior('salvage.rules')),
 qa:{phaseVariable:'salvage.phase',progressVariable:'salvage.catches',goalValue:3,deadlineBehaviorId:'salvage.deadline',playToEndCard,prepareTimeout,validateTimeout},
});
