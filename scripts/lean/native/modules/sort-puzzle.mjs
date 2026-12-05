const crops=['carrot','corn','tomato'];
const cropId=crop=>'sort.crop.'+crop;
const zoneId=crop=>'sort.crate.'+crop;

async function dragPoints(page,from,to){
 return page.evaluate(({from,to})=>{
  const runtime=globalThis.toraRuntime,canvas=globalThis.document.querySelector('canvas');
  if(!runtime||!canvas)return null;
  const audit=runtime.auditSceneLayout({ids:[from,to],interactiveIds:[from,to],minTouchPx:1}),rect=canvas.getBoundingClientRect(),stage=audit.viewport,scale=stage.scale;
  const point=id=>{const row=audit.interactive.find(item=>item.id===id);if(!row)return null;const b=row.bounds;return {x:rect.left+(rect.width-stage.width*scale)/2+(b.left+b.right)/2*scale,y:rect.top+(rect.height-stage.height*scale)/2+(b.top+b.bottom)/2*scale};};
  return {from:point(from),to:point(to)};
 },{from,to});
}
async function realDrag(page,from,to){
 const points=await dragPoints(page,from,to);if(!points?.from||!points?.to)throw Error('E_SORT_QA_TARGET');
 await page.mouse.move(points.from.x,points.from.y);await page.mouse.down();await page.mouse.move(points.to.x,points.to.y,{steps:8});await page.mouse.up();
}
async function playToEndCard(page){
 for(const [index,crop] of crops.entries()){
  const phase=await page.evaluate(()=>globalThis.toraRuntime?.state?.()?.variables?.['sort.phase']);
  if(phase==='payoff')break;
  await realDrag(page,cropId(crop),zoneId(crop));
  await page.waitForFunction(value=>globalThis.toraRuntime?.state?.()?.variables?.['sort.sorted']>=value,index+1,{timeout:2500});
 }
 try{await page.waitForFunction(()=>globalThis.toraRuntime?.state?.()?.scene==='scene.win',undefined,{timeout:6000});}catch{return {available:false};}
 return {available:true,mode:'real-play'};
}
async function prepareTimeout(page){
 await realDrag(page,cropId('carrot'),zoneId('corn'));
 const sorted=await page.evaluate(()=>globalThis.toraRuntime?.state?.()?.variables?.['sort.sorted']);
 if(sorted!==0)throw Error('E_SORT_TIMEOUT_INPUT');
}
function validateTimeout(state){
 return state?.scene==='scene.timeout'&&state.variables?.['sort.phase']==='cta'&&state.variables['sort.sorted']<3;
}


export function variantPreset(id){
 const overlay={id,label:id,preset:id};
 if(id==='shorter-hook')return {...overlay,texts:{'sort.instruction':{text:'SORT THE CROPS'}}};
 if(id==='easier-win')return {...overlay,variables:{'sort.time':30},behaviors:{'sort.deadline':{seconds:30},'sort.time.meter':{max:30}}};
 if(id==='high-contrast-cta')return {...overlay,colors:Object.fromEntries(['sort.cta','sort.timeout.cta'].map(componentId=>[componentId,{fill:'#ffd23f',hoverFill:'#ffe784',pressedFill:'#d99a2b',stroke:'#3c2933'}]))};
 if(id==='custom')return overlay;
 throw Error('E_VARIANT_PRESET');
}


export const sortPuzzleCompatibility=Object.freeze({
 id:'sort-puzzle',matches:index=>Boolean(index.behavior('sort.rules')),variantPreset,
 qa:{phaseVariable:'sort.phase',progressVariable:'sort.sorted',goalValue:3,deadlineBehaviorId:'sort.deadline',playToEndCard,prepareTimeout,validateTimeout},
});
