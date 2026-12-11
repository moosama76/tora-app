export function evaluateCondition(c,event,{object,runtimeNodes,instanceState,variables}){
 if(!c)return true;
 if(c.all)return c.all.every(item=>evaluateCondition(item,event,{object,runtimeNodes,instanceState,variables}));
 if(c.any)return c.any.some(item=>evaluateCondition(item,event,{object,runtimeNodes,instanceState,variables}));
 const instanceId=c.instanceTarget==='other'?event?.otherInstanceId:event?.selfInstanceId??event?.instanceId,target=c.instanceField?object(instanceId)??[...runtimeNodes.values()].find(node=>node.instanceId===instanceId):undefined,a=c.instanceField?instanceState(target)?.[c.instanceField]:variables[c.variableId],b=c.compareVariableId?variables[c.compareVariableId]:c.value;
 return {eq:()=>a===b,ne:()=>a!==b,lt:()=>a<b,lte:()=>a<=b,gt:()=>a>b,gte:()=>a>=b}[c.op]();
}

export function createActionExecutor({object,runtimeNodes,instanceState,getVariables,getFrameActions,setFrameActions,diagnose,execute}){
 const condition=(c,event)=>evaluateCondition(c,event,{object,runtimeNodes,instanceState,variables:getVariables()});
 const runAction=(a,event,bindingCondition)=>{
  const frameActions=getFrameActions()+1;setFrameActions(frameActions);
  if(frameActions>1024){diagnose('Action budget exhausted');return;}
  execute(a,event,bindingCondition);
 };
 return {condition,runAction};
}
