const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const parts=behavior=>({parameters:behavior?.parameters??behavior??{},behaviorId:behavior?.id??behavior?.behaviorId??''});
const lanePositions=(count,halfWidth)=>Array.from({length:count},(_,lane)=>count===1?0:-halfWidth+lane*(2*halfWidth/(count-1)));

export function applyGateOperation(current,{op,value,minResult}){
 let result;
 if(op==='add')result=current+value;
 else if(op==='sub')result=current-value;
 else if(op==='mul')result=current*value;
 else if(op==='div'){if(value===0)return null;result=current/value;}
 else return null;
 return Math.max(minResult??-Infinity,result);
}

/** One-shot Z-plane gate state. Pair disabling is coordinated by createLaneRunner3d. */
export function createGate3d(behavior,component,options={}){
 const {parameters:p,behaviorId}=parts(behavior),id=behavior?.componentId??component?.id??behaviorId;
 const getVariable=options.getVariable??(()=>0),setVariable=options.setVariable??(()=>{});
 const state={id,behaviorId,x:component?.parameters?.x??component?.x??0,z:component?.parameters?.z??component?.z??0,width:p.width??2,enabled:true,passed:false,hidden:false};
 const cross=(previous,current,runnerComponentId)=>{
  if(!state.enabled||state.passed||!(previous.z>state.z&&current.z<=state.z))return null;
  const t=(previous.z-state.z)/(previous.z-current.z),crossX=previous.x+(current.x-previous.x)*t;
  if(Math.abs(crossX-state.x)>state.width/2)return null;
  const before=getVariable(p.targetVariableId),after=applyGateOperation(before,p);
  if(after===null||!Number.isFinite(after))return null;
  setVariable(p.targetVariableId,after);state.passed=true;state.enabled=false;state.hidden=Boolean(p.hideOnPass??true);
  const event={kind:'gatePass',componentId:id,behaviorId,otherId:runnerComponentId,targetVariableId:p.targetVariableId,before,after,op:p.op,value:p.value};
  return event; };
 return {state,cross,reset(){state.enabled=true;state.passed=false;state.hidden=false;},snapshot(){return {...state,targetVariableId:p.targetVariableId,op:p.op,value:p.value,pairedGateId:p.pairedGateId};}};
}

