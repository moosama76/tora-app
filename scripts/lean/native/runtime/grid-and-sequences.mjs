import {createMergeGrid,createAnimationSequence} from '../merge-grid.mjs';

export function createGridAndSequenceRuntime(host){
 const {project,byId,object,prototypeOwner,runtimeNodes,overrides,props,transform,world,point,inverseMatrix,spawnPrototype,despawn,setWorldCenter,tweenCenter,emit}=host;
 const grids=new Map(),sequences=new Map();
 const variableOptions={
  getVariable:id=>host.getVariables()[id],
  setVariable:(id,value)=>{
   if(!id)return;
   const vars=host.getVariables(),prev=vars[id];
   vars[id]=value;
   if(prev!==value)emit({kind:'variableChange',variableId:id});
  },
 };
 const drain=grid=>{for(const event of grid.drainEvents())emit(event);};
 function gridForInstance(id){
  for(const grid of grids.values())if(grid.snapshot().cells.some(tile=>tile?.id===id))return grid;
  return undefined;
 }
 function spawnGridTile(behavior,tile){
  const board=byId.get(behavior.componentId),root=spawnPrototype(tile.prototypeId,0,0);
  if(!root)return undefined;
  root.parentId=board.id;
  const position=point(world(board),tile.x,tile.y);
  setWorldCenter(root,position.x,position.y);
  return root;
 }
 function ensureGrid(behavior){
  let grid=grids.get(behavior.id);
  if(grid)return grid;
  grid=createMergeGrid(behavior,{...variableOptions,spawnPrototype:(prototypeId,tile)=>spawnGridTile(behavior,{...tile,prototypeId}),despawnInstance:id=>despawn(id)});
  grids.set(behavior.id,grid);return grid;
 }
 function resetGridAndSequences(){
  grids.clear();sequences.clear();
  for(const behavior of project.gameplay.filter(item=>item.kind==='merge-grid'&&byId.get(item.componentId)?.sceneId===host.getScene()))ensureGrid(behavior);
 }
 function spawnInGrid(action){
  const behavior=project.gameplay.find(item=>item.id===action.behaviorId&&item.kind==='merge-grid');
  if(!behavior)return;
  const grid=ensureGrid(behavior);grid.spawnInGrid(action.tier??1);drain(grid);
 }
 function finishGridDrag(current,pointer){
  const grid=gridForInstance(current.targetId);
  if(!grid)return false;
  const behavior=project.gameplay.find(item=>item.id===grid.snapshot().behaviorId),board=byId.get(behavior.componentId),local=point(inverseMatrix(world(board)),pointer.x,pointer.y),result=grid.dropAt(current.targetId,local.x,local.y);
  const component=object(current.targetId);
  if(!result){
   if(component)tweenCenter(component,current.origin,current.b.parameters.snapBackSeconds??.18);
   return true;
  }
  const snap=grid.snapshot();
  const place=(id,row,column)=>{
   const target=object(id);if(!target)return;
   const center=grid.cellCenter(row,column),position=point(world(board),center.x,center.y);
   tweenCenter(target,position,current.b.parameters.snapBackSeconds??.18);
  };
  if(result.type==='reject'){
   if(component){const position=point(world(board),result.snapBack.x,result.snapBack.y);tweenCenter(component,position,current.b.parameters.snapBackSeconds??.18);}
  }else if(result.type==='move'){
   place(result.instanceId,result.row,result.column);
  }else if(result.type==='swap'){
   const source=snap.cells.find(tile=>tile?.id===result.sourceId),target=snap.cells.find(tile=>tile?.id===result.targetId);
   if(source)place(source.id,source.row,source.column);if(target)place(target.id,target.row,target.column);
  }
  drain(grid);return true;
 }
 function removeGridInstance(id){for(const grid of grids.values())grid.remove(id);}
 function sequenceTargets(source,event){
  return prototypeOwner(source)?[...runtimeNodes.values()].filter(component=>component.prototypeId===source.id&&(!event.instanceId||component.instanceId===event.instanceId)):[source];
 }
 function readProperty(target,property){
  if(target.contract==='native.mesh3d.v1'||property==='opacity')return props(target)[property]??0;
  if(property==='x'||property==='y')return transform(target)[property==='x'?4:5];
  return overrides.get(target.id)?.animationAxes?.[property]??({scale:1,scaleX:1,scaleY:1,rotation:0}[property]??0);
 }
 function writeProperty(record,property,value){
  const target=object(record.targetId);if(!target)return;
  const current=overrides.get(target.id)??{transform:[...target.transform],parameters:{}},base=record.baseTransform;
  if(target.contract==='native.mesh3d.v1'){
   if(property==='opacity')current.parameters.opacity=Math.max(0,Math.min(1,value));
   else if(['x','y','z','rx','ry','rz'].includes(property))current.parameters[property]=value;
   else if(property==='scale'){const scale=Math.max(.001,value);current.parameters.sx=(target.parameters.sx??1)*scale;current.parameters.sy=(target.parameters.sy??1)*scale;current.parameters.sz=(target.parameters.sz??1)*scale;}
   else if(property==='scaleX')current.parameters.sx=Math.max(.001,(target.parameters.sx??1)*value);
   else if(property==='scaleY')current.parameters.sy=Math.max(.001,(target.parameters.sy??1)*value);
   else if(property==='scaleZ')current.parameters.sz=Math.max(.001,(target.parameters.sz??1)*value);
  }else if(property==='opacity')current.parameters.opacity=Math.max(0,Math.min(1,value));
  else if(['scale','scaleX','scaleY','rotation'].includes(property)){
   current.animationAxes??={scale:1,scaleX:1,scaleY:1,rotation:0};current.animationAxes[property]=value;
   const axes=current.animationAxes,radians=axes.rotation*Math.PI/180,cos=Math.cos(radians),sin=Math.sin(radians),sx=axes.scale*axes.scaleX,sy=axes.scale*axes.scaleY;
   current.transform[0]=(base[0]*cos+base[2]*sin)*sx;current.transform[1]=(base[1]*cos+base[3]*sin)*sx;
   current.transform[2]=(-base[0]*sin+base[2]*cos)*sy;current.transform[3]=(-base[1]*sin+base[3]*cos)*sy;
  }else current.transform[property==='x'?4:5]=value;
  overrides.set(target.id,current);
 }
 function startAnimation(behavior,event){
  const source=byId.get(behavior.componentId);
  for(const target of sequenceTargets(source,event)){
   const key=behavior.id+':'+target.id,record={behaviorId:behavior.id,targetId:target.id,baseTransform:[...target.transform]};
   const sequence=createAnimationSequence(behavior,{read:property=>readProperty(target,property),write:(property,value)=>writeProperty(record,property,value),onComplete:event=>emit(event)});
   record.sequence=sequence;sequences.set(key,record);sequence.start();
  }
 }
 function stopAnimation(behavior){for(const [key,record]of sequences)if(record.behaviorId===behavior.id){record.sequence.stop();sequences.delete(key);}}
 function tickSequences(dt){for(const [key,record]of sequences){record.sequence.step(dt);if(!record.sequence.active)sequences.delete(key);}}
 function removeSequenceTargets(ids){for(const [key,record]of sequences)if(ids.includes(record.targetId))sequences.delete(key);}
 return {
  resetGridAndSequences,spawnInGrid,finishGridDrag,removeGridInstance,startAnimation,stopAnimation,tickSequences,removeSequenceTargets,
  gridForInstance,gridSnapshot:()=>Object.fromEntries([...grids].map(([id,grid])=>[id,grid.snapshot()])),
  sequenceCount:()=>sequences.size,
 };
}
