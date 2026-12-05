async function playToEndCard(page,project){
 const boardBehavior=(project.gameplay??[]).find(behavior=>behavior.kind==='match-board');
 if(!boardBehavior)return {available:false};
 const boardId=boardBehavior.componentId;
 for(let moveIndex=0;moveIndex<6;moveIndex++){
  const status=await page.evaluate(id=>{
   const rt=globalThis.toraRuntime,st=rt?.state?.();
   const board=st?.match?.boards?.[id];
   if(!board)return {done:false,missing:true};
   if(st.variables?.['harvest.phase']==='cta')return {done:true};
   if(st.variables?.['harvest.phase']==='payoff')return {payoff:true};
   return {done:false,busy:board.busy,move:board.legalMoves?.[0]??null};
  },boardId);
  if(status.done)return {available:true,mode:'real-play'};
  if(status.payoff){
   try{await page.waitForFunction(()=>globalThis.toraRuntime?.state?.()?.variables?.['harvest.phase']==='cta',{timeout:5500});return {available:true,mode:'real-play'};}
   catch{return {available:false};}
  }
  if(status.missing||!status.move)break;
  const coords=await page.evaluate(({from,to})=>{
   const rt=globalThis.toraRuntime,canvas=globalThis.document.querySelector('canvas');
   const audit=rt.auditSceneLayout({ids:[from,to],minTouchPx:1});
   const rect=canvas.getBoundingClientRect(),st=audit.viewport,sc=st.scale;
   const ox=(rect.width-st.width*sc)/2,oy=(rect.height-st.height*sc)/2;
   const center=id=>{const row=audit.interactive.find(item=>item.id===id);if(!row)return null;const b=row.bounds;return {x:rect.left+ox+(b.left+b.right)/2*sc,y:rect.top+oy+(b.top+b.bottom)/2*sc};};
   return {from:center(from),to:center(to)};
  },status.move);
  if(!coords.from||!coords.to)break;
  await page.mouse.click(coords.from.x,coords.from.y);
  await page.mouse.click(coords.to.x,coords.to.y);
  await page.waitForFunction(id=>{
   const st=globalThis.toraRuntime?.state?.();
   return st?.variables?.['harvest.phase']==='cta'||st?.variables?.['harvest.phase']==='payoff'||!st?.match?.boards?.[id]?.busy;
  },boardId,{timeout:3000}).catch(()=>{});
 }
 const finalPhase=await page.evaluate(()=>globalThis.toraRuntime?.state?.()?.variables?.['harvest.phase']);
 if(finalPhase==='payoff'){
  try{await page.waitForFunction(()=>globalThis.toraRuntime?.state?.()?.variables?.['harvest.phase']==='cta',{timeout:5500});return {available:true,mode:'real-play'};}
  catch{return {available:false};}
 }
 return {available:finalPhase==='cta',mode:'real-play'};
}


export const harvestQaAdapter=Object.freeze({
 id:'harvest-restore',matches:index=>Boolean(index.behavior('harvest.rules')),
 qa:{phaseVariable:'harvest.phase',progressVariable:'harvest.moves',goalValue:3,deadlineBehaviorId:'harvest.deadline',playToEndCard},
});