/** Deterministic -Z runner, lateral input, chase camera, progress and gate processing. */
export function createLaneRunner3d(behavior,options={}){
 const {parameters:p,behaviorId}=parts(behavior),target=options.target??{};
 const runnerComponentId=target.id??options.runnerComponentId??'';
 const startX=target.parameters?.x??target.x??0,startZ=target.parameters?.z??target.z??0;
 const halfWidth=p.trackHalfWidth??4,lanes=lanePositions(p.laneCount??3,halfWidth);
 const nearestLane=x=>lanes.reduce((best,position,index)=>Math.abs(position-x)<Math.abs(lanes[best]-x)?index:best,0);
 const initialLane=nearestLane(startX),finishZ=p.finishZ??startZ-(p.trackLength??120);
 const setVariable=options.setVariable??(()=>{});
 const events=[],gates=[...(options.gates??[])];
 const state={id:behaviorId,componentId:behavior?.componentId??options.stageId??'',runnerComponentId,x:startX,z:startZ,targetX:startX,lane:initialLane,finished:false,progress:0};
 const emit=(kind,detail={})=>{const event={kind,componentId:state.componentId,behaviorId,...detail};events.push(event);options.onEvent?.(kind,event);};
 const setLane=lane=>{
  lane=clamp(Math.round(lane),0,lanes.length-1);if(lane===state.lane)return false;
  state.lane=lane;state.targetX=lanes[lane];setVariable(p.laneVariableId,lane);emit('runnerLaneChange',{lane});return true;
 };
 const dragBy=pixels=>{
  if(state.finished||!Number.isFinite(pixels))return;
  state.targetX=clamp(state.targetX+pixels*(p.dragSensitivity??.01),-halfWidth,halfWidth);
 };
 const swipe=direction=>{
  if(state.finished)return false;
  if(direction==='left')return setLane(state.lane-1);
  if(direction==='right')return setLane(state.lane+1);
  return false;
 };
 const step=seconds=>{
  if(!Number.isFinite(seconds)||seconds<0)return snapshot();
  let remaining=seconds,iterations=0;
  while(remaining>0&&!state.finished&&iterations++<10000){
   const dt=Math.min(.05,remaining);remaining-=dt;
   const previous={x:state.x,z:state.z},delta=(p.lateralSpeed??10)*dt;
   state.x+=clamp(state.targetX-state.x,-delta,delta);
   if(p.controlMode==='drag-x'){
    const lane=nearestLane(state.x);
    if(lane!==state.lane){state.lane=lane;setVariable(p.laneVariableId,lane);emit('runnerLaneChange',{lane});}
   }
   state.z=Math.max(finishZ,state.z-(p.speed??8)*dt);
   const current={x:state.x,z:state.z};
   for(const gate of gates){
    const event=gate.cross(previous,current,runnerComponentId);
    if(event){
     events.push(event);options.onEvent?.(event.kind,event);
     const pairedId=gate.snapshot().pairedGateId;
     for(const other of gates){
      if(other!==gate&&(other.state.id===pairedId||other.snapshot().pairedGateId===gate.state.id))other.state.enabled=false;
     }
    }
   }
   state.progress=clamp((startZ-state.z)/Math.max(1e-9,startZ-finishZ),0,1);
   if(state.z<=finishZ){state.finished=true;state.progress=1;emit('runnerFinish',{progress:1});}
  }
  setVariable(p.progressVariableId,state.progress);setVariable(p.laneVariableId,state.lane);
  return snapshot();
 };
 const camera=()=>({
  position:{x:state.x+(p.cameraOffsetX??0),y:p.cameraOffsetY??6,z:state.z+(p.cameraOffsetZ??10)},
  lookAt:{x:state.x,y:0,z:state.z+(p.lookAheadZ??-12)},
 });
 const snapshot=()=>({...state,camera:camera(),gates:gates.map(gate=>gate.snapshot())});
 const reset=()=>{
  Object.assign(state,{x:startX,z:startZ,targetX:startX,lane:initialLane,finished:false,progress:0});
  for(const gate of gates)gate.reset();events.length=0;
  setVariable(p.progressVariableId,0);setVariable(p.laneVariableId,initialLane);
 };
 setVariable(p.progressVariableId,0);setVariable(p.laneVariableId,initialLane);
 return {state,dragBy,swipe,step,camera,snapshot,reset,addGate(gate){gates.push(gate);},drainEvents:()=>events.splice(0)};
}

/** Computes bounded instance transforms; a stage adapter can upload these to one InstancedMesh. */
export function createCrowdSwarm3d(behavior,options={}){
 const {parameters:p,behaviorId}=parts(behavior),getVariable=options.getVariable??(()=>0);
 const update=(runner,time=0)=>{
  const max=p.maxVisualUnits??48,count=clamp(Math.round(getVariable(p.countVariableId)),0,max),spacing=p.spacing??.65;
  return Array.from({length:count},(_,index)=>{
   let dx,dz,rotationY=0;
   if(p.formation==='grid'){
    const columns=Math.ceil(Math.sqrt(count));dx=(index%columns-(columns-1)/2)*spacing;dz=Math.floor(index/columns)*spacing;
   }else{
    const angle=index*2.399963229728653,radius=spacing*Math.sqrt(index);
    dx=Math.cos(angle)*radius;dz=Math.sin(angle)*radius;rotationY=-angle;
   }
   return {index,x:(runner?.x??0)+dx,y:Math.sin(time*(p.bobFrequency??8)+index*.61)*(p.bobAmplitude??.08),z:(runner?.z??0)+dz,rotationY};
  });
 };
 return {id:behaviorId,update,snapshot(runner,time=0){return {behaviorId,countVariableId:p.countVariableId,instances:update(runner,time)};}};
}
